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

describe("typography font settings", () => {
  it("applies and lists fontFeature and fontVariation", () => {
    const html = render(
      [
        "---",
        "name: Test",
        "typography:",
        "  body:",
        "    fontFamily: Inter",
        '    fontFeature: \'"liga" 0, "tnum"\'',
        "    fontVariation: '\"wght\" 450'",
        "---",
        "",
      ].join("\n"),
    );
    assert.match(
      html,
      /\.type-0 \{[^}]*font-feature-settings: "liga" 0, "tnum";[^}]*font-variation-settings: "wght" 450;/u,
    );
    assert.match(
      html,
      /<th scope="row">fontFeature<\/th><td><code>&quot;liga&quot; 0, &quot;tnum&quot;<\/code>/u,
    );
    assert.match(html, /<th scope="row">fontVariation<\/th>/u);
  });

  it("leaves out settings that could break the stylesheet", () => {
    for (const value of ['"liga"; color: red', '"liga', "'tnum'}"]) {
      const html = render(
        [
          "---",
          "name: Test",
          "typography:",
          "  body:",
          "    fontFamily: Inter",
          `    fontFeature: ${JSON.stringify(value)}`,
          "---",
          "",
        ].join("\n"),
      );
      assert.doesNotMatch(html, /font-feature-settings/u, value);
    }
  });
});
