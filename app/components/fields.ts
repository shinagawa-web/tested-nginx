// Classes of the form controls in the islands.
export const label = 'mb-2 block text-sm font-medium'
const box = 'rounded-md border text-foreground'
// A select or a one-line input: 40px high, white, with a light border and shadow.
export const field = `${box} h-10 max-w-full border-input bg-background px-3 text-base shadow-[0_1px_2px_oklch(0_0_0/.04)]`
// The config textarea: grey and borderless; outlined while files are dragged over it.
export const textarea = (over: boolean) =>
  `${box} min-h-48 w-full resize-y bg-muted px-3 py-2 font-mono text-sm ${over ? 'border-ring outline-2 outline-offset-2 outline-ring' : 'border-transparent'}`
// A row of controls or links that wraps on narrow screens. The caller adds the vertical alignment.
export const row = 'flex flex-wrap gap-4'
// Turns off the browser's spell check in a config textarea: spread it on the element. hono/jsx/dom removes an
// attribute whose value is false, so spellcheck={false} is lost once the island hydrates; the string "false" stays.
// Hono types spellcheck as boolean only, hence the cast.
export const noSpellcheck = { spellcheck: 'false' as unknown as boolean }
