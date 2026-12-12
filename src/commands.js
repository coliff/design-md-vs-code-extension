"use strict";

const vscode = require("vscode");
const template = require("./template.md");
const {
  fixSectionOrderText,
  isDesignDocument,
  isLintableDocument,
} = require("./analyze");
const { getConfig } = require("./diagnostics");

/**
 * Resolve the DESIGN.md document a command should act on.
 * @param {vscode.Uri | undefined} uri
 * @returns {Promise<vscode.TextDocument | undefined>}
 */
async function resolveDocument(uri) {
  const document = uri
    ? await vscode.workspace.openTextDocument(uri)
    : vscode.window.activeTextEditor?.document;
  if (!document || !isDesignDocument(document)) {
    vscode.window.showWarningMessage(
      vscode.l10n.t("Open a DESIGN.md file first."),
    );
    return undefined;
  }
  return document;
}

/**
 * Resolve a DESIGN.md document that can be validated or edited on disk.
 * @param {vscode.Uri | undefined} uri
 * @returns {Promise<vscode.TextDocument | undefined>}
 */
async function resolveLintableDocument(uri) {
  const document = await resolveDocument(uri);
  if (!document) {
    return undefined;
  }
  if (!isLintableDocument(document)) {
    vscode.window.showWarningMessage(
      vscode.l10n.t(
        "This copy of DESIGN.md is read-only. Open the file from your workspace to validate or edit it.",
      ),
    );
    return undefined;
  }
  return document;
}

/**
 * The workspace folder to create DESIGN.md in. With several folders open the
 * user picks one, rather than it always going in the first.
 * @param {readonly vscode.WorkspaceFolder[]} folders
 * @returns {Promise<vscode.WorkspaceFolder | undefined>}
 */
function chooseFolder(folders) {
  if (folders.length === 1) {
    return Promise.resolve(folders[0]);
  }
  return vscode.window.showWorkspaceFolderPick({
    placeHolder: vscode.l10n.t("Select the folder to create DESIGN.md in"),
  });
}

/**
 * Write the template to the target, unless a file is already there.
 * @param {vscode.Uri} target
 * @returns {Promise<void>}
 */
async function writeTemplate(target) {
  try {
    await vscode.workspace.fs.stat(target);
    vscode.window.showInformationMessage(
      vscode.l10n.t("DESIGN.md already exists."),
    );
    return;
  } catch (error) {
    if (
      !(error instanceof vscode.FileSystemError) ||
      error.code !== "FileNotFound"
    ) {
      throw error;
    }
  }
  await vscode.workspace.fs.writeFile(
    target,
    new TextEncoder().encode(template),
  );
}

async function createDesignFile() {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 0) {
    /*
     * Name the untitled file DESIGN.md so it gets diagnostics, completion and
     * colors before it is saved, and the save dialog suggests that name.
     */
    const document = await vscode.workspace.openTextDocument(
      vscode.Uri.parse("untitled:DESIGN.md"),
    );
    const editor = await vscode.window.showTextDocument(document);
    if (document.getText() === "") {
      await editor.edit((builder) =>
        builder.insert(new vscode.Position(0, 0), template),
      );
    }
    return;
  }
  const folder = await chooseFolder(folders);
  if (!folder) {
    return;
  }
  const target = vscode.Uri.joinPath(folder.uri, "DESIGN.md");
  try {
    // A read-only folder fails on write, not on the check before it.
    await writeTemplate(target);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    vscode.window.showErrorMessage(
      vscode.l10n.t("Could not access DESIGN.md: {0}", message),
    );
    return;
  }
  await vscode.window.showTextDocument(target);
}

async function fixSectionOrderCommand(uri) {
  const document = await resolveLintableDocument(uri);
  if (!document) {
    return;
  }
  const fixed = fixSectionOrderText(document.getText(), {
    eol: document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n",
  });
  if (fixed === null) {
    vscode.window.showInformationMessage(
      vscode.l10n.t("Sections are already in order."),
    );
    return;
  }
  const edit = new vscode.WorkspaceEdit();
  const fullRange = new vscode.Range(
    document.positionAt(0),
    document.positionAt(document.getText().length),
  );
  edit.replace(document.uri, fullRange, fixed);
  await vscode.workspace.applyEdit(edit);
}

/**
 * @param {vscode.ExtensionContext} context
 * @param {object} services
 * @param {{ validate: (document: vscode.TextDocument) => void }} services.diagnostics
 * @param {import("./preview").PreviewManager} services.preview
 */
function registerCommands(context, { diagnostics, preview }) {
  const openPreview = (viewColumn) => async (uri) => {
    const document = await resolveDocument(uri);
    if (document) {
      preview.show(document, viewColumn);
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "designMd.openPreview",
      openPreview(vscode.ViewColumn.Active),
    ),
    vscode.commands.registerCommand(
      "designMd.openPreviewToSide",
      openPreview(vscode.ViewColumn.Beside),
    ),
    vscode.commands.registerCommand("designMd.validate", async (uri) => {
      const document = await resolveLintableDocument(uri);
      if (!document) {
        return;
      }
      if (!getConfig().enable) {
        vscode.window.showInformationMessage(
          vscode.l10n.t(
            "Validation is disabled. Enable designMd.validate.enable in Settings.",
          ),
        );
        return;
      }
      diagnostics.validate(document);
      await vscode.commands.executeCommand("workbench.actions.view.problems");
    }),
    vscode.commands.registerCommand("designMd.new", createDesignFile),
    vscode.commands.registerCommand(
      "designMd.fixSectionOrder",
      fixSectionOrderCommand,
    ),
  );
}

module.exports = { registerCommands };
