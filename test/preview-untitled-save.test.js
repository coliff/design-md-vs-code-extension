"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it } = require("node:test");

const outDir = path.join(__dirname, "../out");

/*
 * A vscode API with an in-memory set of documents. It records the preview
 * panels the extension creates, and lets the test fire document open and
 * close events the way VS Code does when an untitled file is saved.
 */
const vscodeStub = `
const stub = new Proxy(() => stub, {
  construct: () => stub,
  get: (_target, property) => (property === "then" ? undefined : stub),
});
class Uri {
  constructor(path, scheme = "file") { this.path = path; this.scheme = scheme; }
  static file(path) { return new Uri(path); }
  static untitled(path) { return new Uri(path, "untitled"); }
  static joinPath(base, ...segments) {
    return new Uri(require("node:path").posix.join(base.path, ...segments));
  }
  toString() {
    return this.scheme === "untitled"
      ? "untitled:" + this.path
      : "file://" + this.path.split("/").map(encodeURIComponent).join("/");
  }
}
const state = { closeListeners: [], files: new Map(), openListeners: [], panels: [] };
const disposable = { dispose() {} };
const api = {
  Diagnostic: class {},
  DiagnosticSeverity: {},
  Range: class {},
  RelativePattern: class {},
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
    getWorkspaceFolder: () => undefined,
    onDidCloseTextDocument: (listener) => {
      state.closeListeners.push(listener);
      return disposable;
    },
    onDidOpenTextDocument: (listener) => {
      state.openListeners.push(listener);
      return disposable;
    },
    openTextDocument: async (uri) => {
      const text = state.files.get(uri.toString());
      if (text === undefined) throw new Error("File not found");
      return { fileName: uri.path, getText: () => text, languageId: "markdown", uri };
    },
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

function documentFor(uri, text) {
  return {
    fileName: uri.path,
    getText: () => text,
    languageId: "markdown",
    positionAt: () => ({}),
    uri,
  };
}

async function previewUntitled(vscode, text) {
  const uri = vscode.Uri.untitled("DESIGN.md");
  vscode.state.files.set(uri.toString(), text);
  await vscode.state["designMd.openPreview"](uri);
  return {
    panel: vscode.state.panels.at(-1),
    untitled: documentFor(uri, text),
  };
}

function fire(listeners, document) {
  listeners.forEach((listener) => listener(document));
}

describe("DESIGN.md preview of an untitled file", () => {
  it("follows the file it is saved as", async () => {
    const vscode = activate();
    const { panel, untitled } = await previewUntitled(vscode, designMd("One"));

    const saved = documentFor(
      vscode.Uri.file("/ws/docs/DESIGN.md"),
      designMd("One"),
    );
    fire(vscode.state.openListeners, saved);
    fire(vscode.state.closeListeners, untitled);
    assert.match(
      panel.webview.html,
      /data-uri="file:\/\/\/ws\/docs\/DESIGN\.md"/u,
    );
    assert.deepEqual(
      panel.webview.options.localResourceRoots.map((uri) => uri.path),
      ["/ws/docs"],
    );

    vscode.state.files.set(saved.uri.toString(), designMd("Two"));
    await vscode.state["designMd.openPreview"](saved.uri);
    assert.equal(vscode.state.panels.length, 1);
    assert.match(panel.webview.html, /Version Two/u);
  });

  it("follows a save under another name", async () => {
    const vscode = activate();
    const { panel, untitled } = await previewUntitled(vscode, designMd("One"));
    fire(
      vscode.state.openListeners,
      documentFor(vscode.Uri.file("/ws/brand.md"), designMd("One")),
    );
    fire(vscode.state.closeListeners, untitled);
    assert.equal(panel.title, "Preview brand.md");
  });

  it("follows the saved file when the untitled one closes first", async () => {
    const vscode = activate();
    const { panel, untitled } = await previewUntitled(vscode, designMd("One"));

    fire(vscode.state.closeListeners, untitled);
    // Saving added a final newline.
    const saved = documentFor(
      vscode.Uri.file("/ws/DESIGN.md"),
      `${designMd("One")}\n`,
    );
    fire(vscode.state.openListeners, saved);
    assert.match(panel.webview.html, /data-uri="file:\/\/\/ws\/DESIGN\.md"/u);
  });

  it("ignores other files when an untitled file is discarded", async () => {
    const vscode = activate();
    const { panel, untitled } = await previewUntitled(vscode, designMd("One"));
    const { html } = panel.webview;

    fire(vscode.state.closeListeners, untitled);
    fire(
      vscode.state.openListeners,
      documentFor(vscode.Uri.file("/ws/README.md"), "# Readme\n"),
    );
    assert.equal(panel.title, "Preview DESIGN.md");
    assert.equal(panel.webview.html, html);
  });
});
