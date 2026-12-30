"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { parse } = require("yaml");
const { describe, it } = require("node:test");
const {
  SECTION_ALIASES,
  findColorValues,
  getFrontMatter,
  isInFrontMatter,
  locateFinding,
  locatePath,
  referenceAt,
} = require("../src/locate");

const doc = [
  "---",
  "colors:",
  '  primary: "#1A73E8"',
  "  surface: '#fff'",
  "components:",
  "  button:",
  '    backgroundColor: "{colors.primary}"',
  "---",
  "",
  "## Colors",
  "",
].join("\n");

describe("getFrontMatter", () => {
  it("finds the front matter block", () => {
    const frontMatter = getFrontMatter(doc);
    assert.ok(frontMatter);
    assert.equal(frontMatter.bodyStart, 4);
    assert.ok(frontMatter.body.startsWith("colors:"));
  });

  it("returns null without front matter", () => {
    assert.equal(getFrontMatter("# Title\n"), null);
  });

  it("handles CRLF line endings", () => {
    const frontMatter = getFrontMatter(doc.replaceAll("\n", "\r\n"));
    assert.ok(frontMatter);
    assert.equal(frontMatter.bodyStart, 5);
  });

  it("allows trailing whitespace after the opening fence", () => {
    const frontMatter = getFrontMatter(doc.replace("---\n", "---  \n"));
    assert.ok(frontMatter);
    assert.ok(frontMatter.body.startsWith("colors:"));
  });
});

describe("locatePath", () => {
  it("finds a nested key", () => {
    const location = locatePath(doc, "components.button.backgroundColor");
    assert.ok(location);
    assert.equal(
      doc.slice(location.keyStart, location.keyEnd),
      "backgroundColor",
    );
  });

  it("returns null for a missing path", () => {
    assert.equal(locatePath(doc, "colors.nope"), null);
  });
});

describe("locateFinding", () => {
  it("falls back to the front matter fence", () => {
    assert.deepEqual(locateFinding(doc, { message: "Summary" }), {
      start: 0,
      end: 3,
    });
  });

  it("finds a section heading from the message", () => {
    const range = locateFinding(doc, {
      message: "Section 'Colors' appears before 'Overview'",
    });
    assert.equal(doc.slice(range.start, range.end), "Colors");
  });

  it("finds the entry of the omitted list a finding is about", () => {
    const text = [
      "---",
      "name: Test",
      "omitted:",
      "  - spacing",
      "  - section: Colors",
      "    reason: Brand colors only",
      '  - "shadows"',
      "colors:",
      '  primary: "#000"',
      "---",
      "",
    ].join("\n");
    const located = (finding) => {
      const range = locateFinding(text, finding);
      return text.slice(range.start, range.end);
    };
    assert.equal(
      located({
        message: "spacing intentionally omitted",
        path: "omitted.spacing",
        rule: "declared-omission",
      }),
      "spacing",
    );
    assert.equal(
      located({
        message: "colors listed in omitted but colors tokens are defined",
        path: "omitted",
        rule: "redundant-omission",
      }),
      "Colors",
    );
    assert.equal(
      located({
        message: "unknown section name 'shadows' in omitted key",
        path: "omitted",
        rule: "unknown-omission",
      }),
      '"shadows"',
    );
  });
});

describe("referenceAt", () => {
  it("finds the reference under the cursor", () => {
    const offset = doc.indexOf("{colors.primary}") + 3;
    const reference = referenceAt(doc, offset);
    assert.ok(reference);
    assert.equal(reference.path, "colors.primary");
    assert.equal(doc.slice(reference.start, reference.end), "{colors.primary}");
  });

  it("returns null away from a reference", () => {
    assert.equal(referenceAt(doc, 2), null);
  });
});

describe("findColorValues", () => {
  it("lists hex colors with exact ranges, quoted either way", () => {
    const colors = findColorValues(doc);
    assert.deepEqual(
      colors.map(({ hex }) => hex),
      ["#1A73E8", "#fff"],
    );
    for (const { start, end, hex } of colors) {
      assert.equal(doc.slice(start, end), hex);
    }
  });

  it("includes nested component colors but not keys or references", () => {
    const text = [
      "---",
      "colors:",
      "  primary: '#0c77be'",
      "components:",
      "  alert-primary:",
      "    backgroundColor: '#dcedf9'",
      '    textColor: "{colors.primary}"',
      "  '#abc': plain",
      "---",
      "",
    ].join("\n");
    const colors = findColorValues(text);
    assert.deepEqual(
      colors.map(({ hex }) => hex),
      ["#0c77be", "#dcedf9"],
    );
    for (const { start, end, hex } of colors) {
      assert.equal(text.slice(start, end), hex);
    }
  });
});

describe("isInFrontMatter", () => {
  it("distinguishes front matter from the body", () => {
    assert.equal(isInFrontMatter(doc, doc.indexOf("primary")), true);
    assert.equal(isInFrontMatter(doc, doc.indexOf("## Colors")), false);
  });

  it("excludes a closing fence with trailing whitespace", () => {
    const text = "---\nname: X\n---   \n";
    assert.equal(isInFrontMatter(text, text.indexOf("name")), true);
    assert.equal(isInFrontMatter(text, text.lastIndexOf("---") + 1), false);
  });
});

function specAliases() {
  const config = parse(
    fs.readFileSync(
      path.join(
        __dirname,
        "../node_modules/@google/design.md/dist/linter/spec-config.yaml",
      ),
      "utf8",
    ),
  );
  return config.sections.flatMap(({ aliases = [], canonical }) =>
    aliases.map((alias) => [alias, canonical]),
  );
}

describe("SECTION_ALIASES", () => {
  it("matches the aliases in the installed linter's spec config", () => {
    assert.deepEqual([...SECTION_ALIASES].toSorted(), specAliases().toSorted());
  });
});

describe("locating tokens and repeated references", () => {
  it("finds a token whose name has a dot", () => {
    const text = "---\nspacing:\n  0.5: 2px\n  lg:\n    1.5: 6px\n---\n";
    for (const [tokenPath, key] of [
      ["spacing.0.5", "0.5"],
      ["spacing.lg.1.5", "1.5"],
    ]) {
      const { keyEnd, keyStart } = locatePath(text, tokenPath);
      assert.equal(text.slice(keyStart, keyEnd), key);
    }
    assert.equal(locatePath(text, "spacing.0.7"), null);
  });

  it("locates a reference used twice in a component on each use", () => {
    const text = doc.replace(
      '"{colors.primary}"',
      '"{colors.gone}"\n    textColor: "{colors.gone}"',
    );
    const finding = {
      message: "Reference {colors.gone} does not resolve to any defined token.",
      path: "components.button",
    };
    const used = new Set();
    assert.deepEqual(
      [1, 2].map(() => locateFinding(text, finding, used).start),
      [text.indexOf("{colors.gone}"), text.lastIndexOf("{colors.gone}")],
    );
  });
});
