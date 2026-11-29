"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { describe, it } = require("node:test");
const css = require("../src/preview.css");
const { analyze, fixSectionOrderText } = require("../src/analyze");
const { buildPreviewHtml } = require("../src/preview-html");

function render(text, options = {}) {
  const { problems, report } = analyze(text);
  return buildPreviewHtml({
    cspSource: "vscode-resource:",
    css,
    nonce: "test-nonce",
    problems,
    report,
    text,
    ...options,
  });
}

const contrastRules = (text) =>
  analyze(text).problems.filter((problem) => problem.rule === "contrast-ratio");

function component(background) {
  return [
    "---",
    "name: Test",
    "components:",
    "  card:",
    `    backgroundColor: "${background}"`,
    '    textColor: "#ffffff"',
    "---",
    "",
  ].join("\n");
}

describe("contrast on translucent colors", () => {
  it("skips contrast warnings for translucent backgrounds", () => {
    assert.deepEqual(contrastRules(component("#ffffff1a")), []);
    assert.deepEqual(contrastRules(component("#fff8")), []);
  });

  it("still warns for opaque backgrounds, including a full alpha", () => {
    assert.equal(contrastRules(component("#ffff00")).length, 1);
    assert.equal(contrastRules(component("#ffff00ff")).length, 1);
  });

  it("has no contrast warnings in the atmospheric-glass example", () => {
    const text = fs.readFileSync(
      path.join(__dirname, "../examples/atmospheric-glass/DESIGN.md"),
      "utf8",
    );
    assert.deepEqual(contrastRules(text), []);
  });

  it("measures badges as the color looks over white and black", () => {
    const html = render(
      '---\nname: Test\ncolors:\n  shadow: "#00000080"\n---\n',
      { contrastBadges: true },
    );
    // Half-black over white is mid gray; over black it is black.
    assert.match(html, /on white 4\.00 AA Large/u);
    assert.match(html, /on black 1\.00 Fail/u);
  });
});

describe("prose tables", () => {
  it("aligns columns with classes, not inline styles", () => {
    const html = render(
      "---\nname: Test\n---\n\n| Left | Center | Right |\n|:--|:-:|--:|\n| a | b | c |\n",
    );
    assert.doesNotMatch(html, /style="text-align/u);
    assert.match(html, /<th class="align-center">Center<\/th>/u);
    assert.match(html, /<td class="align-right">c<\/td>/u);
    assert.match(css, /\.prose \.align-right \{\s*text-align: right;/u);
  });
});

describe("prose color swatches", () => {
  const swatched = (prose) =>
    [
      ...render(`---\nname: Test\n---\n\n${prose}\n`).matchAll(
        /inline-swatch[^>]*><\/span>(?<color>[^<]+)/gu,
      ),
    ].map((match) => match.groups.color);

  it("skips numbers and words that look like short hex codes", () => {
    assert.deepEqual(
      swatched("See issue #123 and the #2024 refresh, in #cafe tones."),
      [],
    );
  });

  it("keeps real colors", () => {
    assert.deepEqual(
      swatched("Use #000, #FFF, #f00, #0f0a and #1a73e8 or #123456."),
      ["#000", "#FFF", "#f00", "#0f0a", "#1a73e8", "#123456"],
    );
  });
});

describe("fixSectionOrderText without a final newline", () => {
  it("keeps a blank line between the moved sections", () => {
    const text =
      "---\nname: X\n---\n\n## Colors\n\nc\n\n## Overview\n\nLast line";
    assert.equal(
      fixSectionOrderText(text),
      "---\nname: X\n---\n\n## Overview\n\nLast line\n\n## Colors\n\nc\n",
    );
  });

  it("leaves sorted files without a final newline alone", () => {
    assert.equal(
      fixSectionOrderText("---\nname: X\n---\n\n## Overview\n\nLast line"),
      null,
    );
  });
});
