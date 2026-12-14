// Used by compare-pages.ts with --ignore-space-between-tags.
//
// Removes text made only of whitespace between the end of one tag and the start of the next, so that
// "<h1>a</h1>\n  <p>b</p>" and "<h1>a</h1><p>b</p>" compare the same. Whitespace inside <pre> and
// <textarea> is content, so those elements are kept as they are. Whitespace next to other text
// ("<b>a</b> b") is kept too.
// The first branch takes a whole <pre> or <textarea> up to the last ">" of its end tag and keeps it; that ">"
// is left for the second branch, which removes the whitespace after it.
const spaceBetweenTags = /(<(pre|textarea)\b[^>]*>[\s\S]*?<\/\2\s*)(?=>)|>[ \t\n\f\r]+(?=<)/gi

export const removeSpaceBetweenTags = (html: string) => html.replace(spaceBetweenTags, (_match, kept?: string) => kept ?? '>')
