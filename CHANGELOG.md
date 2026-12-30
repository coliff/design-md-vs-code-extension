# Changelog

## 1.1.1 - Unreleased

- **Fixed** warnings about external references, such as `` `@components/card.html` `` not existing, staying in the Problems panel and the DESIGN.md preview after the file was created, until DESIGN.md was edited. Creating, changing or deleting a file in the DESIGN.md folder, in VS Code or with another tool, now updates them.
- **Fixed** a font family whose name ends like a generic family, such as `Microsoft Sans Serif` or `Noto Serif`, getting no `sans-serif` fallback in the DESIGN.md preview, so its sample fell back to the browser's serif font when the font wasn't installed.
- **Fixed** **New DESIGN.md File** always creating the file in the first folder of a multi-root workspace. It now asks which folder to use.
- **Fixed** **New DESIGN.md File** failing with a generic error in a folder that can't be written to. It now says why the file couldn't be created.
- **Fixed** a font family with a word that starts with a digit, such as `Source Sans 3` or `Press Start 2P`, being ignored by the DESIGN.md preview, along with its fallback.
- **Fixed** choosing a token completion with the cursor in the middle of a reference, such as `{colors.pri|mary}`, leaving the rest of the old name behind. The whole reference is now replaced.
- **Fixed** problems about a token whose name has a dot, such as `0.5` under `spacing`, being shown on the first line. They're now shown on the token.
- **Fixed** a broken reference used twice in one component having both of its problems shown on the first use. Each use now gets its own.
- **Fixed** problems about a reference inside a referenced Markdown file, such as `` `@docs/buttons.md` ``, being shown on the first line. They're now shown on the reference to that file.
- **Fixed** package versions in the prose, such as `` `@angular/core@17.3` ``, being shown as links to a file.
- **Fixed** numbers in the front matter table of VS Code's Markdown preview losing their trailing zeros, such as `version: 1.0` being shown as `1`.

## 1.1.0 - 2026-12-19

- **Updated** the `@google/design.md` linter from 0.4.0 to 0.5.0, which adds:
  - **Motion tokens**, such as `motion: { state-change: { duration: 100ms, timingFunction: ease-out } }`. They're validated, completed and shown on hover, and the DESIGN.md preview has a Motion section where hovering a token plays its timing. Like typography tokens, a motion token written as a single value, or one with no properties yet, is reported once on its key.
  - **Motion & Micro-interaction** and **Voice & Content Strategy** sections, which the section order checks and **Fix Section Order** now know about. The starter template and `design-sections` snippet include them, and there's a new `design-motion` snippet.
  - **Grouped tokens**, such as `colors.brand.primary` or `typography.sm.headline`, in `colors`, `typography`, `rounded` and `spacing`. References to them resolve, and the preview shows them by their path.
  - **External references** to files in the prose, such as `` `@components/button.html#button-primary` ``. A reference that leaves the DESIGN.md folder is an error, and one to a missing file or anchor is a warning, shown on the reference itself. They're also links that open the file.
  - Typography font sizes and letter spacing written as a plain number, such as `fontSize: 16`, are now reported by the linter itself, as an error on the property.
- **Fixed** a typography token or component with no properties yet, such as `card:` while it's being typed, emptying the DESIGN.md preview and hovers and showing "Unexpected error during model building" on the first line. It's now a warning on its key, and the other tokens are still read.
- **Fixed** a typography token's `fontFeature` and `fontVariation` being ignored by the DESIGN.md preview. The sample text now uses them, and they're listed with the token's other properties.
- **Fixed** `oklch()`, `oklab()`, `lab()`, `lch()` and `hwb()` colors getting no swatch in the DESIGN.md preview's prose or in the front matter table of VS Code's Markdown preview.
- **Fixed** font names with letters outside A to Z, such as `Söhne` or `游ゴシック`, being mangled in the DESIGN.md preview, so the sample text didn't use the font. A font list holding a name written only in such letters lost its whole `font-family`.
- **Fixed** a font family with an unmatched quote, such as `Font'Name`, breaking the styles of every typography sample and component after it in the DESIGN.md preview.
- **Fixed** a repeated key in the front matter replacing the whole front matter table in VS Code's Markdown preview with a YAML error. Like the rest of the extension, the table now uses the first definition, and the duplicate is still reported in the Problems panel.
- **Fixed** `hsl()` colors with a negative or signed hue, such as `hsl(-30 80% 50%)`, getting no swatch in the front matter table of VS Code's Markdown preview.
- **Fixed** a component dimension written as a plain number, such as `padding: 16` or `height: 40`, being ignored by the DESIGN.md preview without a word. It's now a warning on the value, suggesting a unit such as `16px`.
- **Fixed** a component's `size` being ignored by the DESIGN.md preview. It now sets the sample's height and width, unless `height` or `width` is also given.
- **Fixed** tokens that reference another token, such as `link: "{colors.primary}"`, being moved to the end of their section in the DESIGN.md preview. They now show where they're written.
- **Fixed** problems about the `omitted` list, such as an unknown section name, being shown on the first line or on the `omitted` key. They're now shown on the entry they're about.
- **Fixed** spacing tokens written as unitless numbers, such as `columns: 12`, which the spec allows, being left out of the DESIGN.md preview. A spacing section holding only such tokens no longer reports "No 'spacing' section defined" either.
- **Improved** translucent color swatches in the DESIGN.md preview, such as `#ffffff1a`. They now show over a checkerboard so their transparency is visible, and the "Aa" sample stays readable in dark themes.
- **Fixed** a unitless line height such as `lineHeight: 1.5`, which the spec recommends, being ignored. The DESIGN.md preview now applies it, and hovers and completions show it.
- **Fixed** a `rounded` value written as a plain number, such as `none: 0`, being ignored without a word, which made references like `{rounded.none}` report that they don't resolve. It's now a warning on the value, suggesting a unit such as `0px`.

## 1.0.8 - 2026-12-02

- **Fixed** a typography property written directly under `typography:`, such as `font-family: Open Sans`, showing a warning for every character of its value, all on the first line. It's now one error on the key, suggesting to put it inside a named token such as `body` as `fontFamily`.
- **Fixed** the same per-character warnings for a typography token, a component, or a whole `colors`, `typography`, `rounded`, `spacing` or `components` section written as a single value or a list instead of a group.
- **Fixed** "Timed out while searching for 'workspaceContains' pattern" messages at startup in large workspaces. The extension now only checks the top level of each workspace folder for a DESIGN.md at startup. It still loads as soon as you open a DESIGN.md or run one of its commands.

## 1.0.7 - 2026-11-29

- **Fixed** **Fix Section Order** erasing repeated keys in the front matter. They're now kept, so the duplicate-key error still shows what to fix.
- **Fixed** a duplicate key in a fenced `yaml` code block emptying the DESIGN.md preview and hovers. Like in the front matter, the first definition is used, and each duplicate is reported on its key.
- **Fixed** YAML syntax errors, such as a missing closing quote or a tab used for indentation, always being shown on the first line. They're now shown on the line with the error.
- **Fixed** token completions not appearing while typing a quoted reference such as `textColor: "{` before the closing quote is typed. Hovers on references also keep working while the line being edited is incomplete.
- **Fixed** a single duplicate key in the front matter emptying the DESIGN.md preview and making every token hover say "Unresolved reference". The first definition is used, and the duplicate is still reported as an error.
- **Fixed** the DESIGN.md preview of a new, unsaved file no longer updating once the file is saved. The preview now follows the saved file.
- **Fixed** false contrast warnings for components with a translucent background or text color, such as `#ffffff1a`. Their contrast depends on what's behind them, so they're no longer checked. The preview's on-white and on-black contrast badges now measure translucent colors as they look over white and black.
- **Fixed** table column alignment being lost in the DESIGN.md preview.
- **Fixed** the DESIGN.md preview not updating when its file is changed outside the editor, such as by Git or an AI agent, after the file's editor tab was closed.
- **Fixed** color swatches in the DESIGN.md preview's prose for things that aren't colors, such as "issue #123", "#2024" or "#cafe". Short hex codes of only digits or only letters get a swatch only when they repeat one character, like `#000` or `#fff`.
- **Fixed** **Fix Section Order** leaving no blank line after the moved section when the file doesn't end with a newline.
- **Fixed** tokens defined in fenced `yaml` code blocks instead of the front matter only being partly supported. Problems in those blocks are now shown on the token they're about instead of the first line, and the blocks get color swatches, the color picker, token completions and hovers.

## 1.0.6 - 2026-11-28

- **Fixed** the DESIGN.md preview no longer updating after its file, or a folder holding it, is renamed or moved. The preview now follows the file, and its tab title shows the new name.
- **Fixed** the `design-` snippets appearing in every Markdown file, such as README.md. They're now only offered in DESIGN.md files.
- **Fixed** the DESIGN.md preview jumping back to the top every time you edit the file. It now keeps its scroll position.
- **Fixed** images with relative paths, such as `./logo.png`, not loading in the DESIGN.md preview. Paths starting with `/` resolve from the workspace folder.
- **Fixed** DESIGN.md previews closing when the window reloads. They now reopen with the window.
- **Fixed** DESIGN.md previews not updating after a settings change once the file's editor tab was closed.
- **Fixed** the color picker turning lowercase hex values such as `#1a73e8` into uppercase. It now keeps the case the value was written in.
- **Fixed** hovers showing "Unresolved reference" for braces in the Markdown body that aren't tokens, such as `{user.name}` in a code sample. References in the body that resolve to a token still show their value.
- **Fixed** the DESIGN.md preview listing lint results when validation is turned off with `designMd.validate.enable`.
- **Fixed** the DESIGN.md preview reloading, and validation re-running, every time the file is saved even though nothing changed.

## 1.0.5 - 2026-11-25

- **Fixed** duplicate, out-of-date problems in the Problems panel for DESIGN.md files under Git. The copies VS Code opens for diffs and change markers in the gutter are no longer linted.
- **Fixed** **Fix Section Order** adding an extra blank line at the end of files with Windows (CRLF) line endings.
- **Fixed** **Fix Section Order** attempting to edit read-only `git:` copies of DESIGN.md instead of warning the user to open the workspace file.
- **Fixed** **New DESIGN.md File** treating every `workspace.fs.stat` failure as “file missing”, which could try to overwrite when the path was actually inaccessible.
- **Fixed** the lint result counts in the preview reading "1 errors", "1 warnings" or "2 info". They now say "1 error", "1 warning" and "2 info messages".
- **Fixed** validation for DESIGN.md files opened from Remote Repositories (`vscode-vfs` URIs) so they are linted again in the Problems panel.
- **Fixed** **Validate DESIGN.md** opening an empty Problems panel without any message when the active editor shows a read-only `git:` copy of the file (for example from the diff or Timeline views).
- **Fixed** **Validate DESIGN.md** opening the Problems panel when validation is turned off in settings, without explaining why no DESIGN.md diagnostics appear.

## 1.0.4 - 2026-11-24

- **Color swatch** in the hover for color token references such as `{colors.primary}`, shown next to the resolved hex value.
- **Color swatches** in the DESIGN.md preview's prose. Hex, `rgb()` and `hsl()` colors written in the Markdown body, such as "Strictly white (#FFFFFF)", now show a small swatch. Code spans, code blocks and links are left as they are.
- **Fixed** inline color swatches in the editor only appearing for `colors`. Hex values anywhere in the front matter, such as `components.alert-primary.backgroundColor`, now get a swatch and color picker.

## 1.0.3 - 2026-11-23

- **Redesigned** the DESIGN.md preview: each section sits on its own card, colors show an "Aa" sample on the swatch, typography lists its properties next to the sample, and components render as a live preview built from their tokens.
- **Lint results** now appear at the bottom of the preview, listing each problem with its severity and line. Error, warning and info counts are only shown when they are above zero.
- **New setting** `designMd.preview.contrastBadges` shows the on-white and on-black contrast badges under each color swatch. It is off by default.
- **Fixed** low contrast of token values such as hex codes in the DESIGN.md preview and the built-in Markdown preview.
- **Fixed** low text contrast on the pass, warning and fail badges in the DESIGN.md preview. They now meet WCAG AA (4.5:1) in light and dark themes.
- **Fixed** color swatches and nested tables not appearing in VS Code's built-in Markdown preview (Ctrl+Shift+V) for DESIGN.md files.
- **Localization** in French, German, Italian, Japanese and Spanish for commands, settings, diagnostics, quick fixes, notifications and the preview. The extension follows VS Code's display language.

## 1.0.2 - 2026-11-23

- **Localization** in Japanese for commands, settings, diagnostics, quick fixes, notifications and the preview. The extension follows VS Code's display language.
- **Bug fixes**

## 1.0.1 - 2026-11-23

- **Quick fixes** to add a missing `name` to the front matter and to reorder sections into the spec's canonical order.
- **File size optimizations**
- **Bug fixes**

## 1.0.0 - 2026-11-23

Initial release.

- **Color swatches** and a color picker for every hex value under `colors`.
- **Completions** for `{colors.primary}` style token references inside the front matter.
- **Front matter checks** for a missing or empty `name` and duplicate keys, each flagged on the exact line.
- **Hovers** that show the resolved value of a token reference.
- **Live preview** with color swatches and contrast ratios, typography samples, spacing and radius scales, components, and the rendered prose.
- **Markdown preview** shows the front matter as a table, with color swatches for hex values, CSS colors, and `{colors.*}` references.
- **New DESIGN.md File** command that creates a spec-valid starter file.
- **Snippets** for front matter, tokens, components and the standard sections (type `design-`).
- **Validation** with the official [`@google/design.md`](https://www.npmjs.com/package/@google/design.md) linter, shown in the Problems panel as you type. Contrast-ratio warnings can be turned off with `designMd.validate.contrastRatio`.
