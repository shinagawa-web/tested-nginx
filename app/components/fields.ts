export const label = 'mb-2 block text-sm font-medium'
const box = 'rounded-md border text-foreground'
export const field = `${box} h-10 max-w-full border-input bg-background px-3 text-base shadow-[0_1px_2px_oklch(0_0_0/.04)]`
export const textarea = (over: boolean) =>
  `${box} min-h-48 w-full resize-y bg-muted px-3 py-2 font-mono text-sm ${over ? 'border-ring outline-2 outline-offset-2 outline-ring' : 'border-transparent'}`
export const row = 'flex flex-wrap gap-4'
export const noSpellcheck = { spellcheck: 'false' as unknown as boolean }
