import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { JSON_KEYS, parseYamlList } from "../scripts/generate.mjs";
import { KEY_ORDER } from "../scripts/format.mjs";
import { LINK_FILES } from "../scripts/links.mjs";
import { ALLOWED_KEYS, CANONICAL_STYLES, REQUIRED_KEYS, markdownTables } from "../scripts/validate.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const sorted = (values) => [...values].sort();

const schema = JSON.parse(read("data/portfolios.schema.json"));
const itemSchema = schema.properties.portfolios.items;
const contributing = read("CONTRIBUTING.md");
const dataHeader = read("data/portfolios.yml")
  .split(/\r?\n/)
  .filter((line) => line.trimStart().startsWith("#"))
  .join("\n");

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

/** Emoji of a text, one grapheme at a time so a variation selector stays attached. */
function iconsIn(text) {
  return [...graphemes.segment(String(text))]
    .map(({ segment }) => segment)
    .filter((segment) => /\p{Extended_Pictographic}/u.test(segment));
}

/** The icon -> meaning rows of the first table whose first column is "Icon". */
function iconLegend(markdown) {
  const table = markdownTables(markdown).find((entry) => entry.header[0] === "Icon");
  assert.ok(table, "the document has an Icon table");
  const icons = table.rows.map((row) => row[0]);
  assert.ok(icons.length > 0, "the Icon table has rows");
  assert.equal(new Set(icons).size, icons.length, "the Icon table lists each icon once");
  return new Map(table.rows.map((row) => [row[0], row[1]]));
}

/** Backticked values after "One of" in the CONTRIBUTING style row. */
function documentedStyles() {
  const match = contributing.match(/One of ((?:`[^`]+`(?:, )?)+)/);
  assert.ok(match, "CONTRIBUTING.md documents the style values");
  return [...match[1].matchAll(/`([^`]+)`/g)].map((token) => token[1]);
}

/** File arguments of the lychee step in the link workflow. */
function workflowLinkFiles() {
  const args = read(".github/workflows/links.yml").match(/args: (.*)/)[1];
  return args
    .split(/\s+/)
    .filter((token) => /\.(?:md|ya?ml)$/.test(token) && !token.startsWith("--"));
}

test("the entry keys agree across the validator, the generator, the formatter and the schema", () => {
  assert.deepEqual(sorted(ALLOWED_KEYS), sorted(JSON_KEYS));
  assert.deepEqual(sorted(KEY_ORDER), sorted(JSON_KEYS));
  assert.deepEqual(sorted(Object.keys(itemSchema.properties)), sorted(JSON_KEYS));
});

test("the schema requires exactly the keys the validator requires", () => {
  assert.deepEqual(sorted(itemSchema.required), sorted(REQUIRED_KEYS));
});

test("the style values agree across the validator, the schema, CONTRIBUTING and the data header", () => {
  assert.deepEqual(sorted(itemSchema.properties.style.enum), sorted(CANONICAL_STYLES));
  assert.deepEqual(sorted(documentedStyles()), sorted(CANONICAL_STYLES));
  for (const style of CANONICAL_STYLES) {
    assert.ok(dataHeader.includes(style), `data/portfolios.yml header documents "${style}"`);
  }
});

test("every style in the data is canonical", () => {
  const items = parseYamlList(read("data/portfolios.yml"));
  for (const item of items) {
    if (item.style !== undefined) assert.ok(CANONICAL_STYLES.includes(item.style), `${item.name}: ${item.style}`);
  }
});

test("the README legend and the CONTRIBUTING icon table agree", () => {
  const readme = iconLegend(read("README.md"));
  const contributingLegend = iconLegend(contributing);
  assert.deepEqual(sorted(readme.keys()), sorted(contributingLegend.keys()));
  for (const [icon, meaning] of readme) {
    assert.equal(contributingLegend.get(icon), meaning, `${icon} means the same thing in both documents`);
  }
});

test("every icon in the first column of a README table is in the legend", () => {
  const readme = read("README.md");
  const legend = new Set(iconLegend(readme).keys());
  const used = new Set();
  for (const table of markdownTables(readme)) {
    for (const row of table.rows) {
      // Drop the link label: only the badge icons around it are interesting.
      const label = String(row[0] ?? "").replace(/\[[^\]]*\]\([^)]*\)/g, "");
      for (const icon of iconsIn(label)) used.add(icon);
    }
  }
  const undocumented = [...used].filter((icon) => !legend.has(icon));
  assert.deepEqual(undocumented, [], `undocumented icons: ${undocumented.join(" ")}`);
});

test("the local link checker checks the same files as the workflow", () => {
  assert.deepEqual(sorted(workflowLinkFiles()), sorted(LINK_FILES));
});

test("workflow actions are pinned to full commit SHAs with a version comment", () => {
  const directory = join(ROOT, ".github/workflows");
  for (const file of readdirSync(directory)) {
    const text = read(join(".github/workflows", file));
    for (const line of text.split(/\r?\n/).filter((entry) => /^\s*(?:-\s*)?uses:/.test(entry))) {
      const ref = line.match(/uses:\s*(\S+)/)[1];
      if (ref.startsWith("./")) continue;
      const [action, version] = ref.split("@");
      assert.match(version, /^[0-9a-f]{40}$/, `${file}: ${action} is pinned to a commit SHA`);
      assert.match(line, /# v\d+$/, `${file}: ${action} keeps the "# vN" comment Dependabot updates`);
    }
  }
});

test("the schema is self-describing: every property has a description", () => {
  const walk = (node, path) => {
    for (const [key, property] of Object.entries(node.properties ?? {})) {
      assert.equal(typeof property.description, "string", `${path}${key} has a description`);
      walk(property, `${path}${key}.`);
    }
    if (node.items) walk(node.items, `${path}[].`);
  };
  assert.equal(typeof schema.description, "string");
  walk(schema, "$.");
});
