"use strict";

const { isMap, isScalar, parseDocument } = require("yaml");
const { localize } = require("./l10n");
const { yamlSources } = require("./yaml-sources");

/*
 * The upstream linter only reads rounded levels and component dimensions
 * written as strings. YAML reads `none: 0` or `padding: 16` as numbers, which
 * it then drops without a word: a reference to `{rounded.none}` says it
 * doesn't resolve. It reports typography numbers itself.
 */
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

// Rounded levels can be grouped, such as `sm: { none: 0 }`.
function checkRounded(map, scope) {
  for (const pair of isMap(map) ? map.items : []) {
    if (isNumber(pair.value)) {
      reportUnitless(pair, scope);
    } else {
      checkRounded(pair.value, scope);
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
]);

/**
 * Find numbers written without quotes where the upstream linter expects a
 * dimension, in the front matter and each fenced YAML block. A rounded level
 * or component dimension, such as `padding: 16`, needs a unit, so it gets a
 * warning on its value.
 * @param {string} text
 * @returns {import("./analyze").Problem[]}
 */
function checkUnitlessNumbers(text) {
  const scope = { problems: [], text };
  for (const source of yamlSources(text)) {
    const doc = parseDocument(source.body, { uniqueKeys: false });
    if (doc.errors.length === 0 && isMap(doc.contents)) {
      for (const pair of doc.contents.items) {
        SECTION_CHECKS.get(keyName(pair))?.(pair.value, { ...scope, source });
      }
    }
  }
  return scope.problems;
}

module.exports = { checkUnitlessNumbers };
