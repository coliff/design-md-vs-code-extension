"use strict";

const MarkdownIt = require("markdown-it");
const { escapeHtml } = require("./escape-html");
const { getFrontMatter } = require("./locate");

const markdown = new MarkdownIt({ html: false, linkify: true });

/*
 * Hex, rgb(), hsl(), hwb(), lab(), lch(), oklab() and oklch() colors in
 * prose. The lookarounds skip parts of words, entities and paths such as
 * "abc#fff" or "page#top-1".
 */
const PROSE_COLOR =
  /(?<![\w#&/-])(?:#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])|(?:rgba?|hsla?|hwb|(?:ok)?lab|(?:ok)?lch)\((?:[\d\s.,/%+-]|deg|g?rad|turn|none){1,60}\))/giu;
const SWATCH_TOKEN = "design_md_color";
// A scheme such as `https:` or `data:`, a protocol-relative URL, or an anchor.
const NON_RELATIVE_SRC = /^(?:[a-z][\w+.-]*:|\/\/|#)/iu;

/**
 * Whether a match in the prose is really a color. Short hex codes made only of
 * digits or only of letters are usually something else, such as "issue #123",
 * "the #2024 refresh" or "#cafe", unless they repeat one character like #000
 * or #fff.
 * @param {string} match
 * @returns {boolean}
 */
function isProseColor(match) {
  const digits = /^#(?<value>[\da-f]{3,4})$/iu.exec(match)?.groups.value;
  if (!digits || /^(?<char>.)\k<char>*$/iu.test(digits)) {
    return true;
  }
  return /\d/u.test(digits) && /[a-f]/iu.test(digits);
}

/**
 * Split a text token so each color in it becomes a swatch token.
 * @param {import("markdown-it").Token} token
 * @param {import("markdown-it").StateCore} state
 * @returns {import("markdown-it").Token[]}
 */
function splitColors(token, state) {
  const tokens = [];
  let last = 0;
  const colors = [...token.content.matchAll(PROSE_COLOR)].filter(([match]) =>
    isProseColor(match),
  );
  for (const match of colors) {
    const text = new state.Token("text", "", 0);
    text.content = token.content.slice(last, match.index);
    const swatch = new state.Token(SWATCH_TOKEN, "", 0);
    [swatch.content] = match;
    tokens.push(text, swatch);
    last = match.index + match[0].length;
  }
  if (last === 0) {
    return [token];
  }
  const rest = new state.Token("text", "", 0);
  rest.content = token.content.slice(last);
  tokens.push(rest);
  return tokens;
}

/**
 * Add swatches to plain text, leaving code spans, code blocks and links
 * (including linkified URLs) alone.
 * @param {import("markdown-it").StateCore} state
 */
function addProseSwatches(state) {
  for (const block of state.tokens) {
    if (block.type === "inline" && block.children) {
      let linkDepth = 0;
      block.children = block.children.flatMap((token) => {
        if (token.type === "link_open") {
          linkDepth += 1;
        } else if (token.type === "link_close") {
          linkDepth -= 1;
        }
        return token.type === "text" && linkDepth === 0
          ? splitColors(token, state)
          : [token];
      });
    }
  }
}

/**
 * The markdown-it renderer aligns table columns with inline `style` attributes, which the
 * preview's CSP blocks. Use classes from the stylesheet instead.
 * @param {import("markdown-it").StateCore} state
 */
function alignTableCells(state) {
  for (const token of state.tokens) {
    const align = /^text-align:(?<side>left|center|right)$/u.exec(
      token.attrGet("style") ?? "",
    )?.groups.side;
    if (align && (token.type === "th_open" || token.type === "td_open")) {
      token.attrs = token.attrs.filter(([name]) => name !== "style");
      token.attrJoin("class", `align-${align}`);
    }
  }
}

markdown.core.ruler.push("design_md_table_alignment", alignTableCells);

/**
 * The preview CSP blocks inline styles, so each distinct color gets a class
 * whose rule is added to the nonce-locked stylesheet.
 */
markdown.core.ruler.push("design_md_prose_swatches", addProseSwatches);
markdown.renderer.rules[SWATCH_TOKEN] = (...args) => {
  const [tokens, index, , env] = args;
  const { content } = tokens[index];
  if (!env.swatches.has(content)) {
    env.swatches.set(content, `prose-color-${env.swatches.size}`);
  }
  return `<span class="prose-color"><span class="inline-swatch ${env.swatches.get(content)}" aria-hidden="true"></span>${escapeHtml(content)}</span>`;
};

/**
 * Split a relative image `src` from the prose into a decoded path. Returns
 * null for URLs with a scheme, protocol-relative URLs and anchors, which the
 * webview loads as they are.
 * @param {string} src The `src` attribute, as markdown-it percent-encodes it.
 * @returns {{ path: string, rootRelative: boolean } | null}
 */
function relativeImagePath(src) {
  if (!src || NON_RELATIVE_SRC.test(src)) {
    return null;
  }
  const [encoded] = src.split(/[?#]/u);
  try {
    const path = decodeURIComponent(encoded);
    return path ? { path, rootRelative: path.startsWith("/") } : null;
  } catch {
    return null;
  }
}

const renderImage = markdown.renderer.rules.image;
markdown.renderer.rules.image = (...args) => {
  const [tokens, index, , env] = args;
  const token = tokens[index];
  const resolved = env.resolveImage?.(token.attrGet("src"));
  if (resolved) {
    token.attrSet("src", resolved);
  }
  return renderImage(...args);
};

function renderProse(text, rules, resolveImage) {
  const frontMatter = getFrontMatter(text);
  const env = { resolveImage, swatches: new Map() };
  const prose = markdown.render(
    frontMatter ? text.slice(frontMatter.end) : text,
    env,
  );
  for (const [color, className] of env.swatches) {
    rules.push(`.${className} { background: ${color}; }`);
  }
  return prose.trim() ? `<section class="card prose">${prose}</section>` : "";
}

module.exports = { relativeImagePath, renderProse };
