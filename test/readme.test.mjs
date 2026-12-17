import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { headings, githubSlug, isTocHeading } from "../scripts/markdown.mjs";
import { anchorTargets, headingSlugs, tableProblems, tocProblems } from "../scripts/validate.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const README = readFileSync(join(root, "README.md"), "utf8");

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

test("headings keeps the real line number after a fenced code block", () => {
  const doc = "```\n## Not a heading\n```\n\n## Real\n";
  assert.deepEqual(
    headings(doc).map((heading) => ({ line: heading.line, text: heading.text })),
    [{ line: 5, text: "Real" }],
  );
});

test("headings ignores tilde fences and fences nested in a longer fence", () => {
  const doc = "~~~\n## Hidden\n~~~\n````\n```\n## Also hidden\n```\n````\n## Real\n";
  assert.deepEqual(
    headings(doc).map((heading) => heading.text),
    ["Real"],
  );
});

test("headings keeps a fence open until a bare closing fence", () => {
  const doc = "```\n## Hidden\n``` still code\n## Also hidden\n```\n## Real\n";
  assert.deepEqual(
    headings(doc).map((heading) => heading.text),
    ["Real"],
  );
});

test("headings does not open a backtick fence whose info string has a backtick", () => {
  const doc = "``` `not a fence`\n## Real\n";
  assert.deepEqual(
    headings(doc).map((heading) => heading.text),
    ["Real"],
  );
});

test("every Markdown doc has a consistent table of contents", () => {
  for (const doc of ["README.md", "CONTRIBUTING.md", "SECURITY.md", "CODE_OF_CONDUCT.md"]) {
    const problems = tocProblems(readFileSync(join(root, doc), "utf8"), { requireToc: doc === "README.md" });
    assert.deepEqual(problems, [], `${doc}: ${problems.join("; ")}`);
  }
});

test("every README anchor link resolves to a heading", () => {
  const slugs = new Set(headingSlugs(README));
  const broken = anchorTargets(README).filter((target) => !slugs.has(target));
  assert.deepEqual(broken, [], `broken anchors: ${broken.map((anchor) => `#${anchor}`).join(", ")}`);
});

test("README tables are well formed", () => {
  assert.deepEqual(tableProblems(README), []);
});

