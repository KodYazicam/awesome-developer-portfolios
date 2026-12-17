// Shared Markdown helpers for the scripts: fenced code, heading extraction and
// GitHub anchors. Kept in their own module so generate.mjs and validate.mjs can
// both use them without importing each other.

/**
 * Advance the fence scanner by one line. `open` is null outside a fence, or
 * the opening fence as `{ character, length }`.
 *
 * A fence opens with at least three backticks or tildes and closes with the
 * same character and at least the same length (CommonMark), so a three-backtick
 * block nested in a four-backtick block does not end it. A closing fence may
 * only carry whitespace after it. A backtick fence's info string cannot contain
 * a backtick, which keeps an inline code span at the start of a line from
 * opening a fence.
 */
export function nextFence(line, open) {
  const text = String(line).trimStart();
  if (open) {
    const close = text.match(/^(`{3,}|~{3,})\s*$/);
    if (close && close[1][0] === open.character && close[1].length >= open.length) return null;
    return open;
  }
  const match = text.match(/^(`{3,}|~{3,})(.*)$/);
  if (!match) return null;
  if (match[1][0] === "`" && match[2].includes("`")) return null;
  return { character: match[1][0], length: match[1].length };
}

/**
 * Lines of a Markdown document that are not inside a fenced code block, as
 * `{ line, text }` pairs where `line` is 1-based in the original document.
 * Callers must use `line` rather than their position in the result: dropping
 * the fenced lines would otherwise shift every number after the first fence.
 */
export function proseLines(markdown) {
  const lines = [];
  let fence = null;
  String(markdown)
    .split(/\r?\n/)
    .forEach((text, index) => {
      const wasFenced = fence !== null;
      fence = nextFence(text, fence);
      if (!wasFenced && fence === null) lines.push({ line: index + 1, text });
    });
  return lines;
}

/** Heading text with links, inline code, HTML and a closing # sequence removed. */
export function headingText(raw) {
  return String(raw)
    .replace(/<[^>]+>/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\s+#+\s*$/, "")
    .trim();
}

/**
 * GitHub heading slug: lowercase, punctuation and symbols dropped, spaces
 * replaced with hyphens. Combining marks are kept, which is why an emoji with
 * a variation selector (for example "⚛️") leaves one behind.
 */
export function githubSlug(text) {
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");
}

/** Headings outside fenced code, with their 1-based line, level, text and slug. */
export function headings(markdown) {
  const result = [];
  for (const { line, text: raw } of proseLines(markdown)) {
    const match = raw.match(/^(#{1,6})\s+(.*)$/);
    if (!match) continue;
    const text = headingText(match[2]);
    result.push({ line, level: match[1].length, text, slug: githubSlug(text) });
  }
  return result;
}

/** True for the "Table of Contents" heading, with or without a leading emoji. */
export function isTocHeading(heading) {
  return heading.slug.replace(/^-+/, "") === "table-of-contents";
}
