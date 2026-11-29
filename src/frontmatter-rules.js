"use strict";

const { isMap, isScalar, isSeq, parseDocument } = require("yaml");
const { localize } = require("./l10n");
const { getFrontMatter } = require("./locate");

/**
 * The upstream linter reports duplicate keys as a generic YAML warning with no
 * rule or location, and stops linting the tokens. These checks replace it with
 * one located finding per duplicate key.
 */
const UPSTREAM_DUPLICATE_KEY = /^Map keys must be unique/u;

function lineOf(text, offset) {
  return text.slice(0, offset).split("\n").length;
}

function keyName(pair) {
  return isScalar(pair.key) ? String(pair.key.value) : null;
}

function recordKey(pair, scope) {
  const name = keyName(pair);
  if (name === null || !pair.key.range) {
    return;
  }
  const { path, problems, seen, text, toOffset } = scope;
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
    message: path
      ? localize(
          "Duplicate key '{0}' in '{1}'. It is already defined on line {2}.",
          name,
          path,
          line,
        )
      : localize(
          "Duplicate key '{0}' in the front matter. It is already defined on line {1}.",
          name,
          line,
        ),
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

function parseFrontMatterDocument(text) {
  const frontMatter = getFrontMatter(text);
  if (!frontMatter) {
    return null;
  }
  const doc = parseDocument(frontMatter.body, { uniqueKeys: false });
  return doc.errors.length > 0 ? null : { doc, frontMatter };
}

/**
 * Check the YAML front matter for problems the upstream linter does not
 * report: a missing or empty `name`, and duplicate keys at any depth.
 * @param {string} text
 * @param {object} [options]
 * @param {boolean} [options.nameDefinedElsewhere] Whether `name` is set in a
 * fenced YAML block instead, so a front matter without it is not an error.
 * @returns {import("./analyze").Problem[]}
 */
function checkFrontMatter(text, { nameDefinedElsewhere = false } = {}) {
  const parsed = parseFrontMatterDocument(text);
  if (!parsed) {
    return [];
  }
  const { doc, frontMatter } = parsed;
  const problems = [];
  if (doc.contents === null) {
    checkName(null, frontMatter, { nameDefinedElsewhere, problems });
    return problems;
  }
  if (!isMap(doc.contents)) {
    return [];
  }
  checkName(doc.contents, frontMatter, { nameDefinedElsewhere, problems });
  findDuplicateKeys(doc.contents, "", {
    problems,
    text,
    toOffset: (offset) => frontMatter.bodyStart + offset,
  });
  return problems;
}

/**
 * The end of a pair, including the `:` of a key with no value.
 * @param {string[]} chars
 * @param {import("yaml").Pair} pair
 * @returns {number}
 */
function pairEnd(chars, pair) {
  const [, keyEnd] = pair.key.range;
  let end = Math.max(keyEnd, pair.value?.range?.[1] ?? keyEnd);
  while (end < chars.length && /[ \t:]/u.test(chars[end])) {
    end += 1;
  }
  return end;
}

function blankPair(chars, pair) {
  const [start] = pair.key.range;
  const end = pairEnd(chars, pair);
  for (let index = start; index < end; index += 1) {
    if (chars[index] !== "\n" && chars[index] !== "\r") {
      chars[index] = " ";
    }
  }
}

/**
 * Blank out every repeated key in the front matter, keeping the first one.
 * The upstream linter stops reading tokens at a duplicate key, which would
 * empty the preview, hovers and completions. Each character of a repeated
 * pair becomes a space, so offsets into the result match the original text.
 * @param {string} text
 * @returns {string} The text, unchanged when there are no duplicate keys.
 */
function withoutDuplicateKeys(text) {
  const parsed = parseFrontMatterDocument(text);
  if (!parsed || !isMap(parsed.doc.contents)) {
    return text;
  }
  const { doc, frontMatter } = parsed;
  const duplicates = [];
  findDuplicateKeys(doc.contents, "", {
    duplicates,
    problems: [],
    text,
    toOffset: (offset) => frontMatter.bodyStart + offset,
  });
  if (duplicates.length === 0) {
    return text;
  }
  const chars = frontMatter.body.split("");
  duplicates.forEach((pair) => blankPair(chars, pair));
  return (
    text.slice(0, frontMatter.bodyStart) +
    chars.join("") +
    text.slice(frontMatter.bodyEnd)
  );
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
};
