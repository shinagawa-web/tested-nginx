import type { Directive } from './config'
import type { Condition } from './data'
import { matches, toCheck } from './match'

export type UpgradeRow = {
  /** Index in the version list of the minor version the change came in. */
  v: number
  condition: Condition
  minor: string
  href: string
  /** Cells already escaped and formatted on the server. */
  kindHtml: string
  titleHtml: string
}

export type UpgradeText = {
  /** Templates with {a}, {b}, {n} and {m}. */
  h1: string
  cnt: string
  cnt0: string
  from: string
  to: string
  taHtml: string
  pickdirHtml: string
  local: string
  howh: string
  howHtml: string[]
  chs: string
  ver: string
  kindh: string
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
  /** The upgrade pages' URL prefix in this language and in the other one. */
  base: string
  other: string
  t: UpgradeText
}

export type ChangeRow = { minor: string; kindHtml: string; href: string; titleHtml: string; inlog: boolean; text: string }

export type ChangeFilter = { q: string; v: string; log: '' | 'yes' | 'no' }

export type ChangeListProps = {
  versions: string[]
  rows: ChangeRow[]
  t: Record<'word' | 'wordph' | 'ver' | 'kindh' | 'ch' | 'inlog' | 'all' | 'yes' | 'no' | 'nomatch', string>
}

export const fill = (s: string, o: Record<string, string | number>) =>
  Object.entries(o).reduce((x, [k, v]) => x.split(`{${k}}`).join(String(v)), s)

export type UpgradeResult = { newer: true } | { newer: false; rows: (UpgradeRow & { check: string[] })[]; count: string }

/** The changes between two versions that a configuration is affected by. */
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
  const count = has ? fill(p.t.cnt, { n: rows.length, m: all.length }) : fill(p.t.cnt0, { m: all.length })
  return { newer: false, rows, count }
}

export const filterChanges = (rows: ChangeRow[], f: ChangeFilter) => {
  const k = f.q.trim().toLowerCase()
  return rows.filter((r) => (!k || r.text.includes(k)) && (!f.v || r.minor === f.v) && (!f.log || r.inlog === (f.log === 'yes')))
}
