// A sentence from src/text.ts, with each name in backticks (`listen`) shown as a code element.
// An empty pair of backticks or a backtick without a partner stays as text.
export const Fmt = ({ text }: { text: string }) => (
  <>{text.split(/`([^`]+)`/).map((s, i) => (i % 2 === 1 ? <code class="nw">{s}</code> : s))}</>
)
