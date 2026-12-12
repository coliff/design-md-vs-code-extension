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
    assert.deepEqual(checkUnitlessNumbers(template).problems, []);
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

  it("warns on a font size, letter spacing or rounded level with no unit", () => {
    const text = doc(
      "typography:",
      "  body:",
      "    fontSize: 16",
      "    letterSpacing: 0",
      "rounded:",
      "  none: 0",
      "  full: 9999px",
    );
    const problems = unitlessProblems(text);
    assert.deepEqual(
      problems.map((problem) => text.slice(problem.start, problem.end)),
      ["16", "0", "0"],
    );
    assert.deepEqual(
      problems.map((problem) => problem.severity),
      ["warning", "warning", "warning"],
    );
    assert.equal(
      problems[0].message,
      "'16' has no unit, so it is ignored. Add px, rem or em, such as '16px'.",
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
