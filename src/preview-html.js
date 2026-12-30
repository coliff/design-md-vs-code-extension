"use strict";

const { describeValue, formatDimension } = require("./format");
const { localize } = require("./l10n");
const { escapeHtml } = require("./escape-html");
const { relativeImagePath, renderProse } = require("./prose-html");

const SAMPLE_TEXT = "The quick brown fox jumps over the lazy dog 0123456789";
const WHITE_LUMINANCE = 1;
const BLACK_LUMINANCE = 0;
const SEVERITY_CLASS = { error: "fail", info: "info", warning: "warn" };
const SEVERITY_ORDER = { error: 0, info: 2, warning: 1 };

const HEX_COLOR = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/iu;
/*
 * Replacing the webview's HTML on every edit reloads the page, so the script
 * saves the scroll position in the webview state and restores it on load. The
 * state also records the document, so the preview can be restored after a
 * window reload.
 */
const PREVIEW_SCRIPT = `(() => {
  const vscode = acquireVsCodeApi();
  const state = { ...vscode.getState(), uri: document.body.dataset.uri };
  const target = state.scrollY ?? 0;
  vscode.setState(state);
  window.scrollTo(0, target);
  window.addEventListener("load", () => {
    window.scrollTo(0, target);
    let pending = false;
    window.addEventListener("scroll", () => {
      if (pending) {
        return;
      }
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        vscode.setState({ ...state, scrollY: window.scrollY });
      });
    }, { passive: true });
  });
})();`;

function cssColor(color) {
  return color?.type === "color" && HEX_COLOR.test(color.hex) ? color.hex : "";
}

function cssDimension(dimension) {
  if (
    !dimension ||
    !Number.isFinite(dimension.value) ||
    !/^[a-z%]*$/iu.test(dimension.unit)
  ) {
    return "";
  }
  return formatDimension(dimension);
}

/*
 * CSS generic font families. A list that ends in one needs no fallback. A
 * family name such as "Microsoft Sans Serif" or "Noto Serif" is not one.
 */
const GENERIC_FAMILIES = new Set([
  "cursive",
  "emoji",
  "fangsong",
  "fantasy",
  "math",
  "monospace",
  "sans-serif",
  "serif",
  "system-ui",
  "ui-monospace",
  "ui-rounded",
  "ui-sans-serif",
  "ui-serif",
]);

/**
 * Quote a family name with a word that starts with a digit, such as "Source
 * Sans 3". CSS drops the whole declaration when such a name isn't quoted.
 * @param {string} name
 * @returns {string}
 */
function quoteFamily(name) {
  return /(?:^|\s)-?\p{Nd}/u.test(name) && !/["']/u.test(name)
    ? `"${name}"`
    : name;
}

/**
 * Sanitize a font family list and add a generic fallback, so a font that is
 * not installed falls back to sans-serif rather than the browser's serif.
 * Letters from any script are kept, so names such as "Söhne" or "游ゴシック"
 * still apply. A quote with no partner is dropped, as an unclosed string would
 * swallow the rest of the stylesheet.
 * @param {string | undefined} family
 * @returns {string}
 */
function cssFontFamily(family) {
  let safe = family
    ? family.replaceAll(/[^\p{L}\p{M}\p{N}\s,'"_-]/gu, "").trim()
    : "";
  for (const quote of ["'", '"']) {
    if (safe.split(quote).length % 2 === 0) {
      safe = safe.replaceAll(quote, "");
    }
  }
  safe = safe
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean)
    .map(quoteFamily)
    .join(", ");
  if (!safe) {
    return "";
  }
  const last = safe.slice(safe.lastIndexOf(",") + 1).trim();
  return GENERIC_FAMILIES.has(last.toLowerCase())
    ? safe
    : `${safe}, sans-serif`;
}

/**
 * A `font-feature-settings` or `font-variation-settings` value, such as
 * `"liga" 0, "tnum"` or `"wght" 450`, or "" if it holds anything else, as
 * it is written into the stylesheet.
 * @param {string | undefined} value
 * @returns {string}
 */
function cssFontSettings(value) {
  const safe = value?.trim() ?? "";
  return /^[\w\s"',.-]+$/u.test(safe) &&
    safe.split("'").length % 2 === 1 &&
    safe.split('"').length % 2 === 1
    ? safe
    : "";
}

function contrast(luminanceA, luminanceB) {
  const lighter = Math.max(luminanceA, luminanceB);
  const darker = Math.min(luminanceA, luminanceB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * The relative luminance of a color as it shows over a white (255) or black
 * (0) background, so a translucent color is measured as it actually looks.
 * @param {{ r: number, g: number, b: number, a?: number, luminance: number }} color
 * @param {number} background Each channel of the background, 0 to 255.
 * @returns {number}
 */
function luminanceOver(color, background) {
  const alpha = color.a ?? 1;
  if (alpha >= 1) {
    return color.luminance;
  }
  const linear = (channel) => {
    const value = (alpha * channel + (1 - alpha) * background) / 255;
    return value <= 0.039_28 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * linear(color.r) +
    0.7152 * linear(color.g) +
    0.0722 * linear(color.b)
  );
}

/**
 * Pick black or white sample text, whichever reads better on the color.
 * @param {number} luminance
 * @returns {string}
 */
function readableText(luminance) {
  return contrast(luminance, 1) >= contrast(luminance, 0) ? "#fff" : "#000";
}

function typographyDeclarations(style) {
  return [
    style.fontFamily ? `font-family: ${cssFontFamily(style.fontFamily)};` : "",
    style.fontSize ? `font-size: ${cssDimension(style.fontSize)};` : "",
    Number.isFinite(style.fontWeight)
      ? `font-weight: ${style.fontWeight};`
      : "",
    style.lineHeight ? `line-height: ${cssDimension(style.lineHeight)};` : "",
    style.letterSpacing
      ? `letter-spacing: ${cssDimension(style.letterSpacing)};`
      : "",
    cssFontSettings(style.fontFeature)
      ? `font-feature-settings: ${cssFontSettings(style.fontFeature)};`
      : "",
    cssFontSettings(style.fontVariation)
      ? `font-variation-settings: ${cssFontSettings(style.fontVariation)};`
      : "",
  ].filter(Boolean);
}

function propertyList(entries) {
  const rows = entries
    .filter(([, value]) => value !== undefined && value !== "")
    .map(
      ([property, value]) =>
        `<tr><th scope="row">${escapeHtml(property)}</th><td><code>${escapeHtml(value)}</code></td></tr>`,
    )
    .join("");
  return rows ? `<table class="props">${rows}</table>` : "";
}

function parseErrorHtml() {
  const message = localize(
    "Unable to parse this document. See the Problems panel.",
  );
  return `<header><h1>DESIGN.md</h1><p class="badge fail">${escapeHtml(message)}</p></header>`;
}

function wcagGrade(ratio) {
  if (ratio >= 7) {
    return "AAA";
  }
  if (ratio >= 4.5) {
    return "AA";
  }
  if (ratio >= 3) {
    return "AA Large";
  }
  return localize("Fail");
}

/**
 * Show a ratio truncated to two decimals. WCAG thresholds are not rounded, so
 * rounding 4.496 up to "4.50" would sit next to a failing AA grade.
 * @param {number} ratio
 * @returns {string}
 */
function formatRatio(ratio) {
  // The epsilon keeps float error from turning e.g. 4.57 into 4.56.
  return (Math.floor(ratio * 100 + 1e-9) / 100).toFixed(2);
}

function contrastBadge(label, ratio) {
  const grade = wcagGrade(ratio);
  const passClass = ratio >= 4.5 ? "pass" : "fail";
  return `<span class="badge ${passClass}" title="${escapeHtml(label)}">${escapeHtml(label)} ${formatRatio(ratio)} ${escapeHtml(grade)}</span>`;
}

function section(title, body, count) {
  if (!body) {
    return "";
  }
  const counter =
    count === undefined ? "" : ` <span class="count">${count}</span>`;
  return `<section class="card"><h2>${escapeHtml(title)}${counter}</h2>${body}</section>`;
}

/*
 * A translucent color shows over a checkerboard, so its transparency is
 * visible, and gets the sample text that reads best over that light backdrop
 * rather than over the color on its own.
 */
const CHECKERBOARD =
  "repeating-conic-gradient(#ccc 0 25%, #fff 0 50%) 0 0 / 16px 16px";

function chipDeclarations(color, hex) {
  if ((color.a ?? 1) >= 1) {
    return `background: ${hex}; color: ${readableText(color.luminance)};`;
  }
  return `background: linear-gradient(${hex}, ${hex}), ${CHECKERBOARD}; color: ${readableText(luminanceOver(color, 255))};`;
}

function renderColors(colors, rules, { contrastBadges }) {
  let index = 0;
  const items = [];
  for (const [name, color] of colors) {
    const className = `color-${index}`;
    index += 1;
    const hex = cssColor(color);
    if (hex) {
      rules.push(`.${className} { ${chipDeclarations(color, hex)} }`);
    }
    const badges = contrastBadges
      ? `<div class="badges">${contrastBadge(localize("on white"), contrast(luminanceOver(color, 255), WHITE_LUMINANCE))}${contrastBadge(localize("on black"), contrast(luminanceOver(color, 0), BLACK_LUMINANCE))}</div>`
      : "";
    items.push(`<li class="swatch">
  <div class="chip ${className}" aria-hidden="true">Aa</div>
  <div class="meta"><strong>${escapeHtml(name)}</strong><code>${escapeHtml(color.hex)}</code></div>
  ${badges}
</li>`);
  }
  return items.length > 0 ? `<ul class="swatches">${items.join("")}</ul>` : "";
}

function renderTypography(typography, rules) {
  let index = 0;
  const items = [];
  for (const [name, style] of typography) {
    const className = `type-${index}`;
    index += 1;
    rules.push(`.${className} { ${typographyDeclarations(style).join(" ")} }`);
    const properties = propertyList([
      ["fontFamily", style.fontFamily],
      ["fontSize", formatDimension(style.fontSize)],
      ["fontWeight", style.fontWeight],
      ["lineHeight", formatDimension(style.lineHeight)],
      ["letterSpacing", formatDimension(style.letterSpacing)],
      ["fontFeature", style.fontFeature],
      ["fontVariation", style.fontVariation],
    ]);
    items.push(`<li>
  <div class="type-meta"><strong>${escapeHtml(name)}</strong>${properties}</div>
  <p class="sample ${className}">${SAMPLE_TEXT}</p>
</li>`);
  }
  return items.length > 0
    ? `<ul class="type-scale">${items.join("")}</ul>`
    : "";
}

function renderScale(scale, kind, rules) {
  let index = 0;
  const items = [];
  for (const [name, dimension] of scale) {
    const className = `${kind}-${index}`;
    index += 1;
    const value = cssDimension(dimension);
    // Spacing can also be a unitless number, such as a column count.
    if (value) {
      rules.push(
        kind === "spacing"
          ? `.${className} { width: ${value}; }`
          : `.${className} { border-radius: ${value}; }`,
      );
    }
    const demo = value ? `<div class="${kind}-demo ${className}"></div>` : "";
    items.push(`<li>
  ${demo}
  <div class="meta"><strong>${escapeHtml(name)}</strong><code>${escapeHtml(value || describeValue(dimension))}</code></div>
</li>`);
  }
  return items.length > 0
    ? `<ul class="scale ${kind}">${items.join("")}</ul>`
    : "";
}

/*
 * Motion values are written into the stylesheet, so only plain durations and
 * easing functions such as `ease-out` or `cubic-bezier(0.2, 0, 0, 1)` are
 * used.
 */
const CSS_DURATION = /^\d+(?:\.\d+)?m?s$/u;
const CSS_EASING = /^[a-z-]+(?:\([\w\s%+,.-]*\))?$/iu;

function motionDeclarations({ delay, duration, timingFunction }) {
  return [
    CSS_DURATION.test(duration ?? "")
      ? `transition-duration: ${duration};`
      : "",
    CSS_DURATION.test(delay ?? "") ? `transition-delay: ${delay};` : "",
    CSS_EASING.test(timingFunction ?? "")
      ? `transition-timing-function: ${timingFunction};`
      : "",
  ].filter(Boolean);
}

/*
 * Each motion token moves a dot across a track when its row is hovered or
 * focused, using the token's duration, delay and easing.
 */
function renderMotion(motion, rules) {
  let index = 0;
  const items = [];
  for (const [name, token] of motion) {
    const className = `motion-${index}`;
    index += 1;
    rules.push(`.${className} { ${motionDeclarations(token).join(" ")} }`);
    const properties = propertyList([
      ["duration", token.duration],
      ["delay", token.delay],
      ["timingFunction", token.timingFunction],
    ]);
    items.push(`<li tabindex="0">
  <div class="motion-meta"><strong>${escapeHtml(name)}</strong>${properties}</div>
  <div class="motion-track" aria-hidden="true"><span class="motion-runner ${className}"></span></div>
</li>`);
  }
  return items.length > 0 ? `<ul class="motion">${items.join("")}</ul>` : "";
}

/**
 * Turn a token name such as "button-primary" into "Button Primary".
 * @param {string} name
 * @returns {string}
 */
function displayName(name) {
  return name
    .split(/[-_\s]+/u)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

function colorDeclarations(properties) {
  const declarations = [];
  const color = (key) => cssColor(properties.get(key));
  const background = color("backgroundColor");
  if (background) {
    declarations.push(`background: ${background};`);
  }
  if (color("textColor")) {
    declarations.push(`color: ${color("textColor")};`);
  } else if (/^#(?:[\da-f]{3}|[\da-f]{6})$/iu.test(background)) {
    // Without a text color, keep the label readable on an opaque fill.
    const { luminance } = properties.get("backgroundColor");
    declarations.push(`color: ${readableText(luminance)};`);
  }
  if (color("borderColor")) {
    declarations.push(`border: 1px solid ${color("borderColor")};`);
  }
  return declarations;
}

function componentDeclarations(properties) {
  const declarations = colorDeclarations(properties);
  const dimension = (key) => cssDimension(properties.get(key));
  const typography = properties.get("typography");
  if (typography?.type === "typography") {
    declarations.push(...typographyDeclarations(typography));
  }
  // `size` sets both, unless `height` or `width` is given.
  for (const [key, property] of [
    ["rounded", "border-radius"],
    ["padding", "padding"],
    [dimension("height") ? "height" : "size", "min-height"],
    [dimension("width") ? "width" : "size", "min-width"],
  ]) {
    if (dimension(key)) {
      declarations.push(`${property}: ${dimension(key)};`);
    }
  }
  return declarations;
}

function renderComponents(components, rules) {
  let index = 0;
  const items = [];
  for (const [name, component] of components) {
    const className = `component-${index}`;
    index += 1;
    rules.push(
      `.${className} { ${componentDeclarations(component.properties).join(" ")} }`,
    );
    const properties = propertyList(
      [...component.properties].map(([property, value]) => [
        property,
        describeValue(value),
      ]),
    );
    items.push(`<li class="component">
  <div class="stage"><span class="component-sample ${className}">${escapeHtml(displayName(name))}</span></div>
  <div class="component-meta"><strong>${escapeHtml(name)}</strong>${properties}</div>
</li>`);
  }
  return items.length > 0
    ? `<ul class="components">${items.join("")}</ul>`
    : "";
}

function lineOf(text, offset) {
  let line = 1;
  for (let index = 0; index < offset && index < text.length; index += 1) {
    if (text[index] === "\n") {
      line += 1;
    }
  }
  return line;
}

function severityLabel(severity) {
  if (severity === "error") {
    return localize("Error");
  }
  if (severity === "warning") {
    return localize("Warning");
  }
  return localize("Info");
}

function countBadge(className, count, label) {
  return count > 0
    ? `<span class="badge ${className}">${escapeHtml(label)}</span>`
    : "";
}

function renderCounts({ errors, warnings, infos }) {
  // Literal strings in each call keep the l10n bundle keys easy to find.
  const badges = [
    countBadge(
      "fail",
      errors,
      errors === 1 ? localize("1 error") : localize("{0} errors", errors),
    ),
    countBadge(
      "warn",
      warnings,
      warnings === 1
        ? localize("1 warning")
        : localize("{0} warnings", warnings),
    ),
    countBadge(
      "info",
      infos,
      infos === 1
        ? localize("1 info message")
        : localize("{0} info messages", infos),
    ),
  ].join("");
  return badges ? ` <span class="counts">${badges}</span>` : "";
}

/**
 * Lint results, shown at the bottom of the preview.
 * @param {import("./analyze").Problem[]} problems
 * @param {string} text Document content, to turn offsets into line numbers.
 * @returns {string}
 */
function renderLintResults(problems, text) {
  const count = (severity) =>
    problems.filter((problem) => problem.severity === severity).length;
  const summary = {
    errors: count("error"),
    infos: count("info"),
    warnings: count("warning"),
  };
  const sorted = problems.toSorted(
    (first, second) =>
      SEVERITY_ORDER[first.severity] - SEVERITY_ORDER[second.severity] ||
      first.start - second.start,
  );
  const body =
    sorted.length > 0
      ? `<ul class="problems">${sorted
          .map(
            (problem) =>
              `<li><span class="badge ${SEVERITY_CLASS[problem.severity] ?? "info"}">${escapeHtml(severityLabel(problem.severity))}</span><span class="message">${escapeHtml(problem.message)}</span><span class="location">${escapeHtml(localize("Line {0}", lineOf(text, problem.start)))}</span></li>`,
          )
          .join("")}</ul>`
      : `<p class="no-problems">${escapeHtml(localize("No problems found."))}</p>`;
  return `<section class="card lint"><h2>${escapeHtml(localize("Lint results"))}${renderCounts(summary)}</h2>${body}</section>`;
}

/**
 * A section's tokens in the order they are written. The linter adds tokens
 * that reference another token, such as `link: "{colors.primary}"`, after
 * the others, but its symbol table keeps the written order. It also leaves
 * unitless spacing, such as `columns: 12`, out of its spacing scale, so
 * `fallback` keeps those from the symbol table.
 * @param {import("@google/design.md/linter").DesignSystemState} system
 * @param {"colors" | "rounded" | "spacing" | "typography"} name
 * @param {boolean} [fallback] Keep tokens the section's scale left out.
 * @returns {Map<string, unknown>}
 */
function writtenOrder(system, name, fallback = false) {
  const scale = system[name];
  const written = [...system.symbolTable]
    .filter(([path]) => path.startsWith(`${name}.`))
    .map(([path, value]) => [path.slice(name.length + 1), value])
    .filter(([token]) => fallback || scale.has(token))
    .map(([token, value]) => [token, scale.get(token) ?? value]);
  // A repeated key keeps its first position, so this only adds what's missing.
  return new Map([...written, ...scale]);
}

function renderReport(report, rules, options) {
  const system = report.designSystem;
  const colors = writtenOrder(system, "colors");
  const typography = writtenOrder(system, "typography");
  const spacing = writtenOrder(system, "spacing", true);
  const rounded = writtenOrder(system, "rounded");
  const motion = system.motion ?? new Map();
  return [
    `<header><h1>${escapeHtml(system.name ?? "DESIGN.md")}</h1>`,
    system.description
      ? `<p class="description">${escapeHtml(system.description)}</p>`
      : "",
    "</header>",
    section(
      localize("Colors"),
      renderColors(colors, rules, options),
      colors.size,
    ),
    section(
      localize("Typography"),
      renderTypography(typography, rules),
      typography.size,
    ),
    section(
      localize("Spacing"),
      renderScale(spacing, "spacing", rules),
      spacing.size,
    ),
    section(
      localize("Rounded"),
      renderScale(rounded, "rounded", rules),
      rounded.size,
    ),
    section(localize("Motion"), renderMotion(motion, rules), motion.size),
    section(
      localize("Components"),
      renderComponents(system.components, rules),
      system.components.size,
    ),
  ].join("\n");
}

/**
 * Build the preview webview HTML for a DESIGN.md document.
 * @param {object} options
 * @param {string} options.text Raw document content.
 * @param {import("@google/design.md/linter").LintReport | null} options.report
 * @param {import("./analyze").Problem[]} [options.problems] Lint problems
 * listed at the bottom of the preview.
 * @param {boolean} [options.showLintResults] List the lint results at the
 * bottom. Off when validation is disabled in settings. Defaults to true.
 * @param {boolean} [options.contrastBadges] Show the on-white and on-black
 * contrast badges under each color. Defaults to false.
 * @param {string} options.css Stylesheet contents.
 * @param {string} options.nonce CSP nonce for the inline stylesheet and script.
 * @param {string} options.cspSource Webview CSP source.
 * @param {string} [options.lang] VS Code display language for the `lang`
 * attribute. Defaults to "en".
 * @param {string} [options.documentUri] The previewed document's URI, kept in
 * the webview state so the preview can be restored after a window reload.
 * @param {(src: string) => string | undefined} [options.resolveImage] Maps an
 * image `src` in the prose to a URL the webview can load. Returning undefined
 * keeps the original `src`.
 * @returns {string}
 */
function buildPreviewHtml({
  text,
  report,
  problems = [],
  showLintResults = true,
  contrastBadges = false,
  css,
  nonce,
  cspSource,
  lang = "en",
  documentUri = "",
  resolveImage,
}) {
  const rules = [];
  const body = report
    ? renderReport(report, rules, { contrastBadges })
    : parseErrorHtml();
  const prose = renderProse(text, rules, resolveImage);
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src ${cspSource} https: data:; font-src ${cspSource} https:;">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(localize("DESIGN.md Preview"))}</title>
<style nonce="${nonce}">
${css}
${rules.join("\n")}
</style>
</head>
<body data-uri="${escapeHtml(documentUri)}">
<main>
${body}
${prose}
${showLintResults ? renderLintResults(problems, text) : ""}
</main>
<script nonce="${nonce}">
${PREVIEW_SCRIPT}
</script>
</body>
</html>`;
}

module.exports = { buildPreviewHtml, escapeHtml, relativeImagePath };
