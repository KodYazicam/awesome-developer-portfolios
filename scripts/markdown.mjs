// Shared Markdown helpers for the scripts: heading extraction and GitHub
// anchors. Kept in their own module so generate.mjs and validate.mjs can both
// use them without importing each other.

/**
 * Lines of a Markdown document that are not inside a fenced code block, as
 * `{ line, text }` pairs where `line` is 1-based in the original document.
 * Callers must use `line` rather than their position in the result: dropping
 * the fenced lines would otherwise shift every number after the first fence.
 */
export function proseLines(markdown) {
  const lines = [];
  let inFence = false;
  String(markdown)
    .split(/\r?\n/)
    .forEach((text, index) => {
      if (text.trimStart().startsWith("```")) {
        inFence = !inFence;
        return;
      }
      if (!inFence) lines.push({ line: index + 1, text });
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
