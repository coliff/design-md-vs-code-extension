"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { parse } = require("yaml");
const { describe, it } = require("node:test");
const css = require("../src/preview.css");
const { analyze } = require("../src/analyze");
const { describeValue } = require("../src/format");
const { buildPreviewHtml } = require("../src/preview-html");
const { MOTION_PROPERTIES } = require("../src/token-groups");

function doc(...lines) {
  return [
    "---",
    "name: Test",
    "colors:",
    '  primary: "#1a73e8"',
    ...lines,
    "---",
    "",
    "## Overview",
    "",
  ].join("\n");
}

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

describe("motion tokens", () => {
  it("match the motion properties in the installed linter's spec config", () => {
    const config = parse(
      fs.readFileSync(
        path.join(
          __dirname,
          "../node_modules/@google/design.md/dist/linter/spec-config.yaml",
        ),
        "utf8",
      ),
    );
    assert.deepEqual(
      MOTION_PROPERTIES,
      config.motion_properties.map(({ name }) => name),
    );
  });

  it("describes a motion token's timing, with its delay when it has one", () => {
    assert.equal(
      describeValue({
        delay: "0ms",
        duration: "100ms",
        timingFunction: "ease-out",
        type: "motion",
      }),
      "100ms ease-out",
    );
    assert.equal(
      describeValue({ delay: "50ms", duration: "250ms", type: "motion" }),
      "250ms delay 50ms",
    );
  });

  it("shows motion tokens in the preview with their timing", () => {
    const html = render(
      doc(
        "motion:",
        "  surface-enter:",
        "    duration: 250ms",
        "    delay: 0ms",
        '    timingFunction: "cubic-bezier(0.2, 0, 0, 1)"',
      ),
    );
    assert.match(html, /<h2>Motion <span class="count">1<\/span><\/h2>/u);
    assert.match(html, /<strong>surface-enter<\/strong>/u);
    assert.match(
      html,
      /\.motion-0 \{ transition-duration: 250ms; transition-delay: 0ms; transition-timing-function: cubic-bezier\(0\.2, 0, 0, 1\); \}/u,
    );
  });

  it("keeps an easing that isn't a plain CSS function out of the styles", () => {
    const html = render(
      doc(
        "motion:",
        "  odd:",
        "    duration: 100ms",
        '    timingFunction: "ease; } body { display: none"',
      ),
    );
    assert.match(html, /\.motion-0 \{ transition-duration: 100ms; \}/u);
    const [styles] = html.split("</style>");
    assert.doesNotMatch(styles, /display: none/u);
  });

  it("reports a motion property or value written directly under motion once, on its key", () => {
    const text = doc("motion:", "  duration: 100ms", "  fast: 100ms");
    const problems = analyze(text).problems.filter(
      (problem) => problem.rule === "invalid-group",
    );
    assert.deepEqual(
      problems.map((problem) => [
        text.slice(problem.start, problem.end),
        problem.message,
      ]),
      [
        [
          "duration",
          "'duration' is a motion property, not a token. Put it inside a named token, such as 'state-change', as 'duration'.",
        ],
        [
          "fast",
          "Motion token 'fast' must be a group of properties, such as duration and timingFunction, not a single value or list.",
        ],
      ],
    );
  });

  it("warns about a motion token with no properties yet", () => {
    const text = doc("motion:", "  fast:");
    const [problem] = analyze(text).problems.filter(
      (item) => item.rule === "empty-group",
    );
    assert.equal(text.slice(problem.start, problem.end), "fast");
    assert.equal(problem.severity, "warning");
  });
});

describe("grouped tokens", () => {
  it("resolves references to grouped tokens and shows them by their path", () => {
    const text = doc(
      "  brand:",
      '    secondary: "#6633cc"',
      "components:",
      "  button:",
      '    backgroundColor: "{colors.brand.secondary}"',
    );
    const { problems, report } = analyze(text);
    assert.equal(
      problems.some((problem) => problem.rule === "broken-ref"),
      false,
    );
    assert.equal(
      report.designSystem.symbolTable.get("colors.brand.secondary").hex,
      "#6633cc",
    );
    assert.match(render(text), /<strong>brand\.secondary<\/strong>/u);
  });
});
