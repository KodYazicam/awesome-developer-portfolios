import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  anchorTargets,
  compareRowDetails,
  compareStyleSections,
  compareTechSections,
  compareWithReadme,
  markdownTables,
  missingRelativeLinks,
  normalizeUrl,
  plainCell,
  readmeSiteUrls,
  relativeLinks,
  repeatedTableUrls,
  runValidate,
  sectionHeadings,
  tableProblems,
  tocProblems,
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

## Table of Contents

<!-- TOC:START -->
<!-- TOC:END -->

<!-- UNIQUE:START -->
old
<!-- UNIQUE:END -->

<!-- STATS:START -->
old
<!-- STATS:END -->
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

test("URLs that only differ after normalization are rejected", () => {
  const errors = validateItems([
    { ...VALID, url: "https://a.dev/" },
    { ...VALID, url: "https://www.a.dev", name: "again" },
  ]);
  assert.match(errors.join("\n"), /normalizes to "https:\/\/a.dev", same as item #1/);
});

test("bad URLs are rejected", () => {
  for (const url of [
    "a.dev",
    "ftp://a.dev/",
    "https://a.dev/with space",
    "https://a.dev/(x)",
    "https://a.dev/x|y",
    "https://a.dev/x\\y",
  ]) {
    const errors = validateItems([{ ...VALID, url }]);
    assert.match(errors.join("\n"), /url must be an http\(s\) URL/);
  }
});

test("multi-line and bracketed values are rejected", () => {
  assert.match(validateItems([{ ...VALID, style: "a\nb" }]).join("\n"), /must be a single line/);
  for (const style of ["[x](https://x.dev/)", "a]b", "a[b"]) {
    assert.match(validateItems([{ ...VALID, style }]).join("\n"), /"style" must not contain "\[" or "\]"/);
  }
  assert.deepEqual(validateItems([{ ...VALID, features: "Blog & RSS" }]), []);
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

test("validateItems requires a github repository for stars", () => {
  const errors = validateItems([{ ...VALID, github: undefined, openSource: false, stars: "1k+" }]);
  assert.match(errors.join("\n"), /"stars" requires a "github" repository/);
});

test("validateItems requires openSource when the URL is a GitHub repository", () => {
  const item = { url: "https://github.com/ada/a", name: "repo", developer: "Ada", openSource: false };
  assert.match(validateItems([item]).join("\n"), /"openSource" must be true when "url" is a GitHub repository/);
  assert.deepEqual(validateItems([{ ...item, github: "https://github.com/ada/a", openSource: true }]), []);
});

test("validateItems reports one github repository attributed to two developers", () => {
  const errors = validateItems([VALID, { ...VALID, url: "https://b.dev/", name: "b.dev", developer: "Bob" }]);
  assert.match(
    errors.join("\n"),
    /item #2: github "https:\/\/github\.com\/ada\/a" is shared with item #1 but the developer differs \("Ada" vs "Bob"\)/,
  );
});

test("validateItems allows a live site and its repository to share a github and developer", () => {
  assert.deepEqual(validateItems([VALID, { ...VALID, url: "https://github.com/ada/a", name: "repo" }]), []);
});

test("markdownTables keeps escaped pipes inside a cell", () => {
  const table = "| Portfolio | Developer |\n| --- | --- |\n| [a](https://a.dev/) | A\\|B |\n";
  const tables = markdownTables(table);
  assert.equal(tables.length, 1);
  assert.deepEqual(tables[0].header, ["Portfolio", "Developer"]);
  assert.deepEqual(tables[0].rows, [["[a](https://a.dev/)", "A\\|B"]]);
});

test("markdownTables ignores tables inside fenced code", () => {
  assert.deepEqual(markdownTables("```\n| a | b |\n| --- | --- |\n```\n"), []);
});

test("markdownTables ignores tables inside tilde fences and nested fences", () => {
  assert.deepEqual(markdownTables("~~~\n| a | b |\n| --- | --- |\n~~~\n"), []);
  assert.deepEqual(markdownTables("````\n```\n| a | b |\n| --- | --- |\n```\n````\n"), []);
});

test("markdownTables reads GFM tables without outer pipes", () => {
  const table = "Portfolio | Developer\n--- | ---\n[a](https://a.dev/) | Ada\n";
  const tables = markdownTables(table);
  assert.equal(tables.length, 1);
  assert.deepEqual(tables[0].header, ["Portfolio", "Developer"]);
  assert.deepEqual(tables[0].separator, ["---", "---"]);
  assert.deepEqual(tables[0].rows, [["[a](https://a.dev/)", "Ada"]]);
});

test("markdownTables does not mistake a setext heading for a table", () => {
  assert.deepEqual(markdownTables("Title\n---\n"), []);
  assert.deepEqual(markdownTables("Title\n===\n"), []);
});

test("markdownTables does not read a line with an inline-code pipe above a rule as a header", () => {
  assert.deepEqual(markdownTables("Run `npm test | tee log`\n---\n"), []);
  assert.deepEqual(markdownTables("| a |\n---\n"), []);
});

test("markdownTables stops a table at the first line without a pipe", () => {
  const table = "a | b\n--- | ---\n1 | 2\nplain text\n3 | 4\n";
  assert.deepEqual(markdownTables(table)[0].rows, [["1", "2"]]);
});

test("tableProblems reports a malformed row in a table without outer pipes", () => {
  const text = "Site | Developer\n--- | ---\n[a](https://a.dev/) | Ada | extra\n";
  assert.match(tableProblems(text).join("\n"), /line 3: table row has 3 cells but the header has 2/);
});

test("compareRowDetails checks rows in tables without outer pipes", () => {
  const readme =
    "Portfolio | Developer | Stack | Open Source\n--- | --- | --- | :---:\n[a.dev](https://a.dev/) | Bob | Vue | ❌\n";
  const items = [{ url: "https://a.dev/", name: "a.dev", developer: "Ada", stack: "React", openSource: false }];
  const errors = compareRowDetails(items, readme).join("\n");
  assert.match(errors, /developer "Bob" does not match data developer "Ada"/);
  assert.match(errors, /stack "Vue" does not match data stack "React"/);
});

const TABLE_DOC = `| Portfolio | Developer |
| --- | --- |
| [a.dev](https://a.dev/) | Ada |
`;

test("tableProblems accepts a well-formed table", () => {
  assert.deepEqual(tableProblems(TABLE_DOC), []);
});

test("tableProblems reports a row with the wrong number of cells", () => {
  const text = TABLE_DOC.replace("| [a.dev](https://a.dev/) | Ada |", "| [a.dev](https://a.dev/) | Ada | extra |");
  assert.match(tableProblems(text).join("\n"), /line 3: table row has 3 cells but the header has 2/);
});

test("tableProblems counts escaped pipes as part of a cell", () => {
  assert.deepEqual(tableProblems("| Portfolio | Developer |\n| --- | --- |\n| [a](https://a.dev/) | A\\|B |\n"), []);
});

test("tableProblems reports empty and repeated header cells", () => {
  const errors = tableProblems("| Portfolio | Portfolio |  |\n| --- | --- | --- |\n").join("\n");
  assert.match(errors, /repeats the column "Portfolio" \(columns 1 and 2\)/);
  assert.match(errors, /empty header cell in column 3/);
});

test("tableProblems reports a mismatched separator and a repeated first cell", () => {
  const text = "| Site | Developer |\n| --- |\n| [a](https://a.dev/) | Ada |\n| [a](https://a.dev/) | Ada |\n";
  const errors = tableProblems(text).join("\n");
  assert.match(errors, /table separator has 1 cells but the header has 2/);
  assert.match(errors, /repeats the first cell "a"/);
});

test("tableProblems reports a row with an empty first cell", () => {
  assert.match(tableProblems("| Site | Developer |\n| --- | --- |\n|  | Ada |\n").join("\n"), /table row has an empty first cell/);
});

test("sectionHeadings ignores headings inside fenced code", () => {
  const doc = "```\n## Not a heading\n```\n## Real";
  assert.deepEqual(
    sectionHeadings(doc).map((section) => section.h2),
    ["", "", "", "Real"],
  );
});

test("sectionHeadings ignores headings inside tilde fences and nested fences", () => {
  const doc = "~~~\n## Hidden\n~~~\n````\n```\n## Also hidden\n```\n````\n## Real";
  assert.deepEqual(
    sectionHeadings(doc)
      .map((section) => section.h2)
      .filter(Boolean),
    ["Real"],
  );
});

test("relativeLinks collects Markdown and HTML targets and skips external ones", () => {
  const doc = [
    "[a](./SECURITY.md) and ![img](assets/x.png)",
    '<a href="CONTRIBUTING.md#top">b</a> <img src="https://x.dev/y.png">',
    "[c](https://example.com/) [d](#anchor) [e](mailto:a@b.dev) [f](//x.dev/y)",
  ].join("\n");
  assert.deepEqual(relativeLinks(doc), [
    { target: "./SECURITY.md", line: 1 },
    { target: "assets/x.png", line: 1 },
    { target: "CONTRIBUTING.md#top", line: 2 },
  ]);
});

test("relativeLinks ignores inline code and escaped brackets", () => {
  const doc = "[a](real.md) `[b](fake.md)` \\[c](fake.md)\n";
  assert.deepEqual(relativeLinks(doc), [{ target: "real.md", line: 1 }]);
});

test("relativeLinks keeps the real line number after a fenced code block", () => {
  const doc = "```\n[a](fake.md)\n```\n[a](real.md)\n";
  assert.deepEqual(relativeLinks(doc), [{ target: "real.md", line: 4 }]);
});

test("relativeLinks reads single-quoted HTML attributes", () => {
  assert.deepEqual(relativeLinks("<a href='CONTRIBUTING.md#top'>b</a>"), [
    { target: "CONTRIBUTING.md#top", line: 1 },
  ]);
});

test("missingRelativeLinks reports targets that do not exist", () => {
  const doc = "[a](./SECURITY.md) [b](missing.md) [c](missing.md#section) [d](https://x.dev/)\n";
  const exists = (path) => path.endsWith("SECURITY.md");
  const errors = missingRelativeLinks(doc, { root: "/repo", exists });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /line 1: relative link "missing\.md" does not resolve to a file/);
});

test("missingRelativeLinks checks anchors of Markdown file links", () => {
  const doc = "[a](./SECURITY.md#reporting) [b](./SECURITY.md#missing) [c](./SECURITY.md#missing)\n";
  const errors = missingRelativeLinks(doc, {
    root: "/repo",
    exists: () => true,
    readFile: () => "# Security\n\n## Reporting\n",
  });
  assert.deepEqual(errors, ['line 1: anchor "#missing" does not match any heading in ./SECURITY.md']);
});

test("missingRelativeLinks ignores anchors on non-Markdown files", () => {
  assert.deepEqual(missingRelativeLinks("[a](LICENSE#section)\n", { exists: () => true }), []);
});


test("plainCell keeps link labels and drops icons", () => {
  assert.equal(plainCell("[a.dev](https://a.dev/) 💎📝"), "a.dev");
  assert.equal(plainCell("![screenshot](https://a.dev/x.png) a.dev"), "a.dev");
  assert.equal(plainCell("  Anthony   Fu  "), "Anthony Fu");
});

test("plainCell unescapes Markdown escapes without losing escaped markers", () => {
  assert.equal(plainCell("A \\| B"), "A | B");
  assert.equal(plainCell("C \\\\ D"), "C \\ D");
  assert.equal(plainCell("*bold* and \\*literal\\*"), "bold and *literal*");
  assert.equal(plainCell("C:\\\\*"), "C:\\");
  assert.equal(plainCell("\\[x\\](y)"), "[x](y)");
});

test("compareRowDetails matches an escaped pipe in a README cell", () => {
  const readme =
    "| Portfolio | Developer | Stack | Features | Open Source |\n| --- | --- | --- | --- | :---: |\n| [a.dev](https://a.dev/) | Ada | React | A \\| B | ❌ |\n";
  const items = [
    { url: "https://a.dev/", name: "a.dev", developer: "Ada", stack: "React", features: "A|B", openSource: false },
  ];
  assert.deepEqual(compareRowDetails(items, readme), []);
});

test("openSource must be a boolean and github must be a string", () => {
  assert.match(validateItems([{ ...VALID, openSource: "yes" }]).join("\n"), /"openSource" must be true or false/);
  assert.match(validateItems([{ ...VALID, github: 42 }]).join("\n"), /"github" must be a https:\/\/github\.com\/owner\/repo URL/);
});

test("compareRowDetails accepts a consistent row", () => {
  assert.deepEqual(compareRowDetails([VALID], README), []);
});

test("compareRowDetails reports developer, stack, style and open source drift", () => {
  const readme = `| Portfolio | Developer | Stack | Style | Open Source |
| --- | --- | --- | --- | :---: |
| [a.dev](https://a.dev/) | Bob | Vue | Creative | ❌ |
`;
  const errors = compareRowDetails([VALID], readme).join("\n");
  assert.match(errors, /developer "Bob" does not match data developer "Ada"/);
  assert.match(errors, /stack "Vue" does not match data stack "React"/);
  assert.match(errors, /style "Creative" does not match data style "Minimal"/);
  assert.match(errors, /README marks open source as false but data has openSource: true/);
});

test("compareRowDetails reports a mismatched GitHub link", () => {
  const readme = README.replace("https://github.com/ada/a", "https://github.com/ada/other");
  const errors = compareRowDetails([VALID], readme).join("\n");
  assert.match(errors, /README links https:\/\/github\.com\/ada\/other but data has github "https:\/\/github\.com\/ada\/a"/);
});

test("compareRowDetails reports a GitHub link missing from the data", () => {
  const item = { ...VALID, github: undefined, openSource: false };
  const errors = compareRowDetails([item], README).join("\n");
  assert.match(errors, /README links https:\/\/github\.com\/ada\/a but data has no github/);
});

test("compareRowDetails checks the Stars column against data stars", () => {
  const readme = `| Portfolio | Developer | Stars |
| --- | --- | :---: |
| [a.dev](https://a.dev/) | Ada | 2k+ |
`;
  const item = { ...VALID, stars: "1k+" };
  assert.match(compareRowDetails([item], readme).join("\n"), /stars "2k\+" does not match data stars "1k\+"/);
});

test("compareRowDetails reports stars shown in the README but missing from the data", () => {
  const readme = `| Portfolio | Developer | Stars |
| --- | --- | :---: |
| [a.dev](https://a.dev/) | Ada | 1k+ |
`;
  assert.match(compareRowDetails([VALID], readme).join("\n"), /README shows stars "1k\+" but data has no stars/);
});

test("compareRowDetails checks the Price column against data price", () => {
  const readme = `| Template | Stack | Price | Link |
| --- | --- | --- | --- |
| [a.dev](https://a.dev/) | React | From $49 | [Visit](https://a.dev/) |
`;
  const item = { ...VALID, price: "From $69" };
  assert.match(compareRowDetails([item], readme).join("\n"), /price "From \$49" does not match data price "From \$69"/);
});

test("compareRowDetails reports a price shown in the README but missing from the data", () => {
  const readme = `| Template | Stack | Price | Link |
| --- | --- | --- | --- |
| [a.dev](https://a.dev/) | React | From $49 | [Visit](https://a.dev/) |
`;
  assert.match(compareRowDetails([VALID], readme).join("\n"), /README shows price "From \$49" but data has no price/);
});

test("compareRowDetails reports a stack in the Style column", () => {
  const readme = `| Portfolio | Developer | Style |
| --- | --- | --- |
| [a.dev](https://a.dev/) | Ada | Next.js |
`;
  const item = { ...VALID, stack: "Next.js", style: undefined };
  assert.match(compareRowDetails([item], readme).join("\n"), /style "Next\.js" is a stack, not a style/);
});

test("compareRowDetails checks a GitHub first column against data github", () => {
  const readme = `| Portfolio | Developer |
| --- | --- |
| [repo](https://github.com/ada/a) | Ada |
`;
  const item = { url: "https://github.com/ada/a", name: "repo", developer: "Ada", github: "https://github.com/ada/b", openSource: true };
  assert.match(compareRowDetails([item], readme).join("\n"), /first column links https:\/\/github\.com\/ada\/a but data has github "https:\/\/github\.com\/ada\/b"/);
});

test("compareRowDetails accepts README features that the data also lists", () => {
  const readme = `| Portfolio | Developer | Features |
| --- | --- | --- |
| [a.dev](https://a.dev/) | Ada | Blog, Search |
`;
  assert.deepEqual(compareRowDetails([{ ...VALID, features: "Blog, MDX, Search" }], readme), []);
});

test("compareRowDetails reports a feature missing from the data", () => {
  const readme = `| Portfolio | Developer | Features |
| --- | --- | --- |
| [a.dev](https://a.dev/) | Ada | Blog, Search |
`;
  const errors = compareRowDetails([{ ...VALID, features: "Blog, MDX" }], readme).join("\n");
  assert.match(errors, /features "Search" missing from data features "Blog, MDX"/);
});

test("compareRowDetails reports features shown in the README but missing from the data", () => {
  const readme = `| Portfolio | Developer | Features |
| --- | --- | --- |
| [a.dev](https://a.dev/) | Ada | Blog |
`;
  assert.match(compareRowDetails([VALID], readme).join("\n"), /README shows features "Blog" but data has no features/);
});

test("compareRowDetails checks CMS, animation library and language columns against features", () => {
  const readme = `| Portfolio | Developer | CMS | Animation Library | Languages |
| --- | --- | --- | --- | --- |
| [a.dev](https://a.dev/) | Ada | MDX | GSAP | EN, ES |
`;
  const item = { ...VALID, features: "Blog, MDX, GSAP, EN, ES" };
  assert.deepEqual(compareRowDetails([item], readme), []);
  const errors = compareRowDetails([{ ...VALID, features: "Blog" }], readme).join("\n");
  assert.match(errors, /cms "MDX" missing from data features "Blog"/);
  assert.match(errors, /animation library "GSAP" missing from data features "Blog"/);
  assert.match(errors, /languages "EN, ES" missing from data features "Blog"/);
});

test("compareRowDetails reports a README style or stack the data does not have", () => {
  const readme = `| Portfolio | Developer | Stack | Style |
| --- | --- | --- | --- |
| [a.dev](https://a.dev/) | Ada | React | Minimal |
`;
  const errors = compareRowDetails([{ ...VALID, stack: undefined, style: undefined }], readme).join("\n");
  assert.match(errors, /README shows stack "React" but data has no stack/);
  assert.match(errors, /README shows style "Minimal" but data has no style/);
});

test("compareRowDetails checks a template Author column against data developer", () => {
  const readme = `| Template | Stack | Author |
| --- | --- | --- |
| [a.dev](https://a.dev/) | React | Bob |
`;
  assert.match(compareRowDetails([VALID], readme).join("\n"), /author "Bob" does not match data developer "Ada"/);
  assert.deepEqual(compareRowDetails([VALID], readme.replace("Bob", "Ada")), []);
});

test("compareTechSections accepts a row under its own stack", () => {
  const readme = `## 🛠️ By Tech Stack

### ⚛️ React

| Portfolio | Developer |
| --- | --- |
| [a.dev](https://a.dev/) | Ada |
`;
  assert.deepEqual(compareTechSections([VALID], readme), []);
});

test("compareTechSections reports a row under the wrong stack", () => {
  const readme = `## 🛠️ By Tech Stack

### ▲ Next.js

| Portfolio | Developer |
| --- | --- |
| [a.dev](https://a.dev/) | Ada |
`;
  const errors = compareTechSections([{ ...VALID, stack: "Astro" }], readme).join("\n");
  assert.match(errors, /README lists https:\/\/a.dev\/ under "Next.js" but data stack is "Astro"/);
});

test("compareTechSections ignores tables outside the tech-stack section", () => {
  const readme = `## ⭐ Featured Portfolios

### ▲ Next.js

| Portfolio | Developer |
| --- | --- |
| [a.dev](https://a.dev/) | Ada |
`;
  assert.deepEqual(compareTechSections([{ ...VALID, stack: "Astro" }], readme), []);
});

test("compareTechSections matches slash-separated sections and skips unknown rows", () => {
  const readme = `## 🛠️ By Tech Stack

### 🔶 Svelte / SvelteKit

| Portfolio | Developer |
| --- | --- |
| [a.dev](https://a.dev/) | Ada |
| [missing.dev](https://missing.dev/) | Nobody |
`;
  assert.deepEqual(compareTechSections([{ ...VALID, stack: "Svelte" }], readme), []);
});

const STYLE_README = `## 🎨 By Design Style

### 🧘 Minimal & Clean

| Portfolio | Developer |
| --- | --- |
| [a.dev](https://a.dev/) | Ada |

### 📟 Terminal Style

| Portfolio | Developer |
| --- | --- |
| [a.dev](https://a.dev/) | Ada |
`;

test("compareStyleSections accepts a section for every style the data uses", () => {
  assert.deepEqual(compareStyleSections([VALID, { ...VALID, style: "Terminal" }], STYLE_README), []);
});

test("compareStyleSections reports a style without a design-style section", () => {
  const errors = compareStyleSections([{ ...VALID, style: "Docs" }], STYLE_README).join("\n");
  assert.match(errors, /README has no design-style section for "Docs", which the data uses/);
});

test("compareStyleSections ignores sections outside the design-style heading", () => {
  const readme = STYLE_README.replace("## 🎨 By Design Style", "## ✨ By Features");
  const errors = compareStyleSections([VALID], readme).join("\n");
  assert.match(errors, /no design-style section for "Minimal"/);
});

test("compareStyleSections reports a section that names no canonical style", () => {
  const errors = compareStyleSections([VALID], `${STYLE_README}\n### Cyberpunk\n`).join("\n");
  assert.match(errors, /"Cyberpunk" does not match a canonical style/);
});

test("validate reports a missing UNIQUE marker block", () => {
  const errors = validate("# no block\n", YAML);
  assert.match(errors.join("\n"), /must contain exactly one UNIQUE marker block \(found 0 start, 0 end\)/);
});

test("validate reports a missing STATS marker block", () => {
  const errors = validate("# no block\n", YAML);
  assert.match(errors.join("\n"), /must contain exactly one STATS marker block \(found 0 start, 0 end\)/);
});

test("validate reports a stale stats block", () => {
  const errors = validate(README, YAML);
  assert.match(errors.join("\n"), /README\.md stats block is stale; run "npm run generate"/);
});

test("validate reports a stale table of contents", () => {
  const errors = validate(README, YAML);
  assert.match(errors.join("\n"), /README\.md table of contents is stale; run "npm run generate"/);
});

test("validate reports a missing TOC marker block", () => {
  const errors = validate("# no block\n", YAML);
  assert.match(errors.join("\n"), /must contain exactly one TOC marker block \(found 0 start, 0 end\)/);
});

test("compareRowDetails ignores tables that are not Portfolio/Template tables", () => {
  const readme = `| Tool | Description |
| --- | --- |
| [a.dev](https://a.dev/) | Not a portfolio table |
`;
  assert.deepEqual(compareRowDetails([VALID], readme), []);
});

test("normalizeUrl ignores protocol, www, index.html, trailing slash, .git and fragment", () => {
  assert.equal(normalizeUrl("https://www.a.dev/x/#top"), "https://a.dev/x");
  assert.equal(normalizeUrl("http://www.a.dev:80/x/index.html"), "https://a.dev/x");
  assert.equal(normalizeUrl("https://github.com/a/b.git"), "https://github.com/a/b");
  assert.equal(normalizeUrl("not a url"), "not a url");
});

test("normalizeUrl keeps a non-default port", () => {
  assert.equal(normalizeUrl("https://a.dev:8443/x/"), "https://a.dev:8443/x");
});

test("validateItems rejects two live entries with the same name", () => {
  const errors = validateItems([
    { ...VALID, github: undefined, openSource: false },
    { ...VALID, url: "https://b.dev/", name: "A.DEV", github: undefined, openSource: false },
  ]);
  assert.match(errors.join("\n"), /name "A\.DEV" is already used by item #1 \("a\.dev"\) for a different site/);
});

test("validateItems allows a live site and its repository to share a name", () => {
  const errors = validateItems([
    { ...VALID, url: "https://a.dev/" },
    { ...VALID, url: "https://github.com/ada/a", name: "a.dev" },
  ]);
  assert.deepEqual(errors, []);
});

test("validateItems checks the stars and price label formats", () => {
  assert.deepEqual(validateItems([{ ...VALID, stars: "1k+", price: "From $49" }]), []);
  assert.match(validateItems([{ ...VALID, stars: "many" }]).join("\n"), /"stars" must look like "1k\+" or "800\+"/);
  assert.match(validateItems([{ ...VALID, price: "cheap" }]).join("\n"), /"price" must be "Free" or "From \$49"/);
});

test("validateItems rejects credentials in a URL", () => {
  const errors = validateItems([{ ...VALID, url: "https://user:pass@a.dev/" }]);
  assert.match(errors.join("\n"), /url must not contain credentials/);
});

test("validateItems rejects a URL that passes the pattern but cannot be parsed", () => {
  assert.match(validateItems([{ ...VALID, url: "https://?" }]).join("\n"), /url is not a valid URL/);
});

test("validateItems rejects empty and repeated stack tokens", () => {
  assert.match(validateItems([{ ...VALID, stack: "React, " }]).join("\n"), /"stack" must not contain empty items/);
  assert.match(validateItems([{ ...VALID, stack: "React, react" }]).join("\n"), /"stack" repeats "react"/);
});

test("validateItems rejects one technology spelled two ways", () => {
  const errors = validateItems([
    { ...VALID, stack: "Vue.js" },
    { ...VALID, url: "https://b.dev/", name: "b.dev", stack: "Vue" },
  ]);
  assert.match(errors.join("\n"), /stack spellings "Vue\.js" \(item #1\), "Vue" \(item #2\) all mean "vue"; use one spelling/);
});

test("validateItems rejects a style outside the canonical list", () => {
  assert.match(validateItems([{ ...VALID, style: "Fancy" }]).join("\n"), /"style" must be one of 3D, Bento, Creative/);
});

test("validateItems rejects untrimmed text values", () => {
  assert.match(validateItems([{ ...VALID, developer: " Ada " }]).join("\n"), /"developer" must not have leading or trailing whitespace/);
});

test("validateItems rejects non-string and blank text values", () => {
  const errors = validateItems([{ ...VALID, name: 42, features: "   " }]).join("\n");
  assert.match(errors, /"name" must be a non-empty string/);
  assert.match(errors, /"features" must be a non-empty string/);
});

test("validateItems rejects a github URL with a query or fragment", () => {
  const errors = validateItems([{ ...VALID, github: "https://github.com/ada/a?tab=readme" }]);
  assert.match(errors.join("\n"), /"github" must not have a query or fragment/);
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

test("repeatedTableUrls reports the same URL twice in one table", () => {
  const readme = `| Portfolio | Developer |
| --- | --- |
| [a.dev](https://a.dev/) 💎 | Ada |
| [a.dev again](https://a.dev/) 🔥 | Ada |
`;
  assert.deepEqual(repeatedTableUrls(readme), ["line 4: table lists https://a.dev again (first at line 3)"]);
});

test("repeatedTableUrls compares normalized URLs", () => {
  const readme = `| Portfolio | Developer |
| --- | --- |
| [a.dev](https://a.dev/) | Ada |
| [a.dev](https://www.a.dev) | Ada |
`;
  assert.match(repeatedTableUrls(readme).join("\n"), /table lists https:\/\/a.dev again/);
});

test("repeatedTableUrls allows the same URL in different tables", () => {
  const readme = `| Portfolio | Developer |
| --- | --- |
| [a.dev](https://a.dev/) | Ada |

| Portfolio | Developer |
| --- | --- |
| [a.dev](https://a.dev/) | Ada |
`;
  assert.deepEqual(repeatedTableUrls(readme), []);
});

test("repeatedTableUrls ignores unlinked rows and non-portfolio tables", () => {
  const tools = `| Tool | Link |
| --- | --- |
| Vercel | [Visit](https://vercel.com/) |
| Vercel again | [Visit](https://vercel.com/) |
`;
  assert.deepEqual(repeatedTableUrls(tools), []);
  assert.deepEqual(repeatedTableUrls("| Portfolio | Developer |\n| --- | --- |\n| no link | Ada |\n"), []);
});

test("validate reports a stale generated block", () => {
  const errors = validate(README, YAML);
  assert.match(errors.join("\n"), /generated block is stale; run "npm run generate"/);
});

const TOC_DOC = `# Doc

## Table of Contents

- [Alpha](#alpha)
- [Beta](#beta)
  - [Beta One](#beta-one)

## Alpha

## Beta

### Beta One
`;

test("tocProblems accepts a complete, ordered table of contents", () => {
  assert.deepEqual(tocProblems(TOC_DOC), []);
});

test("tocProblems reports an anchor that matches no heading", () => {
  const errors = tocProblems(TOC_DOC.replace("[Beta](#beta)", "[Beta](#missing)"));
  assert.match(errors.join("\n"), /link #missing does not match any heading/);
});

test("tocProblems reports a duplicated entry", () => {
  const errors = tocProblems(TOC_DOC.replace("- [Beta](#beta)", "- [Alpha](#alpha)\n- [Beta](#beta)"));
  assert.match(errors.join("\n"), /#alpha is listed twice in the table of contents/);
});

test("tocProblems reports entries that are out of document order", () => {
  const doc = TOC_DOC.replace("- [Alpha](#alpha)\n- [Beta](#beta)", "- [Beta](#beta)\n- [Alpha](#alpha)");
  assert.match(tocProblems(doc).join("\n"), /lists #alpha after #beta but it appears earlier in the document/);
});

test("tocProblems reports an h2 section missing from the table", () => {
  const errors = tocProblems(TOC_DOC.replace("- [Beta](#beta)\n", ""));
  assert.match(errors.join("\n"), /heading "Beta" is missing from the table of contents/);
});

test("tocProblems ignores headings inside generated marker blocks", () => {
  const doc = TOC_DOC.replace("## Alpha", "<!-- UNIQUE:START -->\n## Unique sites (1)\n<!-- UNIQUE:END -->\n\n## Alpha");
  assert.deepEqual(tocProblems(doc), []);
});

test("tocProblems reports repeated heading anchors", () => {
  const errors = tocProblems(`${TOC_DOC}\n## Beta\n`);
  assert.match(errors.join("\n"), /heading "Beta" repeats the anchor #beta \(first at line 11\)/);
});

test("tocProblems requires a table only when asked", () => {
  assert.deepEqual(tocProblems("# Doc\n"), []);
  assert.match(tocProblems("# Doc\n", { requireToc: true }).join("\n"), /missing a "Table of Contents" heading/);
});

test("tocProblems ignores anchors inside fenced code", () => {
  const doc = `${TOC_DOC}\n\`\`\`\n[Broken](#nope)\n\`\`\`\n`;
  assert.deepEqual(tocProblems(doc), []);
});

test("tocProblems reports the real line number after a fenced code block", () => {
  const doc = `\`\`\`\ncode\n\`\`\`\n${TOC_DOC.replace("[Beta](#beta)", "[Beta](#missing)")}`;
  assert.match(tocProblems(doc).join("\n"), /line 9: link #missing does not match any heading/);
});

test("anchorTargets tolerates malformed percent escapes", () => {
  assert.deepEqual(anchorTargets("[a](#%E0%A4%A)"), ["%E0%A4%A"]);
});

test("anchorTargets reads Markdown and HTML anchors outside inline code", () => {
  const doc = "[a](#md) <a href=\"#double\">b</a> <a href='#single'>c</a> `[d](#code)`\n";
  assert.deepEqual(anchorTargets(doc), ["md", "double", "single"]);
});

test("tocProblems reports an HTML anchor that matches no heading", () => {
  const doc = `${TOC_DOC}\n<a href="#missing">jump</a>\n`;
  assert.match(tocProblems(doc).join("\n"), /link #missing does not match any heading/);
});

test("runValidate passes on the real repository", () => {
  assert.deepEqual(runValidate(), {
    ok: true,
    message: "data/portfolios.yml and README.md are valid and in sync",
  });
});

test("runValidate reports doc, table and relative-link errors with their file", () => {
  const root = mkdtempSync(join(tmpdir(), "adp-validate-"));
  mkdirSync(join(root, "data"));
  writeFileSync(join(root, "README.md"), `${README}\n[broken](./missing.md)\n`);
  writeFileSync(join(root, "data/portfolios.yml"), YAML);
  writeFileSync(
    join(root, "CONTRIBUTING.md"),
    "# Doc\n\n## Table of Contents\n\n- [Missing](#missing)\n\n## Alpha\n\n| a | b |\n| --- | --- |\n| 1 |\n",
  );
  writeFileSync(join(root, "SECURITY.md"), "[x](./nope.md)\n");
  writeFileSync(join(root, "CODE_OF_CONDUCT.md"), "");
  const result = runValidate({ root });
  assert.equal(result.ok, false);
  assert.match(result.message, /README\.md: line \d+: relative link "\.\/missing\.md" does not resolve to a file/);
  assert.match(result.message, /CONTRIBUTING\.md: line \d+: link #missing does not match any heading/);
  assert.match(result.message, /CONTRIBUTING\.md: line \d+: table row has 1 cells but the header has 2/);
  assert.match(result.message, /SECURITY\.md: line 1: relative link "\.\/nope\.md" does not resolve to a file/);
});

test("runValidate reports data errors and missing files", () => {
  const root = mkdtempSync(join(tmpdir(), "adp-validate-"));
  mkdirSync(join(root, "data"));
  writeFileSync(join(root, "README.md"), README);
  writeFileSync(join(root, "data/portfolios.yml"), YAML);
  for (const doc of ["CONTRIBUTING.md", "SECURITY.md", "CODE_OF_CONDUCT.md"]) writeFileSync(join(root, doc), "");
  const result = runValidate({ root });
  assert.equal(result.ok, false);
  assert.match(result.message, /validation failed with \d+ error\(s\):/);
  assert.match(result.message, /\n  - /);
  const missing = runValidate({ root: mkdtempSync(join(tmpdir(), "adp-validate-")) });
  assert.equal(missing.ok, false);
  assert.match(missing.message, /validation failed: ENOENT/);
});
