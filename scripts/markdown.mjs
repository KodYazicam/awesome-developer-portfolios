// Shared Markdown helpers for the scripts: heading extraction and GitHub
// anchors. Kept in their own module so generate.mjs and validate.mjs can both
// use them without importing each other.

/** Lines of a Markdown document that are not inside a fenced code block. */
export function proseLines(markdown) {
  const lines = [];
  let inFence = false;
  for (const line of String(markdown).split(/\r?\n/)) {
    if (line.trimStart().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) lines.push(line);
  }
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
  proseLines(markdown).forEach((line, index) => {
    const match = line.match(/^(#{1,6})\s+(.*)$/);
    if (match) {
      const text = headingText(match[2]);
      result.push({ line: index + 1, level: match[1].length, text, slug: githubSlug(text) });
    }
  });
  return result;
}

/** True for the "Table of Contents" heading, with or without a leading emoji. */
export function isTocHeading(heading) {
  return heading.slug.replace(/^-+/, "") === "table-of-contents";
}
