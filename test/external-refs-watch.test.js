"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, describe, it } = require("node:test");
const {
  activate,
  changeOnDisk,
  designMd,
  openPreview,
  wait,
} = require("./load-extension");

describe("files that external references point to", () => {
  const referencing =
    "---\nname: Test\n---\n\n## Components\n\nSee `@components/card.html`.\n";
  const missingCard = /`@components\/card\.html` does not exist/u;

  // Preview a DESIGN.md in a real folder, then create the file it points to.
  async function previewThenCreate(vscode, text, setUp = () => undefined) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "design-md-watch-"));
    after(() => fs.rmSync(dir, { force: true, recursive: true }));
    const design = path.join(dir, "DESIGN.md");
    const panel = await openPreview(vscode, design, text);
    const before = panel.webview.html;
    setUp(design);
    fs.mkdirSync(path.join(dir, "components"));
    fs.writeFileSync(path.join(dir, "components/card.html"), "<div></div>\n");
    changeOnDisk(
      vscode,
      [path.join(dir, "components/card.html"), ""],
      "create",
    );
    await wait();
    return { before, design, panel };
  }

  it("re-renders the preview of a closed file", async () => {
    const { before, panel } = await previewThenCreate(activate(), referencing);
    assert.match(before, missingCard);
    assert.doesNotMatch(panel.webview.html, missingCard);
  });

  it("updates the problems and preview of an open file", async () => {
    const vscode = activate();
    const { design, panel } = await previewThenCreate(
      vscode,
      referencing,
      (file) => {
        vscode.state.textDocuments.push(
          vscode.document(vscode.Uri.file(file), referencing),
        );
        vscode.state.diagnostics.set(file, [{ message: "card.html" }]);
      },
    );
    await wait();
    assert.doesNotMatch(panel.webview.html, missingCard);
    const messages = vscode.state.diagnostics
      .get(design)
      .map(({ message }) => message);
    assert.equal(
      messages.some((message) => missingCard.test(message)),
      false,
    );
  });

  it("leaves files without references alone", async () => {
    const vscode = activate();
    const { before, panel } = await previewThenCreate(vscode, designMd("One"));
    assert.equal(panel.webview.html, before);
  });
});
