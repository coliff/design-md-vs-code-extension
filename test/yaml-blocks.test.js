"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { analyze } = require("../src/analyze");
const { findColorValues, isInTokens, locatePath } = require("../src/locate");

const text = [
  "# Brand",
  "",
  "## Colors",
  "",
  "```yaml",
  "name: Brand",
  "colors:",
  '  primary: "#ff0000"',
  '  bad: "nope"',
  "components:",
  "  button:",
  '    backgroundColor: "{colors.missing}"',
  "```",
  "",
  "```js",
  'const color = "#00ff00";',
  "```",
  "",
].join("\n");

describe("tokens in fenced YAML blocks", () => {
  it("locates findings on their token instead of the first line", () => {
    const { problems } = analyze(text);
    const located = (pattern) =>
      problems.find((problem) => pattern.test(problem.message));
    const invalid = located(/'nope' is not a valid color/u);
    assert.equal(text.slice(invalid.start, invalid.end), "bad");
    const broken = located(/does not resolve/u);
    assert.equal(text.slice(broken.start, broken.end), "{colors.missing}");
  });

  it("finds token paths", () => {
    const location = locatePath(text, "colors.primary");
    assert.equal(text.slice(location.keyStart, location.keyEnd), "primary");
  });

  it("lists hex colors in YAML blocks only", () => {
    const colors = findColorValues(text);
    assert.deepEqual(
      colors.map(({ hex }) => hex),
      ["#ff0000"],
    );
    const [{ start, end }] = colors;
    assert.equal(text.slice(start, end), "#ff0000");
  });

  it("treats YAML block bodies as token sources", () => {
    assert.equal(isInTokens(text, text.indexOf("{colors.missing}")), true);
    assert.equal(isInTokens(text, text.indexOf("```yaml")), false);
    assert.equal(isInTokens(text, text.indexOf("#00ff00")), false);
    assert.equal(isInTokens(text, text.indexOf("## Colors")), false);
  });

  it("works alongside front matter and with CRLF line endings", () => {
    const crlf = ["---", "name: Brand", "---", "", text].join("\r\n");
    const both = crlf.replaceAll(/\r?\n/gu, "\r\n");
    const location = locatePath(both, "components.button.backgroundColor");
    assert.equal(
      both.slice(location.keyStart, location.keyEnd),
      "backgroundColor",
    );
    assert.deepEqual(
      findColorValues(both).map(({ start, end }) => both.slice(start, end)),
      ["#ff0000"],
    );
  });

  it("handles an unclosed YAML block", () => {
    const open = "## Colors\n\n```yaml\ncolors:\n  primary: '#123456'\n";
    assert.deepEqual(
      findColorValues(open).map(({ start, end }) => open.slice(start, end)),
      ["#123456"],
    );
  });

  it("shows YAML syntax errors where they are", () => {
    const broken = [
      "---",
      "name: Brand",
      "---",
      "",
      "```yaml",
      "colors:",
      "  primary: [",
      "```",
      "",
    ].join("\n");
    const [problem] = analyze(broken).problems.filter((item) =>
      / at line \d+, column \d+/u.test(item.message),
    );
    assert.equal(broken.slice(problem.start, problem.end), "primary: [");
  });

  it("shows front matter syntax errors where they are", () => {
    const broken = [
      "---",
      "name: Brand",
      "colors:",
      "\tprimary: '#000000'",
      "---",
      "",
    ].join("\n");
    const [problem] = analyze(broken).problems.filter((item) =>
      /^Tabs are not allowed/u.test(item.message),
    );
    assert.equal(problem.start, broken.indexOf("\t"));
  });
});
