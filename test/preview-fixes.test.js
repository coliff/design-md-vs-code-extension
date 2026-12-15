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

  it("keeps oklch(), oklab(), lab(), lch() and hwb() colors", () => {
    assert.deepEqual(
      swatched(
        "Brand oklch(0.5 0.2 240), oklab(0.6 -0.1 0.1), lab(50% 40 59.5), lch(52% 72 50deg) and hwb(194 0% 0%), not collab(1).",
      ),
      [
        "oklch(0.5 0.2 240)",
        "oklab(0.6 -0.1 0.1)",
        "lab(50% 40 59.5)",
        "lch(52% 72 50deg)",
        "hwb(194 0% 0%)",
      ],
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

describe("unitless spacing and translucent swatches", () => {
  const text = [
    "---",
    "name: Test",
    "colors:",
    '  glass: "#ffffff1a"',
    '  solid: "#1a73e8"',
    "spacing:",
    "  columns: 12",
    "  gutter: 16px",
    "---",
    "",
    "## Overview",
    "",
  ].join("\n");

  function html() {
    const { problems, report } = analyze(text);
    return buildPreviewHtml({
      cspSource: "vscode-resource:",
      css: "",
      nonce: "n",
      problems,
      report,
      text,
    });
  }

  it("doesn't report a spacing section of unitless numbers as missing", () => {
    const onlyUnitless = [
      "---",
      "name: Test",
      "colors:",
      '  primary: "#1a73e8"',
      "spacing:",
      "  columns: 12",
      "---",
      "",
      "## Overview",
      "",
    ].join("\n");
    const messages = analyze(onlyUnitless).problems.map(
      (problem) => problem.message,
    );
    assert.ok(!messages.some((message) => message.includes("'spacing'")));
  });

  it("lists unitless spacing in the preview, in the order written", () => {
    const output = html();
    assert.match(output, /<strong>columns<\/strong><code>12<\/code>/u);
    assert.ok(output.indexOf(">columns<") < output.indexOf(">gutter<"));
    assert.match(output, /<h2>Spacing <span class="count">2<\/span>/u);
  });

  it("shows a translucent color over a checkerboard with readable text", () => {
    const output = html();
    assert.match(
      output,
      /\.color-0 \{ background: linear-gradient\(#ffffff1a, #ffffff1a\), repeating-conic-gradient\([^;]+; color: #000; \}/u,
    );
    assert.match(output, /\.color-1 \{ background: #1a73e8; color: #000; \}/u);
  });
});

describe("preview component sizes and token order", () => {
  it("sizes a component from its size unless height or width is set", () => {
    const html = render(
      [
        "---",
        "name: Test",
        "components:",
        "  avatar:",
        "    size: 40px",
        "  chip:",
        "    size: 32px",
        "    width: 96px",
        "---",
        "",
      ].join("\n"),
    );
    assert.match(
      html,
      /\.component-0 \{ min-height: 40px; min-width: 40px; \}/u,
    );
    assert.match(
      html,
      /\.component-1 \{ min-height: 32px; min-width: 96px; \}/u,
    );
  });

  it("keeps tokens that reference another token in their written place", () => {
    const html = render(
      [
        "---",
        "name: Test",
        "colors:",
        '  link: "{colors.primary}"',
        '  primary: "#1a73e8"',
        "rounded:",
        '  button: "{rounded.md}"',
        "  md: 8px",
        "---",
        "",
      ].join("\n"),
    );
    const names = [...html.matchAll(/<strong>(?<name>[^<]+)<\/strong>/gu)].map(
      (match) => match.groups.name,
    );
    assert.deepEqual(names, ["link", "primary", "button", "md"]);
  });
});
