"use strict";

const {
  checkFrontMatter,
  isUpstreamDuplicateKey,
  withoutDuplicateKeys,
  withoutPairs,
} = require("./frontmatter-rules");
const { hasExternalReferences } = require("./external-refs");
const { locateFinding } = require("./locate");
const { checkTokenGroups } = require("./token-groups");
const { checkUnitlessNumbers } = require("./unitless-numbers");

let linter = null;

/**
 * Load the upstream linter on first use. It reads its spec config from disk
 * when it loads, so loading it at activation would stop the extension from
 * registering its commands if that file is missing.
 * @returns {typeof import("./linter.mjs")}
 */
function getLinter() {
  if (linter === null) {
    linter = require("./linter.mjs");
  }
  return linter;
}

const CACHE_SIZE = 8;
const cache = new Map();

/**
 * @typedef {object} Problem
 * @property {number} start
 * @property {number} end
 * @property {"error" | "warning" | "info"} severity
 * @property {string} message
 * @property {string | undefined} rule
 */

/**
 * @typedef {object} Summary
 * @property {number} errors
 * @property {number} warnings
 * @property {number} infos
 */

/**
 * @typedef {object} AnalyzeOptions
 * @property {boolean} [contrastRatio] Report contrast-ratio warnings. Defaults to true.
 * @property {string} [filePath] The document's path on disk, so external
 * references such as `@components/button.html` can be checked. Without it,
 * only references that point outside the DESIGN.md folder are reported.
 */

/**
 * Lint, reusing a cached result for the same text and path. With a file path,
 * a result also depends on the files the prose points to, which can change
 * while the text doesn't, so it isn't cached then.
 * @param {string} text
 * @param {string | undefined} filePath
 */
function lintCached(text, filePath) {
  const cacheable = !filePath || !hasExternalReferences(text);
  const key = `${filePath ?? ""}\0${text}`;
  if (cacheable && cache.has(key)) {
    return cache.get(key);
  }
  const result = runLint(text, filePath);
  if (cacheable) {
    cache.set(key, result);
    if (cache.size > CACHE_SIZE) {
      cache.delete(cache.keys().next().value);
    }
  }
  return result;
}

/**
 * Lint DESIGN.md content and locate each finding in the text.
 * Lint runs are cached by content so providers can share one run; options
 * only filter the cached result.
 * @param {string} text
 * @param {AnalyzeOptions} [options]
 * @returns {{ report: import("@google/design.md/linter").LintReport | null, problems: Problem[], summary: Summary, yamlError: boolean }}
 */
function analyze(text, { contrastRatio = true, filePath } = {}) {
  const result = lintCached(text, filePath);
  if (contrastRatio) {
    return result;
  }
  const problems = result.problems.filter(
    (problem) => problem.rule !== "contrast-ratio",
  );
  return { ...result, problems, summary: summarize(problems) };
}

/*
 * A 4 or 8 digit hex color, whose last digits are its alpha. The linter
 * treats translucent colors as opaque when it checks contrast.
 */
const ALPHA_HEX =
  /#(?:[\da-f]{3}(?<short>[\da-f])|[\da-f]{6}(?<long>[\da-f]{2}))(?![\da-f])/giu;

/**
 * Whether a contrast-ratio message is about a translucent color. Its contrast
 * depends on whatever is behind it, so the linter's ratio can't be trusted.
 * @param {string} message
 * @returns {boolean}
 */
function mentionsTranslucentColor(message) {
  return [...message.matchAll(ALPHA_HEX)].some(({ groups }) =>
    /[^f]/iu.test(groups.short ?? groups.long),
  );
}

const MISSING_SECTION = /^No '(?<section>[a-z]+)' section defined\./u;

/**
 * Whether a missing-section finding is wrong because the section has tokens
 * the linter leaves out of its scale, such as unitless spacing like
 * `columns: 12`, which the spec allows.
 * @param {{ message: string, rule?: string }} finding
 * @param {import("@google/design.md/linter").LintReport} report
 * @returns {boolean}
 */
function isDefinedSection(finding, report) {
  const section =
    finding.rule === "missing-sections" &&
    MISSING_SECTION.exec(finding.message)?.groups.section;
  return (
    Boolean(section) &&
    [...report.designSystem.symbolTable.keys()].some((path) =>
      path.startsWith(`${section}.`),
    )
  );
}

function isReportedFinding(finding, { hasDuplicates, report }) {
  // The linter's token count is a summary, not something to fix.
  if (finding.rule === "token-summary") {
    return false;
  }
  if (
    finding.rule === "contrast-ratio" &&
    mentionsTranslucentColor(finding.message)
  ) {
    return false;
  }
  if (isDefinedSection(finding, report)) {
    return false;
  }
  return !(hasDuplicates && isUpstreamDuplicateKey(finding));
}

/**
 * Count problems by severity, so the preview matches the Problems panel.
 * @param {Problem[]} problems
 * @returns {Summary}
 */
function summarize(problems) {
  const count = (severity) =>
    problems.filter((problem) => problem.severity === severity).length;
  return {
    errors: count("error"),
    infos: count("info"),
    warnings: count("warning"),
  };
}

function lintText(text, filePath) {
  try {
    return { report: getLinter().lint(text, filePath ? { filePath } : {}) };
  } catch (error) {
    return {
      error: {
        start: 0,
        end: 0,
        severity: "error",
        message: error instanceof Error ? error.message : String(error),
        rule: "parse-error",
      },
      report: null,
    };
  }
}

function runLint(text, filePath) {
  /*
   * Lint with repeated keys blanked out, so one duplicate doesn't hide every
   * token, and with groups written as a single value blanked out, so the
   * linter doesn't report each of their characters. Offsets are unchanged,
   * so findings still locate in the original.
   */
  const deduplicated = withoutDuplicateKeys(text);
  const tokenGroups = checkTokenGroups(deduplicated);
  const lintable = withoutPairs(deduplicated, tokenGroups.groups);
  const { error, report } = lintText(lintable, filePath);
  const extra = [
    ...checkFrontMatter(text, {
      nameDefinedElsewhere: Boolean(report?.designSystem.name),
    }),
    ...tokenGroups.problems,
    ...checkUnitlessNumbers(lintable),
  ];
  const hasDuplicates = extra.some(
    (problem) => problem.rule === "duplicate-key",
  );
  const usedReferences = new Set();
  const located = report
    ? report.findings
        .filter((finding) =>
          isReportedFinding(finding, { hasDuplicates, report }),
        )
        .map((finding) => ({
          ...locateFinding(lintable, finding, usedReferences),
          severity: finding.severity,
          message: finding.message,
          rule: finding.rule,
        }))
    : [error];
  const problems = [...extra, ...located];
  return {
    problems,
    report,
    summary: summarize(problems),
    yamlError: hasYamlError(report),
  };
}

/**
 * Whether the linter couldn't read the tokens, e.g. while a quote is still
 * open. It then reports no tokens at all, rather than the ones defined.
 * @param {import("@google/design.md/linter").LintReport | null} report
 * @returns {boolean}
 */
function hasYamlError(report) {
  return (
    !report ||
    report.findings.some(
      (finding) =>
        !finding.rule &&
        !finding.path &&
        / at line \d+|^Unexpected error/u.test(finding.message),
    )
  );
}

/**
 * The linter's sections, with their content taken from the given text. The
 * report comes from the text with repeated keys blanked out, so moving its
 * sections as they are would erase those keys. The blanking keeps every line
 * break, so each section covers the same lines of the original.
 * @param {string} text
 * @param {Array<{ heading: string, content: string }>} sections
 * @returns {Array<{ heading: string, content: string }>}
 */
function sectionsOf(text, sections) {
  const lines = text.split("\n");
  let line = 0;
  return sections.map((item) => {
    const count = item.content.split("\n").length;
    const content = lines.slice(line, line + count).join("\n");
    line += count;
    return { ...item, content };
  });
}

/**
 * Reorder the markdown sections into the spec's canonical order.
 * @param {string} text
 * @param {object} [options]
 * @param {"\n" | "\r\n"} [options.eol] The document's line ending, used for
 * every line of the result. Defaults to "\n".
 * @returns {string | null} The fixed content, or null if nothing can be fixed.
 */
function fixSectionOrderText(text, { eol = "\n" } = {}) {
  /*
   * The linter splits sections on "\n" and joins them with "\n", so CRLF
   * content would come back with mixed line endings. Fix it as LF and write
   * the document's own line ending back afterwards.
   */
  const lf = text.replaceAll("\r\n", "\n");
  /*
   * The linter joins sections with a single "\n", so a last section with no
   * final newline would be moved with no blank line after it.
   */
  const content = lf.endsWith("\n") ? lf : `${lf}\n`;
  const { report } = analyze(content);
  if (!report) {
    return null;
  }
  const result = getLinter().fixSectionOrder({
    content,
    sections: sectionsOf(content, report.documentSections),
  });
  if (!result.success || result.fixedContent === content) {
    return null;
  }
  return eol === "\n"
    ? result.fixedContent
    : result.fixedContent.replaceAll("\n", eol);
}

/**
 * Whether a document should be treated as a DESIGN.md file.
 * @param {{ languageId: string, fileName: string }} document
 * @returns {boolean}
 */
function isDesignDocument(document) {
  return (
    document.languageId === "markdown" &&
    /(?:^|[\\/])DESIGN\.md$/u.test(document.fileName)
  );
}

/*
 * Schemes whose documents are the user's own files, including GitHub
 * repositories opened with Remote Repositories (`vscode-vfs`). Others, such as the `git:`
 * copies VS Code opens for diffs and gutter indicators, would add a second,
 * stale set of problems to the Problems panel.
 */
const LINTABLE_SCHEMES = new Set([
  "file",
  "untitled",
  "vscode-remote",
  "vscode-vfs",
]);

/**
 * Whether a DESIGN.md document should get diagnostics.
 * @param {{ languageId: string, fileName: string, uri: { scheme: string } }} document
 * @returns {boolean}
 */
function isLintableDocument(document) {
  return (
    LINTABLE_SCHEMES.has(document.uri.scheme) && isDesignDocument(document)
  );
}

module.exports = {
  analyze,
  fixSectionOrderText,
  isDesignDocument,
  isLintableDocument,
};
