"use strict";

const { dirname } = require("node:path");
const vscode = require("vscode");
const { analyze } = require("./analyze");
const {
  findExternalReferences,
  resolveExternalReference,
} = require("./external-refs");
const { describeValue, parseHex, swatchDataUri, toHex } = require("./format");
const { nameInsertionPoint } = require("./frontmatter-rules");
const { findColorValues, isInTokens, referenceAt } = require("./locate");
const { SNIPPETS, typedSnippetPrefix } = require("./snippets");

const SELECTOR = { language: "markdown", pattern: "**/DESIGN.md" };
const OPEN_REFERENCE = /\{(?<partial>[\w.-]*)$/u;
const REFERENCE_REST = /^(?<rest>[\w.-]*)(?<brace>\}?)/u;

/**
 * The tokens defined in a document. While the YAML can't be read, e.g. right
 * after typing `"{` before the closing quote, the linter reports no tokens at
 * all, so read them again without the value on the line being edited or
 * hovered.
 * @param {vscode.TextDocument} document
 * @param {number} line
 * @returns {Map<string, unknown>}
 */
function symbolTableFor(document, line) {
  const text = document.getText();
  let result = analyze(text);
  if (result.yamlError) {
    const lines = text.split("\n");
    // Keep the key, so its map isn't left empty, but drop the broken value.
    const key = /^[^:]*:/u.exec(lines[line] ?? "");
    lines[line] = key ? `${key[0]} ""` : "";
    result = analyze(lines.join("\n"));
  }
  return result.report?.designSystem.symbolTable ?? new Map();
}

const completionProvider = {
  provideCompletionItems(document, position) {
    const text = document.getText();
    const offset = document.offsetAt(position);
    if (!isInTokens(text, offset)) {
      return undefined;
    }
    const line = document.lineAt(position.line).text;
    const match = OPEN_REFERENCE.exec(line.slice(0, position.character));
    if (!match) {
      return undefined;
    }
    // Replace the whole path, also when the cursor is in the middle of it.
    const { brace, rest } = REFERENCE_REST.exec(
      line.slice(position.character),
    ).groups;
    const replaceRange = new vscode.Range(
      position.translate(0, -match.groups.partial.length),
      position.translate(0, rest.length),
    );
    return [...symbolTableFor(document, position.line)].map(([path, value]) => {
      const isColor = value?.type === "color";
      const item = new vscode.CompletionItem(
        path,
        isColor
          ? vscode.CompletionItemKind.Color
          : vscode.CompletionItemKind.Constant,
      );
      item.detail = describeValue(value);
      if (isColor) {
        item.documentation = value.hex;
      }
      item.insertText = brace ? path : `${path}}`;
      item.range = replaceRange;
      return item;
    });
  },
};

/*
 * Snippets contributed in package.json would show up in every Markdown file,
 * so they are offered through a provider scoped to DESIGN.md instead.
 */
const snippetProvider = {
  provideCompletionItems(document, position) {
    const linePrefix = document
      .lineAt(position.line)
      .text.slice(0, position.character);
    const typed = typedSnippetPrefix(linePrefix);
    if (!typed) {
      return undefined;
    }
    const range = new vscode.Range(
      position.with({ character: typed.start }),
      position,
    );
    return SNIPPETS.map(({ body, description, prefix, preview }) => {
      const item = new vscode.CompletionItem(
        { description, label: prefix },
        vscode.CompletionItemKind.Snippet,
      );
      item.documentation = new vscode.MarkdownString().appendCodeblock(
        preview,
        "markdown",
      );
      item.insertText = new vscode.SnippetString(body);
      item.range = range;
      return item;
    });
  },
};

const hoverProvider = {
  provideHover(document, position) {
    const text = document.getText();
    const reference = referenceAt(text, document.offsetAt(position));
    if (!reference) {
      return undefined;
    }
    const value = symbolTableFor(document, position.line).get(reference.path);
    /*
     * Only the front matter and fenced YAML blocks hold token references.
     * Elsewhere, braces like `{user.name}` in a code sample are not tokens,
     * so only references that resolve get a hover there.
     */
    if (value === undefined && !isInTokens(text, reference.start)) {
      return undefined;
    }
    const markdown = new vscode.MarkdownString();
    if (value === undefined) {
      markdown.appendMarkdown(
        vscode.l10n.t("Unresolved reference `{0}`", reference.path),
      );
    } else {
      markdown.appendMarkdown(`**${reference.path}**\n\n`);
      if (value?.type === "color") {
        markdown.appendMarkdown(
          `![${value.hex}](${swatchDataUri(value.hex)}) \`${value.hex}\``,
        );
      } else {
        markdown.appendCodeblock(describeValue(value), "text");
      }
    }
    const range = new vscode.Range(
      document.positionAt(reference.start),
      document.positionAt(reference.end),
    );
    return new vscode.Hover(markdown, range);
  },
};

const colorProvider = {
  provideColorPresentations(color, { document, range }) {
    // Keep the case the value was written in, e.g. `#1a73e8` stays lowercase.
    const original = document.getText(range);
    const hex = toHex(color);
    return [
      new vscode.ColorPresentation(
        /[a-f]/u.test(original) && !/[A-F]/u.test(original)
          ? hex.toLowerCase()
          : hex,
      ),
    ];
  },
  provideDocumentColors(document) {
    return findColorValues(document.getText()).map(({ start, end, hex }) => {
      const { red, green, blue, alpha } = parseHex(hex);
      return new vscode.ColorInformation(
        new vscode.Range(document.positionAt(start), document.positionAt(end)),
        new vscode.Color(red, green, blue, alpha),
      );
    });
  },
};

/*
 * External references in the prose, such as `@components/button.html`, open
 * the file they point to. They resolve from the folder holding DESIGN.md.
 */
const linkProvider = {
  provideDocumentLinks(document) {
    if (document.uri.scheme !== "file") {
      return [];
    }
    const baseDir = dirname(document.uri.fsPath);
    return findExternalReferences(document.getText()).flatMap(
      ({ end, start, target }) => {
        const resolved = resolveExternalReference(baseDir, target);
        if (!resolved) {
          return [];
        }
        const link = new vscode.DocumentLink(
          new vscode.Range(
            document.positionAt(start),
            document.positionAt(end),
          ),
          vscode.Uri.file(resolved),
        );
        return [link];
      },
    );
  },
};

function isDesignDiagnostic(diagnostic, code) {
  return diagnostic.source === "DESIGN.md" && diagnostic.code === code;
}

function sectionOrderAction(document, diagnostic) {
  const action = new vscode.CodeAction(
    vscode.l10n.t("Reorder sections to match the DESIGN.md spec"),
    vscode.CodeActionKind.QuickFix,
  );
  action.diagnostics = [diagnostic];
  action.isPreferred = true;
  action.command = {
    arguments: [document.uri],
    command: "designMd.fixSectionOrder",
    title: action.title,
  };
  return action;
}

function addNameAction(document, diagnostic) {
  const point = nameInsertionPoint(document.getText());
  if (!point) {
    return undefined;
  }
  const action = new vscode.CodeAction(
    vscode.l10n.t("Add 'name' to the front matter"),
    vscode.CodeActionKind.QuickFix,
  );
  action.diagnostics = [diagnostic];
  action.isPreferred = true;
  action.edit = new vscode.WorkspaceEdit();
  // A snippet leaves the cursor after `name: ` so the value can be typed.
  action.edit.set(document.uri, [
    vscode.SnippetTextEdit.insert(
      document.positionAt(point.offset),
      new vscode.SnippetString(`name: $0${point.eol}`),
    ),
  ]);
  return action;
}

/*
 * Both a missing and an empty `name` use the `missing-name` rule. Only a
 * missing one is reported on the opening `---` at the very start.
 */
function isMissingName(diagnostic) {
  const { start } = diagnostic.range;
  return (
    isDesignDiagnostic(diagnostic, "missing-name") &&
    start.line === 0 &&
    start.character === 0
  );
}

const codeActionProvider = {
  provideCodeActions(document, _range, { diagnostics }) {
    const sectionOrder = diagnostics.find((item) =>
      isDesignDiagnostic(item, "section-order"),
    );
    const missingName = diagnostics.find(isMissingName);
    return [
      sectionOrder && sectionOrderAction(document, sectionOrder),
      missingName && addNameAction(document, missingName),
    ].filter(Boolean);
  },
};

/**
 * @param {vscode.ExtensionContext} context
 */
function registerLanguageFeatures(context) {
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(
      SELECTOR,
      completionProvider,
      "{",
      ".",
    ),
    vscode.languages.registerCompletionItemProvider(SELECTOR, snippetProvider),
    vscode.languages.registerHoverProvider(SELECTOR, hoverProvider),
    vscode.languages.registerColorProvider(SELECTOR, colorProvider),
    vscode.languages.registerDocumentLinkProvider(SELECTOR, linkProvider),
    vscode.languages.registerCodeActionsProvider(SELECTOR, codeActionProvider, {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
    }),
  );
}

module.exports = { registerLanguageFeatures, SELECTOR };
