"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { loadProviders } = require("./load-providers");

const { completionProviders, hoverProvider } = loadProviders();

// Token reference completions are the provider that triggers on `{` and `.`.
const { provider } = completionProviders.find(({ triggers }) =>
  triggers.includes("{"),
);

function documentFor(text) {
  const lines = text.split("\n");
  return {
    getText: () => text,
    lineAt: (line) => ({ text: lines[line] }),
    offsetAt: ({ character, line }) =>
      lines.slice(0, line).reduce((sum, item) => sum + item.length + 1, 0) +
      character,
    positionAt: (offset) => {
      const before = text.slice(0, offset).split("\n");
      return { character: before.at(-1).length, line: before.length - 1 };
    },
    uri: "file:///DESIGN.md",
  };
}

function positionOf(text, marker) {
  const before = text.slice(0, text.indexOf(marker) + marker.length);
  const lines = before.split("\n");
  const position = {
    character: lines.at(-1).length,
    line: lines.length - 1,
  };
  position.translate = (_line, delta) => ({
    ...position,
    character: position.character + delta,
  });
  return position;
}

function completionsAt(text, marker) {
  return provider
    .provideCompletionItems(documentFor(text), positionOf(text, marker))
    .map((item) => item.label);
}

const tokens = [
  "---",
  "name: Test",
  "colors:",
  '  primary: "#1a73e8"',
  '  on-primary: "#ffffff"',
  "components:",
  "  button:",
];

describe("token completions", () => {
  it("lists tokens inside a quoted reference", () => {
    const text = [...tokens, '    textColor: "{}"', "---", ""].join("\n");
    assert.deepEqual(completionsAt(text, '"{'), [
      "colors.primary",
      "colors.on-primary",
    ]);
  });

  it("still lists tokens before the closing quote is typed", () => {
    const text = [...tokens, '    textColor: "{}', "---", ""].join("\n");
    assert.deepEqual(completionsAt(text, '"{'), [
      "colors.primary",
      "colors.on-primary",
    ]);
  });

  it("still lists tokens with a partly typed path and no closing quote", () => {
    const text = [...tokens, '    textColor: "{colors.o', "---", ""].join("\n");
    assert.deepEqual(completionsAt(text, '"{colors.o'), [
      "colors.primary",
      "colors.on-primary",
    ]);
  });
});

describe("hover with a duplicate key", () => {
  it("still resolves references", () => {
    const text = [
      ...tokens,
      '    backgroundColor: "{colors.primary}"',
      '    backgroundColor: "{colors.on-primary}"',
      "---",
      "",
    ].join("\n");
    const offset = text.indexOf("{colors.primary}") + 2;
    const { contents } = hoverProvider.provideHover(documentFor(text), {
      ...documentFor(text).positionAt(offset),
      offset,
    });
    assert.match(contents.value, /#1a73e8/u);
  });
});

describe("completing in the middle of a reference", () => {
  it("replaces the whole path and keeps one closing brace", () => {
    for (const [end, insertText] of [
      ['}"', "colors.primary"],
      ['"', "colors.primary}"],
    ]) {
      const line = `    textColor: "{colors.on-primary${end}`;
      const text = [...tokens, line, "---", ""].join("\n");
      const [item] = provider.provideCompletionItems(
        documentFor(text),
        positionOf(text, '"{colors.on'),
      );
      assert.equal(item.insertText, insertText);
      assert.equal(
        line.slice(item.range.start.character, item.range.end.character),
        "colors.on-primary",
      );
    }
  });
});
