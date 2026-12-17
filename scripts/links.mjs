#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** Files checked by the Link check workflow; keep in sync with .github/workflows/links.yml. */
export const LINK_FILES = ["README.md", "CONTRIBUTING.md", "SECURITY.md", "CODE_OF_CONDUCT.md", "data/portfolios.yml"];

const USER_AGENT = "awesome-developer-portfolios-link-check (+https://github.com/KodYazicam/awesome-developer-portfolios)";
const URL_PATTERN = /https?:\/\/[^\s<>"'`\]]+/g;
const HEAD_REJECTED = [403, 405, 501];
const PERMANENT = [404, 410];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Drop trailing Markdown punctuation and unbalanced closing brackets from a raw match. */
export function cleanUrl(raw) {
  let url = String(raw);
  for (;;) {
    const before = url;
    url = url.replace(/[.,;:!?*_~]+$/, "");
    while (url.endsWith(")") && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) {
      url = url.slice(0, -1);
    }
    if (url === before) return url;
  }
}

/** Prose outside fenced code blocks, with inline code spans removed. */
export function proseText(text) {
  const lines = [];
  let inFence = false;
  for (const line of String(text).split(/\r?\n/)) {
    if (line.trimStart().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) lines.push(line.replace(/`[^`]*`/g, ""));
  }
  return lines.join("\n");
}

/** Unique http(s) URLs in a document, in first-seen order. */
export function extractUrls(text) {
  const urls = [];
  const seen = new Set();
  for (const match of proseText(text).matchAll(URL_PATTERN)) {
    const url = cleanUrl(match[0]);
    if (seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

/**
 * RegExp patterns from the `exclude = [...]` array in lychee.toml, so the
 * local check skips the same hosts as the workflow. Basic TOML strings are
 * JSON-compatible in this file, hence the JSON.parse with a fallback.
 */
export function parseLycheeExcludes(text) {
  const patterns = [];
  let inArray = false;
  for (const line of String(text).split(/\r?\n/)) {
    const code = line.replace(/(^|\s)#.*$/, "");
    if (!inArray && !/^\s*exclude\s*=\s*\[/.test(code)) continue;
    inArray = true;
    for (const match of code.matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
      let value;
      try {
        value = JSON.parse(`"${match[1]}"`);
      } catch {
        value = match[1].replaceAll("\\\\", "\\");
      }
      patterns.push(new RegExp(value));
    }
    if (code.replace(/"(?:[^"\\]|\\.)*"/g, "").includes("]")) inArray = false;
  }
  return patterns;
}

/** True when a URL matches one of the lychee exclusion patterns. */
export function isExcluded(url, patterns) {
  return patterns.some((pattern) => pattern.test(url));
}

/** Unique, sorted URLs from several documents, minus the excluded ones. */
export function collectUrls(texts, excludes = []) {
  const urls = new Set();
  for (const text of texts) {
    for (const url of extractUrls(text)) {
      if (!isExcluded(url, excludes)) urls.add(url);
    }
  }
  return [...urls].sort();
}

function isOk(status) {
  return (status >= 200 && status <= 299) || status === 429;
}

async function request(url, method, { fetchImpl, timeoutMs }) {
  const response = await fetchImpl(url, {
    method,
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { "user-agent": USER_AGENT },
  });
  if (method === "GET" && response.body) {
    try {
      await response.body.cancel();
    } catch {
      // The body is irrelevant; a failed cancel must not hide the status.
    }
  }
  return response;
}

/**
 * Check one URL. HEAD is tried first and GET when the server rejects HEAD;
 * transient failures (network errors, 429 and 5xx) are retried with backoff.
 */
export async function checkUrl(
  url,
  { fetchImpl = fetch, timeoutMs = 30000, retries = 2, retryWaitMs = 1000 } = {},
) {
  let result = { url, ok: false, status: null, method: null, attempts: 0, error: "not checked" };
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (attempt > 0 && retryWaitMs > 0) await sleep(retryWaitMs * attempt);
    for (const method of ["HEAD", "GET"]) {
      result = { ...result, method, attempts: attempt + 1 };
      try {
        const response = await request(url, method, { fetchImpl, timeoutMs });
        const status = response.status;
        if (isOk(status)) return { ...result, ok: true, status, error: undefined };
        result = { ...result, status, error: `HTTP ${status}` };
        if (method === "HEAD" && HEAD_REJECTED.includes(status)) continue;
        if (PERMANENT.includes(status)) return result;
        break;
      } catch (error) {
        result = {
          ...result,
          status: null,
          error: error?.name === "TimeoutError" ? `timeout after ${timeoutMs}ms` : String(error?.message ?? error),
        };
        break;
      }
    }
  }
  return result;
}

/** Check URLs with a fixed number of workers, keeping the input order. */
export async function checkUrls(urls, options = {}) {
  const { concurrency = 4, onResult } = options;
  const results = new Array(urls.length);
  let next = 0;
  async function worker() {
    while (next < urls.length) {
      const index = next;
      next += 1;
      results[index] = await checkUrl(urls[index], options);
      if (onResult) onResult(results[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(concurrency, 1), urls.length) }, worker));
  return results;
}

/** Human-readable summary of a set of check results. */
export function formatReport(results) {
  const failed = results.filter((result) => !result.ok);
  const lines = [`checked ${results.length} link(s): ${results.length - failed.length} ok, ${failed.length} failed`];
  if (failed.length) {
    lines.push("", "Failed links:");
    for (const result of failed) lines.push(`  - ${result.url} (${result.error ?? `HTTP ${result.status}`})`);
  }
  return lines.join("\n");
}

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Check every link under `root`: the files the workflow checks, with the
 * exclusions from `lychee.toml`. `fetchImpl` is injectable for the tests.
 */
export async function runLinks({
  root = DEFAULT_ROOT,
  config = "lychee.toml",
  fetchImpl = fetch,
  timeoutMs = 30000,
  retries = 2,
  retryWaitMs = 1000,
  concurrency = 4,
  json = false,
} = {}) {
  try {
    let excludes = [];
    try {
      excludes = parseLycheeExcludes(readFileSync(join(root, config), "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const texts = LINK_FILES.map((file) => readFileSync(join(root, file), "utf8"));
    const urls = collectUrls(texts, excludes);
    const results = await checkUrls(urls, { fetchImpl, timeoutMs, retries, retryWaitMs, concurrency });
    const ok = results.every((result) => result.ok);
    const message = json
      ? JSON.stringify({ checked: results.length, ok: results.filter((result) => result.ok).length, results }, null, 2)
      : formatReport(results);
    return { ok, message, results };
  } catch (error) {
    const message = `link check failed: ${error.message}`;
    return {
      ok: false,
      message: json ? JSON.stringify({ checked: 0, ok: 0, results: [], error: message }, null, 2) : message,
      results: [],
    };
  }
}

async function main() {
  let options;
  try {
    options = parseOptions();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
    return;
  }
  const result = await runLinks(options);
  if (result.ok || options.json) console.log(result.message);
  else console.error(result.message);
  if (!result.ok) process.exitCode = 1;
}

/** Parse and validate the CLI flags; throws with the usage line on a bad value. */
export function parseOptions(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      json: { type: "boolean", default: false },
      timeout: { type: "string", default: "30" },
      concurrency: { type: "string", default: "4" },
      config: { type: "string", default: "lychee.toml" },
    },
  });
  const timeoutMs = Number(values.timeout) * 1000;
  const concurrency = Number(values.concurrency);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("usage: npm run links -- [--json] [--timeout SECONDS] [--concurrency N] [--config FILE]");
  }
  return { json: values.json, timeoutMs, concurrency, config: values.config };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
