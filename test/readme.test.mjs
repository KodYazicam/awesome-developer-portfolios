import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const README = readFileSync(join(root, "README.md"), "utf8");

/**
 * Heading slug the way GitHub renders anchors: lowercase, punctuation and
 * symbols dropped, spaces replaced with hyphens. Marks are kept, which is why
 * an emoji with a variation selector (for example "⚛️") leaves one behind.
 */
export function githubSlug(text) {
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");
}

/** Lines of a Markdown document that are not inside a fenced code block. */
export function proseLines(markdown) {
  const lines = [];
  let inFence = false;
  for (const line of String(markdown).split(/\r?\n/)) {
    if (line.trimStart().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) lines.push(line);
  }
  return lines;
}

/** Anchors of all headings in document order. */
export function headingSlugs(markdown) {
  return proseLines(markdown)
    .map((line) => line.match(/^#{1,6}\s+(.*)$/))
    .filter(Boolean)
    .map((match) => githubSlug(match[1]));
}

/** In-page link targets such as [React](#-react). */
export function anchorTargets(markdown) {
  const targets = [];
  for (const line of proseLines(markdown)) {
    for (const match of line.matchAll(/\]\(#([^)]+)\)/g)) targets.push(match[1]);
  }
  return targets;
}

/** Rows of every Markdown table, grouped so one table can be checked at a time. */
export function tables(markdown) {
  const lines = proseLines(markdown);
  const groups = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line.startsWith("|")) continue;
    const separator = (lines[index + 1] ?? "").trim();
    if (!/^\|[\s:|-]+\|$/.test(separator)) continue;
    const rows = [line];
    let row = index + 2;
    for (; row < lines.length && lines[row].trim().startsWith("|"); row += 1) {
      rows.push(lines[row].trim());
    }
    groups.push(rows);
    index = row - 1;
  }
  return groups;
}

test("githubSlug matches GitHub anchors, including emoji with variation selectors", () => {
  assert.equal(githubSlug("⚛️ React"), "️-react");
  assert.equal(githubSlug("🕹️ Retro & Vintage"), "️-retro--vintage");
  assert.equal(githubSlug("🛠️ By Tech Stack"), "️-by-tech-stack");
  assert.equal(githubSlug("With Blog"), "with-blog");
});

test("README heading anchors are unique", () => {
  const slugs = headingSlugs(README);
  assert.equal(new Set(slugs).size, slugs.length, "two headings produce the same anchor");
});

test("every README anchor link resolves to a heading", () => {
  const slugs = new Set(headingSlugs(README));
  const broken = anchorTargets(README).filter((target) => !slugs.has(target));
  assert.deepEqual(broken, [], `broken anchors: ${broken.map((anchor) => `#${anchor}`).join(", ")}`);
});

test("README tables have a consistent number of cells", () => {
  const problems = [];
  for (const rows of tables(README)) {
    const expected = rows[0].split("|").length - 2;
    rows.forEach((row, index) => {
      const cells = row.split("|").length - 2;
      if (cells !== expected) problems.push(`row ${index + 1} of a table has ${cells} cells, header has ${expected}`);
    });
  }
  assert.deepEqual(problems, []);
});

test("no README table repeats the same first cell", () => {
  const problems = [];
  for (const rows of tables(README)) {
    const seen = new Set();
    for (const row of rows.slice(2)) {
      const first = row.split("|")[1].trim();
      if (seen.has(first)) problems.push(first);
      seen.add(first);
    }
  }
  assert.deepEqual(problems, []);
});
