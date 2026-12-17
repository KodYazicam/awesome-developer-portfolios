#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseYamlList, sortByName } from "./generate.mjs";

/** Canonical key order, mirroring the schema comment at the top of the file. */
export const KEY_ORDER = [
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
];

/** Split the leading comment block (the schema documentation) from the entries. */
export function splitHeader(text) {
  const lines = String(text).split(/\r?\n/);
  let index = 0;
  while (index < lines.length && (lines[index].trim() === "" || lines[index].trimStart().startsWith("#"))) {
    index += 1;
  }
  return { header: lines.slice(0, index).join("\n").trimEnd(), body: lines.slice(index).join("\n") };
}

function orderedKeys(item) {
  const known = KEY_ORDER.filter((key) => Object.hasOwn(item, key));
  const extra = Object.keys(item).filter((key) => !KEY_ORDER.includes(key)).sort();
  return [...known, ...extra];
}

/** Write one scalar the way the file does: booleans bare, everything else double quoted. */
export function formatScalar(value) {
  if (typeof value === "boolean") return String(value);
  return JSON.stringify(String(value));
}

export function serializeItems(items) {
  if (!items.length) return "";
  return `${items
    .map((item) => {
      const keys = orderedKeys(item);
      return keys
        .map((key, index) => `${index === 0 ? "- " : "  "}${key}: ${formatScalar(item[key])}`)
        .join("\n");
    })
    .join("\n")}\n`;
}

/** Sort the entries and normalize quoting while keeping the header comment. */
export function formatYaml(text) {
  const { header, body } = splitHeader(text);
  const comment = body.split(/\r?\n/).find((line) => line.trimStart().startsWith("#"));
  if (comment !== undefined) {
    throw new Error(
      `comments between entries are not kept (found "${comment.trim()}"); move it to the top of the file`,
    );
  }
  const formatted = serializeItems(sortByName(parseYamlList(body)));
  if (!header) return formatted;
  return formatted ? `${header}\n${formatted}` : `${header}\n`;
}

export function isFormatted(text) {
  return formatYaml(text) === text;
}

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Format data/portfolios.yml under `root`, or only check it with `check`.
 * Returns `{ ok, message }` so the CLI and the tests share one code path.
 */
export function runFormat({ root = DEFAULT_ROOT, check = false } = {}) {
  try {
    const path = join(root, "data/portfolios.yml");
    const current = readFileSync(path, "utf8");
    if (check) {
      if (!isFormatted(current)) {
        return { ok: false, message: 'data/portfolios.yml is not formatted; run "npm run format" and commit the result' };
      }
      return { ok: true, message: "data/portfolios.yml is formatted" };
    }
    const formatted = formatYaml(current);
    writeFileSync(path, formatted);
    return { ok: true, message: `formatted ${parseYamlList(formatted).length} entries` };
  } catch (error) {
    return { ok: false, message: `format failed: ${error.message}` };
  }
}

function main() {
  const result = runFormat({ check: process.argv.includes("--check") });
  if (result.ok) console.log(result.message);
  else {
    console.error(result.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
