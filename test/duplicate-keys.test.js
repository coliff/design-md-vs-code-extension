"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { analyze } = require("../src/analyze");
const { withoutDuplicateKeys } = require("../src/frontmatter-rules");
const template = require("../src/template.md");

function doc(...lines) {
  return [...lines, "", "## Colors", ""].join("\n");
}

describe("withoutDuplicateKeys", () => {
  it("returns the text unchanged when no key repeats", () => {
    assert.equal(withoutDuplicateKeys(template), template);
  });

  it("blanks repeated keys and keeps every offset", () => {
    const text = doc(
      "---",
      "name: Test",
      "colors:",
      '  primary: "#000000"',
      '  primary: "#ffffff"',
      "  empty:",
      "  empty:",
      "---",
    );
    const result = withoutDuplicateKeys(text);
    assert.equal(result.length, text.length);
    assert.equal(
      result,
      doc(
        "---",
        "name: Test",
        "colors:",
        '  primary: "#000000"',
        " ".repeat(20),
        "  empty:",
        " ".repeat(8),
        "---",
      ),
    );
  });

  it("blanks a repeated key's nested map", () => {
    const text = doc(
      "---",
      "name: Test",
      "components:",
      "  card:",
      "    padding: 8px",
      "  card:",
      "    padding: 16px",
      "---",
    );
    const result = withoutDuplicateKeys(text);
    assert.equal(result.split("\n").filter((line) => line.trim()).length, 7);
    assert.match(result, /padding: 8px/u);
    assert.doesNotMatch(result, /16px/u);
  });
});

describe("analyze with duplicate keys", () => {
  const text = doc(
    "---",
    "name: Test",
    "colors:",
    '  primary: "#000000"',
    '  primary: "#ffffff"',
    '  accent: "#ff0000"',
    "---",
  );

  it("still reads the other tokens", () => {
    const { report } = analyze(text);
    assert.equal(report.designSystem.name, "Test");
    assert.deepEqual(
      [...report.designSystem.colors.keys()],
      ["primary", "accent"],
    );
    assert.equal(report.designSystem.colors.get("primary").hex, "#000000");
  });

  it("reports only the located duplicate-key error", () => {
    const problems = analyze(text).problems.filter(
      (problem) => problem.severity === "error",
    );
    assert.deepEqual(
      problems.map((problem) => problem.rule),
      ["duplicate-key"],
    );
  });
});
