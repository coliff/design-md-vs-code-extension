"use strict";

const path = require("node:path");
const { getFrontMatter, parseBody } = require("./yaml-sources");

/*
 * An inline code span whose whole content is `@<path>[#<fragment>]`, where
 * the path has no whitespace and ends in a file extension, such as
 * `@components/button.html#button-primary`. `@media` or `@scope/package`
 * have no extension, so they are not references. Like in the linter, an
 * extension starts with a letter, so `@scope/package@1.2` is not one either.
 */
const CODE_SPAN =
  /`(?<raw>@(?<target>[^\s`#]*[^\s`#/]\.[a-z][\da-z]*)(?:#[^\s`]+)?)`/giu;

/**
 * The line ranges of fenced and indented code blocks, where a code span is
 * code rather than a reference.
 * @param {string} text
 * @returns {Array<[number, number]>}
 */
function codeBlockLines(text) {
  const { firstLine, tokens } = parseBody(text);
  return tokens
    .filter(
      (token) =>
        (token.type === "fence" || token.type === "code_block") && token.map,
    )
    .map(({ map }) => [firstLine + map[0], firstLine + map[1]]);
}

/**
 * List the external `@`-references in the prose of a DESIGN.md document,
 * with their offsets in the text. The offsets cover the reference without its
 * backticks.
 * @param {string} text
 * @returns {Array<{ raw: string, target: string, start: number, end: number }>}
 */
function findExternalReferences(text) {
  const proseStart = getFrontMatter(text)?.end ?? 0;
  const blocks = codeBlockLines(text);
  const isInCodeBlock = (offset) => {
    const line = text.slice(0, offset).split("\n").length - 1;
    return blocks.some(([first, last]) => line >= first && line < last);
  };
  return [...text.slice(proseStart).matchAll(CODE_SPAN)]
    .map((match) => {
      const start = proseStart + match.index + 1;
      const { raw, target } = match.groups;
      return { end: start + raw.length, raw, start, target };
    })
    .filter(({ start }) => !isInCodeBlock(start));
}

/**
 * Where an external reference points, resolved from the folder holding
 * DESIGN.md, as the spec asks. Null for a path that starts with `/` or leaves
 * that folder.
 * @param {string} baseDir
 * @param {string} target
 * @returns {string | null}
 */
function resolveExternalReference(baseDir, target) {
  if (target.startsWith("/")) {
    return null;
  }
  const resolved = path.resolve(baseDir, target);
  return isInsideFolder(baseDir, resolved) ? resolved : null;
}

/**
 * Whether a path is the given folder or inside it.
 * @param {string} folder
 * @param {string} target An absolute path.
 * @returns {boolean}
 */
function isInsideFolder(folder, target) {
  const relative = path.relative(folder, target);
  return !(
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  );
}

/**
 * Whether a DESIGN.md document may hold external references, such as
 * `@components/button.html`. A quick check before finding them.
 * @param {string} text
 * @returns {boolean}
 */
function hasExternalReferences(text) {
  return text.includes("`@");
}

/**
 * Whether a file being created, changed or deleted can change what a
 * DESIGN.md document's external references find: the file is in the
 * document's folder, where every reference resolves. The linter reads those
 * files from disk, so editing DESIGN.md is otherwise the only way to update
 * a warning about a missing file or anchor.
 * @param {string} documentPath The DESIGN.md path on disk.
 * @param {string} changedPath The path of the file that changed.
 * @returns {boolean}
 */
function canAffectReferences(documentPath, changedPath) {
  return (
    changedPath !== documentPath &&
    isInsideFolder(path.dirname(documentPath), changedPath)
  );
}

const EXTERNAL_REFERENCE_MESSAGE = /^External reference `(?<raw>@[^`]+)`/u;

/**
 * Find the reference to the Markdown file a finding is about. The linter also
 * checks the references inside a referenced Markdown file, and gives that
 * file, such as `docs/buttons.md#Usage`, as the finding's path.
 * @param {Array<{ target: string, start: number, end: number }>} references
 * @param {string | undefined} findingPath
 * @returns {{ start: number, end: number } | undefined}
 */
function referenceToSource(references, findingPath) {
  return references.find(({ target }) => {
    const file = path.posix.normalize(target);
    return findingPath === file || findingPath?.startsWith(`${file}#`);
  });
}

/**
 * Find the external reference a `broken-ref` finding is about. The linter
 * reports a reference written twice once for each, in order, so each finding
 * takes the first occurrence that `used` doesn't hold yet. A finding about a
 * reference inside a referenced Markdown file is shown on the reference to
 * that file.
 * @param {string} text
 * @param {{ message: string, path?: string }} finding
 * @param {Set<number>} used Starts of the occurrences already reported.
 * @returns {{ start: number, end: number } | null}
 */
function locateExternalReference(text, finding, used) {
  const raw = EXTERNAL_REFERENCE_MESSAGE.exec(finding.message)?.groups.raw;
  if (!raw) {
    return null;
  }
  const references = findExternalReferences(text);
  const source = referenceToSource(references, finding.path);
  if (source) {
    return { end: source.end, start: source.start };
  }
  const reference = references.find(
    (item) => item.raw === raw && !used.has(item.start),
  );
  if (!reference) {
    return null;
  }
  used.add(reference.start);
  return { end: reference.end, start: reference.start };
}

module.exports = {
  canAffectReferences,
  findExternalReferences,
  hasExternalReferences,
  locateExternalReference,
  resolveExternalReference,
};
