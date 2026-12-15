"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { parse } = require("yaml");
const { describe, it } = require("node:test");
const { analyze } = require("../src/analyze");
const {
  COMPONENT_PROPERTIES,
  TYPOGRAPHY_PROPERTIES,
  checkTokenGroups,
} = require("../src/token-groups");
const template = require("../src/template.md");

function doc(...lines) {
  return ["---", "name: Test", ...lines, "---", "", "## Colors", ""].join("\n");
}

function lineOf(text, offset) {
  return text.slice(0, offset).split("\n").length;
}

function groupProblems(text) {
  return analyze(text).problems.filter(
    (problem) => problem.rule === "invalid-group",
  );
}

describe("checkTokenGroups", () => {
  it("reports nothing for the starter template", () => {
    assert.deepEqual(checkTokenGroups(template).problems, []);
  });

  it("reports a typography property used as a token once, on its key", () => {
    const text = doc(
      "typography:",
      "  font-family: Open Sans, system-ui, sans-serif",
    );
    const { problems } = analyze(text);
    assert.equal(problems.length, 1);
    const [problem] = problems;
    assert.equal(problem.rule, "invalid-group");
    assert.equal(problem.severity, "error");
    assert.equal(text.slice(problem.start, problem.end), "font-family");
    assert.equal(lineOf(text, problem.start), 4);
    assert.equal(
      problem.message,
      "'font-family' is a typography property, not a token. Put it inside a named token, such as 'body', as 'fontFamily'.",
    );
  });

  it("suggests the property name for other spellings", () => {
    for (const key of ["fontFamily", "font_family", "FontFamily"]) {
      const [problem] = groupProblems(doc("typography:", `  ${key}: Inter`));
      assert.match(problem.message, /as 'fontFamily'\.$/u, key);
    }
  });

  it("reports a typography token with a single value or a list", () => {
    for (const value of ["16px", "[Inter, Arial]"]) {
      const text = doc("typography:", `  body: ${value}`);
      const { problems } = analyze(text);
      assert.equal(problems.length, 1, value);
      assert.equal(
        problems[0].message,
        "Typography token 'body' must be a group of properties, such as fontFamily and fontSize, not a single value or list.",
      );
    }
  });

  it("keeps linting the valid typography tokens beside an invalid one", () => {
    const text = doc(
      "typography:",
      "  font-family: Inter",
      "  body:",
      "    fontFamily: Inter",
    );
    const { report } = analyze(text);
    assert.deepEqual([...report.designSystem.typography.keys()], ["body"]);
  });

  it("keeps linting the other tokens of a flow map", () => {
    for (const components of [
      "{ button: '#fff', card: { padding: 8px } }",
      "{ card: { padding: 8px }, button: '#fff' }",
    ]) {
      const text = doc(`components: ${components}`);
      const { problems, report } = analyze(text);
      assert.deepEqual(
        problems.map((problem) => problem.rule),
        ["invalid-group"],
        components,
      );
      assert.deepEqual([...report.designSystem.components.keys()], ["card"]);
    }
  });

  it("reports a component with a single value", () => {
    const text = doc("components:", "  button: '#ffffff'");
    const { problems } = analyze(text);
    assert.equal(problems.length, 1);
    assert.equal(text.slice(problems[0].start, problems[0].end), "button");
    assert.equal(
      problems[0].message,
      "Component 'button' must be a group of properties, such as backgroundColor and textColor, not a single value or list.",
    );
  });

  it("suggests the property name for a component property used as a component", () => {
    const [problem] = groupProblems(
      doc("components:", "  background-color: '#ffffff'"),
    );
    assert.equal(
      problem.message,
      "'background-color' is a component property, not a component. Put it inside a named component, such as 'button', as 'backgroundColor'.",
    );
  });

  it("reports a token section with a single value", () => {
    for (const section of [
      "colors",
      "components",
      "rounded",
      "spacing",
      "typography",
    ]) {
      const text = doc(`${section}: '#ffffff'`);
      const { problems } = analyze(text);
      assert.equal(problems.length, 1, section);
      assert.equal(text.slice(problems[0].start, problems[0].end), section);
      assert.equal(
        problems[0].message,
        `'${section}' must be a group of tokens, not a single value or list.`,
      );
    }
  });

  it("warns once about a token or component with no properties yet", () => {
    const text = doc(
      "colors:",
      '  primary: "#1a73e8"',
      "typography:",
      "  body:",
      "  label:",
      "    fontFamily: Inter",
      "components:",
      "  card:",
      "  button:",
      '    backgroundColor: "{colors.primary}"',
    );
    const { problems, report } = analyze(text);
    const empty = problems.filter((problem) => problem.rule === "empty-group");
    assert.deepEqual(
      empty.map((problem) => [
        text.slice(problem.start, problem.end),
        problem.severity,
        problem.message,
      ]),
      [
        [
          "body",
          "warning",
          "Typography token 'body' has no properties yet. Add some, such as fontFamily and fontSize.",
        ],
        [
          "card",
          "warning",
          "Component 'card' has no properties yet. Add some, such as backgroundColor and textColor.",
        ],
      ],
    );
    // The other tokens are still read, instead of a model building error.
    assert.ok(
      !problems.some((problem) => /Unexpected error/u.test(problem.message)),
    );
    assert.deepEqual([...report.designSystem.typography.keys()], ["label"]);
    assert.deepEqual([...report.designSystem.components.keys()], ["button"]);
  });

  it("leaves an empty token section alone while it is being typed", () => {
    assert.deepEqual(
      checkTokenGroups(doc("typography:", "components:")).problems,
      [],
    );
  });

  it("reports invalid groups in a fenced YAML block on their key", () => {
    const text = [
      "---",
      "name: Test",
      "---",
      "",
      "## Typography",
      "",
      "```yaml",
      "typography:",
      "  font-family: Inter",
      "```",
      "",
    ].join("\n");
    const problems = groupProblems(text);
    assert.equal(problems.length, 1);
    assert.equal(lineOf(text, problems[0].start), 9);
    assert.equal(
      analyze(text).problems.filter((problem) =>
        /not a recognized/u.test(problem.message),
      ).length,
      0,
    );
  });
});

function specNames(key) {
  const config = parse(
    fs.readFileSync(
      path.join(
        __dirname,
        "../node_modules/@google/design.md/dist/linter/spec-config.yaml",
      ),
      "utf8",
    ),
  );
  return config[key].map(({ name }) => name);
}

describe("property names", () => {
  it("match the installed linter's spec config", () => {
    assert.deepEqual(TYPOGRAPHY_PROPERTIES, specNames("typography_properties"));
    assert.deepEqual(COMPONENT_PROPERTIES, specNames("component_sub_tokens"));
  });
});
