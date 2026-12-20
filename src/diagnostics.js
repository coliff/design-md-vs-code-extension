"use strict";

const vscode = require("vscode");
const { analyze, isLintableDocument } = require("./analyze");
const {
  canAffectReferences,
  hasExternalReferences,
} = require("./external-refs");

const SEVERITY = {
  error: vscode.DiagnosticSeverity.Error,
  info: vscode.DiagnosticSeverity.Information,
  warning: vscode.DiagnosticSeverity.Warning,
};

function getConfig() {
  const config = vscode.workspace.getConfiguration("designMd.validate");
  return {
    contrastRatio: config.get("contrastRatio", true),
    debounceMs: config.get("debounceMs", 300),
    enable: config.get("enable", true),
  };
}

/**
 * The document's path on disk, so its external references, such as
 * `@components/button.html`, can be checked. Undefined for an unsaved file.
 * @param {vscode.TextDocument} document
 * @returns {string | undefined}
 */
function diskPath(document) {
  return document.uri.scheme === "file" ? document.uri.fsPath : undefined;
}

/**
 * Convert located problems into VS Code diagnostics for a document.
 * @param {vscode.TextDocument} document
 * @returns {vscode.Diagnostic[]}
 */
function toDiagnostics(document) {
  const { problems } = analyze(document.getText(), {
    contrastRatio: getConfig().contrastRatio,
    filePath: diskPath(document),
  });
  return problems.map((problem) => {
    const range = new vscode.Range(
      document.positionAt(problem.start),
      document.positionAt(problem.end),
    );
    const diagnostic = new vscode.Diagnostic(
      range,
      problem.message,
      SEVERITY[problem.severity],
    );
    diagnostic.source = "DESIGN.md";
    if (problem.rule) {
      diagnostic.code = problem.rule;
    }
    return diagnostic;
  });
}

/**
 * The open DESIGN.md files whose external references, such as
 * `@components/button.html`, may point to a file.
 * @param {vscode.Uri} uri The file that was created, changed or deleted.
 * @returns {vscode.TextDocument[]}
 */
function referencingDocuments(uri) {
  return vscode.workspace.textDocuments.filter((document) => {
    const documentPath = diskPath(document);
    return (
      Boolean(documentPath) &&
      uri.scheme === "file" &&
      canAffectReferences(documentPath, uri.fsPath) &&
      hasExternalReferences(document.getText())
    );
  });
}

/**
 * Register on-open and on-change validation of DESIGN.md files.
 * @param {vscode.ExtensionContext} context
 * @returns {{ schedule: (document: vscode.TextDocument) => void, validate: (document: vscode.TextDocument) => void }}
 */
function registerDiagnostics(context) {
  const collection = vscode.languages.createDiagnosticCollection("design-md");
  const timers = new Map();

  function validate(document) {
    if (!isLintableDocument(document)) {
      return;
    }
    if (!getConfig().enable) {
      collection.delete(document.uri);
      return;
    }
    collection.set(document.uri, toDiagnostics(document));
  }

  function schedule(document) {
    if (!isLintableDocument(document)) {
      return;
    }
    const key = document.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        validate(document);
      }, getConfig().debounceMs),
    );
  }

  // Saving fires a change event with no edits, so there is nothing to re-check.
  const scheduleEdited = (event) =>
    event.contentChanges.length > 0 && schedule(event.document);

  context.subscriptions.push(
    collection,
    vscode.workspace.onDidOpenTextDocument(validate),
    vscode.workspace.onDidChangeTextDocument(scheduleEdited),
    vscode.workspace.onDidCloseTextDocument((document) => {
      // A pending debounced run would otherwise re-add diagnostics after close.
      const key = document.uri.toString();
      clearTimeout(timers.get(key));
      timers.delete(key);
      collection.delete(document.uri);
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("designMd.validate")) {
        vscode.workspace.textDocuments.forEach(validate);
      }
    }),
    { dispose: () => timers.forEach((timer) => clearTimeout(timer)) },
  );

  vscode.workspace.textDocuments.forEach(validate);

  return { schedule, validate };
}

module.exports = {
  diskPath,
  getConfig,
  referencingDocuments,
  registerDiagnostics,
};
