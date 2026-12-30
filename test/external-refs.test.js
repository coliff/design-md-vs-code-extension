"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, describe, it } = require("node:test");
const { analyze } = require("../src/analyze");
const {
  canAffectReferences,
  findExternalReferences,
  hasExternalReferences,
  resolveExternalReference,
} = require("../src/external-refs");
const { loadProviders } = require("./load-providers");

const { linkProvider } = loadProviders();

const text = [
  "---",
  "name: Test",
  "colors:",
  '  primary: "#1a73e8"',
  "---",
  "",
  "## Components",
  "",
  "- Buttons: `@components/button.html#button-primary`",
  "- Cards: `@components/card.html`",
  "- Outside: `@../shared/tokens.json` and `@/etc/tokens.json`",
  "- Not references: `@media`, `@scope/package`, @components/plain.html",
  "",
  "```css",
  "/* `@components/fenced.html` */",
  "```",
  "",
].join("\n");

function tempDesign(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "design-md-refs-"));
  after(() => fs.rmSync(dir, { force: true, recursive: true }));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  return path.join(dir, "DESIGN.md");
}

describe("findExternalReferences", () => {
  it("finds code spans holding an @-reference to a file, outside code blocks", () => {
    const references = findExternalReferences(text);
    assert.deepEqual(
      references.map(({ raw }) => raw),
      [
        "@components/button.html#button-primary",
        "@components/card.html",
        "@../shared/tokens.json",
        "@/etc/tokens.json",
      ],
    );
    const [first] = references;
    assert.equal(text.slice(first.start, first.end), first.raw);
    assert.equal(first.target, "components/button.html");
  });

  it("needs an extension that starts with a letter, like the linter", () => {
    const prose =
      "`@angular/core@17.3`, `@config/.env`, `@a/card.html` and `@a/logo.mp4`";
    assert.deepEqual(
      findExternalReferences(prose).map(({ raw }) => raw),
      ["@a/card.html", "@a/logo.mp4"],
    );
  });

  it("resolves only paths inside the DESIGN.md folder", () => {
    const base = path.resolve("/work/site");
    assert.equal(
      resolveExternalReference(base, "components/card.html"),
      path.join(base, "components/card.html"),
    );
    assert.equal(
      resolveExternalReference(base, "..assets/card.html"),
      path.join(base, "..assets/card.html"),
    );
    assert.equal(resolveExternalReference(base, "../tokens.json"), null);
    assert.equal(resolveExternalReference(base, "/etc/tokens.json"), null);
  });
});

describe("files that can affect external references", () => {
  it("are other files in the DESIGN.md folder", () => {
    const base = path.resolve("/work/site");
    const design = path.join(base, "DESIGN.md");
    assert.equal(
      canAffectReferences(design, path.join(base, "components/card.html")),
      true,
    );
    assert.equal(canAffectReferences(design, path.join(base, "..x")), true);
    assert.equal(canAffectReferences(design, design), false);
    assert.equal(
      canAffectReferences(design, path.resolve("/work/other/card.html")),
      false,
    );
  });

  it("only matter to a document with references", () => {
    assert.equal(hasExternalReferences(text), true);
    assert.equal(hasExternalReferences("---\nname: Test\n---\n"), false);
  });
});

describe("external reference findings", () => {
  it("reports each reference on its code span, not the first line", () => {
    const problems = analyze(text).problems.filter(
      (problem) => problem.rule === "broken-ref",
    );
    assert.deepEqual(
      problems.map((problem) => text.slice(problem.start, problem.end)),
      ["@../shared/tokens.json", "@/etc/tokens.json"],
    );
  });

  it("reports a reference written twice on each occurrence", () => {
    const twice =
      "---\nname: Test\n---\n\n## Components\n\nA `@../x.html` and again `@../x.html`.\n";
    const starts = analyze(twice)
      .problems.filter((problem) => problem.rule === "broken-ref")
      .map((problem) => problem.start);
    assert.deepEqual(starts, [
      twice.indexOf("@../x.html"),
      twice.lastIndexOf("@../x.html"),
    ]);
  });

  it("warns about a missing file when the document is on disk", () => {
    const filePath = tempDesign({
      "components/button.html":
        '<!-- COMPONENT: button-primary -->\n<button id="button-primary">Go</button>\n',
    });
    const problems = analyze(text, { filePath }).problems.filter(
      (problem) => problem.rule === "broken-ref",
    );
    assert.deepEqual(
      problems.map((problem) => [
        problem.severity,
        text.slice(problem.start, problem.end),
      ]),
      [
        ["warning", "@components/card.html"],
        ["error", "@../shared/tokens.json"],
        ["error", "@/etc/tokens.json"],
      ],
    );
  });
});

describe("external reference findings on disk", () => {
  it("checks the referenced files again on each run", () => {
    const content = "---\nname: Test\n---\n\nSee `@components/card.html`.\n";
    const filePath = tempDesign({});
    const missing = () =>
      analyze(content, { filePath }).problems.filter(
        (problem) => problem.rule === "broken-ref",
      ).length;
    assert.equal(missing(), 1);
    const target = path.join(path.dirname(filePath), "components/card.html");
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, "<div></div>\n");
    assert.equal(missing(), 0);
  });
});

describe("findings inside a referenced Markdown file", () => {
  it("are reported on the reference to that file", () => {
    const content =
      "---\nname: Test\n---\n\nSee `@./docs/buttons.md` and `@gone.html`.\n";
    const filePath = tempDesign({
      "docs/buttons.md": "## Usage\n\nSee `@gone.html`.\n",
    });
    const located = analyze(content, { filePath })
      .problems.filter((problem) => problem.rule === "broken-ref")
      .map((problem) => content.slice(problem.start, problem.end));
    assert.deepEqual(located, ["@./docs/buttons.md", "@gone.html"]);
  });
});

describe("document links", () => {
  function documentFor(content, fsPath) {
    return {
      getText: () => content,
      positionAt: (offset) => offset,
      uri: { fsPath, scheme: fsPath ? "file" : "untitled" },
    };
  }

  it("links references inside the DESIGN.md folder to their file", () => {
    const fsPath = path.resolve("/work/site/DESIGN.md");
    const links = linkProvider.provideDocumentLinks(documentFor(text, fsPath));
    assert.deepEqual(
      links.map((link) => [
        text.slice(link.range.start, link.range.end),
        link.target.fsPath,
      ]),
      [
        [
          "@components/button.html#button-primary",
          path.resolve("/work/site/components/button.html"),
        ],
        [
          "@components/card.html",
          path.resolve("/work/site/components/card.html"),
        ],
      ],
    );
  });

  it("adds no links to an unsaved document", () => {
    assert.deepEqual(
      linkProvider.provideDocumentLinks(documentFor(text, undefined)),
      [],
    );
  });
});
