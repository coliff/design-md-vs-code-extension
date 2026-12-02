"use strict";

const { isMap, isScalar, isSeq, parseDocument } = require("yaml");
const { localize } = require("./l10n");
const { yamlSources } = require("./yaml-sources");

/*
 * Property names copied from the upstream `spec-config.yaml`. A test checks
 * they stay in sync with the installed linter.
 */
const TYPOGRAPHY_PROPERTIES = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "letterSpacing",
  "fontFeature",
  "fontVariation",
];
const COMPONENT_PROPERTIES = [
  "backgroundColor",
  "textColor",
  "typography",
  "rounded",
  "padding",
  "size",
  "height",
  "width",
];

/** Front matter keys whose value must be a group of tokens. */
const TOKEN_SECTIONS = new Set([
  "colors",
  "components",
  "rounded",
  "spacing",
  "typography",
]);

function keyName(pair) {
  return isScalar(pair.key) ? String(pair.key.value) : null;
}

/**
 * Whether a value is a single value or a list where a group is expected. An
 * empty value is left alone: it is usually a group still being typed.
 * @param {unknown} node
 * @returns {boolean}
 */
function isNotGroup(node) {
  return isSeq(node) || (isScalar(node) && node.value !== null);
}

/**
 * The property a key was meant to be, such as `fontFamily` for
 * `font-family`, `font_family` or `FontFamily`.
 * @param {string} key
 * @param {string[]} properties
 * @returns {string | undefined}
 */
function propertyFor(key, properties) {
  const camel = key
    .replaceAll(/[-_\s]+(?<next>.)/gu, (_match, next) => next.toUpperCase())
    .toLowerCase();
  return properties.find((property) => property.toLowerCase() === camel);
}

function typographyMessage(name) {
  const property = propertyFor(name, TYPOGRAPHY_PROPERTIES);
  return property
    ? localize(
        "'{0}' is a typography property, not a token. Put it inside a named token, such as 'body', as '{1}'.",
        name,
        property,
      )
    : localize(
        "Typography token '{0}' must be a group of properties, such as fontFamily and fontSize, not a single value or list.",
        name,
      );
}

function componentMessage(name) {
  const property = propertyFor(name, COMPONENT_PROPERTIES);
  return property
    ? localize(
        "'{0}' is a component property, not a component. Put it inside a named component, such as 'button', as '{1}'.",
        name,
        property,
      )
    : localize(
        "Component '{0}' must be a group of properties, such as backgroundColor and textColor, not a single value or list.",
        name,
      );
}

const ENTRY_MESSAGES = {
  components: componentMessage,
  typography: typographyMessage,
};

function report(pair, message, { problems, source, pairs }) {
  const [start, end] = pair.key.range;
  pairs.push(pair);
  problems.push({
    start: source.bodyStart + start,
    end: source.bodyStart + end,
    severity: "error",
    message,
    rule: "invalid-group",
  });
}

function checkEntries(section, map, scope) {
  const entryMessage = ENTRY_MESSAGES[section];
  if (!entryMessage || !isMap(map)) {
    return;
  }
  for (const entry of map.items) {
    const name = keyName(entry);
    if (name !== null && entry.key.range && isNotGroup(entry.value)) {
      report(entry, entryMessage(name), scope);
    }
  }
}

function checkSection(pair, scope) {
  const section = keyName(pair);
  if (!pair.key?.range || !TOKEN_SECTIONS.has(section)) {
    return;
  }
  if (isNotGroup(pair.value)) {
    report(
      pair,
      localize(
        "'{0}' must be a group of tokens, not a single value or list.",
        section,
      ),
      scope,
    );
    return;
  }
  checkEntries(section, pair.value, scope);
}

/**
 * Find token sections, typography tokens and components written as a single
 * value or a list instead of a group, in the front matter and each fenced
 * YAML block. The upstream linter reads such a value one character at a time,
 * reporting a warning per character on the first line, so these pairs are
 * reported here once each, on their key, and left out of the upstream lint.
 * @param {string} text
 * @returns {{ problems: import("./analyze").Problem[], groups: Array<{ pairs: import("yaml").Pair[], source: { bodyStart: number } }> }}
 */
function checkTokenGroups(text) {
  const problems = [];
  const groups = [];
  for (const source of yamlSources(text)) {
    const doc = parseDocument(source.body, { uniqueKeys: false });
    if (doc.errors.length === 0 && isMap(doc.contents)) {
      const pairs = [];
      for (const pair of doc.contents.items) {
        checkSection(pair, { pairs, problems, source });
      }
      groups.push({ pairs, source });
    }
  }
  return { groups, problems };
}

module.exports = {
  COMPONENT_PROPERTIES,
  TYPOGRAPHY_PROPERTIES,
  checkTokenGroups,
};
