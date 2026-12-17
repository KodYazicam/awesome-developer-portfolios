import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseYamlList } from "../scripts/generate.mjs";
import { formatScalar, formatYaml, isFormatted, runFormat, serializeItems, splitHeader } from "../scripts/format.mjs";

const HEADER = "# Schema docs.\n# More docs.";
const UNSORTED = `${HEADER}
- url: "https://b.dev/"
  openSource: false
  name: "b.dev"
  developer: 'Bob'
- url: "https://a.dev/"
  name: "a.dev"
  developer: "Ada"
  openSource: true
`;

test("splitHeader keeps the leading comments and returns the entries", () => {
  const { header, body } = splitHeader(UNSORTED);
  assert.equal(header, HEADER);
  assert.match(body, /^- url: "https:\/\/b\.dev\/"/);
});

test("formatScalar quotes strings and leaves booleans bare", () => {
  assert.equal(formatScalar("HTML/CSS"), '"HTML/CSS"');
  assert.equal(formatScalar('say "hi"'), '"say \\"hi\\""');
  assert.equal(formatScalar(true), "true");
});

test("serializeItems uses the canonical key order and indentation", () => {
  const text = serializeItems([{ openSource: false, name: "a", url: "https://a.dev/", developer: "Ada" }]);
  assert.equal(text, '- url: "https://a.dev/"\n  name: "a"\n  developer: "Ada"\n  openSource: false\n');
});

test("formatYaml sorts entries and normalizes quoting", () => {
  const formatted = formatYaml(UNSORTED);
  assert.ok(formatted.startsWith(`${HEADER}\n- url: "https://a.dev/"`));
  assert.match(formatted, /developer: "Bob"/);
});

test("formatYaml preserves every entry", () => {
  const before = new Map(parseYamlList(UNSORTED).map((item) => [item.url, item]));
  const after = new Map(parseYamlList(formatYaml(UNSORTED)).map((item) => [item.url, item]));
  assert.equal(after.size, before.size);
  for (const [url, item] of before) assert.deepEqual(after.get(url), item);
});

test("formatYaml is idempotent", () => {
  const once = formatYaml(UNSORTED);
  assert.equal(formatYaml(once), once);
  assert.equal(isFormatted(once), true);
  assert.equal(isFormatted(UNSORTED), false);
});

test("formatYaml handles empty input", () => {
  assert.equal(formatYaml(""), "");
  assert.equal(formatYaml(`${HEADER}\n`), `${HEADER}\n`);
});

test("formatYaml refuses to drop a comment between entries", () => {
  const withComment = `${HEADER}\n- url: "https://a.dev/"\n  name: "a.dev"\n# keep me\n  developer: "Ada"\n  openSource: false\n`;
  assert.throws(() => formatYaml(withComment), /comments between entries are not kept \(found "# keep me"\)/);
});

test("runFormat reports a comment it would drop and leaves the file untouched", () => {
  const root = mkdtempSync(join(tmpdir(), "adp-format-"));
  mkdirSync(join(root, "data"));
  const path = join(root, "data/portfolios.yml");
  const withComment = `${HEADER}\n- url: "https://a.dev/"\n  name: "a.dev"\n  # keep me\n  developer: "Ada"\n  openSource: false\n`;
  writeFileSync(path, withComment);
  const result = runFormat({ root });
  assert.equal(result.ok, false);
  assert.match(result.message, /format failed: comments between entries are not kept/);
  assert.equal(readFileSync(path, "utf8"), withComment);
});

test("runFormat formats a file and --check reports its state", () => {
  const root = mkdtempSync(join(tmpdir(), "adp-format-"));
  mkdirSync(join(root, "data"));
  const path = join(root, "data/portfolios.yml");
  writeFileSync(path, UNSORTED);
  assert.equal(runFormat({ root, check: true }).ok, false);
  const written = runFormat({ root });
  assert.equal(written.ok, true);
  assert.match(written.message, /formatted 2 entries/);
  assert.equal(runFormat({ root, check: true }).ok, true);
  assert.equal(readFileSync(path, "utf8"), formatYaml(UNSORTED));
});

test("runFormat reports a missing file instead of throwing", () => {
  const result = runFormat({ root: mkdtempSync(join(tmpdir(), "adp-format-")) });
  assert.equal(result.ok, false);
  assert.match(result.message, /format failed: ENOENT/);
});
