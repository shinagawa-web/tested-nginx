// What the upgrade page and the change search show, as data the islands in app/islands get as props.
// The islands run in the browser too, so this module imports only types and src/match-text.
import type { Condition } from './data'
import { clean, matches, toCheck } from './match-text'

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
}

export type UpgradeProps = {
  versions: { v: string; label: string }[]
  from: string
  to: string
  conf: string
  /** Oldest first. */
  rows: UpgradeRow[]
  /** The upgrade pages' URL prefix in this language and in the other one. */
  base: string
  other: string
  t: UpgradeText
}

export type SearchItem = { href: string; titleHtml: string; text: string }

export type SearchProps = { items: SearchItem[]; none: string; placeholder: string; label: string }

export const fill = (s: string, o: Record<string, string | number>) =>
  Object.entries(o).reduce((x, [k, v]) => x.split(`{${k}}`).join(String(v)), s)

export type UpgradeResult = { newer: true } | { newer: false; rows: (UpgradeRow & { check: string[] })[]; count: string }

/** The changes between two versions that a configuration is affected by. */
export const upgradeResult = (p: Pick<UpgradeProps, 'versions' | 'rows' | 't'>, from: string, to: string, conf: string): UpgradeResult => {
  const i = p.versions.findIndex((x) => x.v === from)
  const j = p.versions.findIndex((x) => x.v === to)
  if (i >= j) return { newer: true }
  const all = p.rows.filter((r) => r.v > i && r.v <= j)
  const cf = clean(conf)
  const has = cf.trim() !== ''
  const rows = (has ? all.filter((r) => matches(r.condition, cf)) : all).map((r) => ({ ...r, check: has ? toCheck(r.condition, cf) : [] }))
  const count = has ? fill(p.t.cnt, { n: rows.length, m: all.length }) : fill(p.t.cnt0, { m: all.length })
  return { newer: false, rows, count }
}

export const search = (items: SearchItem[], q: string) => {
  const k = q.trim().toLowerCase()
  return k ? items.filter((c) => c.text.includes(k)) : []
}
