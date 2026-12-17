#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { headings, isTocHeading } from "./markdown.mjs";

export const START_MARKER = "<!-- UNIQUE:START -->";
export const END_MARKER = "<!-- UNIQUE:END -->";
export const STATS_START_MARKER = "<!-- STATS:START -->";
export const STATS_END_MARKER = "<!-- STATS:END -->";
export const TOC_START_MARKER = "<!-- TOC:START -->";
export const TOC_END_MARKER = "<!-- TOC:END -->";

/** Machine-readable export of the index, written next to the YAML source. */
export const JSON_PATH = "data/portfolios.json";
export const JSON_KEYS = ["url", "name", "developer", "stack", "style", "features", "stars", "price", "github", "openSource"];

const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;

/**
 * Convert one raw YAML scalar into a string or boolean.
 * Only the small subset used by data/portfolios.yml is supported.
 */
export function coerceValue(raw, lineNumber = 0) {
  const value = String(raw).trim();
  if (value === "true") return true;
  if (value === "false") return false;
  if (value.startsWith('"')) {
    if (value.length < 2 || !value.endsWith('"')) {
      throw new Error(`line ${lineNumber}: unterminated double-quoted value`);
    }
    try {
      return JSON.parse(value);
    } catch {
      throw new Error(`line ${lineNumber}: invalid double-quoted value`);
    }
  }
  if (value.startsWith("'")) {
    if (value.length < 2 || !value.endsWith("'")) {
      throw new Error(`line ${lineNumber}: unterminated single-quoted value`);
    }
    return value.slice(1, -1).replaceAll("''", "'");
  }
  return value;
}

function parsePair(text, item, lineNumber, itemStart) {
  const colon = text.indexOf(":");
  if (colon === -1) throw new Error(`line ${lineNumber}: expected "key: value"`);
  const key = text.slice(0, colon).trim();
  if (!KEY_PATTERN.test(key)) throw new Error(`line ${lineNumber}: invalid key "${key}"`);
  if (Object.hasOwn(item, key)) {
    throw new Error(`line ${lineNumber}: duplicate key "${key}" in item starting at line ${itemStart}`);
  }
  item[key] = coerceValue(text.slice(colon + 1), lineNumber);
}

/**
 * Parse the small YAML subset used by data/portfolios.yml:
 * a top-level list of flat string/boolean maps. Unlike a full YAML parser,
 * this rejects malformed lines instead of silently skipping them.
 */
export function parseYamlList(text) {
  const items = [];
  let current = null;
  let currentStart = 0;
  const lines = String(text).split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineNumber = index + 1;
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (line.startsWith("\t")) throw new Error(`line ${lineNumber}: tabs are not allowed for indentation`);
    if (line.startsWith("- ")) {
      if (current) items.push(current);
      current = {};
      currentStart = lineNumber;
      parsePair(line.slice(2), current, lineNumber, currentStart);
      continue;
    }
    if (/^\s/.test(line)) {
      if (!current) throw new Error(`line ${lineNumber}: property outside a list item`);
      parsePair(line.trim(), current, lineNumber, currentStart);
      continue;
    }
    throw new Error(`line ${lineNumber}: expected "- key: value" or an indented property`);
  }
  if (current) items.push(current);
  return items;
}

/** Make a value safe inside a GitHub-flavored Markdown table cell. */
export function escapeCell(value) {
  return String(value ?? "")
    .replaceAll("\\", "\\\\")
    .replace(/\r?\n/g, " ")
    .replaceAll("|", "\\|")
    .trim();
}

/** Drop repeated URLs, keeping the first occurrence. */
export function uniqueByUrl(items) {
  const seen = new Set();
  const unique = [];
  for (const item of items) {
    const url = String(item.url ?? "").trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    unique.push(item);
  }
  return unique;
}

/** Sort by name, then URL so the output never depends on input order. */
export function sortByName(items) {
  return [...items].sort(
    (a, b) =>
      String(a.name ?? "").localeCompare(String(b.name ?? ""), "en") ||
      String(a.url ?? "").localeCompare(String(b.url ?? ""), "en"),
  );
}

/** True when the entry URL points at a GitHub repository rather than a live site. */
function isRepositoryUrl(url) {
  return /^https:\/\/github\.com\/[^/]+\/[^/]+/i.test(String(url ?? ""));
}

export function buildTable(items) {
  const lines = [
    "| Site | Developer | Stack | Style | Open source |",
    "| --- | --- | --- | --- | :---: |",
  ];
  const liveNames = new Set(
    items.filter((item) => !isRepositoryUrl(item.url)).map((item) => String(item.name ?? "").trim().toLowerCase()),
  );
  for (const item of items) {
    const name = String(item.name ?? "");
    // A live site and its repository would otherwise show the same label twice.
    const label = isRepositoryUrl(item.url) && liveNames.has(name.trim().toLowerCase()) ? `${name} (source)` : name;
    const site = `[${escapeCell(label)}](${item.url})`;
    const openSource = item.openSource && item.github ? `[🔓](${item.github})` : "❌";
    lines.push(
      `| ${site} | ${escapeCell(item.developer)} | ${escapeCell(item.stack)} | ${escapeCell(item.style)} | ${openSource} |`,
    );
  }
  return lines.join("\n");
}

export function renderBlock(items) {
  return [
    START_MARKER,
    `## Unique sites (${items.length})`,
    "",
    "Same URL listed once. Categories above may repeat a site.",
    "",
    buildTable(items),
    END_MARKER,
  ].join("\n");
}

/**
 * Replace the block between two markers. When both markers are missing the
 * block is appended, unless `append` is false, which keeps optional blocks
 * from being dumped at the end of the document.
 */
export function updateBlock(readme, startMarker, endMarker, block, { append = true, label = "generated" } = {}) {
  const text = String(readme);
  const starts = text.split(startMarker).length - 1;
  const ends = text.split(endMarker).length - 1;
  if (starts > 1 || ends > 1) {
    throw new Error(`README.md has more than one ${label} marker block`);
  }
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker);
  if (start !== -1 && end !== -1 && end > start) {
    return text.slice(0, start) + block + text.slice(end + endMarker.length);
  }
  if (start !== -1 || end !== -1) {
    throw new Error(`README.md has only one of the ${label} markers`);
  }
  if (!append) throw new Error(`README.md is missing the ${label} marker block`);
  return `${text.trimEnd()}\n\n${block}\n`;
}

/** Replace the unique-sites block in README.md, or append it when missing. */
export function updateReadme(readme, block) {
  return updateBlock(readme, START_MARKER, END_MARKER, block, { label: "UNIQUE" });
}

const TOC_LEVELS = new Set([2, 3]);

/** Line ranges (1-based, inclusive) covered by each start/end marker pair. */
export function markerRanges(markdown, pairs) {
  const ranges = [];
  for (const [startMarker, endMarker] of pairs) {
    let start = null;
    String(markdown)
      .split(/\r?\n/)
      .forEach((line, index) => {
        if (line.includes(startMarker)) start = index + 1;
        else if (line.includes(endMarker) && start !== null) {
          ranges.push([start, index + 1]);
          start = null;
        }
      });
  }
  return ranges;
}

/**
 * The table of contents, generated from the h2/h3 headings: one nested list
 * entry per heading with its GitHub anchor. The ToC itself and the generated
 * marker blocks are skipped, and Markdown brackets in a heading are escaped.
 */
export function renderToc(markdown) {
  const ranges = markerRanges(markdown, [
    [TOC_START_MARKER, TOC_END_MARKER],
    [START_MARKER, END_MARKER],
    [STATS_START_MARKER, STATS_END_MARKER],
  ]);
  const lines = [TOC_START_MARKER];
  for (const heading of headings(markdown)) {
    if (!TOC_LEVELS.has(heading.level) || isTocHeading(heading)) continue;
    if (ranges.some(([start, end]) => heading.line >= start && heading.line <= end)) continue;
    const label = heading.text.replace(/([\[\]])/g, "\\$1");
    lines.push(`${heading.level === 3 ? "  " : ""}- [${label}](#${heading.slug})`);
  }
  lines.push(TOC_END_MARKER);
  return lines.join("\n");
}

/** Count technologies, splitting combined values and folding "Vue.js" into "vue". */
export function distinctStacks(items) {
  const stacks = new Set();
  for (const item of items) {
    for (const raw of String(item.stack ?? "").split(/[,/&]/)) {
      const stack = raw.trim().toLowerCase().replace(/\.js$/, "");
      if (stack) stacks.add(stack);
    }
  }
  return stacks;
}

/**
 * The index as JSON, for consumers that should not have to parse the YAML
 * subset: canonical key order, optional fields omitted, two-space indentation
 * and a trailing newline so the output is byte-for-byte reproducible.
 */
export function renderJson(items) {
  const portfolios = items.map((item) => {
    const entry = {};
    for (const key of JSON_KEYS) {
      if (item[key] !== undefined) entry[key] = item[key];
    }
    return entry;
  });
  return `${JSON.stringify({ count: portfolios.length, portfolios }, null, 2)}\n`;
}

/** The stats table at the top of README.md, derived from the data. */
export function renderStats(items) {
  const entries = items.length;
  const openSource = items.filter((item) => item.openSource === true).length;
  const stacks = distinctStacks(items).size;
  const styles = new Set(items.map((item) => String(item.style ?? "").trim()).filter(Boolean)).size;
  const cell = (badge, alt, value, caption) =>
    [
      '<td align="center" width="25%">',
      `<img src="${badge}" alt="${alt}"/>`,
      `<br/><strong>${value}</strong>`,
      `<br/><sub>${caption}</sub>`,
      "</td>",
    ].join("\n");
  return [
    STATS_START_MARKER,
    "<table>",
    "<tr>",
    cell(
      `https://img.shields.io/badge/Entries-${entries}-blueviolet?style=for-the-badge&logo=folder`,
      `${entries} entries`,
      entries,
      "Curated entries",
    ),
    cell(
      `https://img.shields.io/badge/Open_Source-${openSource}-success?style=for-the-badge&logo=github`,
      `${openSource} open source`,
      openSource,
      "With a public repository",
    ),
    cell(
      `https://img.shields.io/badge/Tech_Stacks-${stacks}-blue?style=for-the-badge&logo=code`,
      `${stacks} tech stacks`,
      stacks,
      "Different technologies",
    ),
    cell(
      `https://img.shields.io/badge/Design_Styles-${styles}-orange?style=for-the-badge&logo=palette`,
      `${styles} design styles`,
      styles,
      "Design categories",
    ),
    "</tr>",
    "</table>",
    STATS_END_MARKER,
  ].join("\n");
}

/** Pure end-to-end transform used by both the CLI and the tests. */
export function generate(readme, yamlText) {
  const items = sortByName(uniqueByUrl(parseYamlList(yamlText)));
  const withUnique = updateReadme(readme, renderBlock(items));
  const withStats = updateBlock(withUnique, STATS_START_MARKER, STATS_END_MARKER, renderStats(items), {
    append: false,
    label: "STATS",
  });
  return {
    items,
    readme: updateBlock(withStats, TOC_START_MARKER, TOC_END_MARKER, renderToc(withStats), {
      append: false,
      label: "TOC",
    }),
    json: renderJson(items),
  };
}

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Regenerate README.md under `root`, or only check it with `check`.
 * Returns `{ ok, message }` so the CLI and the tests share one code path.
 */
export function runGenerate({ root = DEFAULT_ROOT, check = false } = {}) {
  try {
    const readmePath = join(root, "README.md");
    const jsonPath = join(root, JSON_PATH);
    const current = readFileSync(readmePath, "utf8");
    const { items, readme, json } = generate(current, readFileSync(join(root, "data/portfolios.yml"), "utf8"));
    if (check) {
      let currentJson = null;
      try {
        currentJson = readFileSync(jsonPath, "utf8");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      const stale = [];
      if (readme !== current) stale.push("README.md");
      if (currentJson !== json) stale.push(JSON_PATH);
      if (stale.length) {
        return {
          ok: false,
          message: `${stale.join(" and ")} ${stale.length > 1 ? "are" : "is"} out of date; run "npm run generate" and commit the result`,
        };
      }
      return { ok: true, message: `README.md and ${JSON_PATH} are up to date (${items.length} unique sites)` };
    }
    writeFileSync(readmePath, readme);
    writeFileSync(jsonPath, json);
    return { ok: true, message: `wrote README.md and ${JSON_PATH} (unique sites: ${items.length})` };
  } catch (error) {
    return { ok: false, message: `generate failed: ${error.message}` };
  }
}

function main() {
  const result = runGenerate({ check: process.argv.includes("--check") });
  if (result.ok) console.log(result.message);
  else {
    console.error(result.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
