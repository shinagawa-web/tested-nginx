import { readConfig } from './config'
import { type Change, type Lang, V, changes, kindOf, minor, patchOf } from './data'
import { parse } from './engine-node'
import { makeText } from './text'
import type { ChangeListProps, UpgradeProps } from './upgrade'
import { changeUrl, url, versionsUrl } from './urls'

export const EXAMPLE_CONF =
  'server {\n    listen 443 ssl http2;\n    server_name example.com;\n    ssl_certificate     /etc/ssl/example.crt;\n    ssl_certificate_key /etc/ssl/example.key;\n\n    location /api/ {\n        proxy_pass http://app:8000/;\n        proxy_set_header X-User $http_x_user;\n    }\n}'
const EXAMPLE_TREE = readConfig(EXAMPLE_CONF, parse).directives

const vi = (v: string) => V.indexOf(v.split('.').slice(0, 2).join('.'))

export const esc = (s: string | number | null | undefined) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
export const fmt = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code class="nw">$1</code>')

export const makeRender = (L: Lang) => {
  const { t, title, sentence } = makeText(L)
  // A string for the island props; the change page uses app/components/kind-tag.tsx.
  const kindTag = (c: Change) => `<span class="k k-${kindOf(c)}">${esc(t.kinds[kindOf(c)])}</span>`

  const upgradeProps = (xs: Change[], a: string, b: string, otherBase: string): UpgradeProps => ({
    versions: V.map((v) => ({ v, label: t.patch(v, patchOf[v]) })),
    from: a,
    to: b,
    conf: EXAMPLE_CONF,
    tree: EXAMPLE_TREE,
    rows: xs.map((c) => ({
      v: vi(c.since),
      condition: c.condition,
      minor: minor(c.since),
      href: changeUrl(L, c.id),
      kindHtml: kindTag(c),
      titleHtml: fmt(title(c)),
    })),
    base: versionsUrl(L, ''),
    other: otherBase,
    t: {
      h1: t.uh1('{a}', '{b}'),
      cnt: t.cnt('{n}', '{m}'),
      cnt0: t.cnt0('{m}'),
      from: t.from,
      to: t.to,
      taHtml: fmt(t.ta).replace(/\n/g, '<br>'),
      pickdirHtml: fmt(t.pickdir),
      local: t.local,
      howh: t.howh,
      howHtml: t.how.map(fmt),
      chs: t.chs,
      ver: t.ver,
      kindh: t.kindh,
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
  })

  const directives = (c: Change) => {
    const k = c.condition as { directive?: string; directives?: readonly string[] }
    return [k.directive ?? '', ...(k.directives ?? [])]
  }

  const changeListProps = (xs: Change[]): ChangeListProps => ({
    versions: V,
    rows: xs.map((c) => ({
      minor: minor(c.since),
      kindHtml: kindTag(c),
      href: changeUrl(L, c.id),
      titleHtml: fmt(title(c)),
      inlog: Boolean(c.changes),
      text: [title(c), sentence(c), c.id, ...directives(c), c.changes?.text ?? '', c.before.output, c.after.output].join(' ').toLowerCase(),
    })),
    t: {
      word: t.word,
      wordph: t.wordph,
      ver: t.ver,
      kindh: t.kindh,
      ch: t.ch,
      inlog: t.inlog,
      all: t.all,
      yes: t.yes,
      no: t.no,
      nomatch: t.nomatch,
    },
  })

  const homeBlock = (key: string) => {
    const b = t.home[key]
    if (!b) return ''
    const when = `<p><b>${esc(t.whenh)}${esc(t.col)}</b>${esc(b.when)}</p>`
    if (!b.what || !b.links?.length)
      return `<section class="later"><h2>${esc(b.h)} <span class="tag">${esc(t.soon)}</span></h2>${when}</section>`
    const links = b.links.map(([label, path], i) => `<a${i === 0 ? ' class="btn"' : ''} href="${url(L, path)}">${esc(label)}</a>`).join('')
    return `<section><h2>${esc(b.h)}</h2>${when}<p>${esc(b.what(changes.filter((c) => !c.changes).length, t.range(V[0], V[V.length - 1])))}</p><div class="row" style="align-items:center">${links}</div></section>`
  }

  const sitePage = () =>
    `<h1>tested-nginx</h1><p>${t.intro.map(esc).join(L === 'ja' ? '' : ' ')}</p>${t.sections.map(([key]) => homeBlock(key)).join('')}`

  const sectionPage = (key: string) => {
    const [, name, line] = t.sections.find(([k]) => k === key) ?? ['', '', '']
    return `<h1>${esc(name)}</h1><p>${esc(line)}</p><p class="sub">${esc(t.notready)}</p>`
  }

  return {
    t,
    sitePage,
    sectionPage,
    upgradeProps,
    changeListProps,
  }
}
