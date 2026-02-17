import test from "node:test";
import assert from "node:assert/strict";
import {
  compareWithReadme,
  normalizeUrl,
  readmeSiteUrls,
  validate,
  validateItems,
} from "../scripts/validate.mjs";

const VALID = {
  url: "https://a.dev/",
  name: "a.dev",
  developer: "Ada",
  stack: "React",
  style: "Minimal",
  github: "https://github.com/ada/a",
  openSource: true,
};

const README = `# List

| Portfolio | Developer | Stack | Open Source |
| --- | --- | --- | :---: |
| [a.dev](https://a.dev/) | Ada | React | [🔓](https://github.com/ada/a) |

---

## Tools

| Tool | Description | Link |
| --- | --- | --- |
| Vercel | Hosting | [Visit](https://vercel.com/) |

<!-- UNIQUE:START -->
old
<!-- UNIQUE:END -->
`;

const YAML = `- url: "https://a.dev/"
  name: "a.dev"
  developer: "Ada"
  stack: "React"
  style: "Minimal"
  github: "https://github.com/ada/a"
  openSource: true
`;

test("valid entries produce no errors", () => {
  assert.deepEqual(validateItems([VALID]), []);
});

test("unknown keys are rejected", () => {
  const errors = validateItems([{ ...VALID, twitter: "ada" }]);
  assert.match(errors.join("\n"), /unknown key "twitter"/);
});

test("missing required keys are rejected", () => {
  const errors = validateItems([{ url: "https://a.dev/", openSource: false }]);
  const text = errors.join("\n");
  assert.match(text, /missing required key "name"/);
  assert.match(text, /missing required key "developer"/);
});

test("duplicate URLs are rejected", () => {
  const errors = validateItems([VALID, { ...VALID, name: "again" }]);
  assert.match(errors.join("\n"), /duplicate url "https:\/\/a.dev\/" \(also item #1\)/);
});

test("bad URLs are rejected", () => {
  for (const url of ["a.dev", "ftp://a.dev/", "https://a.dev/with space", "https://a.dev/(x)"]) {
    const errors = validateItems([{ ...VALID, url }]);
    assert.match(errors.join("\n"), /url must be an http\(s\) URL/);
  }
});

test("multi-line and Markdown values are rejected", () => {
  assert.match(validateItems([{ ...VALID, style: "a\nb" }]).join("\n"), /must be a single line/);
  assert.match(validateItems([{ ...VALID, style: "[x](https://x.dev/)" }]).join("\n"), /must not contain a Markdown link/);
});

test("github implies openSource and openSource implies github", () => {
  const missingFlag = validateItems([{ ...VALID, openSource: false }]);
  assert.match(missingFlag.join("\n"), /"openSource" must be true when "github" is set/);
  const missingRepo = validateItems([{ ...VALID, github: undefined }]);
  assert.match(missingRepo.join("\n"), /"github" is required when "openSource" is true/);
});

test("github must be a repository URL", () => {
  const errors = validateItems([{ ...VALID, github: "https://gitlab.com/ada/a" }]);
  assert.match(errors.join("\n"), /"github" must be a https:\/\/github\.com\/owner\/repo URL/);
});

test("normalizeUrl ignores www, trailing slash, .git and fragment", () => {
  assert.equal(normalizeUrl("https://www.a.dev/x/#top"), "https://a.dev/x");
  assert.equal(normalizeUrl("https://github.com/a/b.git"), "https://github.com/a/b");
  assert.equal(normalizeUrl("not a url"), "not a url");
});

test("readmeSiteUrls reads only Portfolio/Template tables", () => {
  const urls = [...readmeSiteUrls(README)];
  assert.deepEqual(urls, ["https://a.dev"]);
});

test("compareWithReadme reports both directions", () => {
  const missingInData = compareWithReadme([], README);
  assert.match(missingInData.join("\n"), /README links https:\/\/a.dev but data\/portfolios.yml has no entry/);
  const missingInReadme = compareWithReadme([VALID], "# empty\n");
  assert.match(missingInReadme.join("\n"), /data\/portfolios.yml has https:\/\/a.dev but README never links it/);
});

test("validate reports a stale generated block", () => {
  const errors = validate(README, YAML);
  assert.match(errors.join("\n"), /generated block is stale; run "npm run generate"/);
});
