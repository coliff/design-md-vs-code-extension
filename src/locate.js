"use strict";

const { isMap, isScalar, isSeq, parseDocument, visit } = require("yaml");
const { locateExternalReference } = require("./external-refs");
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

/*
 * Findings about the `omitted` list name the section they're about in their
 * path or message, but their path stops at the list.
 */
const OMISSION_SECTION = new Map([
  ["declared-omission", ({ path }) => path?.replace(/^omitted\./u, "")],
  [
    "redundant-omission",
    ({ message }) =>
      /^(?<section>\S+) listed in omitted/u.exec(message)?.groups.section,
  ],
  [
    "unknown-omission",
    ({ message }) =>
      /'(?<section>.+)' in omitted key$/u.exec(message)?.groups.section,
  ],
]);

/**
 * Section headings the spec accepts in place of a canonical name, copied from
 * the upstream `spec-config.yaml`. Section-order messages only use canonical
 * names. A test checks this stays in sync with the installed linter.
 */
const SECTION_ALIASES = new Map([
  ["Brand & Style", "Overview"],
  ["Elevation", "Elevation & Depth"],
  ["Layout & Spacing", "Layout"],
  ["Motion", "Motion & Micro-interaction"],
  ["Motion & Micro-interactions", "Motion & Micro-interaction"],
]);

function findPair(map, key) {
  if (!isMap(map)) {
    return undefined;
  }
  return map.items.find(
    (pair) => isScalar(pair.key) && String(pair.key.value) === key,
  );
}

/**
 * Find the pair for a token path split at its dots. A key can hold dots
 * itself, such as the `0.5` in `spacing.0.5`, so each key may take several
 * segments.
 * @param {unknown} node
 * @param {string[]} segments
 * @returns {import("yaml").Pair | null}
 */
function findSegments(node, segments) {
  for (let count = 1; count <= segments.length; count += 1) {
    const pair = findPair(node, segments.slice(0, count).join("."));
    const found =
      pair && count < segments.length
        ? findSegments(pair.value, segments.slice(count))
        : pair;
    if (found) {
      return found;
    }
  }
  return null;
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
    const pair = findSegments(doc.contents, path.split("."));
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

/**
 * The section name an `omitted` entry gives, as a plain string or as
 * `section:` in a map, with its YAML node.
 * @param {unknown} item
 * @returns {import("yaml").Scalar | undefined}
 */
function omissionNode(item) {
  const node = isMap(item) ? findPair(item, "section")?.value : item;
  return isScalar(node) && typeof node.value === "string" ? node : undefined;
}

/**
 * Find the entry of the `omitted` list a finding is about. The linter
 * compares section names ignoring case.
 * @param {string} text
 * @param {{ message: string, path?: string, rule?: string }} finding
 * @returns {{ start: number, end: number } | null}
 */
function locateOmission(text, finding) {
  const section = OMISSION_SECTION.get(finding.rule)?.(finding)?.toLowerCase();
  if (!section) {
    return null;
  }
  for (const { bodyStart, doc } of parseYamlSources(text)) {
    const list = findPair(doc.contents, "omitted")?.value;
    const node = (isSeq(list) ? list.items : [])
      .map(omissionNode)
      .find((item) => item?.range && item.value.toLowerCase() === section);
    if (node) {
      return {
        start: bodyStart + node.range[0],
        end: bodyStart + node.range[1],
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

/*
 * A component using the same broken reference twice gets one finding for each,
 * so each finding takes the first occurrence that `used` doesn't hold yet.
 */
function locateReference(text, location, { message, used }) {
  const ref = new RegExp(REFERENCE.source, "u").exec(message);
  if (ref) {
    const starts = [
      ...text.slice(location.keyStart, location.pairEnd).matchAll(REFERENCE),
    ]
      .filter(([match]) => match === ref[0])
      .map(({ index }) => location.keyStart + index);
    const start = starts.find((item) => !used.has(item)) ?? starts[0];
    if (start !== undefined) {
      used.add(start);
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
 * @param {Set<number>} [usedReferences] Starts of the references already
 * located in this lint run, so one written twice gets one finding on each.
 * @returns {{ start: number, end: number }}
 */
function locateFinding(text, finding, usedReferences = new Set()) {
  const listed =
    locateOmission(text, finding) ??
    locateExternalReference(text, finding, usedReferences);
  if (listed) {
    return listed;
  }
  const location = finding.path && locatePath(text, finding.path);
  if (location) {
    return locateReference(text, location, {
      message: finding.message,
      used: usedReferences,
    });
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
