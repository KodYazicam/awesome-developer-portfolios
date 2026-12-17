import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  END_MARKER,
  JSON_PATH,
  START_MARKER,
  STATS_END_MARKER,
  STATS_START_MARKER,
  TOC_END_MARKER,
  TOC_START_MARKER,
  buildTable,
  coerceValue,
  escapeCell,
  generate,
  markerRanges,
  parseYamlList,
  renderBlock,
  renderJson,
  renderStats,
  renderToc,
  runGenerate,
  sortByName,
  uniqueByUrl,
  updateReadme,
} from "../scripts/generate.mjs";

const WITH_MARKERS = `intro

<!-- UNIQUE:START -->
<!-- UNIQUE:END -->

<!-- STATS:START -->
<!-- STATS:END -->

<!-- TOC:START -->
<!-- TOC:END -->
`;

const SAMPLE = `# comment
- url: "https://a.dev/"
  name: "a.dev"
  developer: "Ada"
  stack: "React"
  openSource: false
- url: https://b.dev/
  name: b.dev
  developer: 'Bob'
  github: "https://github.com/bob/b"
  openSource: true
`;

test("parses list items and scalar types", () => {
  const items = parseYamlList(SAMPLE);
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], {
    url: "https://a.dev/",
    name: "a.dev",
    developer: "Ada",
    stack: "React",
    openSource: false,
  });
  assert.equal(items[1].openSource, true);
  assert.equal(items[1].developer, "Bob");
});

test("keeps colons inside quoted values", () => {
  const items = parseYamlList('- url: "https://x.dev/"\n  name: "x: y"\n');
  assert.equal(items[0].name, "x: y");
});

test("accepts empty files", () => {
  assert.deepEqual(parseYamlList(""), []);
  assert.deepEqual(parseYamlList("\n# only a comment\n"), []);
});

test("rejects duplicate keys", () => {
  assert.throws(
    () => parseYamlList("- url: a\n  url: b\n"),
    /duplicate key "url" in item starting at line 1/,
  );
});

test("rejects a property outside a list item", () => {
  assert.throws(() => parseYamlList("  url: a\n"), /property outside a list item/);
});

test("rejects malformed lines instead of skipping them", () => {
  assert.throws(() => parseYamlList("- url: a\nthis is not yaml\n"), /expected "- key: value"/);
});

test("rejects tabs used for indentation", () => {
  assert.throws(() => parseYamlList("- url: a\n\tname: b\n"), /tabs are not allowed/);
});

test("rejects unterminated quotes", () => {
  assert.throws(() => coerceValue('"abc', 3), /unterminated double-quoted value/);
  assert.throws(() => coerceValue("'abc", 4), /unterminated single-quoted value/);
});

test("rejects invalid double-quoted values", () => {
  assert.throws(() => coerceValue('"\\q"', 7), /line 7: invalid double-quoted value/);
});

test("escapeCell escapes pipes, backslashes and newlines", () => {
  assert.equal(escapeCell("a|b"), "a\\|b");
  assert.equal(escapeCell("a\\b"), "a\\\\b");
  assert.equal(escapeCell("a\nb"), "a b");
  assert.equal(escapeCell(undefined), "");
});

test("uniqueByUrl keeps the first occurrence", () => {
  const items = uniqueByUrl([
    { url: "https://a.dev/", name: "first" },
    { url: "https://a.dev/", name: "second" },
    { url: "https://b.dev/", name: "third" },
  ]);
  assert.deepEqual(items.map((item) => item.name), ["first", "third"]);
});

test("sortByName breaks ties with the URL", () => {
  const items = sortByName([
    { name: "same", url: "https://b.dev/" },
    { name: "same", url: "https://a.dev/" },
  ]);
  assert.deepEqual(items.map((item) => item.url), ["https://a.dev/", "https://b.dev/"]);
});

test("buildTable renders one row per item and escapes cells", () => {
  const table = buildTable([
    { name: "a|b", url: "https://a.dev/", developer: "Ada", stack: "React", style: "Minimal", openSource: true, github: "https://github.com/ada/a" },
    { name: "c", url: "https://c.dev/", developer: "Cy", openSource: false },
  ]);
  const lines = table.split("\n");
  assert.equal(lines.length, 4);
  assert.match(lines[0], /^\| Site \| Developer \| Stack \| Style \| Open source \|$/);
  assert.match(lines[2], /a\\\|b/);
  assert.match(lines[2], /\[🔓\]\(https:\/\/github\.com\/ada\/a\)/);
  assert.match(lines[3], /❌/);
});

test("buildTable marks a repository that shares its name with a live site", () => {
  const table = buildTable([
    { name: "ada.dev", url: "https://ada.dev/", developer: "Ada", openSource: true, github: "https://github.com/ada/site" },
    { name: "ada.dev", url: "https://github.com/ada/site", developer: "Ada", openSource: true, github: "https://github.com/ada/site" },
  ]);
  assert.match(table, /\[ada\.dev\]\(https:\/\/ada\.dev\/\)/);
  assert.match(table, /\[ada\.dev \(source\)\]\(https:\/\/github\.com\/ada\/site\)/);
});

test("buildTable compares names case-insensitively and keeps repository-only names", () => {
  const table = buildTable([
    { name: "Ada.dev", url: "https://ada.dev/", developer: "Ada", openSource: false },
    { name: "ada.DEV", url: "https://github.com/ada/site", developer: "Ada", openSource: true, github: "https://github.com/ada/site" },
    { name: "Template", url: "https://github.com/ada/template", developer: "Ada", openSource: true, github: "https://github.com/ada/template" },
  ]);
  assert.match(table, /\[ada\.DEV \(source\)\]/);
  assert.match(table, /\[Template\]\(https:\/\/github\.com\/ada\/template\)/);
});

test("generated block has the marker structure", () => {
  const block = renderBlock([{ name: "a", url: "https://a.dev/", developer: "Ada", openSource: false }]);
  assert.ok(block.startsWith("<!-- UNIQUE:START -->\n## Unique sites (1)"));
  assert.ok(block.endsWith("<!-- UNIQUE:END -->"));
});

test("updateReadme replaces only the marker block", () => {
  const readme = "before\n<!-- UNIQUE:START -->\nold\n<!-- UNIQUE:END -->\nafter\n";
  const next = updateReadme(readme, "<!-- UNIQUE:START -->\nnew\n<!-- UNIQUE:END -->");
  assert.equal(next, "before\n<!-- UNIQUE:START -->\nnew\n<!-- UNIQUE:END -->\nafter\n");
});

test("updateReadme appends the block when markers are absent", () => {
  const next = updateReadme("hello", "<!-- UNIQUE:START -->\nnew\n<!-- UNIQUE:END -->");
  assert.equal(next, "hello\n\n<!-- UNIQUE:START -->\nnew\n<!-- UNIQUE:END -->\n");
});

test("updateReadme rejects a lone marker", () => {
  assert.throws(() => updateReadme("<!-- UNIQUE:START -->\nx", "block"), /only one of the UNIQUE markers/);
});

test("updateReadme rejects repeated marker blocks", () => {
  const readme = "<!-- UNIQUE:START -->\na\n<!-- UNIQUE:END -->\n<!-- UNIQUE:START -->\nb\n<!-- UNIQUE:END -->\n";
  assert.throws(() => updateReadme(readme, "block"), /more than one UNIQUE marker block/);
});

test("renderJson keeps the canonical key order and drops undefined fields", () => {
  const json = renderJson([
    { openSource: false, name: "b", url: "https://b.dev/", extra: "ignored" },
    { name: "a", url: "https://a.dev/", developer: "Ada", stack: "React", openSource: true },
  ]);
  assert.ok(json.endsWith("\n"));
  const parsed = JSON.parse(json);
  assert.equal(parsed.count, 2);
  assert.deepEqual(Object.keys(parsed.portfolios[0]), ["url", "name", "openSource"]);
  assert.deepEqual(parsed.portfolios[1], {
    url: "https://a.dev/",
    name: "a",
    developer: "Ada",
    stack: "React",
    openSource: true,
  });
  assert.equal(renderJson([]), '{\n  "count": 0,\n  "portfolios": []\n}\n');
});

test("generate is idempotent", () => {
  const first = generate(WITH_MARKERS, SAMPLE);
  const second = generate(first.readme, SAMPLE);
  assert.equal(second.readme, first.readme);
  assert.equal(first.items.length, 2);
});

test("generate requires the STATS marker block", () => {
  assert.throws(() => generate("intro\n", SAMPLE), /README.md is missing the STATS marker block/);
});

test("generate requires the TOC marker block", () => {
  const readme = `${STATS_START_MARKER}\n${STATS_END_MARKER}\n\n${START_MARKER}\n${END_MARKER}\n`;
  assert.throws(() => generate(readme, SAMPLE), /README.md is missing the TOC marker block/);
});

test("markerRanges finds every marker pair with 1-based inclusive lines", () => {
  const text = "a\n<!-- X -->\nb\n<!-- Y -->\nc\n<!-- X -->\nd\n<!-- Y -->\n";
  assert.deepEqual(markerRanges(text, [["<!-- X -->", "<!-- Y -->"]]), [
    [2, 4],
    [6, 8],
  ]);
});

test("renderToc nests h2 and h3 headings with their GitHub anchors", () => {
  const toc = renderToc(`# Title

## 🛠️ By Tech Stack

### ⚛️ React

## Legend
`);
  assert.equal(
    toc,
    [
      TOC_START_MARKER,
      "- [🛠️ By Tech Stack](#️-by-tech-stack)",
      "  - [⚛️ React](#️-react)",
      "- [Legend](#legend)",
      TOC_END_MARKER,
    ].join("\n"),
  );
});

test("renderToc skips the ToC heading, fenced code and generated blocks", () => {
  const readme = `## Table of Contents

<!-- TOC:START -->
- [old](#old)
<!-- TOC:END -->

<!-- UNIQUE:START -->
## Unique sites (1)
<!-- UNIQUE:END -->

\`\`\`
## Not a heading
\`\`\`

## Real
`;
  assert.equal(renderToc(readme), `${TOC_START_MARKER}\n- [Real](#real)\n${TOC_END_MARKER}`);
});

test("renderToc escapes brackets in a heading", () => {
  assert.match(renderToc("## Portfolios [2026]\n"), /\[Portfolios \\\[2026\\\]\]/);
});

test("renderToc skips the generated blocks when a fence shifts the line numbers", () => {
  const readme = `## Table of Contents

<!-- TOC:START -->
- [old](#old)
<!-- TOC:END -->

\`\`\`
## Not a heading
\`\`\`

<!-- UNIQUE:START -->
## Unique sites (1)
<!-- UNIQUE:END -->

## Real
`;
  assert.equal(renderToc(readme), `${TOC_START_MARKER}\n- [Real](#real)\n${TOC_END_MARKER}`);
});

test("runGenerate writes the README and --check reports staleness", () => {
  const root = mkdtempSync(join(tmpdir(), "adp-generate-"));
  mkdirSync(join(root, "data"));
  writeFileSync(join(root, "data/portfolios.yml"), SAMPLE);
  writeFileSync(join(root, "README.md"), WITH_MARKERS);
  assert.equal(runGenerate({ root, check: true }).ok, false);
  const written = runGenerate({ root });
  assert.equal(written.ok, true);
  assert.match(written.message, /unique sites: 2/);
  assert.equal(runGenerate({ root, check: true }).ok, true);
  assert.match(readFileSync(join(root, "README.md"), "utf8"), /## Unique sites \(2\)/);
  assert.equal(JSON.parse(readFileSync(join(root, JSON_PATH), "utf8")).count, 2);
  writeFileSync(join(root, JSON_PATH), "{}\n");
  const stale = runGenerate({ root, check: true });
  assert.equal(stale.ok, false);
  assert.match(stale.message, /data\/portfolios\.json is out of date/);
  runGenerate({ root });
  const readmePath = join(root, "README.md");
  writeFileSync(
    readmePath,
    readFileSync(readmePath, "utf8").replace(TOC_START_MARKER, `${TOC_START_MARKER}\n- [stale](#stale)`),
  );
  const staleToc = runGenerate({ root, check: true });
  assert.equal(staleToc.ok, false);
  assert.match(staleToc.message, /README\.md is out of date/);
});

test("runGenerate reports an unreadable JSON export instead of ignoring it", () => {
  const root = mkdtempSync(join(tmpdir(), "adp-generate-"));
  mkdirSync(join(root, "data"));
  writeFileSync(join(root, "data/portfolios.yml"), SAMPLE);
  writeFileSync(join(root, "README.md"), WITH_MARKERS);
  mkdirSync(join(root, JSON_PATH));
  const result = runGenerate({ root, check: true });
  assert.equal(result.ok, false);
  assert.match(result.message, /generate failed: EISDIR/);
});

test("runGenerate reports a missing README instead of throwing", () => {
  const result = runGenerate({ root: mkdtempSync(join(tmpdir(), "adp-generate-")) });
  assert.equal(result.ok, false);
  assert.match(result.message, /generate failed: ENOENT/);
});

test("renderStats counts entries, open source entries, stacks and styles", () => {
  const items = [
    { stack: "Vue.js", openSource: true, style: "Minimal" },
    { stack: "HTML/CSS", openSource: true, style: "Creative" },
    { stack: "React, Vue", openSource: false },
  ];
  const block = renderStats(items);
  assert.ok(block.startsWith(STATS_START_MARKER));
  assert.ok(block.endsWith(STATS_END_MARKER));
  assert.match(block, /Entries-3-blueviolet/);
  assert.match(block, /Open_Source-2-success/);
  assert.match(block, /Tech_Stacks-4-blue/);
  assert.match(block, /Design_Styles-2-orange/);
});
