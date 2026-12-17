import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkUrl,
  checkUrls,
  cleanUrl,
  collectUrls,
  extractUrls,
  formatReport,
  isExcluded,
  parseLycheeExcludes,
  parseOptions,
  runLinks,
} from "../scripts/links.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const response = (status) => ({ status });

/** A fetch stand-in that records calls and delegates to `handler`. */
function fakeFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, method: options.method });
    return handler(url, options, calls);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

test("cleanUrl drops trailing punctuation and unbalanced brackets", () => {
  assert.equal(cleanUrl("https://a.dev/)."), "https://a.dev/");
  assert.equal(cleanUrl("https://a.dev/,"), "https://a.dev/");
  assert.equal(cleanUrl("https://a.dev/)**"), "https://a.dev/");
  assert.equal(cleanUrl("https://a.dev/x_(y)"), "https://a.dev/x_(y)");
});

test("extractUrls keeps nested badge links and reference labels apart", () => {
  const text = [
    "[![badge](https://img.shields.io/badge/x)](https://github.com/a/b)",
    "[FAQ](https://www.contributor-covenant.org/faq)][FAQ]",
  ].join("\n");
  assert.deepEqual(extractUrls(text), ["https://img.shields.io/badge/x", "https://github.com/a/b", "https://www.contributor-covenant.org/faq"]);
});

test("extractUrls dedupes and ignores code examples", () => {
  const text = "[a](https://a.dev/) and https://a.dev/ again\n`https://fake.dev/`\n```\nhttps://fenced.dev/\n```\n";
  assert.deepEqual(extractUrls(text), ["https://a.dev/"]);
});

test("extractUrls ignores tilde fences and fences nested in a longer fence", () => {
  const text = "~~~\nhttps://tilde.dev/\n~~~\n````\n```\nhttps://nested.dev/\n```\n````\nhttps://real.dev/\n";
  assert.deepEqual(extractUrls(text), ["https://real.dev/"]);
});

test("parseLycheeExcludes reads the real configuration", () => {
  const patterns = parseLycheeExcludes(readFileSync(join(root, "lychee.toml"), "utf8"));
  assert.ok(patterns.length >= 6);
  assert.equal(isExcluded("https://lapa.ninja/", patterns), true);
  assert.equal(isExcluded("https://www.awwwards.com/", patterns), true);
  assert.equal(isExcluded("https://example.com/", patterns), false);
});

test("parseLycheeExcludes handles comments and escaped dots", () => {
  const toml = 'exclude = [\n  # a comment\n  "^https://a\\\\.dev/",\n]\n';
  const patterns = parseLycheeExcludes(toml);
  assert.equal(patterns.length, 1);
  assert.equal(isExcluded("https://a.dev/x", patterns), true);
  assert.equal(isExcluded("https://abdev/x", patterns), false);
});

test("parseLycheeExcludes tolerates a JSON-incompatible escape", () => {
  const patterns = parseLycheeExcludes('exclude = ["^https://a\\.dev/"]\n');
  assert.equal(isExcluded("https://a.dev/x", patterns), true);
});

test("collectUrls applies exclusions and sorts", () => {
  const urls = collectUrls(
    ["[b](https://b.dev/) [a](https://a.dev/)", "https://blocked.dev/"],
    [/^https:\/\/blocked\.dev\//],
  );
  assert.deepEqual(urls, ["https://a.dev/", "https://b.dev/"]);
});

test("checkUrl accepts a HEAD 200", async () => {
  const fetchImpl = fakeFetch(() => response(200));
  const result = await checkUrl("https://a.dev/", { fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(result.method, "HEAD");
  assert.deepEqual(fetchImpl.calls.map((call) => call.method), ["HEAD"]);
});

test("checkUrl falls back to GET when HEAD is rejected", async () => {
  let cancelled = false;
  const fetchImpl = fakeFetch((url, options) =>
    options.method === "HEAD"
      ? response(405)
      : {
          status: 200,
          body: {
            cancel: async () => {
              cancelled = true;
              throw new Error("cancel failed");
            },
          },
        },
  );
  const result = await checkUrl("https://a.dev/", { fetchImpl, retryWaitMs: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.method, "GET");
  assert.equal(cancelled, true);
});

test("checkUrl retries transient failures", async () => {
  let count = 0;
  const fetchImpl = fakeFetch(() => response(count++ < 2 ? 500 : 200));
  const result = await checkUrl("https://a.dev/", { fetchImpl, retries: 2, retryWaitMs: 1 });
  assert.equal(result.ok, true);
  assert.equal(result.attempts, 2);
});

test("checkUrl verifies a HEAD 404 with GET before giving up", async () => {
  const fetchImpl = fakeFetch(() => response(404));
  const result = await checkUrl("https://a.dev/", { fetchImpl, retryWaitMs: 0 });
  assert.equal(result.ok, false);
  assert.equal(result.status, 404);
  assert.deepEqual(
    fetchImpl.calls.map((call) => call.method),
    ["HEAD", "GET"],
  );
  assert.equal(result.attempts, 1);
});

test("checkUrl falls back to GET when HEAD fails with another status", async () => {
  const fetchImpl = fakeFetch((url, options) => response(options.method === "HEAD" ? 400 : 200));
  const result = await checkUrl("https://a.dev/", { fetchImpl, retryWaitMs: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.method, "GET");
});

test("checkUrl does not trust a HEAD 404", async () => {
  const fetchImpl = fakeFetch((url, options) => response(options.method === "HEAD" ? 404 : 200));
  const result = await checkUrl("https://a.dev/", { fetchImpl, retryWaitMs: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.method, "GET");
});

test("checkUrl accepts 429 as a rate limit", async () => {
  const result = await checkUrl("https://a.dev/", { fetchImpl: fakeFetch(() => response(429)) });
  assert.equal(result.ok, true);
  assert.equal(result.status, 429);
});

test("checkUrl reports network and timeout errors", async () => {
  const methods = [];
  const network = await checkUrl("https://a.dev/", {
    fetchImpl: async (url, options) => {
      methods.push(options.method);
      throw new Error("ENOTFOUND");
    },
    retryWaitMs: 0,
  });
  assert.equal(network.ok, false);
  assert.match(network.error, /ENOTFOUND/);
  assert.deepEqual(methods, ["HEAD", "HEAD", "HEAD"]);
  const timeout = await checkUrl("https://a.dev/", {
    fetchImpl: async () => {
      throw Object.assign(new Error("aborted"), { name: "TimeoutError" });
    },
    retryWaitMs: 0,
    timeoutMs: 50,
  });
  assert.match(timeout.error, /timeout after 50ms/);
});

test("checkUrls keeps the input order and limits concurrency", async () => {
  let active = 0;
  let max = 0;
  const fetchImpl = async () => {
    active += 1;
    max = Math.max(max, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return response(200);
  };
  const urls = ["https://a.dev/", "https://b.dev/", "https://c.dev/", "https://d.dev/", "https://e.dev/"];
  const results = await checkUrls(urls, { fetchImpl, concurrency: 2 });
  assert.deepEqual(
    results.map((result) => result.url),
    urls,
  );
  assert.ok(max <= 2);
});

test("formatReport summarizes failures", () => {
  const report = formatReport([
    { url: "https://a.dev/", ok: true, status: 200 },
    { url: "https://b.dev/", ok: false, status: 404, error: "HTTP 404" },
  ]);
  assert.match(report, /checked 2 link\(s\): 1 ok, 1 failed/);
  assert.match(report, /- https:\/\/b\.dev\/ \(HTTP 404\)/);
});

test("runLinks reads the files, applies exclusions and reports", async () => {
  const fixture = mkdtempSync(join(tmpdir(), "adp-links-"));
  writeFileSync(join(fixture, "lychee.toml"), 'exclude = ["^https://blocked\\\\.dev/"]\n');
  writeFileSync(join(fixture, "README.md"), "[a](https://a.dev/) [x](https://blocked.dev/)\n");
  for (const doc of ["CONTRIBUTING.md", "SECURITY.md", "CODE_OF_CONDUCT.md"]) writeFileSync(join(fixture, doc), "");
  mkdirSync(join(fixture, "data"));
  writeFileSync(join(fixture, "data/portfolios.yml"), '- url: "https://b.dev/"\n  name: "b"\n  developer: "B"\n  openSource: false\n');
  const checked = [];
  const fetchImpl = async (url, options = {}) => {
    checked.push(`${options.method} ${url}`);
    return response(url === "https://b.dev/" ? 404 : 200);
  };
  const result = await runLinks({ root: fixture, fetchImpl, retryWaitMs: 0 });
  assert.equal(result.ok, false);
  assert.deepEqual(checked, ["HEAD https://a.dev/", "HEAD https://b.dev/", "GET https://b.dev/"]);
  assert.match(result.message, /checked 2 link\(s\): 1 ok, 1 failed/);
  assert.match(result.message, /https:\/\/b\.dev\/ \(HTTP 404\)/);

  const json = await runLinks({ root: fixture, fetchImpl, retryWaitMs: 0, json: true });
  const parsed = JSON.parse(json.message);
  assert.equal(parsed.checked, 2);
  assert.equal(parsed.ok, 1);
  assert.equal(parsed.results.length, 2);
});

test("runLinks succeeds when every link is reachable", async () => {
  const fixture = mkdtempSync(join(tmpdir(), "adp-links-"));
  writeFileSync(join(fixture, "README.md"), "[a](https://a.dev/)\n");
  for (const doc of ["CONTRIBUTING.md", "SECURITY.md", "CODE_OF_CONDUCT.md"]) writeFileSync(join(fixture, doc), "");
  mkdirSync(join(fixture, "data"));
  writeFileSync(join(fixture, "data/portfolios.yml"), "");
  const result = await runLinks({ root: fixture, fetchImpl: async () => response(200) });
  assert.equal(result.ok, true);
  assert.match(result.message, /checked 1 link\(s\): 1 ok, 0 failed/);
});

test("runLinks reports a missing file instead of throwing", async () => {
  const root = mkdtempSync(join(tmpdir(), "adp-links-"));
  const result = await runLinks({ root });
  assert.equal(result.ok, false);
  assert.match(result.message, /link check failed: ENOENT/);
  const json = await runLinks({ root, json: true });
  assert.equal(json.ok, false);
  assert.match(JSON.parse(json.message).error, /ENOENT/);
});

test("parseOptions reads the flags and rejects bad values", () => {
  assert.deepEqual(parseOptions([]), { json: false, timeoutMs: 30000, concurrency: 4, config: "lychee.toml" });
  assert.deepEqual(parseOptions(["--json", "--timeout", "5", "--concurrency", "2", "--config", "x.toml"]), {
    json: true,
    timeoutMs: 5000,
    concurrency: 2,
    config: "x.toml",
  });
  assert.throws(() => parseOptions(["--timeout", "0"]), /usage:/);
  assert.throws(() => parseOptions(["--concurrency", "1.5"]), /usage:/);
  assert.throws(() => parseOptions(["--unknown"]), /Unknown option/);
});
