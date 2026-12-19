"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const css = require("../src/preview.css");
const template = require("../src/template.md");
const { analyze } = require("../src/analyze");
const { describeValue } = require("../src/format");
const { buildPreviewHtml } = require("../src/preview-html");
const { checkUnitlessNumbers } = require("../src/unitless-numbers");

function doc(...lines) {
  return ["---", "name: Test", ...lines, "---", "", "## Overview", ""].join(
    "\n",
  );
}

function unitlessProblems(text) {
  return analyze(text).problems.filter(
    (problem) => problem.rule === "unitless-dimension",
  );
}

describe("unitless numbers", () => {
  it("reports nothing for the starter template", () => {
    assert.deepEqual(checkUnitlessNumbers(template), []);
  });

  it("keeps a unitless line height in the typography token", () => {
    const text = doc(
      "typography:",
      "  body:",
      "    fontFamily: Inter",
      "    fontSize: 16px",
      "    lineHeight: 1.5",
    );
    const { problems, report } = analyze(text);
    const body = report.designSystem.typography.get("body");
    assert.deepEqual(body.lineHeight, {
      type: "dimension",
      unit: "",
      value: 1.5,
    });
    assert.equal(
      describeValue(report.designSystem.symbolTable.get("typography.body")),
      "Inter 16px / 1.5",
    );
    assert.deepEqual(
      problems.filter((problem) => problem.rule === "unitless-dimension"),
      [],
    );
    const html = buildPreviewHtml({
      cspSource: "vscode-resource:",
      css,
      nonce: "n",
      problems,
      report,
      text,
    });
    assert.match(html, /line-height: 1\.5;/u);
  });

  it("keeps a unitless line height in a fenced YAML block", () => {
    const text = [
      "---",
      "name: Test",
      "---",
      "",
      "## Typography",
      "",
      "```yaml",
      "typography:",
      "  body:",
      "    fontSize: 16px",
      "    lineHeight: 1.6",
      "```",
      "",
    ].join("\n");
    const body = analyze(text).report.designSystem.typography.get("body");
    assert.equal(body.lineHeight?.value, 1.6);
  });

  it("warns on a rounded level with no unit, also in a group", () => {
    const text = doc(
      "rounded:",
      "  none: 0",
      "  full: 9999px",
      "  sm:",
      "    tight: 2",
    );
    const problems = unitlessProblems(text);
    assert.deepEqual(
      problems.map((problem) => text.slice(problem.start, problem.end)),
      ["0", "2"],
    );
    assert.deepEqual(
      problems.map((problem) => problem.severity),
      ["warning", "warning"],
    );
    assert.equal(
      problems[0].message,
      "'0' has no unit, so it is ignored. Add px, rem or em, such as '0px'.",
    );
  });

  it("leaves a font size or letter spacing with no unit to the linter", () => {
    const text = doc(
      "typography:",
      "  body:",
      "    fontSize: 16",
      "    letterSpacing: 0",
    );
    const { problems } = analyze(text);
    assert.deepEqual(unitlessProblems(text), []);
    const invalid = problems.filter((problem) =>
      problem.message.includes("is not a valid dimension"),
    );
    assert.deepEqual(
      invalid.map((problem) => text.slice(problem.start, problem.end)),
      ["fontSize", "letterSpacing"],
    );
  });

  it("warns on a component dimension with no unit", () => {
    const text = doc(
      "colors:",
      '  primary: "#1a73e8"',
      "components:",
      "  button:",
      '    backgroundColor: "{colors.primary}"',
      "    padding: 16",
      "    rounded: 4px",
      "    size: 40",
      "    height: 40",
      "    width: 120",
    );
    assert.deepEqual(
      unitlessProblems(text).map((problem) =>
        text.slice(problem.start, problem.end),
      ),
      ["16", "40", "40", "120"],
    );
  });

  it("leaves quoted values, dimensions and spacing numbers alone", () => {
    const text = doc(
      "typography:",
      "  body:",
      "    fontSize: 16px",
      "    fontWeight: 400",
      '    lineHeight: "1.5"',
      "rounded:",
      "  sm: 4px",
      "spacing:",
      "  columns: 12",
    );
    assert.deepEqual(unitlessProblems(text), []);
  });
});
