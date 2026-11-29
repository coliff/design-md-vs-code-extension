"use strict";

const { isMap, isScalar, parseDocument, visit } = require("yaml");
const {
  getFrontMatter,
  isInFrontMatter,
  isInTokens,
  isYamlFence,
  parseBody,
  parseYamlSources,
  yamlSources,
} = require("./yaml-sources");

const REFERENCE = /\{(?<path>[\w-]+(?:\.[\w-]+)+)\}/gu;
const HEX_COLOR = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/iu;
const SECTION_ORDER =
  /^Section '(?<current>.+?)' appears before '(?<next>.+?)'(?:,|$)/u;
const YAML_ERROR = / at line \d+, column \d+:?$/u;
const DUPLICATE_SECTION =
  /^Section '(?<key>.+?)' is defined in both .+ and code block (?<block>\d+)\.$/u;

/**
 * Section headings the spec accepts in place of a canonical name, copied from
 * the upstream `spec-config.yaml`. Section-order messages only use canonical
 * names. A test checks this stays in sync with the installed linter.
 */
const SECTION_ALIASES = new Map([
  ["Brand & Style", "Overview"],
  ["Elevation", "Elevation & Depth"],
  ["Layout & Spacing", "Layout"],
]);

function findPair(map, key) {
  if (!isMap(map)) {
    return undefined;
  }
  return map.items.find(
    (pair) => isScalar(pair.key) && String(pair.key.value) === key,
  );
}

function findPathIn(doc, path) {
  let node = doc.contents;
  let pair = null;
  for (const segment of path.split(".")) {
    pair = findPair(node, segment);
    if (!pair) {
      return null;
    }
    node = pair.value;
  }
  return pair;
}

/**
 * Find the YAML pair for a dotted token path such as `colors.primary`, in the
 * front matter or a fenced YAML block. Returns offsets for the key and for the
 * whole pair (key through value).
 * @param {string} text
 * @param {string} path
 * @returns {{ keyStart: number, keyEnd: number, pairEnd: number } | null}
 */
function locatePath(text, path) {
  for (const { bodyStart, doc } of parseYamlSources(text)) {
    const pair = findPathIn(doc, path);
    if (pair?.key?.range) {
      const [keyStart, keyEnd] = pair.key.range;
      const pairEnd = pair.value?.range ? pair.value.range[1] : keyEnd;
      return {
        keyStart: bodyStart + keyStart,
        keyEnd: bodyStart + keyEnd,
        pairEnd: bodyStart + pairEnd,
      };
    }
  }
  return null;
}

function lineRange(text, starts, line) {
  const start = starts[line] ?? text.length;
  const next = starts[line + 1];
  const end = next === undefined ? text.length : next - 1;
  return { start, text: text.slice(start, end) };
}

/**
 * List the level-2 headings the linter treats as sections, with each title
 * resolved to its canonical section name.
 * @param {string} text
 * @returns {Array<{ section: string, start: number, end: number }>}
 */
function sectionHeadings(text) {
  const { firstLine, starts, tokens } = parseBody(text);
  const headings = [];
  tokens.forEach((token, index) => {
    if (token.type !== "heading_open" || token.tag !== "h2" || !token.map) {
      return;
    }
    const title = tokens[index + 1].content.trim();
    const line = lineRange(text, starts, firstLine + token.map[0]);
    const column = line.text.indexOf(title);
    if (!title || column === -1) {
      return;
    }
    const start = line.start + column;
    headings.push({
      end: start + title.length,
      section: SECTION_ALIASES.get(title) ?? title,
      start,
    });
  });
  return headings;
}

/**
 * Find the heading a section-order finding is about: the first `current`
 * section that is directly followed (ignoring unknown sections) by `next`.
 */
function locateSectionOrder(text, { current, next }, known) {
  const headings = sectionHeadings(text).filter(
    (heading) => !known || known.has(heading.section),
  );
  const index = headings.findIndex(
    (heading, position) =>
      heading.section === current && headings[position + 1]?.section === next,
  );
  const heading =
    headings[index] ?? headings.find((item) => item.section === current);
  return heading ? { start: heading.start, end: heading.end } : null;
}

/**
 * Find a top-level key inside the given fenced YAML code block (1-based, the
 * same numbering the linter uses in its message).
 */
function locateCodeBlockKey(text, { block, key }) {
  const { firstLine, starts, tokens } = parseBody(text);
  const fences = tokens.filter(isYamlFence);
  const fence = fences[Number(block) - 1];
  if (!fence?.map) {
    return null;
  }
  const escaped = key.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
  const pattern = new RegExp(
    String.raw`^(?<quote>["']?)${escaped}\k<quote>[ \t]*:`,
    "u",
  );
  const [open, close] = fence.map;
  for (let line = open + 1; line < close; line += 1) {
    const { start, text: content } = lineRange(text, starts, firstLine + line);
    const match = pattern.exec(content);
    if (match) {
      return { start, end: start + match[0].replace(/[ \t]*:$/u, "").length };
    }
  }
  const { start, text: opening } = lineRange(text, starts, firstLine + open);
  return { start, end: start + opening.trimEnd().length };
}

/**
 * Find a YAML syntax error such as "Missing closing quote at line 4, column
 * 7". The linter stops at the first source that fails to parse, and its line
 * and column count from the start of that source, so parse each source the
 * same way to find where the error is. The message must match, so a different
 * error is never shown in the wrong place.
 * @param {string} text
 * @param {string} message
 * @returns {{ start: number, end: number } | null}
 */
function locateYamlError(text, message) {
  const [summary] = message.split("\n");
  if (!YAML_ERROR.test(summary)) {
    return null;
  }
  for (const { body, bodyStart } of yamlSources(text)) {
    // The linter parses each source without its final line break.
    const yaml = body.replace(/\r?\n$/u, "");
    const [error] = parseDocument(yaml).errors;
    if (error) {
      if (error.message.split("\n")[0] !== summary) {
        return null;
      }
      const start = bodyStart + error.pos[0];
      const end = bodyStart + Math.min(error.pos[1], yaml.length);
      return end > start ? { start, end } : lineAround(text, start);
    }
  }
  return null;
}

/**
 * The text of the line holding an offset, without its indentation, for errors
 * reported at the end of a line or of the YAML. Null for a blank line.
 * @param {string} text
 * @param {number} offset
 * @returns {{ start: number, end: number } | null}
 */
function lineAround(text, offset) {
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  const [line] = text.slice(lineStart).split(/\r?\n/u);
  const content = line.trim();
  if (!content) {
    return null;
  }
  const start = lineStart + line.indexOf(content);
  return { start, end: start + content.length };
}

function fallbackRange(text) {
  if (getFrontMatter(text)) {
    return { start: 0, end: 3 };
  }
  const firstLineEnd = text.search(/\r?\n/u);
  return { start: 0, end: firstLineEnd === -1 ? text.length : firstLineEnd };
}

function locateReference(text, location, message) {
  const ref = new RegExp(REFERENCE.source, "u").exec(message);
  if (ref) {
    const index = text
      .slice(location.keyStart, location.pairEnd)
      .indexOf(ref[0]);
    if (index !== -1) {
      const start = location.keyStart + index;
      return { start, end: start + ref[0].length };
    }
  }
  return { start: location.keyStart, end: location.keyEnd };
}

/**
 * The canonical section names, read from the "Expected order" list that
 * section-order messages end with.
 * @param {{ message: string }} finding
 * @returns {Set<string> | null}
 */
function knownSections(finding) {
  const [, order] = finding.message.split("Expected order: ");
  return order ? new Set(order.split(", ")) : null;
}

/**
 * Locate a finding with no token path from what its message says.
 * @param {string} text
 * @param {{ message: string, rule?: string }} finding
 * @returns {{ start: number, end: number } | null}
 */
function locateMessage(text, finding) {
  const order = SECTION_ORDER.exec(finding.message);
  if (order) {
    return locateSectionOrder(text, order.groups, knownSections(finding));
  }
  const duplicate = DUPLICATE_SECTION.exec(finding.message);
  if (duplicate) {
    return locateCodeBlockKey(text, duplicate.groups);
  }
  return finding.rule ? null : locateYamlError(text, finding.message);
}

/**
 * Map a linter finding to a text range.
 * @param {string} text
 * @param {{ path?: string, message: string, rule?: string }} finding
 * @returns {{ start: number, end: number }}
 */
function locateFinding(text, finding) {
  const location = finding.path && locatePath(text, finding.path);
  if (location) {
    return locateReference(text, location, finding.message);
  }
  return locateMessage(text, finding) || fallbackRange(text);
}

/**
 * Find the `{section.token}` reference that contains the given offset.
 * @param {string} text
 * @param {number} offset
 * @returns {{ path: string, start: number, end: number } | null}
 */
function referenceAt(text, offset) {
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  const nextNewline = text.indexOf("\n", offset);
  const lineEnd = nextNewline === -1 ? text.length : nextNewline;
  const line = text.slice(lineStart, lineEnd);
  for (const match of line.matchAll(REFERENCE)) {
    const start = lineStart + match.index;
    const end = start + match[0].length;
    if (offset >= start && offset <= end) {
      return { path: match.groups.path, start, end };
    }
  }
  return null;
}

/**
 * List hex color values anywhere in the front matter or fenced YAML blocks,
 * including nested component properties such as
 * `components.button.backgroundColor`.
 * @param {string} text
 * @returns {Array<{ start: number, end: number, hex: string }>}
 */
function findColorValues(text) {
  const results = [];
  for (const { body, bodyStart, doc } of parseYamlSources(text)) {
    visit(doc, {
      Scalar(key, node) {
        if (
          key === "key" ||
          typeof node.value !== "string" ||
          !HEX_COLOR.test(node.value) ||
          !node.range
        ) {
          return;
        }
        const raw = body.slice(node.range[0], node.range[1]);
        const start = bodyStart + node.range[0] + raw.indexOf(node.value);
        results.push({
          start,
          end: start + node.value.length,
          hex: node.value,
        });
      },
    });
  }
  return results;
}

module.exports = {
  SECTION_ALIASES,
  findColorValues,
  getFrontMatter,
  isInFrontMatter,
  isInTokens,
  locateFinding,
  locatePath,
  referenceAt,
};
