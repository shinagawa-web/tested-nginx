export type SecurityFix = {
  cves: string[]
  advisory: string
  mainline: string
  stable: string[]
  text: string
}

const parts = (v: string) => v.split('.').map(Number)
const cmp = (a: string, b: string) => {
  const x = parts(a)
  const y = parts(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d) return d
  }
  return 0
}
const minorOf = (v: string) => v.split('.').slice(0, 2).join('.')

export const hasFix = (f: SecurityFix, patch: string) => {
  const m = minorOf(patch)
  if (cmp(minorOf(f.mainline), m) < 0) return true
  return [f.mainline, ...f.stable].some((r) => minorOf(r) === m && cmp(r, patch) <= 0)
}

export const fixesBetween = <T extends SecurityFix>(fixes: T[], from: string, to: string) =>
  fixes.filter((f) => !hasFix(f, from) && hasFix(f, to))
