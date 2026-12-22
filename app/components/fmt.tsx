export const Fmt = ({ text }: { text: string }) => (
  <>{text.split(/`([^`]+)`/).map((s, i) => (i % 2 === 1 ? <code class="whitespace-nowrap narrow:whitespace-normal">{s}</code> : s))}</>
)
