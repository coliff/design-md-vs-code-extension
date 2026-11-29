"use strict";

const MarkdownIt = require("markdown-it");
const { parseDocument } = require("yaml");

const FRONT_MATTER = /^---[ \t]*\r?\n(?<body>[\s\S]*?)^---[ \t]*$/mu;

const markdown = new MarkdownIt();

/**
 * Locate the YAML front matter block.
 * @param {string} text
 * @returns {{ start: number, end: number, body: string, bodyStart: number, bodyEnd: number } | null}
 */
function getFrontMatter(text) {
  const match = FRONT_MATTER.exec(text);
  if (!match || match.index !== 0) {
    return null;
  }
  const bodyStart = match[0].indexOf("\n") + 1;
  return {
    start: 0,
    end: match[0].length,
    body: match.groups.body,
    bodyStart,
    bodyEnd: bodyStart + match.groups.body.length,
  };
}

function lineStarts(text) {
  const starts = [0];
  for (let index = text.indexOf("\n"); index !== -1;) {
    starts.push(index + 1);
    index = text.indexOf("\n", index + 1);
  }
  return starts;
}

/**
 * Parse the Markdown after the front matter, so YAML comments and fenced code
 * are never mistaken for headings.
 * @param {string} text
 * @returns {{ tokens: import("markdown-it").Token[], firstLine: number, starts: number[] }}
 */
function parseBody(text) {
  const frontMatter = getFrontMatter(text);
  const offset = frontMatter ? frontMatter.end : 0;
  return {
    firstLine: text.slice(0, offset).split("\n").length - 1,
    starts: lineStarts(text),
    tokens: markdown.parse(text.slice(offset), {}),
  };
}

function isYamlFence(token) {
  return (
    token.type === "fence" &&
    ["yaml", "yml"].includes(token.info.trim().split(/\s+/u)[0])
  );
}

/**
 * The bodies of the fenced YAML code blocks, which can hold tokens instead of
 * (or as well as) the front matter.
 * @param {string} text
 * @returns {Array<{ body: string, bodyStart: number, bodyEnd: number, kind: "fence" }>}
 */
function yamlFences(text) {
  const { firstLine, starts, tokens } = parseBody(text);
  return tokens.filter(isYamlFence).map((token) => {
    const first = firstLine + token.map[0] + 1;
    const lineCount = token.content.split("\n").length - 1;
    const bodyStart = starts[first] ?? text.length;
    const bodyEnd = starts[first + lineCount] ?? text.length;
    return {
      body: text.slice(bodyStart, bodyEnd),
      bodyEnd,
      bodyStart,
      kind: "fence",
    };
  });
}

/**
 * Every place tokens can be defined: the front matter, then each fenced YAML
 * block, with offsets of their bodies in the text.
 * @param {string} text
 * @returns {Array<{ body: string, bodyStart: number, bodyEnd: number, kind: "frontMatter" | "fence" }>}
 */
function yamlSources(text) {
  const frontMatter = getFrontMatter(text);
  return [
    ...(frontMatter ? [{ ...frontMatter, kind: "frontMatter" }] : []),
    ...yamlFences(text),
  ];
}

function parseYamlSources(text) {
  return yamlSources(text).map((source) => ({
    ...source,
    doc: parseDocument(source.body, { keepSourceTokens: false }),
  }));
}

/**
 * Whether an offset falls inside the YAML front matter body.
 * @param {string} text
 * @param {number} offset
 * @returns {boolean}
 */
function isInFrontMatter(text, offset) {
  const frontMatter = getFrontMatter(text);
  return (
    Boolean(frontMatter) &&
    offset >= frontMatter.bodyStart &&
    offset < frontMatter.bodyEnd
  );
}

/**
 * Whether an offset falls inside the front matter or a fenced YAML block,
 * where token references are written.
 * @param {string} text
 * @param {number} offset
 * @returns {boolean}
 */
function isInTokens(text, offset) {
  return yamlSources(text).some(
    ({ bodyStart, bodyEnd }) => offset >= bodyStart && offset < bodyEnd,
  );
}

module.exports = {
  getFrontMatter,
  isInFrontMatter,
  isInTokens,
  isYamlFence,
  parseBody,
  parseYamlSources,
  yamlSources,
};
