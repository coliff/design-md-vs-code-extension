"use strict";

const vscode = require("vscode");
const { registerCommands } = require("./commands");
const { referencingDocuments, registerDiagnostics } = require("./diagnostics");
const { registerLanguageFeatures } = require("./language");
const { createMarkdownItPlugin } = require("./markdown-it-plugin");
const { PreviewManager } = require("./preview");

/**
 * Update problems and previews when a file that a DESIGN.md file may
 * reference, such as `@components/button.html`, is created, changed or
 * deleted, whether in VS Code or by another tool.
 * @param {import("vscode").ExtensionContext} context
 * @param {{ diagnostics: { schedule: (document: import("vscode").TextDocument) => void }, preview: PreviewManager }} services
 */
function watchReferencedFiles(context, { diagnostics, preview }) {
  const watcher = vscode.workspace.createFileSystemWatcher("**/*");
  const changed = (uri) => {
    referencingDocuments(uri).forEach(diagnostics.schedule);
    preview.refreshReferencing(uri);
  };
  context.subscriptions.push(
    watcher,
    watcher.onDidChange(changed),
    watcher.onDidCreate(changed),
    watcher.onDidDelete(changed),
  );
}

function getFrontMatterMode(uri) {
  return vscode.workspace
    .getConfiguration("markdown", uri ?? null)
    .get("preview.frontMatter", "table");
}

/**
 * @param {import("vscode").ExtensionContext} context
 */
function activate(context) {
  const diagnostics = registerDiagnostics(context);
  const preview = new PreviewManager();
  context.subscriptions.push(preview);
  registerLanguageFeatures(context);
  registerCommands(context, { diagnostics, preview });
  watchReferencedFiles(context, { diagnostics, preview });
  return { extendMarkdownIt: createMarkdownItPlugin(getFrontMatterMode) };
}

function deactivate() {
  // Disposables are cleaned up through context.subscriptions.
}

module.exports = { activate, deactivate };
