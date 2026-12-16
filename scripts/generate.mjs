#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const START_MARKER = "<!-- UNIQUE:START -->";
export const END_MARKER = "<!-- UNIQUE:END -->";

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

export function buildTable(items) {
  const lines = [
    "| Site | Developer | Stack | Style | Open source |",
    "| --- | --- | --- | --- | :---: |",
  ];
  for (const item of items) {
    const site = `[${escapeCell(item.name)}](${item.url})`;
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

/** Replace the generated block in README.md, or append it when missing. */
export function updateReadme(readme, block) {
  const starts = readme.split(START_MARKER).length - 1;
  const ends = readme.split(END_MARKER).length - 1;
  if (starts > 1 || ends > 1) {
    throw new Error("README.md has more than one UNIQUE marker block");
  }
  const start = readme.indexOf(START_MARKER);
  const end = readme.indexOf(END_MARKER);
  if (start !== -1 && end !== -1 && end > start) {
    return readme.slice(0, start) + block + readme.slice(end + END_MARKER.length);
  }
  if (start !== -1 || end !== -1) {
    throw new Error("README.md has only one of the UNIQUE markers");
  }
  return `${readme.trimEnd()}\n\n${block}\n`;
}

/** Pure end-to-end transform used by both the CLI and the tests. */
export function generate(readme, yamlText) {
  const items = sortByName(uniqueByUrl(parseYamlList(yamlText)));
  return { items, readme: updateReadme(readme, renderBlock(items)) };
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const readmePath = join(root, "README.md");
  const current = readFileSync(readmePath, "utf8");
  const { items, readme } = generate(current, readFileSync(join(root, "data/portfolios.yml"), "utf8"));
  if (process.argv.includes("--check")) {
    if (readme !== current) {
      console.error('README.md is out of date; run "npm run generate" and commit the result');
      process.exitCode = 1;
      return;
    }
    console.log(`README.md is up to date (${items.length} unique sites)`);
    return;
  }
  writeFileSync(readmePath, readme);
  console.log(`unique sites: ${items.length}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
