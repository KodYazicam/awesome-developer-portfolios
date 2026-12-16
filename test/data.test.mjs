import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseYamlList } from "../scripts/generate.mjs";
import { validate } from "../scripts/validate.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const README = readFileSync(join(root, "README.md"), "utf8");
const YAML = readFileSync(join(root, "data/portfolios.yml"), "utf8");

test("the real README and data file validate", () => {
  assert.deepEqual(validate(README, YAML), []);
});

test("the real data file is not empty", () => {
  assert.ok(parseYamlList(YAML).length > 0);
});
