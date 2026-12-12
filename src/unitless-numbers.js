"use strict";

const { isMap, isScalar, parseDocument } = require("yaml");
const { localize } = require("./l10n");
const { yamlSources } = require("./yaml-sources");

/*
 * The upstream linter only reads dimensions written as strings. YAML reads
 * `lineHeight: 1.5` or `none: 0` as numbers, which it then drops without a
 * word: the line height is missing from the preview and hovers, and a
 * reference to `{rounded.none}` says it doesn't resolve.
 */
const TYPOGRAPHY_DIMENSIONS = new Set(["fontSize", "letterSpacing"]);
const COMPONENT_DIMENSIONS = new Set([
  "height",
  "padding",
  "rounded",
  "size",
  "width",
]);

function keyName(pair) {
  return isScalar(pair.key) ? String(pair.key.value) : null;
}

function isNumber(node) {
  return (
    isScalar(node) &&
    typeof node.value === "number" &&
    Number.isFinite(node.value) &&
    Boolean(node.range)
  );
}

function reportUnitless(pair, { problems, source, text }) {
  const [start, end] = pair.value.range;
  problems.push({
    start: source.bodyStart + start,
    end: source.bodyStart + end,
    severity: "warning",
    message: localize(
      "'{0}' has no unit, so it is ignored. Add px, rem or em, such as '{0}px'.",
      text.slice(source.bodyStart + start, source.bodyStart + end),
    ),
    rule: "unitless-dimension",
  });
}

function checkTypographyProperty(name, pair, scope) {
  const property = keyName(pair);
  if (!isNumber(pair.value)) {
    return;
  }
  // A unitless line height is a multiple of the font size.
  if (property === "lineHeight" && !scope.lineHeights.has(name)) {
    scope.lineHeights.set(name, pair.value.value);
  } else if (TYPOGRAPHY_DIMENSIONS.has(property)) {
    reportUnitless(pair, scope);
  }
}

function checkTypography(map, scope) {
  for (const token of isMap(map) ? map.items : []) {
    const name = keyName(token);
    const properties = isMap(token.value) ? token.value.items : [];
    if (name !== null) {
      properties.forEach((pair) => checkTypographyProperty(name, pair, scope));
    }
  }
}

function checkRounded(map, scope) {
  for (const pair of isMap(map) ? map.items : []) {
    if (isNumber(pair.value)) {
      reportUnitless(pair, scope);
    }
  }
}

function checkComponents(map, scope) {
  for (const component of isMap(map) ? map.items : []) {
    for (const pair of isMap(component.value) ? component.value.items : []) {
      if (COMPONENT_DIMENSIONS.has(keyName(pair)) && isNumber(pair.value)) {
        reportUnitless(pair, scope);
      }
    }
  }
}

const SECTION_CHECKS = new Map([
  ["components", checkComponents],
  ["rounded", checkRounded],
  ["typography", checkTypography],
]);

/**
 * Find numbers written without quotes where the upstream linter expects a
 * dimension, in the front matter and each fenced YAML block. Unitless line
 * heights are valid, so they are returned to be added to the report. A font
 * size, letter spacing, rounded level or component dimension, such as
 * `padding: 16`, needs a unit, so it gets a warning on its value.
 * @param {string} text
 * @returns {{ problems: import("./analyze").Problem[], lineHeights: Map<string, number> }}
 */
function checkUnitlessNumbers(text) {
  const scope = { lineHeights: new Map(), problems: [], text };
  for (const source of yamlSources(text)) {
    const doc = parseDocument(source.body, { uniqueKeys: false });
    if (doc.errors.length === 0 && isMap(doc.contents)) {
      for (const pair of doc.contents.items) {
        SECTION_CHECKS.get(keyName(pair))?.(pair.value, { ...scope, source });
      }
    }
  }
  return { lineHeights: scope.lineHeights, problems: scope.problems };
}

/**
 * Add unitless line heights the linter dropped to its typography tokens.
 * Components and the symbol table share the same token objects.
 * @param {import("@google/design.md/linter").LintReport | null} report
 * @param {Map<string, number>} lineHeights
 */
function addLineHeights(report, lineHeights) {
  for (const [name, value] of lineHeights) {
    const token = report?.designSystem.typography.get(name);
    if (token && !token.lineHeight) {
      token.lineHeight = { type: "dimension", unit: "", value };
    }
  }
}

module.exports = { addLineHeights, checkUnitlessNumbers };
