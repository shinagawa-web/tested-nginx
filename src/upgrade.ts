import type { Directive } from './config'
import type { ChangeKind, Condition } from './data'
import { matches, toCheck } from './match'

export type UpgradeRow = {
  v: number
  condition: Condition
  minor: string
  href: string
  kind: ChangeKind
  title: string
}

export type Plural = { one: string; other: string }

export type UpgradeText = {
  h1: string
  cnt: Plural
  cnt0: Plural
  from: string
  to: string
  ta: string[]
  pickdir: string
  local: string
  howh: string
  how: string[]
  chs: string
  ver: string
  kindh: string
  kinds: Record<ChangeKind, string>
  ch: string
  none: string
  newer: string
  check: string
  reading: string
  noEngine: string
  unreadable: string
  errFile: string
  errLine: string
}

export type UpgradeProps = {
  versions: { v: string; label: string }[]
  from: string
  to: string
  conf: string
  tree: Directive[]
  rows: UpgradeRow[]
  base: string
  other: string
  t: UpgradeText
}

export type ChangeRow = {
  minor: string
  kind: ChangeKind
  href: string
  title: string
  inlog: boolean
  text: string
}

export type ChangeFilter = { q: string; v: string; log: '' | 'yes' | 'no' }

export type ChangeListProps = {
  versions: string[]
  rows: ChangeRow[]
  t: Record<'word' | 'wordph' | 'ver' | 'kindh' | 'ch' | 'inlog' | 'all' | 'yes' | 'no' | 'nomatch', string> & {
    kinds: Record<ChangeKind, string>
  }
}

export const fill = (s: string, o: Record<string, string | number>) =>
  Object.entries(o).reduce((x, [k, v]) => x.split(`{${k}}`).join(String(v)), s)

export type UpgradeResult = { newer: true } | { newer: false; rows: (UpgradeRow & { check: string[] })[]; count: string }

export const upgradeResult = (
  p: Pick<UpgradeProps, 'versions' | 'rows' | 't'>,
  from: string,
  to: string,
  tree: Directive[],
): UpgradeResult => {
  const i = p.versions.findIndex((x) => x.v === from)
  const j = p.versions.findIndex((x) => x.v === to)
  if (i >= j) return { newer: true }
  const all = p.rows.filter((r) => r.v > i && r.v <= j)
  const has = tree.length > 0
  const rows = (has ? all.filter((r) => matches(r.condition, tree)) : all).map((r) => ({
    ...r,
    check: has ? toCheck(r.condition, tree) : [],
  }))
  const pick = (x: Plural, n: number) => (n === 1 ? x.one : x.other)
  const count = has
    ? fill(pick(p.t.cnt, rows.length), { n: rows.length, m: all.length })
    : fill(pick(p.t.cnt0, all.length), { m: all.length })
  return { newer: false, rows, count }
}

export const filterChanges = (rows: ChangeRow[], f: ChangeFilter) => {
  const k = f.q.trim().toLowerCase()
  return rows.filter((r) => (!k || r.text.includes(k)) && (!f.v || r.minor === f.v) && (!f.log || r.inlog === (f.log === 'yes')))
}
