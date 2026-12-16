#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseYamlList, renderBlock, sortByName, uniqueByUrl } from "./generate.mjs";

export const ALLOWED_KEYS = new Set([
  "url",
  "name",
  "developer",
  "stack",
  "style",
  "features",
  "stars",
  "price",
  "github",
  "openSource",
]);

export const REQUIRED_KEYS = ["url", "name", "developer", "openSource"];

const TEXT_KEYS = ["name", "developer", "stack", "style", "features", "stars", "price"];
const URL_PATTERN = /^https?:\/\/[^\s<>()]+$/;
const GITHUB_REPO_PATTERN = /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+$/;

/**
 * Check every entry against the documented schema and cross-entry invariants.
 * Returns a list of human readable errors; empty means valid.
 */
export function validateItems(items) {
  const errors = [];
  const seen = new Map();
  items.forEach((item, index) => {
    const at = `item #${index + 1}${item.name ? ` (${item.name})` : ""}`;
    for (const key of Object.keys(item)) {
      if (!ALLOWED_KEYS.has(key)) errors.push(`${at}: unknown key "${key}"`);
    }
    for (const key of REQUIRED_KEYS) {
      if (item[key] === undefined || item[key] === "") errors.push(`${at}: missing required key "${key}"`);
    }
    if (item.url !== undefined) {
      if (typeof item.url !== "string" || !URL_PATTERN.test(item.url)) {
        errors.push(`${at}: url must be an http(s) URL without spaces or parentheses`);
      } else if (seen.has(item.url)) {
        errors.push(`${at}: duplicate url "${item.url}" (also item #${seen.get(item.url)})`);
      } else {
        seen.set(item.url, index + 1);
      }
    }
    for (const key of TEXT_KEYS) {
      if (item[key] === undefined) continue;
      if (typeof item[key] !== "string" || !item[key].trim()) {
        errors.push(`${at}: "${key}" must be a non-empty string`);
      } else if (/[\r\n]/.test(item[key])) {
        errors.push(`${at}: "${key}" must be a single line`);
      } else if (item[key].includes("](")) {
        errors.push(`${at}: "${key}" must not contain a Markdown link`);
      }
    }
    if (typeof item.openSource !== "boolean") {
      errors.push(`${at}: "openSource" must be true or false`);
    }
    if (item.github !== undefined) {
      if (typeof item.github !== "string" || !GITHUB_REPO_PATTERN.test(item.github)) {
        errors.push(`${at}: "github" must be a https://github.com/owner/repo URL`);
      }
      if (item.openSource !== true) {
        errors.push(`${at}: "openSource" must be true when "github" is set`);
      }
    }
    if (item.openSource === true && item.github === undefined) {
      errors.push(`${at}: "github" is required when "openSource" is true`);
    }
  });
  return errors;
}

/** Compare URLs ignoring www., a trailing slash, .git and fragments. */
export function normalizeUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const path = parsed.pathname.replace(/\/+$/, "").replace(/\.git$/, "");
    return `${parsed.protocol}//${host}${path}${parsed.search}`;
  } catch {
    return String(url);
  }
}

/** URLs linked from the first column of Portfolio/Template tables, before the generated block. */
export function readmeSiteUrls(readme) {
  const before = String(readme).split("<!-- UNIQUE:START -->")[0];
  const lines = before.split(/\r?\n/);
  const urls = new Set();
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line.startsWith("|")) continue;
    const separator = (lines[index + 1] ?? "").trim();
    if (!/^\|[\s:|-]+\|$/.test(separator)) continue;
    const header = line.split("|").slice(1, -1).map((cell) => cell.trim());
    if (!["Portfolio", "Template"].includes(header[0])) continue;
    let row = index + 2;
    for (; row < lines.length && lines[row].trim().startsWith("|"); row += 1) {
      const firstCell = lines[row].trim().split("|").slice(1, -1)[0] ?? "";
      const match = firstCell.match(/\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/);
      if (match) urls.add(normalizeUrl(match[1]));
    }
    index = row - 1;
  }
  return urls;
}

/** README category links and data entries must describe the same set of URLs. */
export function compareWithReadme(items, readme) {
  const errors = [];
  const dataUrls = new Set(items.map((item) => normalizeUrl(item.url)));
  const readmeUrls = readmeSiteUrls(readme);
  for (const url of readmeUrls) {
    if (!dataUrls.has(url)) errors.push(`README links ${url} but data/portfolios.yml has no entry`);
  }
  for (const url of dataUrls) {
    if (!readmeUrls.has(url)) errors.push(`data/portfolios.yml has ${url} but README never links it`);
  }
  return errors;
}

export function validate(readme, yamlText) {
  const items = parseYamlList(yamlText);
  const errors = [...validateItems(items), ...compareWithReadme(items, readme)];
  const expected = renderBlock(sortByName(uniqueByUrl(items)));
  if (!String(readme).includes(expected)) {
    errors.push('README.md generated block is stale; run "npm run generate"');
  }
  return errors;
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const errors = validate(
    readFileSync(join(root, "README.md"), "utf8"),
    readFileSync(join(root, "data/portfolios.yml"), "utf8"),
  );
  if (errors.length) {
    console.error(`validation failed with ${errors.length} error(s):`);
    for (const error of errors) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log("data/portfolios.yml and README.md are valid and in sync");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
