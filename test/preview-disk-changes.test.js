"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it } = require("node:test");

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
  constructor(path) { this.path = path; this.scheme = "file"; }
  static file(path) { return new Uri(path); }
  static joinPath(base, ...segments) {
    return new Uri(require("node:path").posix.join(base.path, ...segments));
  }
  toString() { return "file://" + this.path.split("/").map(encodeURIComponent).join("/"); }
}
const state = {
  files: new Map(),
  panels: [],
  renameListeners: [],
  textDocuments: [],
  watchers: [],
};
const disposable = { dispose() {} };
const api = {
  Disposable: {
    from: (...items) => ({ dispose: () => items.forEach((item) => item.dispose()) }),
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
        disposed: false,
        dispose() { this.disposed = true; },
        ignoreDelete,
        onDidChange(listener) { this.change.push(listener); return disposable; },
        onDidCreate(listener) { this.create.push(listener); return disposable; },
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
      return { fileName: uri.path, getText: () => text, languageId: "markdown", uri };
    },
    get textDocuments() { return state.textDocuments; },
    workspaceFolders: [],
  }, { get: (target, property) => target[property] ?? stub }),
};
module.exports = new Proxy(api, {
  get: (target, property) => (property in target ? target[property] : stub),
});
`;

function activate() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "design-md-"));
  try {
    const stubDir = path.join(dir, "node_modules/vscode");
    fs.mkdirSync(stubDir, { recursive: true });
    fs.writeFileSync(path.join(stubDir, "index.js"), vscodeStub);
    fs.copyFileSync(
      path.join(outDir, "extension.js"),
      path.join(dir, "extension.js"),
    );
    require(path.join(dir, "extension.js")).activate({ subscriptions: [] });
    return require(stubDir);
  } finally {
    fs.rmSync(dir, { force: true, recursive: true });
  }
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

function changeOnDisk(vscode, [filePath, text], event = "change") {
  vscode.state.files.set(filePath, text);
  for (const watcher of vscode.state.watchers) {
    if (!watcher.disposed) {
      watcher[event].forEach((listener) => listener(vscode.Uri.file(filePath)));
    }
  }
}

describe("DESIGN.md preview after changes on disk", () => {
  it("watches the previewed file", async () => {
    const vscode = activate();
    await openPreview(vscode, "/ws/docs/DESIGN.md", designMd("One"));
    const [watcher] = vscode.state.watchers;
    assert.equal(watcher.pattern.base.path, "/ws/docs");
    assert.equal(watcher.pattern.pattern, "DESIGN.md");
    assert.equal(watcher.ignoreDelete, true);
  });

  it("re-renders when the closed file changes on disk", async () => {
    const vscode = activate();
    const panel = await openPreview(vscode, "/ws/DESIGN.md", designMd("One"));
    changeOnDisk(vscode, ["/ws/DESIGN.md", designMd("Two")]);
    await wait();
    assert.match(panel.webview.html, /Version Two/u);
  });

  it("re-renders when the file is created again", async () => {
    const vscode = activate();
    const panel = await openPreview(vscode, "/ws/DESIGN.md", designMd("One"));
    changeOnDisk(vscode, ["/ws/DESIGN.md", designMd("Two")], "create");
    await wait();
    assert.match(panel.webview.html, /Version Two/u);
  });

  it("leaves open documents to their own change events", async () => {
    const vscode = activate();
    const panel = await openPreview(vscode, "/ws/DESIGN.md", designMd("One"));
    vscode.state.textDocuments.push({ uri: vscode.Uri.file("/ws/DESIGN.md") });
    changeOnDisk(vscode, ["/ws/DESIGN.md", designMd("Two")]);
    await wait();
    assert.match(panel.webview.html, /Version One/u);
  });

  it("watches the new path after a rename", async () => {
    const vscode = activate();
    const panel = await openPreview(vscode, "/ws/DESIGN.md", designMd("One"));
    vscode.state.files.delete("/ws/DESIGN.md");
    vscode.state.files.set("/ws/docs/DESIGN.md", designMd("One"));
    await Promise.all(
      vscode.state.renameListeners.map((listener) =>
        listener({
          files: [
            {
              newUri: vscode.Uri.file("/ws/docs/DESIGN.md"),
              oldUri: vscode.Uri.file("/ws/DESIGN.md"),
            },
          ],
        }),
      ),
    );
    const [first, second] = vscode.state.watchers;
    assert.equal(first.disposed, true);
    assert.equal(second.pattern.base.path, "/ws/docs");
    changeOnDisk(vscode, ["/ws/docs/DESIGN.md", designMd("Two")]);
    await wait();
    assert.match(panel.webview.html, /Version Two/u);
  });
});
