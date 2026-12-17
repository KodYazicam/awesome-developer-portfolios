#!/usr/bin/env node
// Enforce the JSON Schema contract of the generated export:
// data/portfolios.json must match data/portfolios.schema.json.
//
// Only the JSON Schema subset used by that file is implemented on purpose:
// type, enum, pattern, minLength, minimum, required, properties,
// additionalProperties (false or a schema) and items (a single schema, the
// 2020-12 form). Annotations ($schema, $id, title, description) and "format"
// are documentation and are ignored.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const SCHEMA_PATH = "data/portfolios.schema.json";
export const INSTANCE_PATH = "data/portfolios.json";

const ANNOTATIONS = new Set(["$schema", "$id", "title", "description", "format"]);
const KEYWORDS = new Set([
  ...ANNOTATIONS,
  "type",
  "enum",
  "pattern",
  "minLength",
  "minimum",
  "required",
  "properties",
  "additionalProperties",
  "items",
]);

/** JSON type of a value: arrays, null and integers are told apart from objects and numbers. */
export function jsonType(value) {
  if (Array.isArray(value)) return "array";
  if (value === null) return "null";
  if (Number.isInteger(value)) return "integer";
  return typeof value;
}

/** True when a value satisfies a JSON Schema type name. */
function matchesType(value, type) {
  const actual = jsonType(value);
  if (type === "number") return actual === "number" || actual === "integer";
  return actual === type;
}

/** Deep equality of two JSON values. */
function deepEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function checkNode(value, schema, path, errors) {
  if (!schema || typeof schema !== "object") return;
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.length && !types.some((type) => matchesType(value, type))) {
    errors.push(`${path}: expected ${types.join(" or ")}, got ${jsonType(value)}`);
    return;
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((option) => deepEqual(option, value))) {
    errors.push(`${path}: ${JSON.stringify(value)} is not one of ${schema.enum.map((option) => JSON.stringify(option)).join(", ")}`);
  }
  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) {
      errors.push(`${path}: ${JSON.stringify(value)} is shorter than ${schema.minLength} character(s)`);
    }
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern, "u").test(value)) {
      errors.push(`${path}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
    }
  }
  if (typeof value === "number" && typeof schema.minimum === "number" && value < schema.minimum) {
    errors.push(`${path}: ${value} is less than the minimum ${schema.minimum}`);
  }
  if (Array.isArray(value) && schema.items !== undefined) {
    value.forEach((entry, index) => checkNode(entry, schema.items, `${path}[${index}]`, errors));
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) errors.push(`${path}: missing required property "${key}"`);
    }
    const properties = schema.properties ?? {};
    for (const [key, entry] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) checkNode(entry, properties[key], `${path}.${key}`, errors);
      else if (schema.additionalProperties === false) errors.push(`${path}: unexpected property "${key}"`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
        checkNode(entry, schema.additionalProperties, `${path}.${key}`, errors);
      }
    }
  }
}

/**
 * Validate a JSON instance against a schema. Returns a list of human readable
 * errors with a JSON path; empty means the instance is valid.
 */
export function validateInstance(instance, schema) {
  const errors = [];
  checkNode(instance, schema, "$", errors);
  return errors;
}

/** Enforced schema keywords, for the tests and docs (annotations are ignored). */
export function supportedKeywords() {
  return [...KEYWORDS].filter((keyword) => !ANNOTATIONS.has(keyword));
}

/**
 * Keywords in a schema that this validator does not implement, with their JSON
 * path. A keyword that is silently ignored would make the check pass without
 * enforcing what the contract documents, so runSchema refuses them.
 */
export function unsupportedKeywords(schema) {
  const found = [];
  const walk = (node, path) => {
    if (!node || typeof node !== "object" || Array.isArray(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (!KEYWORDS.has(key)) found.push(`${path}.${key}`);
      else if (key === "items" && Array.isArray(value)) found.push(`${path}.items (tuple form)`);
      if (key === "properties" && value && typeof value === "object") {
        for (const [name, sub] of Object.entries(value)) walk(sub, `${path}.properties.${name}`);
      } else if ((key === "items" || key === "additionalProperties") && value && typeof value === "object") {
        walk(value, `${path}.${key}`);
      }
    }
  };
  walk(schema, "$");
  return found;
}

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Check data/portfolios.json against data/portfolios.schema.json under `root`,
 * including the semantic invariant that "count" matches the array length.
 * Returns `{ ok, message }` so the CLI and the tests share one code path.
 */
export function runSchema({ root = DEFAULT_ROOT } = {}) {
  try {
    const schema = JSON.parse(readFileSync(join(root, SCHEMA_PATH), "utf8"));
    const instance = JSON.parse(readFileSync(join(root, INSTANCE_PATH), "utf8"));
    const errors = validateInstance(instance, schema);
    const unsupported = unsupportedKeywords(schema);
    if (unsupported.length) {
      errors.unshift(
        `${SCHEMA_PATH} uses keyword(s) the validator does not enforce: ${unsupported.join(", ")}; implement them in scripts/schema.mjs or remove them from the schema`,
      );
    }
    if (Array.isArray(instance?.portfolios) && instance.count !== instance.portfolios.length) {
      errors.push(`$.count: ${instance.count} does not match the ${instance.portfolios.length} entries in portfolios`);
    }
    if (errors.length) {
      return {
        ok: false,
        message: `${INSTANCE_PATH} does not match ${SCHEMA_PATH}:\n${errors.map((error) => `  - ${error}`).join("\n")}`,
      };
    }
    return {
      ok: true,
      message: `${INSTANCE_PATH} matches ${SCHEMA_PATH} (${instance.count} entries)`,
    };
  } catch (error) {
    return { ok: false, message: `schema check failed: ${error.message}` };
  }
}

function main() {
  const result = runSchema();
  if (result.ok) console.log(result.message);
  else {
    console.error(result.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
