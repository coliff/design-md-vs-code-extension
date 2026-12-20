"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const {
  activate,
  changeOnDisk,
  designMd,
  openPreview,
  wait,
} = require("./load-extension");

// The watchers each preview creates for its own file.
const previewWatchers = (vscode) =>
  vscode.state.watchers.filter(({ pattern }) => typeof pattern !== "string");

describe("DESIGN.md preview after changes on disk", () => {
  it("watches the previewed file", async () => {
    const vscode = activate();
    await openPreview(vscode, "/ws/docs/DESIGN.md", designMd("One"));
    const [watcher] = previewWatchers(vscode);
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
    const [first, second] = previewWatchers(vscode);
    assert.equal(first.disposed, true);
    assert.equal(second.pattern.base.path, "/ws/docs");
    changeOnDisk(vscode, ["/ws/docs/DESIGN.md", designMd("Two")]);
    await wait();
    assert.match(panel.webview.html, /Version Two/u);
  });
});
