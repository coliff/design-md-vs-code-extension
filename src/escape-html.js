"use strict";

const HTML_ESCAPES = {
  '"': "&quot;",
  "&": "&amp;",
  "'": "&#39;",
  "<": "&lt;",
  ">": "&gt;",
};

/**
 * Escape text for use in HTML content and attribute values.
 * @param {unknown} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value).replaceAll(/["&'<>]/gu, (char) => HTML_ESCAPES[char]);
}

module.exports = { escapeHtml };
