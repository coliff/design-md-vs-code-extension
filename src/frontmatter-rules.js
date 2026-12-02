"use strict";

const { isMap, isScalar, isSeq, parseDocument } = require("yaml");
const { localize } = require("./l10n");
const { getFrontMatter, yamlSources } = require("./yaml-sources");

/**
 * The upstream linter reports duplicate keys, in the front matter or a fenced
 * YAML block, as a generic YAML warning with no rule or location, and stops
 * linting the tokens. These checks replace it with one located finding per
 * duplicate key.
 */
const UPSTREAM_DUPLICATE_KEY = /^Map keys must be unique/u;

function lineOf(text, offset) {
  return text.slice(0, offset).split("\n").length;
}

function keyName(pair) {
  return isScalar(pair.key) ? String(pair.key.value) : null;
}

function duplicateKeyMessage(name, line, { inFence, path }) {
  if (path) {
    return localize(
      "Duplicate key '{0}' in '{1}'. It is already defined on line {2}.",
      name,
      path,
      line,
    );
  }
  return inFence
    ? localize(
        "Duplicate key '{0}' in the YAML code block. It is already defined on line {1}.",
        name,
        line,
      )
    : localize(
        "Duplicate key '{0}' in the front matter. It is already defined on line {1}.",
        name,
        line,
      );
}

function recordKey(pair, scope) {
  const name = keyName(pair);
  if (name === null || !pair.key.range) {
    return;
  }
  const { problems, seen, text, toOffset } = scope;
  const start = toOffset(pair.key.range[0]);
  const first = seen.get(name);
  if (first === undefined) {
    seen.set(name, start);
    return;
  }
  scope.duplicates?.push(pair);
  const line = lineOf(text, first);
  problems.push({
    start,
    end: toOffset(pair.key.range[1]),
    severity: "error",
    message: duplicateKeyMessage(name, line, scope),
    rule: "duplicate-key",
  });
}

function childPathOf(path, pair) {
  const name = keyName(pair);
  if (name === null) {
    return path;
  }
  return path ? `${path}.${name}` : name;
}

function findDuplicateKeysIn(node, path, context) {
  if (isMap(node)) {
    findDuplicateKeys(node, path, context);
  } else if (isSeq(node)) {
    node.items.forEach((item, index) =>
      findDuplicateKeysIn(item, `${path}[${index}]`, context),
    );
  }
}

function findDuplicateKeys(map, path, context) {
  const scope = { ...context, path, seen: new Map() };
  for (const pair of map.items) {
    recordKey(pair, scope);
    findDuplicateKeysIn(pair.value, childPathOf(path, pair), context);
  }
}

function checkName(map, frontMatter, { nameDefinedElsewhere, problems }) {
  const pair = map?.items.find((item) => keyName(item) === "name");
  if (!pair) {
    if (nameDefinedElsewhere) {
      return;
    }
    problems.push({
      start: 0,
      end: 3,
      severity: "error",
      message: localize(
        "Missing required 'name' field. Add a name for the design system to the front matter.",
      ),
      rule: "missing-name",
    });
    return;
  }
  const { value } = pair;
  if (
    !isScalar(value) ||
    typeof value.value !== "string" ||
    value.value.trim() === ""
  ) {
    const [start, end] = pair.key.range;
    problems.push({
      start: frontMatter.bodyStart + start,
      end: frontMatter.bodyStart + end,
      severity: "error",
      message: localize("The 'name' field must be a non-empty string."),
      rule: "missing-name",
    });
  }
}

/**
 * Find the repeated keys in the front matter and each fenced YAML block that
 * otherwise parse.
 * @param {string} text
 * @param {import("./analyze").Problem[]} problems Receives one problem per
 * repeated key.
 * @returns {Array<{ pairs: import("yaml").Pair[], source: { bodyStart: number } }>}
 * The repeated pairs of each source, with ranges relative to its body.
 */
function findDuplicates(text, problems = []) {
  const duplicates = [];
  for (const source of yamlSources(text)) {
    const doc = parseDocument(source.body, { uniqueKeys: false });
    if (doc.errors.length === 0 && isMap(doc.contents)) {
      const pairs = [];
      findDuplicateKeys(doc.contents, "", {
        duplicates: pairs,
        inFence: source.kind === "fence",
        problems,
        text,
        toOffset: (offset) => source.bodyStart + offset,
      });
      duplicates.push({ pairs, source });
    }
  }
  return duplicates;
}

function parseFrontMatterDocument(text) {
  const frontMatter = getFrontMatter(text);
  if (!frontMatter) {
    return null;
  }
  const doc = parseDocument(frontMatter.body, { uniqueKeys: false });
  return doc.errors.length > 0 ? null : { doc, frontMatter };
}

/**
 * Check the YAML for problems the upstream linter does not report: a missing
 * or empty `name` in the front matter, and duplicate keys at any depth in the
 * front matter and fenced YAML blocks.
 * @param {string} text
 * @param {object} [options]
 * @param {boolean} [options.nameDefinedElsewhere] Whether `name` is set in a
 * fenced YAML block instead, so a front matter without it is not an error.
 * @returns {import("./analyze").Problem[]}
 */
function checkFrontMatter(text, { nameDefinedElsewhere = false } = {}) {
  const problems = [];
  findDuplicates(text, problems);
  const parsed = parseFrontMatterDocument(text);
  if (!parsed) {
    return problems;
  }
  const { doc, frontMatter } = parsed;
  if (doc.contents === null) {
    checkName(null, frontMatter, { nameDefinedElsewhere, problems });
    return problems;
  }
  if (!isMap(doc.contents)) {
    return problems;
  }
  checkName(doc.contents, frontMatter, { nameDefinedElsewhere, problems });
  return problems;
}

/**
 * The end of a pair, including the `:` of a key with no value.
 * @param {string[]} chars
 * @param {import("yaml").Pair} pair
 * @param {number} offset Where the pair's YAML source starts in `chars`.
 * @returns {number}
 */
function pairEnd(chars, pair, offset) {
  const [, keyEnd] = pair.key.range;
  let end = offset + Math.max(keyEnd, pair.value?.range?.[1] ?? keyEnd);
  while (end < chars.length && /[ \t:]/u.test(chars[end])) {
    end += 1;
  }
  return end;
}

/**
 * Where the comma after a pair in a flow map, such as `{ a: 1, b: 2 }`, is.
 * Blanking a pair without it would leave an empty entry, which is invalid
 * YAML. A trailing comma is valid, so a last pair needs nothing more.
 * @param {string[]} chars
 * @param {number} end Where the pair ends.
 * @returns {number} The comma's index, or -1 when no comma follows the pair.
 */
function commaAfter(chars, end) {
  let index = end;
  while (index < chars.length && /\s/u.test(chars[index])) {
    index += 1;
  }
  return chars[index] === "," ? index : -1;
}

function blankPair(chars, pair, offset) {
  const start = offset + pair.key.range[0];
  const end = pairEnd(chars, pair, offset);
  for (let index = start; index < end; index += 1) {
    if (chars[index] !== "\n" && chars[index] !== "\r") {
      chars[index] = " ";
    }
  }
  const comma = commaAfter(chars, end);
  if (comma !== -1) {
    chars[comma] = " ";
  }
}

/**
 * Blank out every repeated key in the front matter and fenced YAML blocks,
 * keeping the first one. The upstream linter stops reading tokens at a
 * duplicate key, which would empty the preview, hovers and completions. Each
 * character of a repeated pair becomes a space, so offsets into the result
 * match the original text.
 * @param {string} text
 * @returns {string} The text, unchanged when there are no duplicate keys.
 */
function withoutDuplicateKeys(text) {
  return withoutPairs(text, findDuplicates(text));
}

/**
 * Blank out the given pairs of the front matter and fenced YAML blocks. Each
 * character of a pair becomes a space, so offsets into the result match the
 * original text.
 * @param {string} text
 * @param {Array<{ pairs: import("yaml").Pair[], source: { bodyStart: number } }>} groups
 * The pairs of each source, with ranges relative to its body.
 * @returns {string} The text, unchanged when there are no pairs.
 */
function withoutPairs(text, groups) {
  const chars = text.split("");
  let changed = false;
  for (const { pairs, source } of groups) {
    pairs.forEach((pair) => blankPair(chars, pair, source.bodyStart));
    changed ||= pairs.length > 0;
  }
  return changed ? chars.join("") : text;
}

/**
 * Where a quick fix for a missing `name` inserts the key: at the start of the
 * first line inside the front matter, right after the opening `---`.
 * @param {string} text
 * @returns {{ offset: number, eol: string } | null} Null when the document has
 * no front matter.
 */
function nameInsertionPoint(text) {
  const frontMatter = getFrontMatter(text);
  if (!frontMatter) {
    return null;
  }
  const eol = text.charAt(frontMatter.bodyStart - 2) === "\r" ? "\r\n" : "\n";
  return { eol, offset: frontMatter.bodyStart };
}

/**
 * Whether an upstream finding is the generic duplicate-key YAML warning.
 * @param {{ message: string, rule?: string }} finding
 * @returns {boolean}
 */
function isUpstreamDuplicateKey(finding) {
  return !finding.rule && UPSTREAM_DUPLICATE_KEY.test(finding.message);
}

module.exports = {
  checkFrontMatter,
  isUpstreamDuplicateKey,
  nameInsertionPoint,
  withoutDuplicateKeys,
  withoutPairs,
};
