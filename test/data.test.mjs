import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { JSON_KEYS, parseYamlList } from "../scripts/generate.mjs";
import { CANONICAL_STYLES, REQUIRED_KEYS, validate } from "../scripts/validate.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const README = readFileSync(join(root, "README.md"), "utf8");
const YAML = readFileSync(join(root, "data/portfolios.yml"), "utf8");
const SCHEMA = JSON.parse(readFileSync(join(root, "data/portfolios.schema.json"), "utf8"));
const EXPORT = JSON.parse(readFileSync(join(root, "data/portfolios.json"), "utf8"));

test("the real README and data file validate", () => {
  assert.deepEqual(validate(README, YAML), []);
});

test("the real data file is not empty", () => {
  assert.ok(parseYamlList(YAML).length > 0);
});

test("the JSON export schema matches the generator contract", () => {
  assert.equal(SCHEMA.type, "object");
  assert.deepEqual(Object.keys(SCHEMA.properties).sort(), ["count", "portfolios"]);
  const entry = SCHEMA.properties.portfolios.items;
  assert.equal(entry.type, "object");
  assert.equal(entry.additionalProperties, false);
  // Key order is canonical, so compare the arrays without sorting.
  assert.deepEqual(Object.keys(entry.properties), JSON_KEYS);
  assert.deepEqual(entry.required, REQUIRED_KEYS);
  assert.deepEqual(entry.properties.style.enum, CANONICAL_STYLES);
});

test("data/portfolios.json follows its schema", () => {
  assert.equal(EXPORT.count, EXPORT.portfolios.length);
  const entry = SCHEMA.properties.portfolios.items;
  for (const portfolio of EXPORT.portfolios) {
    const at = portfolio.url ?? "entry without url";
    for (const key of Object.keys(portfolio)) {
      assert.ok(entry.properties[key], `${at}: unknown key "${key}"`);
    }
    for (const key of entry.required) {
      assert.notEqual(portfolio[key], undefined, `${at}: missing required key "${key}"`);
    }
    for (const [key, value] of Object.entries(portfolio)) {
      const expected = entry.properties[key].type === "integer" ? "number" : entry.properties[key].type;
      assert.equal(typeof value, expected, `${at}: "${key}" must be a ${expected}`);
    }
    assert.match(portfolio.url, /^https?:\/\//, `${at}: url must be http(s)`);
  }
});
