"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it } = require("node:test");

const outDir = path.join(__dirname, "../out");

/*
 * A vscode API with an in-memory set of files. It records the preview panels
 * the extension creates, and lets the test fire the file rename event.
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
const state = { files: new Map(), panels: [], renameListeners: [] };
const disposable = { dispose() {} };
const api = {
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
    onDidRenameFiles: (listener) => {
      state.renameListeners.push(listener);
      return disposable;
    },
    openTextDocument: async (uri) => {
      const text = state.files.get(uri.path);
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

async function openPreview(vscode, filePath, text) {
  vscode.state.files.set(filePath, text);
  await vscode.state["designMd.openPreview"](vscode.Uri.file(filePath));
  return vscode.state.panels.at(-1);
}

async function rename(vscode, from, to) {
  for (const [filePath, text] of [...vscode.state.files]) {
    if (filePath === from || filePath.startsWith(`${from}/`)) {
      vscode.state.files.delete(filePath);
      vscode.state.files.set(to + filePath.slice(from.length), text);
    }
  }
  const files = [
    { newUri: vscode.Uri.file(to), oldUri: vscode.Uri.file(from) },
  ];
  await Promise.all(
    vscode.state.renameListeners.map((listener) => listener({ files })),
  );
}

describe("DESIGN.md preview after a rename", () => {
  it("follows a renamed file and updates its title", async () => {
    const vscode = activate();
    const panel = await openPreview(vscode, "/ws/DESIGN.md", designMd("One"));
    assert.equal(panel.title, "Preview DESIGN.md");

    await rename(vscode, "/ws/DESIGN.md", "/ws/old/DESIGN-v1.md");
    assert.equal(panel.title, "Preview DESIGN-v1.md");
    assert.match(
      panel.webview.html,
      /data-uri="file:\/\/\/ws\/old\/DESIGN-v1\.md"/u,
    );
    assert.deepEqual(
      panel.webview.options.localResourceRoots.map((uri) => uri.path),
      ["/ws/old"],
    );
  });

  it("follows a file whose folder is renamed", async () => {
    const vscode = activate();
    const panel = await openPreview(
      vscode,
      "/ws/docs/DESIGN.md",
      designMd("One"),
    );

    await rename(vscode, "/ws/docs", "/ws/design docs");
    assert.match(
      panel.webview.html,
      /data-uri="file:\/\/\/ws\/design%20docs\/DESIGN\.md"/u,
    );
  });

  it("reuses the moved preview when the file is opened again", async () => {
    const vscode = activate();
    const panel = await openPreview(vscode, "/ws/DESIGN.md", designMd("One"));
    await rename(vscode, "/ws/DESIGN.md", "/ws/docs/DESIGN.md");

    vscode.state.files.set("/ws/docs/DESIGN.md", designMd("Two"));
    await vscode.state["designMd.openPreview"](
      vscode.Uri.file("/ws/docs/DESIGN.md"),
    );
    assert.equal(vscode.state.panels.length, 1);
    assert.match(panel.webview.html, /Version Two/u);
  });

  it("leaves previews of other files alone", async () => {
    const vscode = activate();
    const panel = await openPreview(vscode, "/ws/a/DESIGN.md", designMd("One"));
    const { html } = panel.webview;

    await rename(vscode, "/ws/ab", "/ws/c");
    assert.equal(panel.title, "Preview DESIGN.md");
    assert.equal(panel.webview.html, html);
  });
});
