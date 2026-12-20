"use strict";

const crypto = require("node:crypto");
const path = require("node:path");
const vscode = require("vscode");
const css = require("./preview.css");
const { analyze } = require("./analyze");
const { diskPath, getConfig } = require("./diagnostics");
const {
  canAffectReferences,
  hasExternalReferences,
} = require("./external-refs");
const { buildPreviewHtml, relativeImagePath } = require("./preview-html");
const { UntitledSaveTracker } = require("./untitled-save");

const REFRESH_DELAY_MS = 200;
const VIEW_TYPE = "designMd.preview";

/**
 * The folder holding the document, or undefined for untitled files.
 * @param {vscode.Uri} uri
 * @returns {vscode.Uri | undefined}
 */
function documentFolder(uri) {
  return uri.scheme === "untitled" ? undefined : vscode.Uri.joinPath(uri, "..");
}

/**
 * The preview tab's title, such as "Preview DESIGN.md".
 * @param {vscode.Uri} uri
 * @returns {string}
 */
function previewTitle(uri) {
  return vscode.l10n.t("Preview {0}", path.posix.basename(uri.path));
}

/**
 * Let the webview load local images from the document's folder and the
 * workspace folders, and run the preview's own nonce-locked script.
 * @param {vscode.Uri} uri
 * @returns {vscode.WebviewOptions}
 */
function webviewOptions(uri) {
  const folder = documentFolder(uri);
  const workspaceFolders = (vscode.workspace.workspaceFolders ?? []).map(
    (item) => item.uri,
  );
  return {
    enableScripts: true,
    localResourceRoots: folder
      ? [folder, ...workspaceFolders]
      : workspaceFolders,
  };
}

/**
 * Resolve relative image paths in the prose against the document's folder,
 * and paths starting with `/` against its workspace folder, like GitHub does.
 * @param {vscode.Uri} uri
 * @param {vscode.Webview} webview
 * @returns {(src: string) => string | undefined}
 */
function imageResolver(uri, webview) {
  const folder = documentFolder(uri);
  const root = vscode.workspace.getWorkspaceFolder(uri)?.uri ?? folder;
  return (src) => {
    const image = folder && relativeImagePath(src);
    if (!image) {
      return undefined;
    }
    const base = image.rootRelative ? root : folder;
    return webview
      .asWebviewUri(vscode.Uri.joinPath(base, image.path))
      .toString();
  };
}

/**
 * Where a file ends up after a rename or move, or undefined if the change
 * doesn't touch it. Renaming or moving a folder moves the files inside it.
 * @param {vscode.Uri} uri
 * @param {vscode.Uri} oldUri
 * @param {vscode.Uri} newUri
 * @returns {vscode.Uri | undefined}
 */
function renamedUri(uri, oldUri, newUri) {
  const file = uri.toString();
  const from = oldUri.toString();
  if (file === from) {
    return newUri;
  }
  const folder = from.endsWith("/") ? from : `${from}/`;
  if (!file.startsWith(folder)) {
    return undefined;
  }
  const segments = file
    .slice(folder.length)
    .split("/")
    .map((segment) => decodeURIComponent(segment));
  return vscode.Uri.joinPath(newUri, ...segments);
}

/**
 * Manages one live preview panel per DESIGN.md document.
 */
class PreviewManager {
  constructor() {
    /** @type {Map<string, { panel: vscode.WebviewPanel, uri: vscode.Uri, timer?: NodeJS.Timeout, watcher?: vscode.Disposable }>} */
    this.previews = new Map();
    this.saves = new UntitledSaveTracker({
      isPreviewed: (uri) => this.previews.has(uri.toString()),
      onSaved: (untitledUri, document) => {
        const entry = this.previews.get(untitledUri.toString());
        if (entry) {
          this.followSave(entry, document);
        }
      },
    });
    this.subscriptions = [
      vscode.workspace.onDidChangeTextDocument((event) => {
        // Saving fires a change event with no edits; skip the reload.
        if (event.contentChanges.length > 0) {
          this.scheduleRefresh(event.document);
        }
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (
          event.affectsConfiguration("designMd.validate") ||
          event.affectsConfiguration("designMd.preview")
        ) {
          this.refreshAll();
        }
      }),
      vscode.workspace.onDidRenameFiles((event) => this.followRenames(event)),
      vscode.workspace.onDidOpenTextDocument((document) =>
        this.saves.opened(document),
      ),
      vscode.workspace.onDidCloseTextDocument((document) =>
        this.saves.closed(document),
      ),
      vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
        deserializeWebviewPanel: (panel, state) => this.restore(panel, state),
      }),
    ];
  }

  /**
   * Re-render every open preview, e.g. after a settings change. Previews whose
   * editor tab is closed are re-rendered from the file.
   * @returns {Promise<void>}
   */
  async refreshAll() {
    await Promise.all(
      [...this.previews.values()].map(async ({ panel, uri }) => {
        try {
          const document = await vscode.workspace.openTextDocument(uri);
          if (this.previews.get(uri.toString())?.panel === panel) {
            this.render(document, panel);
          }
        } catch {
          // The file was deleted or moved; keep showing the last render.
        }
      }),
    );
  }

  /**
   * Keep previews following their files when a file, or a folder holding
   * one, is renamed or moved.
   * @param {vscode.FileRenameEvent} event
   * @returns {Promise<void>}
   */
  async followRenames(event) {
    const moved = [];
    for (const entry of this.previews.values()) {
      for (const { newUri, oldUri } of event.files) {
        const uri = renamedUri(entry.uri, oldUri, newUri);
        if (uri) {
          moved.push({ entry, uri });
          break;
        }
      }
    }
    for (const { entry } of moved) {
      this.previews.delete(entry.uri.toString());
    }
    for (const { entry, uri } of moved) {
      this.moveEntry(entry, uri);
    }
    await Promise.all(
      moved.map(async ({ entry }) => {
        try {
          const document = await vscode.workspace.openTextDocument(entry.uri);
          if (this.previews.get(entry.uri.toString()) === entry) {
            this.render(document, entry.panel);
          }
        } catch {
          // The file can't be read at its new location; keep the last render.
        }
      }),
    );
  }

  /**
   * Point a preview at a file's new URI. Call after removing it from the map
   * under its old URI.
   * @param {{ panel: vscode.WebviewPanel, uri: vscode.Uri, timer?: NodeJS.Timeout }} entry
   * @param {vscode.Uri} uri
   */
  moveEntry(entry, uri) {
    this.previews.get(uri.toString())?.panel.dispose();
    clearTimeout(entry.timer);
    entry.uri = uri;
    this.previews.set(uri.toString(), entry);
    entry.panel.title = previewTitle(uri);
    entry.panel.webview.options = webviewOptions(uri);
    this.watch(entry);
  }

  /**
   * Watch a preview's file on disk. Once its editor tab is closed and VS Code
   * releases the document, changes made outside the editor, such as by Git
   * or another tool, raise no document change event.
   * @param {{ panel: vscode.WebviewPanel, uri: vscode.Uri, timer?: NodeJS.Timeout, watcher?: vscode.Disposable }} entry
   */
  watch(entry) {
    entry.watcher?.dispose();
    entry.watcher = undefined;
    const folder = documentFolder(entry.uri);
    if (!folder) {
      return;
    }
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(folder, path.posix.basename(entry.uri.path)),
      false,
      false,
      true,
    );
    const reload = () => this.scheduleReload(entry);
    entry.watcher = vscode.Disposable.from(
      watcher,
      watcher.onDidChange(reload),
      watcher.onDidCreate(reload),
    );
  }

  /**
   * Re-render a preview from its file after it changed on disk, unless the
   * document is open, whose own change event already refreshes the preview.
   * @param {{ panel: vscode.WebviewPanel, uri: vscode.Uri, timer?: NodeJS.Timeout }} entry
   */
  scheduleReload(entry) {
    if (!this.openDocument(entry.uri)) {
      this.scheduleRender(entry);
    }
  }

  /**
   * Re-render previews whose external references, such as
   * `@components/button.html`, may point to a file that was created, changed
   * or deleted. The linter reads those files from disk, so the preview's
   * problems would otherwise only update on the next edit.
   * @param {vscode.Uri} changed
   */
  refreshReferencing(changed) {
    // Untitled files have no folder for references to resolve from.
    const affected = [...this.previews.values()].filter(
      ({ uri }) =>
        uri.scheme === "file" &&
        changed.scheme === "file" &&
        canAffectReferences(uri.fsPath, changed.fsPath),
    );
    for (const entry of affected) {
      const document = this.openDocument(entry.uri);
      if (!document) {
        // Its last render says whether the closed file has references.
        if (entry.hasReferences) {
          this.scheduleRender(entry);
        }
      } else if (hasExternalReferences(document.getText())) {
        this.scheduleRefresh(document);
      }
    }
  }

  /**
   * The open document for a URI, if VS Code has it.
   * @param {vscode.Uri} uri
   * @returns {vscode.TextDocument | undefined}
   */
  // eslint-disable-next-line class-methods-use-this
  openDocument(uri) {
    const key = uri.toString();
    return vscode.workspace.textDocuments.find(
      (document) => document.uri.toString() === key,
    );
  }

  /**
   * Re-render a preview from its file after a short delay.
   * @param {{ panel: vscode.WebviewPanel, uri: vscode.Uri, timer?: NodeJS.Timeout }} entry
   */
  scheduleRender(entry) {
    const key = entry.uri.toString();
    clearTimeout(entry.timer);
    entry.timer = setTimeout(async () => {
      try {
        const document = await vscode.workspace.openTextDocument(entry.uri);
        if (this.previews.get(key) === entry) {
          this.render(document, entry.panel);
        }
      } catch {
        // The file can't be read right now; keep the last render.
      }
    }, REFRESH_DELAY_MS);
  }

  /**
   * Follow an untitled file's preview to the file it was saved as.
   * @param {{ panel: vscode.WebviewPanel, uri: vscode.Uri, timer?: NodeJS.Timeout }} entry
   * @param {vscode.TextDocument} document
   */
  followSave(entry, document) {
    this.previews.delete(entry.uri.toString());
    this.moveEntry(entry, document.uri);
    this.render(document, entry.panel);
  }

  /**
   * @param {vscode.TextDocument} document
   * @param {vscode.ViewColumn} viewColumn
   */
  show(document, viewColumn) {
    const existing = this.previews.get(document.uri.toString());
    if (existing) {
      existing.panel.reveal(viewColumn, true);
      this.render(document, existing.panel);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      VIEW_TYPE,
      "",
      { preserveFocus: true, viewColumn },
      { enableFindWidget: true, ...webviewOptions(document.uri) },
    );
    this.track(document, panel);
  }

  /**
   * Restore a preview that was open before the window reloaded.
   * @param {vscode.WebviewPanel} panel
   * @param {{ uri?: string } | undefined} state
   * @returns {Promise<void>}
   */
  async restore(panel, state) {
    try {
      const uri = vscode.Uri.parse(state.uri, true);
      const document = await vscode.workspace.openTextDocument(uri);
      if (this.previews.has(uri.toString())) {
        panel.dispose();
        return;
      }
      panel.webview.options = webviewOptions(uri);
      this.track(document, panel);
    } catch {
      // No saved document, or it no longer exists.
      panel.dispose();
    }
  }

  /**
   * @param {vscode.TextDocument} document
   * @param {vscode.WebviewPanel} panel
   */
  track(document, panel) {
    const entry = { panel, uri: document.uri };
    this.previews.set(document.uri.toString(), entry);
    panel.title = previewTitle(document.uri);
    this.watch(entry);
    panel.onDidDispose(() => {
      clearTimeout(entry.timer);
      entry.watcher?.dispose();
      // Look the preview up by its current file, which may have been renamed.
      const key = entry.uri.toString();
      if (this.previews.get(key) === entry) {
        this.previews.delete(key);
      }
    });
    this.render(document, panel);
  }

  /**
   * @param {vscode.TextDocument} document
   */
  scheduleRefresh(document) {
    const entry = this.previews.get(document.uri.toString());
    if (!entry) {
      return;
    }
    clearTimeout(entry.timer);
    entry.timer = setTimeout(
      () => this.render(document, entry.panel),
      REFRESH_DELAY_MS,
    );
  }

  /**
   * @param {vscode.TextDocument} document
   * @param {vscode.WebviewPanel} panel
   */
  render(document, panel) {
    const text = document.getText();
    // Kept on the preview, so it follows the file through a rename.
    const entry = this.previews.get(document.uri.toString());
    if (entry) {
      entry.hasReferences = hasExternalReferences(text);
    }
    const { contrastRatio, enable } = getConfig();
    const { problems, report } = analyze(text, {
      contrastRatio,
      filePath: diskPath(document),
    });
    panel.webview.html = buildPreviewHtml({
      contrastBadges: vscode.workspace
        .getConfiguration("designMd.preview")
        .get("contrastBadges", false),
      cspSource: panel.webview.cspSource,
      css,
      documentUri: document.uri.toString(),
      lang: vscode.env.language,
      nonce: crypto.randomBytes(16).toString("base64"),
      problems,
      report,
      resolveImage: imageResolver(document.uri, panel.webview),
      showLintResults: enable,
      text,
    });
  }

  dispose() {
    this.subscriptions.forEach((subscription) => subscription.dispose());
    for (const { panel } of this.previews.values()) {
      panel.dispose();
    }
    this.previews.clear();
  }
}

module.exports = { PreviewManager };
