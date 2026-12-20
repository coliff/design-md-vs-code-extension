"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");

const outDir = path.join(__dirname, "../out");

/*
 * A vscode API with an in-memory set of files. It records the preview panels
 * and file watchers the extension creates, and lets the test fire watcher
 * events.
 */
const vscodeStub = `
const stub = new Proxy(() => stub, {
  construct: () => stub,
  get: (_target, property) => (property === "then" ? undefined : stub),
});
class Uri {
  constructor(path) { this.fsPath = path; this.path = path; this.scheme = "file"; }
  static file(path) { return new Uri(path); }
  static joinPath(base, ...segments) {
    return new Uri(require("node:path").posix.join(base.path, ...segments));
  }
  toString() { return "file://" + this.path.split("/").map(encodeURIComponent).join("/"); }
}
const state = {
  diagnostics: new Map(),
  files: new Map(),
  panels: [],
  renameListeners: [],
  textDocuments: [],
  watchers: [],
};
const disposable = { dispose() {} };
const document = (uri, text) => ({
  fileName: uri.path,
  getText: () => text,
  languageId: "markdown",
  positionAt: (offset) => offset,
  uri,
});
const api = {
  Diagnostic: class {
    constructor(range, message, severity) { Object.assign(this, { message, range, severity }); }
  },
  Disposable: {
    from: (...items) => ({ dispose: () => items.forEach((item) => item.dispose()) }),
  },
  Range: class {
    constructor(start, end) { Object.assign(this, { end, start }); }
  },
  RelativePattern: class {
    constructor(base, pattern) { Object.assign(this, { base, pattern }); }
  },
  Uri,
  ViewColumn: { Active: -1, Beside: -2 },
  commands: {
    executeCommand: () => Promise.resolve(),
    registerCommand: (id, handler) => {
      state[id] = handler;
      return disposable;
    },
  },
  env: { language: "en" },
  languages: new Proxy({
    createDiagnosticCollection: () => ({
      delete: (uri) => state.diagnostics.delete(uri.path),
      dispose() {},
      set: (uri, items) => state.diagnostics.set(uri.path, items),
    }),
  }, { get: (target, property) => target[property] ?? stub }),
  l10n: {
    t: (message, ...args) =>
      message.replace(/\\{(\\d+)\\}/gu, (_match, index) => args[index]),
  },
  state,
  window: new Proxy({
    createWebviewPanel: () => {
      const panel = {
        disposed: false,
        dispose() { this.disposed = true; },
        onDidDispose: () => disposable,
        reveal() {},
        title: "",
        webview: {
          asWebviewUri: (uri) => uri,
          cspSource: "vscode-resource:",
          html: "",
          options: {},
        },
      };
      state.panels.push(panel);
      return panel;
    },
  }, { get: (target, property) => target[property] ?? stub }),
  workspace: new Proxy({
    getConfiguration: () => ({ get: (_key, fallback) => fallback }),
    createFileSystemWatcher: (pattern, ignoreCreate, ignoreChange, ignoreDelete) => {
      const watcher = {
        change: [],
        create: [],
        delete: [],
        disposed: false,
        dispose() { this.disposed = true; },
        ignoreDelete,
        onDidChange(listener) { this.change.push(listener); return disposable; },
        onDidCreate(listener) { this.create.push(listener); return disposable; },
        onDidDelete(listener) { this.delete.push(listener); return disposable; },
        pattern,
      };
      state.watchers.push(watcher);
      return watcher;
    },
    getWorkspaceFolder: () => undefined,
    onDidRenameFiles: (listener) => {
      state.renameListeners.push(listener);
      return disposable;
    },
    openTextDocument: async (uri) => {
      const text = state.files.get(uri.path);
      if (text === undefined) throw new Error("File not found");
      return document(uri, text);
    },
    get textDocuments() { return state.textDocuments; },
    workspaceFolders: [],
  }, { get: (target, property) => target[property] ?? stub }),
};
module.exports = new Proxy(api, {
  get: (target, property) => (property in target ? target[property] : stub),
});
api.document = document;
`;

/*
 * The bundle loads the linter and its spec config on first use, so the copy
 * has to stay on disk until the tests are done.
 */
function activate() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "design-md-"));
  after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const stubDir = path.join(dir, "node_modules/vscode");
  fs.mkdirSync(stubDir, { recursive: true });
  fs.writeFileSync(path.join(stubDir, "index.js"), vscodeStub);
  for (const file of ["extension.js", "spec-config.yaml"]) {
    fs.copyFileSync(path.join(outDir, file), path.join(dir, file));
  }
  require(path.join(dir, "extension.js")).activate({ subscriptions: [] });
  return require(stubDir);
}

const designMd = (name) =>
  `---\nname: ${name}\n---\n\n## Overview\n\nVersion ${name}.\n`;

const REFRESH_WAIT_MS = 300;
const wait = () =>
  new Promise((resolve) => {
    setTimeout(resolve, REFRESH_WAIT_MS);
  });

async function openPreview(vscode, filePath, text) {
  vscode.state.files.set(filePath, text);
  await vscode.state["designMd.openPreview"](vscode.Uri.file(filePath));
  return vscode.state.panels.at(-1);
}

/*
 * Fire a file event on the watchers it matches: the extension's watcher for
 * every file, and a preview's watcher for its own file.
 */
function changeOnDisk(vscode, [filePath, text], event = "change") {
  vscode.state.files.set(filePath, text);
  const matches = ({ pattern }) =>
    typeof pattern === "string" ||
    path.posix.join(pattern.base.path, pattern.pattern) === filePath;
  for (const watcher of vscode.state.watchers) {
    if (!watcher.disposed && matches(watcher)) {
      watcher[event].forEach((listener) => listener(vscode.Uri.file(filePath)));
    }
  }
}

module.exports = { activate, changeOnDisk, designMd, openPreview, wait };
