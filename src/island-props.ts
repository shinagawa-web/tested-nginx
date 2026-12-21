// The props the server gives the islands in app/islands: data and plain text, no HTML.
// Names in backticks stay as text; the islands show them with app/components/fmt.tsx.
// Only the server uses this module: it reads the change data and starts the Node build of the config reader.
import { readConfig } from './config'
import type { ConfigCheckProps } from './config-check'
import { type Change, type Lang, V, kindOf, minor, patchOf } from './data'
import { parse } from './engine-node'
import { makeText } from './text'
import type { ChangeListProps, UpgradeProps } from './upgrade'
import { changeUrl, versionsUrl } from './urls'

// The configuration the upgrade form starts with, and its directives.
const EXAMPLE_CONF =
  'server {\n    listen 443 ssl http2;\n    server_name example.com;\n    ssl_certificate     /etc/ssl/example.crt;\n    ssl_certificate_key /etc/ssl/example.key;\n\n    location /api/ {\n        proxy_pass http://app:8000/;\n        proxy_set_header X-User $http_x_user;\n    }\n}'
const EXAMPLE_TREE = readConfig(EXAMPLE_CONF, parse).directives

// The index in V of the minor version of a version string (1.25.3 → the index of 1.25).
const versionIndex = (v: string) => V.indexOf(v.split('.').slice(0, 2).join('.'))

// The directive names in a change's condition, for the change list's word search.
const directives = (c: Change) => {
  const k = c.condition as { directive?: string; directives?: readonly string[] }
  return [k.directive ?? '', ...(k.directives ?? [])]
}

export const upgradeProps = (L: Lang, xs: Change[], a: string, b: string, otherBase: string): UpgradeProps => {
  const { t, title } = makeText(L)
  return {
    versions: V.map((v) => ({ v, label: t.patch(v, patchOf[v]) })),
    from: a,
    to: b,
    conf: EXAMPLE_CONF,
    tree: EXAMPLE_TREE,
    rows: xs.map((c) => ({
      v: versionIndex(c.since),
      condition: c.condition,
      minor: minor(c.since),
      href: changeUrl(L, c.id),
      kind: kindOf(c),
      title: title(c),
    })),
    base: versionsUrl(L, ''),
    other: otherBase,
    t: {
      h1: t.uh1('{a}', '{b}'),
      cnt: { one: t.cnt(1, '{m}'), other: t.cnt('{n}', '{m}') },
      cnt0: { one: t.cnt0(1), other: t.cnt0('{m}') },
      from: t.from,
      to: t.to,
      ta: t.ta.split('\n'),
      pickdir: t.pickdir,
      local: t.local,
      howh: t.howh,
      how: t.how,
      chs: t.chs,
      ver: t.ver,
      kindh: t.kindh,
      kinds: t.kinds,
      ch: t.ch,
      none: t.none,
      newer: t.newer,
      check: t.check('{f}'),
      reading: t.reading,
      noEngine: t.noEngine,
      unreadable: t.unreadable,
      errFile: t.errAt('{f}', '{n}'),
      errLine: t.errAt(null, '{n}'),
    },
  }
}

// The version the config check starts with: the engine's default (#207).
const CHECK_DEFAULT = '1.30'

export const configCheckProps = (L: Lang): ConfigCheckProps => {
  const { t } = makeText(L)
  return {
    versions: V,
    nginx: CHECK_DEFAULT,
    t: {
      ...t.cc,
      accepted: t.cc.accepted('{v}'),
      refused: t.cc.refused('{v}'),
      stock: t.cc.stock('{v}'),
      partial: t.cc.partial('{v}'),
      foldedH: t.cc.foldedH('{n}'),
      errFile: t.errAt('{f}', '{n}'),
      errLine: t.errAt(null, '{n}'),
    },
  }
}

export const changeListProps = (L: Lang, xs: Change[]): ChangeListProps => {
  const { t, title, sentence } = makeText(L)
  return {
    versions: V,
    rows: xs.map((c) => ({
      minor: minor(c.since),
      kind: kindOf(c),
      href: changeUrl(L, c.id),
      title: title(c),
      inlog: Boolean(c.changes),
      text: [title(c), sentence(c), c.id, ...directives(c), c.changes?.text ?? '', c.before.output, c.after.output].join(' ').toLowerCase(),
    })),
    t: {
      word: t.word,
      wordph: t.wordph,
      ver: t.ver,
      kindh: t.kindh,
      kinds: t.kinds,
      ch: t.ch,
      inlog: t.inlog,
      all: t.all,
      yes: t.yes,
      no: t.no,
      nomatch: t.nomatch,
    },
  }
}
