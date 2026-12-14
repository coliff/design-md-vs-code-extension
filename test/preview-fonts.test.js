"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const css = require("../src/preview.css");
const { analyze } = require("../src/analyze");
const { buildPreviewHtml } = require("../src/preview-html");

function render(text) {
  const { problems, report } = analyze(text);
  return buildPreviewHtml({
    cspSource: "vscode-resource:",
    css,
    nonce: "test-nonce",
    problems,
    report,
    text,
  });
}

describe("preview font families", () => {
  it("keeps font family names written in any script", () => {
    const html = render(`---
name: Test
typography:
  body:
    fontFamily: Söhne
  jp:
    fontFamily: "Hiragino Sans, 游ゴシック"
---
`);
    assert.match(html, /\.type-0 \{ font-family: Söhne, sans-serif;/u);
    assert.match(
      html,
      /\.type-1 \{ font-family: Hiragino Sans, 游ゴシック, sans-serif;/u,
    );
  });

  it("drops an unmatched quote from a font family", () => {
    const html = render(`---
name: Test
typography:
  body:
    fontFamily: Font'Name
  heading:
    fontFamily: "'Inter', serif"
---
`);
    assert.match(html, /\.type-0 \{ font-family: FontName, sans-serif;/u);
    assert.match(html, /\.type-1 \{ font-family: 'Inter', serif;/u);
  });
});
