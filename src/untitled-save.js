"use strict";

/*
 * Saving an untitled file opens the saved file and closes the untitled one
 * straight away, with no rename event. Documents opened and closed this close
 * together count as that save.
 */
const SAVE_AS_WINDOW_MS = 1000;

/**
 * Whether two versions of a document have the same content, ignoring
 * whitespace that saving may add, such as a final newline.
 * @param {string} first
 * @param {string} second
 * @returns {boolean}
 */
function sameContent(first, second) {
  const normalize = (text) => text.replaceAll(/\s+/gu, " ").trim();
  return normalize(first) === normalize(second);
}

/**
 * Spots an untitled document with a preview being saved as a file.
 */
class UntitledSaveTracker {
  /**
   * @param {object} options
   * @param {(uri: import("vscode").Uri) => boolean} options.isPreviewed
   * @param {(untitledUri: import("vscode").Uri, document: import("vscode").TextDocument) => void} options.onSaved
   */
  constructor({ isPreviewed, onSaved }) {
    this.isPreviewed = isPreviewed;
    this.onSaved = onSaved;
    /** @type {Array<{ document: import("vscode").TextDocument, time: number }>} */
    this.recentlyOpened = [];
    /** @type {Array<{ uri: import("vscode").Uri, text: string, time: number }>} */
    this.closedUntitled = [];
  }

  /**
   * Drop events too old to be part of a save.
   * @param {number} now
   */
  forget(now) {
    const isRecent = (item) => now - item.time <= SAVE_AS_WINDOW_MS;
    this.recentlyOpened = this.recentlyOpened.filter(isRecent);
    this.closedUntitled = this.closedUntitled.filter(isRecent);
  }

  /**
   * @param {import("vscode").TextDocument} document
   */
  opened(document) {
    if (document.uri.scheme === "untitled") {
      return;
    }
    const now = Date.now();
    this.forget(now);
    this.recentlyOpened.push({ document, time: now });
    const index = this.closedUntitled.findIndex(
      (item) =>
        sameContent(item.text, document.getText()) &&
        this.isPreviewed(item.uri),
    );
    if (index !== -1) {
      const [{ uri }] = this.closedUntitled.splice(index, 1);
      this.onSaved(uri, document);
    }
  }

  /**
   * @param {import("vscode").TextDocument} document
   */
  closed(document) {
    if (document.uri.scheme !== "untitled" || !this.isPreviewed(document.uri)) {
      return;
    }
    const now = Date.now();
    this.forget(now);
    const text = document.getText();
    const candidates = this.recentlyOpened.filter(
      (item) => !this.isPreviewed(item.document.uri),
    );
    // Prefer the same content; a formatter may have changed it on save.
    const saved =
      candidates.find((item) => sameContent(text, item.document.getText())) ??
      (candidates.length === 1 ? candidates[0] : undefined);
    if (saved) {
      this.onSaved(document.uri, saved.document);
    } else {
      this.closedUntitled.push({ text, time: now, uri: document.uri });
    }
  }
}

module.exports = { UntitledSaveTracker, sameContent };
