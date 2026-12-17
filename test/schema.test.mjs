import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jsonType, runSchema, supportedKeywords, unsupportedKeywords, validateInstance } from "../scripts/schema.mjs";

const SCHEMA = {
  type: "object",
  required: ["count", "portfolios"],
  additionalProperties: false,
  properties: {
    count: { type: "integer", minimum: 0 },
    portfolios: {
      type: "array",
      items: {
        type: "object",
        required: ["url", "name", "openSource"],
        additionalProperties: false,
        properties: {
          url: { type: "string", pattern: "^https?://" },
          name: { type: "string", minLength: 1 },
          style: { type: "string", enum: ["3D", "Minimal"] },
          openSource: { type: "boolean" },
        },
      },
    },
  },
};

const VALID = {
  count: 1,
  portfolios: [{ url: "https://a.dev/", name: "a.dev", style: "Minimal", openSource: false }],
};

/** Temp root with the schema and the export under data/, as runSchema expects them. */
function fixture(instance, schema = SCHEMA) {
  const root = mkdtempSync(join(tmpdir(), "adp-schema-"));
  mkdirSync(join(root, "data"));
  writeFileSync(join(root, "data/portfolios.schema.json"), JSON.stringify(schema));
  writeFileSync(join(root, "data/portfolios.json"), typeof instance === "string" ? instance : JSON.stringify(instance));
  return root;
}

test("jsonType tells arrays, null and integers apart from objects and numbers", () => {
  assert.equal(jsonType([]), "array");
  assert.equal(jsonType(null), "null");
  assert.equal(jsonType(3), "integer");
  assert.equal(jsonType(3.5), "number");
  assert.equal(jsonType({}), "object");
  assert.equal(jsonType("x"), "string");
  assert.equal(jsonType(true), "boolean");
});

test("validateInstance accepts a valid instance", () => {
  assert.deepEqual(validateInstance(VALID, SCHEMA), []);
});

test("validateInstance reports type mismatches with their path", () => {
  assert.deepEqual(validateInstance({ count: "one", portfolios: [] }, SCHEMA), [
    "$.count: expected integer, got string",
  ]);
  assert.deepEqual(validateInstance({ count: 0, portfolios: [{ url: 1, name: "a", openSource: true }] }, SCHEMA), [
    "$.portfolios[0].url: expected string, got integer",
  ]);
});

test("validateInstance reports missing required properties and unknown keys", () => {
  const errors = validateInstance({ portfolios: [{ url: "https://a.dev/", name: "a", openSource: true, extra: 1 }] }, SCHEMA);
  assert.deepEqual(errors, [
    '$: missing required property "count"',
    '$.portfolios[0]: unexpected property "extra"',
  ]);
});

test("validateInstance enforces an additionalProperties schema on extra properties", () => {
  const schema = {
    type: "object",
    properties: { known: { type: "string" } },
    additionalProperties: { type: "string", minLength: 1 },
  };
  assert.deepEqual(validateInstance({ known: "a", extra: "ok" }, schema), []);
  assert.deepEqual(validateInstance({ known: "a", extra: 1 }, schema), ["$.extra: expected string, got integer"]);
  assert.deepEqual(validateInstance({ extra: "" }, schema), ['$.extra: "" is shorter than 1 character(s)']);
});

test("validateInstance reports enum, pattern, minLength and minimum violations", () => {
  const errors = validateInstance(
    { count: -1, portfolios: [{ url: "ftp://a.dev/", name: "", style: "Bento", openSource: true }] },
    SCHEMA,
  );
  assert.deepEqual(errors, [
    "$.count: -1 is less than the minimum 0",
    '$.portfolios[0].url: "ftp://a.dev/" does not match ^https?://',
    '$.portfolios[0].name: "" is shorter than 1 character(s)',
    '$.portfolios[0].style: "Bento" is not one of "3D", "Minimal"',
  ]);
});

test("validateInstance stops at a type mismatch instead of cascading", () => {
  assert.deepEqual(validateInstance("not an object", SCHEMA), ["$: expected object, got string"]);
  assert.deepEqual(validateInstance(1, { type: "number" }), []);
  assert.deepEqual(validateInstance(null, { type: ["string", "null"] }), []);
});

test("supportedKeywords documents the implemented subset", () => {
  const keywords = supportedKeywords();
  for (const keyword of [
    "type",
    "enum",
    "pattern",
    "minLength",
    "minimum",
    "required",
    "properties",
    "additionalProperties",
    "items",
  ]) {
    assert.ok(keywords.includes(keyword), keyword);
  }
  assert.ok(!keywords.includes("format"), "format is an annotation, not enforced");
});

test("runSchema passes on the real repository", () => {
  const result = runSchema();
  assert.equal(result.ok, true);
  assert.match(result.message, /matches data\/portfolios\.schema\.json \(\d+ entries\)/);
});

test("unsupportedKeywords finds keywords the validator does not implement", () => {
  assert.deepEqual(unsupportedKeywords(SCHEMA), []);
  const extended = {
    type: "object",
    properties: {
      items: { type: "array", uniqueItems: true, items: { type: "string", maxLength: 5 } },
      other: { type: "string", anyOf: [{ minLength: 1 }] },
    },
  };
  assert.deepEqual(unsupportedKeywords(extended), [
    "$.properties.items.uniqueItems",
    "$.properties.items.items.maxLength",
    "$.properties.other.anyOf",
  ]);
});

test("unsupportedKeywords reports tuple-form items", () => {
  assert.deepEqual(unsupportedKeywords({ type: "array", items: [{ type: "string" }] }), ["$.items (tuple form)"]);
  assert.deepEqual(unsupportedKeywords({ type: "array", items: { type: "string" } }), []);
});

test("runSchema refuses a schema keyword it would silently ignore", () => {
  const schema = {
    ...SCHEMA,
    properties: { ...SCHEMA.properties, count: { ...SCHEMA.properties.count, exclusiveMinimum: 0 } },
  };
  const result = runSchema({ root: fixture(VALID, schema) });
  assert.equal(result.ok, false);
  assert.match(
    result.message,
    /uses keyword\(s\) the validator does not enforce: \$\.properties\.count\.exclusiveMinimum/,
  );
});

test("runSchema refuses tuple-form items", () => {
  const schema = {
    type: "object",
    properties: { portfolios: { type: "array", items: [{ type: "object" }] } },
  };
  const result = runSchema({ root: fixture({ count: 0, portfolios: [] }, schema) });
  assert.equal(result.ok, false);
  assert.match(
    result.message,
    /uses keyword\(s\) the validator does not enforce: \$\.properties\.portfolios\.items \(tuple form\)/,
  );
});

test("runSchema reports a count that does not match the portfolios", () => {
  const root = fixture({ count: 2, portfolios: [{}] }, { type: "object" });
  const result = runSchema({ root });
  assert.equal(result.ok, false);
  assert.match(result.message, /does not match data\/portfolios\.schema\.json/);
  assert.match(result.message, /\$\.count: 2 does not match the 1 entries in portfolios/);
});

test("runSchema reports invalid JSON instead of throwing", () => {
  const result = runSchema({ root: fixture("{ not json") });
  assert.equal(result.ok, false);
  assert.match(result.message, /schema check failed:/);
});

test("runSchema reports a missing file instead of throwing", () => {
  const result = runSchema({ root: mkdtempSync(join(tmpdir(), "adp-schema-")) });
  assert.equal(result.ok, false);
  assert.match(result.message, /schema check failed: ENOENT/);
});
