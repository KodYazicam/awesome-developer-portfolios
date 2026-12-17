#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { headings, isTocHeading, proseLines } from "./markdown.mjs";
import {
  END_MARKER,
  START_MARKER,
  STATS_END_MARKER,
  STATS_START_MARKER,
  TOC_END_MARKER,
  TOC_START_MARKER,
  markerRanges,
  parseYamlList,
  renderBlock,
  renderStats,
  renderToc,
  sortByName,
  uniqueByUrl,
} from "./generate.mjs";

export const ALLOWED_KEYS = new Set([
  "url",
  "name",
  "developer",
  "stack",
  "style",
  "features",
  "stars",
  "price",
  "github",
  "openSource",
]);

export const REQUIRED_KEYS = ["url", "name", "developer", "openSource"];

const TEXT_KEYS = ["name", "developer", "stack", "style", "features", "stars", "price"];
// A `|` or a backslash would break the generated Markdown table cell, and
// whitespace, angle brackets and parentheses break the link destination.
const URL_PATTERN = /^https?:\/\/[^\s<>()|\\]+$/;
const GITHUB_REPO_PATTERN = /^https:\/\/github\.com\/[^/\s|\\]+\/[^/\s|\\]+$/;
const PORTFOLIO_TABLE_HEADS = new Set(["Portfolio", "Template"]);
const STARS_PATTERN = /^\d+(?:\.\d+)?k?\+$/i;
const PRICE_PATTERN = /^(Free|From \$\d+)$/;

/**
 * Table columns that repeat information from a data field. The feature-like
 * columns all feed the free-form `features` field; `Author` is the developer.
 */
const CONTENT_COLUMNS = {
  Features: "features",
  CMS: "features",
  "Animation Library": "features",
  Languages: "features",
  Author: "developer",
};

/** Style labels used in the data file; extend the list when a new style appears. */
export const CANONICAL_STYLES = [
  "3D",
  "Bento",
  "Creative",
  "Dark",
  "Docs",
  "Interactive",
  "Light",
  "Minimal",
  "Retro",
  "Terminal",
];

/** Split a stack value on the separators used in the data and the README. */
function stackTokens(value) {
  return String(value)
    .split(/[,/&]/)
    .map((token) => token.trim())
    .filter(Boolean);
}

/** Spelling-independent key for a technology: "Vue.js" and "vue" both become "vue". */
function stackKey(token) {
  return token.toLowerCase().replace(/\.js$/, "").replace(/\s+/g, " ").trim();
}

/**
 * Check every entry against the documented schema and cross-entry invariants.
 * Returns a list of human readable errors; empty means valid.
 */
export function validateItems(items) {
  const errors = [];
  const seen = new Map();
  const seenNormalized = new Map();
  const names = new Map();
  const stackSpellings = new Map();
  const githubDevelopers = new Map();
  items.forEach((item, index) => {
    const at = `item #${index + 1}${item.name ? ` (${item.name})` : ""}`;
    for (const key of Object.keys(item)) {
      if (!ALLOWED_KEYS.has(key)) errors.push(`${at}: unknown key "${key}"`);
    }
    for (const key of REQUIRED_KEYS) {
      if (item[key] === undefined || item[key] === "") errors.push(`${at}: missing required key "${key}"`);
    }
    if (item.url !== undefined) {
      if (typeof item.url !== "string" || !URL_PATTERN.test(item.url)) {
        errors.push(`${at}: url must be an http(s) URL without spaces, parentheses, pipes or backslashes`);
      } else if (seen.has(item.url)) {
        errors.push(`${at}: duplicate url "${item.url}" (also item #${seen.get(item.url)})`);
      } else {
        seen.set(item.url, index + 1);
        let parsed = null;
        try {
          parsed = new URL(item.url);
        } catch {
          errors.push(`${at}: url is not a valid URL`);
        }
        if (parsed && (parsed.username || parsed.password)) errors.push(`${at}: url must not contain credentials`);
        const normalized = normalizeUrl(item.url);
        if (seenNormalized.has(normalized)) {
          const other = seenNormalized.get(normalized);
          errors.push(
            `${at}: url "${item.url}" normalizes to "${normalized}", same as item #${other.index} ("${other.url}")`,
          );
        } else {
          seenNormalized.set(normalized, { index: index + 1, url: item.url });
        }
      }
    }
    if (typeof item.name === "string" && item.name.trim() && typeof item.url === "string") {
      const key = item.name.trim().toLowerCase();
      const entries = names.get(key) ?? [];
      entries.push({ index: index + 1, name: item.name.trim(), url: item.url });
      names.set(key, entries);
    }
    for (const key of TEXT_KEYS) {
      if (item[key] === undefined) continue;
      if (typeof item[key] !== "string" || !item[key].trim()) {
        errors.push(`${at}: "${key}" must be a non-empty string`);
      } else if (/[\r\n]/.test(item[key])) {
        errors.push(`${at}: "${key}" must be a single line`);
      } else if (/[[\]]/.test(item[key])) {
        // A lone bracket also breaks the [label](url) cell: "]" closes it and
        // "[" opens a second one, so rejecting only the exact "](" sequence is not enough.
        errors.push(`${at}: "${key}" must not contain "[" or "]" - it breaks the generated Markdown link`);
      } else if (item[key] !== item[key].trim()) {
        errors.push(`${at}: "${key}" must not have leading or trailing whitespace`);
      }
    }
    if (typeof item.stack === "string" && item.stack.trim()) {
      if (item.stack.split(",").some((token) => !token.trim())) {
        errors.push(`${at}: "stack" must not contain empty items`);
      }
      const keys = new Set();
      for (const token of stackTokens(item.stack)) {
        const key = stackKey(token);
        if (!key) continue;
        if (keys.has(key)) errors.push(`${at}: "stack" repeats "${token}"`);
        keys.add(key);
        const spellings = stackSpellings.get(key) ?? new Map();
        if (!spellings.has(token)) spellings.set(token, index + 1);
        stackSpellings.set(key, spellings);
      }
    }
    if (typeof item.style === "string" && item.style.trim() && !CANONICAL_STYLES.includes(item.style)) {
      errors.push(`${at}: "style" must be one of ${CANONICAL_STYLES.join(", ")}`);
    }
    if (typeof item.stars === "string" && !STARS_PATTERN.test(item.stars)) {
      errors.push(`${at}: "stars" must look like "1k+" or "800+"`);
    }
    if (item.stars !== undefined && item.github === undefined) {
      errors.push(`${at}: "stars" requires a "github" repository`);
    }
    if (typeof item.url === "string" && /^https:\/\/github\.com\//i.test(item.url) && item.openSource !== true) {
      errors.push(`${at}: "openSource" must be true when "url" is a GitHub repository`);
    }
    if (typeof item.price === "string" && !PRICE_PATTERN.test(item.price)) {
      errors.push(`${at}: "price" must be "Free" or "From $49"`);
    }
    if (typeof item.openSource !== "boolean") {
      errors.push(`${at}: "openSource" must be true or false`);
    }
    if (item.github !== undefined) {
      if (typeof item.github !== "string" || !GITHUB_REPO_PATTERN.test(item.github)) {
        errors.push(`${at}: "github" must be a https://github.com/owner/repo URL`);
      } else {
        const parsed = new URL(item.github);
        if (parsed.search || parsed.hash) errors.push(`${at}: "github" must not have a query or fragment`);
        const key = normalizeUrl(item.github).toLowerCase();
        const entries = githubDevelopers.get(key) ?? [];
        entries.push({ index: index + 1, developer: String(item.developer ?? "").trim(), github: item.github });
        githubDevelopers.set(key, entries);
      }
      if (item.openSource !== true) {
        errors.push(`${at}: "openSource" must be true when "github" is set`);
      }
    }
    if (item.openSource === true && item.github === undefined) {
      errors.push(`${at}: "github" is required when "openSource" is true`);
    }
  });
  for (const entries of names.values()) {
    const live = entries.filter((entry) => !GITHUB_REPO_PATTERN.test(entry.url));
    for (const duplicate of live.slice(1)) {
      errors.push(
        `item #${duplicate.index}: name "${duplicate.name}" is already used by item #${live[0].index} ("${live[0].name}") for a different site`,
      );
    }
  }
  for (const [key, spellings] of stackSpellings) {
    if (spellings.size > 1) {
      const list = [...spellings].map(([spelling, index]) => `"${spelling}" (item #${index})`).join(", ");
      errors.push(`stack spellings ${list} all mean "${key}"; use one spelling`);
    }
  }
  for (const entries of githubDevelopers.values()) {
    const [first] = entries;
    for (const entry of entries.slice(1)) {
      if (entry.developer.toLowerCase() !== first.developer.toLowerCase()) {
        errors.push(
          `item #${entry.index}: github "${entry.github}" is shared with item #${first.index} but the developer differs ("${first.developer}" vs "${entry.developer}")`,
        );
      }
    }
  }
  return errors;
}

/**
 * Compare URLs ignoring the protocol (http vs https), www., ports, index.html,
 * a trailing slash, .git and fragments.
 */
export function normalizeUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "") + (parsed.port ? `:${parsed.port}` : "");
    const path = parsed.pathname
      .replace(/\/+$/, "")
      .replace(/\/index\.html?$/i, "")
      .replace(/\.git$/, "");
    const protocol = parsed.protocol === "http:" ? "https:" : parsed.protocol;
    return `${protocol}//${host}${path}${parsed.search}`;
  } catch {
    return String(url);
  }
}

/** Anchors of all headings in document order. */
export function headingSlugs(markdown) {
  return headings(markdown).map((heading) => heading.slug);
}

/** Decode an anchor like GitHub does, tolerating stray percent signs. */
function decodeAnchor(anchor) {
  try {
    return decodeURIComponent(anchor);
  } catch {
    return anchor;
  }
}

/**
 * In-page links (#anchor) outside fenced code and inline code, with their
 * 1-based line. Both Markdown links and HTML href attributes are read.
 */
function anchorLinks(markdown) {
  const links = [];
  for (const { line, text } of proseLines(markdown)) {
    const source = text.replace(/`[^`]*`/g, "");
    for (const match of source.matchAll(/\]\(#([^)]+)\)/g)) {
      links.push({ target: decodeAnchor(match[1]), line });
    }
    for (const match of source.matchAll(/\bhref\s*=\s*["']#([^"']+)["']/gi)) {
      links.push({ target: decodeAnchor(match[1]), line });
    }
  }
  return links;
}

/** In-page link targets such as [React](#-react). */
export function anchorTargets(markdown) {
  return anchorLinks(markdown).map((link) => link.target);
}

/** Line ranges (1-based, inclusive) of the generated unique-sites block. */
function generatedRanges(markdown) {
  return markerRanges(markdown, [[START_MARKER, END_MARKER]]);
}

/**
 * Check the table of contents against the document: every anchor resolves,
 * entries are unique and in document order, and every h2 outside the
 * generated blocks is listed. With `requireToc` a missing ToC is an error;
 * without it documents that simply do not have one are skipped.
 */
export function tocProblems(markdown, { requireToc = false } = {}) {
  const errors = [];
  const all = headings(markdown);
  const bySlug = new Map();
  for (const heading of all) {
    if (bySlug.has(heading.slug)) {
      errors.push(
        `line ${heading.line}: heading "${heading.text}" repeats the anchor #${heading.slug} (first at line ${bySlug.get(heading.slug).line})`,
      );
    } else {
      bySlug.set(heading.slug, heading);
    }
  }
  const links = anchorLinks(markdown);
  for (const link of links) {
    if (!bySlug.has(link.target)) {
      errors.push(`line ${link.line}: link #${link.target} does not match any heading`);
    }
  }
  const toc = all.find(isTocHeading);
  if (!toc) {
    if (requireToc) errors.push('missing a "Table of Contents" heading');
    return errors;
  }
  const next = all.find((heading) => heading.line > toc.line && heading.level <= toc.level);
  const entries = links.filter((link) => link.line > toc.line && (!next || link.line < next.line));
  const seen = new Set();
  const order = [];
  for (const entry of entries) {
    if (seen.has(entry.target)) {
      errors.push(`line ${entry.line}: #${entry.target} is listed twice in the table of contents`);
      continue;
    }
    seen.add(entry.target);
    const heading = bySlug.get(entry.target);
    if (heading) order.push({ target: entry.target, index: all.indexOf(heading) });
  }
  for (let index = 1; index < order.length; index += 1) {
    if (order[index].index < order[index - 1].index) {
      errors.push(
        `table of contents lists #${order[index].target} after #${order[index - 1].target} but it appears earlier in the document`,
      );
    }
  }
  const generated = generatedRanges(markdown);
  for (const heading of all) {
    if (heading.level !== 2 || heading === toc) continue;
    if (generated.some(([start, end]) => heading.line >= start && heading.line <= end)) continue;
    if (!seen.has(heading.slug)) {
      errors.push(`line ${heading.line}: heading "${heading.text}" is missing from the table of contents`);
    }
  }
  return errors;
}

/** Split one Markdown table row on unescaped pipes. */
function splitRow(row) {
  const cells = [];
  let current = "";
  let escaped = false;
  const text = row.trim().replace(/^\|/, "").replace(/\|$/, "");
  for (const character of text) {
    if (escaped) {
      current += character;
      escaped = false;
    } else if (character === "\\") {
      current += character;
      escaped = true;
    } else if (character === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  }
  cells.push(current.trim());
  return cells;
}

const SEPARATOR_CELL = /^:?-+:?$/;

/**
 * Every Markdown table outside fenced code blocks, with its header and rows.
 * Rows are split on unescaped pipes so escaped cells stay intact.
 *
 * GFM makes the outer pipes optional, so a header with no leading pipe is a
 * table too. The delimiter row must contain a pipe: that keeps a setext
 * heading ("Title" over "---") from being read as a one-column table, and a
 * pipe inside inline code on the line above a horizontal rule from being read
 * as a header. A delimiter row whose cell count differs from the header is
 * still returned so that tableProblems can report it instead of the table
 * silently disappearing.
 */
export function markdownTables(markdown) {
  const lines = String(markdown).split(/\r?\n/);
  const prose = new Set(proseLines(markdown).map((entry) => entry.line));
  const tables = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!prose.has(index + 1) || !prose.has(index + 2)) continue;
    const headerLine = lines[index];
    const separatorLine = lines[index + 1];
    const header = splitRow(headerLine);
    const separator = splitRow(separatorLine);
    if (!separator.every((cell) => SEPARATOR_CELL.test(cell))) continue;
    if (!separatorLine.includes("|")) continue;
    const rows = [];
    let row = index + 2;
    for (; row < lines.length && prose.has(row + 1) && lines[row].includes("|"); row += 1) {
      rows.push(splitRow(lines[row]));
    }
    tables.push({ line: index + 1, header, separator, rows });
    index = row - 1;
  }
  return tables;
}

/**
 * Structural problems in every Markdown table: a separator or row whose cell
 * count differs from the header, an empty or repeated header cell, and a
 * repeated first cell. Rows are split on unescaped pipes, so an escaped "|"
 * inside a cell is not counted as a separator.
 */
export function tableProblems(markdown) {
  const errors = [];
  for (const table of markdownTables(markdown)) {
    const at = `line ${table.line}: table`;
    const columns = new Map();
    table.header.forEach((cell, index) => {
      if (!cell) {
        errors.push(`${at} has an empty header cell in column ${index + 1}`);
        return;
      }
      const key = cell.toLowerCase();
      if (columns.has(key)) {
        errors.push(`${at} repeats the column "${cell}" (columns ${columns.get(key) + 1} and ${index + 1})`);
      } else {
        columns.set(key, index);
      }
    });
    if (table.separator.length !== table.header.length) {
      errors.push(
        `line ${table.line + 1}: table separator has ${table.separator.length} cells but the header has ${table.header.length}`,
      );
    }
    const firsts = new Map();
    table.rows.forEach((row, index) => {
      const line = table.line + 2 + index;
      if (row.length !== table.header.length) {
        errors.push(`line ${line}: table row has ${row.length} cells but the header has ${table.header.length}`);
      }
      if (!row[0]) {
        errors.push(`line ${line}: table row has an empty first cell`);
      } else if (firsts.has(row[0])) {
        errors.push(`line ${line}: table repeats the first cell "${plainCell(row[0])}" (first at line ${firsts.get(row[0])})`);
      } else {
        firsts.set(row[0], line);
      }
    });
  }
  return errors;
}

/**
 * Link destinations in a document that point inside the repository: Markdown
 * links and images plus HTML href/src attributes, minus absolute URLs,
 * protocol-relative URLs, anchors and non-file schemes such as mailto:.
 */
export function relativeLinks(markdown) {
  const links = [];
  for (const { line, text: source } of proseLines(markdown)) {
    // Inline code holds examples, not links; a backslash escapes the bracket.
    const text = source.replace(/`[^`]*`/g, "");
    for (const match of text.matchAll(/(?<!\\)!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      links.push({ target: match[1].replace(/^<(.*)>$/, "$1"), line });
    }
    for (const match of text.matchAll(/\b(?:href|src)\s*=\s*(?:"([^"]+)"|'([^']+)')/g)) {
      links.push({ target: match[1] ?? match[2], line });
    }
  }
  return links.filter((link) => {
    const target = link.target.trim();
    return target && !/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target);
  });
}

/**
 * Relative links that do not resolve to a path under `root`, plus anchors that
 * do not match a heading in the linked Markdown file. Anchors and queries are
 * dropped before the file check; `exists` and `readFile` are injectable for
 * the tests.
 */
export function missingRelativeLinks(
  markdown,
  { root = ".", exists = existsSync, readFile = (path) => readFileSync(path, "utf8") } = {},
) {
  const errors = [];
  const resolved = new Map();
  const seenAnchors = new Set();
  for (const link of relativeLinks(markdown)) {
    const [path, ...rest] = decodeAnchor(link.target).split("#");
    const fragment = rest.join("#");
    const target = path.split("?")[0];
    if (!target) continue;
    if (!resolved.has(target)) {
      const present = exists(join(root, target));
      resolved.set(target, present);
      if (!present) errors.push(`line ${link.line}: relative link "${link.target}" does not resolve to a file`);
    }
    if (!resolved.get(target) || !fragment || !/\.md$/i.test(target)) continue;
    const key = `${target}#${fragment}`;
    if (seenAnchors.has(key)) continue;
    seenAnchors.add(key);
    const slugs = new Set(headings(readFile(join(root, target))).map((heading) => heading.slug));
    if (!slugs.has(fragment)) {
      errors.push(`line ${link.line}: anchor "#${fragment}" does not match any heading in ${target}`);
    }
  }
  return errors;
}

/** Section headings (h2/h3) in effect on each line, ignoring fenced code. */
export function sectionHeadings(markdown) {
  const sections = [];
  let h2 = "";
  let h3 = "";
  const prose = new Set(proseLines(markdown).map((entry) => entry.line));
  // One entry per input line: callers look a table's section up by line number.
  String(markdown)
    .split(/\r?\n/)
    .forEach((line, index) => {
      if (prose.has(index + 1)) {
        const text = line.trim();
        const second = text.match(/^##\s+(.*)$/);
        const third = text.match(/^###\s+(.*)$/);
        if (second) {
          h2 = second[1];
          h3 = "";
        } else if (third) {
          h3 = third[1];
        }
      }
      sections.push({ h2, h3 });
    });
  return sections;
}

/** URLs linked from the first column of Portfolio/Template tables, before the generated block. */
export function readmeSiteUrls(readme) {
  const before = String(readme).split(START_MARKER)[0];
  const urls = new Set();
  for (const table of markdownTables(before)) {
    if (!PORTFOLIO_TABLE_HEADS.has(table.header[0])) continue;
    for (const row of table.rows) {
      const match = (row[0] ?? "").match(/\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/);
      if (match) urls.add(normalizeUrl(match[1]));
    }
  }
  return urls;
}

/** README category links and data entries must describe the same set of URLs. */
export function compareWithReadme(items, readme) {
  const errors = [];
  const dataUrls = new Set(items.map((item) => normalizeUrl(item.url)));
  const readmeUrls = readmeSiteUrls(readme);
  for (const url of readmeUrls) {
    if (!dataUrls.has(url)) errors.push(`README links ${url} but data/portfolios.yml has no entry`);
  }
  for (const url of dataUrls) {
    if (!readmeUrls.has(url)) errors.push(`data/portfolios.yml has ${url} but README never links it`);
  }
  return errors;
}

/**
 * A Portfolio/Template table must not list the same URL twice, even under a
 * different label: the rows would describe one site with different icons or
 * details. Repeats across tables are allowed on purpose - a site may sit in
 * several categories.
 */
export function repeatedTableUrls(readme) {
  const errors = [];
  for (const table of markdownTables(String(readme))) {
    if (!PORTFOLIO_TABLE_HEADS.has(table.header[0])) continue;
    const seen = new Map();
    table.rows.forEach((row, index) => {
      const match = (row[0] ?? "").match(/\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/);
      if (!match) return;
      const url = normalizeUrl(match[1]);
      const line = table.line + 2 + index;
      if (seen.has(url)) {
        errors.push(`line ${line}: table lists ${url} again (first at line ${seen.get(url)})`);
      } else {
        seen.set(url, line);
      }
    });
  }
  return errors;
}

/**
 * Turn a table cell into plain text: links keep their label, icons are
 * dropped, and Markdown escapes (\|, \\, \*, ...) are undone. Escapes are
 * protected before formatting is stripped, so \*literal\* survives as
 * *literal* and an escaped backslash does not shield the marker after it.
 */
export function plainCell(value) {
  const escaped = [];
  const text = String(value ?? "").replace(/\\([\\`*_{}[\]()#+\-.!|~<>])/g, (_, character) => {
    escaped.push(character);
    return `\uE000${escaped.length - 1}\uE001`;
  });
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D\u20E3]/gu, " ")
    .replace(/\uE000(\d+)\uE001/g, (_, index) => escaped[Number(index)])
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Lowercase a label, drop the ".js" suffix so "Vue" matches "Vue.js", and
 * ignore spaces around separators so "A | B" matches "A|B".
 */
function normalizeLabel(value) {
  return plainCell(value)
    .toLowerCase()
    .replace(/\.js\b/g, "")
    .replace(/\s*([,&/|])\s*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when two labels are equal, contain each other, or share a comma-separated token. */
function labelsAgree(left, right) {
  const a = normalizeLabel(left);
  const b = normalizeLabel(right);
  if (!a || !b) return true;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const tokens = (value) => new Set(value.split(/[,&/]/).map((token) => token.trim()).filter(Boolean));
  const other = tokens(b);
  return [...tokens(a)].some((token) => other.has(token));
}

/**
 * Cross-check the details of each README category row against its data entry:
 * the developer, the name, the optional style and stack, and the open source
 * cell (icon and GitHub link). Catches drift that the URL-set check cannot see.
 */
export function compareRowDetails(items, readme) {
  const errors = [];
  const byUrl = new Map(items.filter((item) => item.url).map((item) => [normalizeUrl(item.url), item]));
  const before = String(readme).split(START_MARKER)[0];
  for (const table of markdownTables(before)) {
    if (!PORTFOLIO_TABLE_HEADS.has(table.header[0])) continue;
    const column = (name) => table.header.indexOf(name);
    for (const row of table.rows) {
      const first = (row[0] ?? "").match(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/);
      if (!first) continue;
      const item = byUrl.get(normalizeUrl(first[2]));
      if (!item) continue;
      const at = `README row for "${first[2]}"`;
      const check = (label, cellIndex, actual, key, { requireData = false } = {}) => {
        if (cellIndex === -1) return;
        const expected = plainCell(row[cellIndex]);
        if (!expected) return;
        if (!actual) {
          if (requireData) errors.push(`${at}: README shows ${label} "${expected}" but data has no ${key}`);
          return;
        }
        if (!labelsAgree(expected, actual)) {
          errors.push(`${at}: ${label} "${expected}" does not match data ${key} "${actual}"`);
        }
      };
      check("name", 0, item.name, "name");
      check("developer", column("Developer"), item.developer, "developer");
      check("style", column("Style"), item.style, "style", { requireData: true });
      check("stack", column("Stack"), item.stack, "stack", { requireData: true });

      const styleColumn = column("Style");
      if (styleColumn !== -1) {
        const cell = plainCell(row[styleColumn]);
        if (cell && item.stack && labelsAgree(cell, item.stack) && !(item.style && labelsAgree(cell, item.style))) {
          errors.push(`${at}: style "${cell}" is a stack, not a style`);
        }
      }

      const starsColumn = column("Stars");
      if (starsColumn !== -1) {
        const expected = plainCell(row[starsColumn]);
        if (expected && !item.stars) {
          errors.push(`${at}: README shows stars "${expected}" but data has no stars`);
        } else if (expected && item.stars && !labelsAgree(expected, item.stars)) {
          errors.push(`${at}: stars "${expected}" does not match data stars "${item.stars}"`);
        }
      }

      const priceColumn = column("Price");
      if (priceColumn !== -1) {
        const expected = plainCell(row[priceColumn]);
        if (expected && !item.price) {
          errors.push(`${at}: README shows price "${expected}" but data has no price`);
        } else if (expected && item.price && !labelsAgree(expected, item.price)) {
          errors.push(`${at}: price "${expected}" does not match data price "${item.price}"`);
        }
      }

      const openColumn = column("Open Source");
      if (openColumn !== -1) {
        const cell = row[openColumn] ?? "";
        const readmeOpen = cell.includes("🔓");
        if (readmeOpen !== (item.openSource === true)) {
          errors.push(
            `${at}: README marks open source as ${readmeOpen} but data has openSource: ${item.openSource}`,
          );
        }
        const github = cell.match(/https:\/\/github\.com\/[^)\s]+/);
        if (github && !item.github) {
          errors.push(`${at}: README links ${github[0]} but data has no github`);
        } else if (github && item.github && normalizeUrl(github[0]) !== normalizeUrl(item.github)) {
          errors.push(`${at}: README links ${github[0]} but data has github "${item.github}"`);
        }
      }
      for (const [columnName, key] of Object.entries(CONTENT_COLUMNS)) {
        const cellIndex = column(columnName);
        if (cellIndex === -1) continue;
        const shown = plainCell(row[cellIndex]);
        if (!shown) continue;
        const actual = String(item[key] ?? "").trim();
        if (!actual) {
          errors.push(`${at}: README shows ${columnName.toLowerCase()} "${shown}" but data has no ${key}`);
          continue;
        }
        if (columnName === "Author") {
          if (!labelsAgree(shown, actual)) {
            errors.push(`${at}: author "${shown}" does not match data developer "${actual}"`);
          }
          continue;
        }
        const known = labelTokens(actual);
        const missing = shown
          .split(/[,&/]/)
          .map((token) => token.trim())
          .filter(Boolean)
          .filter((token) => {
            const normalized = normalizeLabel(token);
            return !known.some((candidate) => candidate.includes(normalized) || normalized.includes(candidate));
          });
        if (missing.length) {
          errors.push(
            `${at}: ${columnName.toLowerCase()} "${missing.join(", ")}" missing from data ${key} "${actual}"`,
          );
        }
      }
      if (/^https:\/\/github\.com\//.test(first[2]) && item.github) {
        if (normalizeUrl(first[2]) !== normalizeUrl(item.github)) {
          errors.push(`${at}: first column links ${first[2]} but data has github "${item.github}"`);
        }
      }
    }
  }
  return errors;
}

/** Tokens of a label: lowercase, ".js" dropped, split on commas, ampersands and slashes. */
function labelTokens(value) {
  return normalizeLabel(value)
    .split(/[,&/]/)
    .map((token) => token.trim().replace(/^[^\p{L}\p{N}]+/u, ""))
    .filter(Boolean);
}

/**
 * Each row of a tech-stack table must name a technology the data entry uses.
 * The section heading is the expectation ("▲ Next.js" -> next), so a row that
 * sits under the wrong stack is reported even when the table has no Stack column.
 */
export function compareTechSections(items, readme) {
  const errors = [];
  const byUrl = new Map(items.filter((item) => item.url).map((item) => [normalizeUrl(item.url), item]));
  const sections = sectionHeadings(readme);
  for (const table of markdownTables(readme)) {
    if (!PORTFOLIO_TABLE_HEADS.has(table.header[0])) continue;
    const { h2, h3 } = sections[table.line - 1] ?? {};
    if (plainCell(h2) !== "By Tech Stack" || !h3) continue;
    const expected = labelTokens(h3);
    if (!expected.length) continue;
    const label = plainCell(h3).replace(/^[^\p{L}\p{N}]+/u, "");
    for (const row of table.rows) {
      const first = (row[0] ?? "").match(/\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/);
      if (!first) continue;
      const item = byUrl.get(normalizeUrl(first[1]));
      if (!item || !item.stack) continue;
      const actual = new Set(labelTokens(item.stack));
      if (!expected.some((token) => actual.has(token))) {
        errors.push(`README lists ${item.url} under "${label}" but data stack is "${item.stack}"`);
      }
    }
  }
  return errors;
}

/**
 * The "By Design Style" sections must cover every style used in the data:
 * a new style in data/portfolios.yml needs a browsable README section, and
 * every section there must name a canonical style.
 */
export function compareStyleSections(items, readme) {
  const errors = [];
  const labels = [];
  for (const { h2, h3 } of sectionHeadings(readme)) {
    if (plainCell(h2) !== "By Design Style" || !h3) continue;
    const label = plainCell(h3);
    if (label && !labels.includes(label)) labels.push(label);
  }
  const styleTokens = (label) => normalizeLabel(label).split(/[\s,&/]+/).filter(Boolean);
  const sections = labels.map((label) => ({ label, tokens: styleTokens(label) }));
  for (const section of sections) {
    if (!CANONICAL_STYLES.some((style) => section.tokens.includes(style.toLowerCase()))) {
      errors.push(
        `README design-style section "${section.label}" does not match a canonical style (${CANONICAL_STYLES.join(", ")})`,
      );
    }
  }
  const used = new Set(items.map((item) => item.style).filter((style) => typeof style === "string" && style.trim()));
  for (const style of [...used].sort()) {
    if (!sections.some((section) => section.tokens.includes(style.toLowerCase()))) {
      errors.push(`README has no design-style section for "${style}", which the data uses`);
    }
  }
  return errors;
}

export function validate(readme, yamlText) {
  const items = parseYamlList(yamlText);
  const text = String(readme);
  const errors = [
    ...validateItems(items),
    ...compareWithReadme(items, text),
    ...repeatedTableUrls(text),
    ...compareRowDetails(items, text),
    ...compareTechSections(items, text),
    ...compareStyleSections(items, text),
    ...tableProblems(text),
    ...tocProblems(text, { requireToc: true }),
  ];
  const starts = text.split(START_MARKER).length - 1;
  const ends = text.split(END_MARKER).length - 1;
  if (starts !== 1 || ends !== 1) {
    errors.push(`README.md must contain exactly one UNIQUE marker block (found ${starts} start, ${ends} end)`);
  }
  const expected = renderBlock(sortByName(uniqueByUrl(items)));
  if (!text.includes(expected)) {
    errors.push('README.md generated block is stale; run "npm run generate"');
  }
  const statsStarts = text.split(STATS_START_MARKER).length - 1;
  const statsEnds = text.split(STATS_END_MARKER).length - 1;
  if (statsStarts !== 1 || statsEnds !== 1) {
    errors.push(
      `README.md must contain exactly one STATS marker block (found ${statsStarts} start, ${statsEnds} end)`,
    );
  }
  if (!text.includes(renderStats(items))) {
    errors.push('README.md stats block is stale; run "npm run generate"');
  }
  const tocStarts = text.split(TOC_START_MARKER).length - 1;
  const tocEnds = text.split(TOC_END_MARKER).length - 1;
  if (tocStarts !== 1 || tocEnds !== 1) {
    errors.push(`README.md must contain exactly one TOC marker block (found ${tocStarts} start, ${tocEnds} end)`);
  }
  if (!text.includes(renderToc(text))) {
    errors.push('README.md table of contents is stale; run "npm run generate"');
  }
  return errors;
}

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DOCS = ["CONTRIBUTING.md", "SECURITY.md", "CODE_OF_CONDUCT.md"];

/**
 * Validate README.md, data/portfolios.yml and the tables of contents of the
 * other docs under `root`. Returns `{ ok, message }` so the CLI and the tests
 * share one code path.
 */
export function runValidate({ root = DEFAULT_ROOT } = {}) {
  try {
    const readme = readFileSync(join(root, "README.md"), "utf8");
    const errors = validate(readme, readFileSync(join(root, "data/portfolios.yml"), "utf8"));
    errors.push(...missingRelativeLinks(readme, { root }).map((error) => `README.md: ${error}`));
    for (const doc of DOCS) {
      const text = readFileSync(join(root, doc), "utf8");
      errors.push(...tocProblems(text).map((error) => `${doc}: ${error}`));
      errors.push(...tableProblems(text).map((error) => `${doc}: ${error}`));
      errors.push(...missingRelativeLinks(text, { root }).map((error) => `${doc}: ${error}`));
    }
    if (errors.length) {
      return {
        ok: false,
        message: `validation failed with ${errors.length} error(s):\n${errors.map((error) => `  - ${error}`).join("\n")}`,
      };
    }
    return { ok: true, message: "data/portfolios.yml and README.md are valid and in sync" };
  } catch (error) {
    return { ok: false, message: `validation failed: ${error.message}` };
  }
}

function main() {
  const result = runValidate();
  if (result.ok) console.log(result.message);
  else {
    console.error(result.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
