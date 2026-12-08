import type { Context } from 'hono'
import { raw } from 'hono/html'
import { ssgParams } from 'hono/ssg'
import { changes, findChange, type Lang } from './data'
import { V } from './data'
import { changeUrl, makeRender, upgradeUrl, url, versionsUrl } from './render'

const REPO = 'https://github.com/shinagawa-web/tested-nginx'
const other = (L: Lang): Lang => (L === 'ja' ? 'en' : 'ja')
const plain = (s: string) => s.replace(/`/g, '')

const changeHandler = (L: Lang) => (c: Context) => {
  const ch = findChange(c.req.param('slug') ?? '')
  if (!ch) return c.notFound()
  const r = makeRender(L)
  return c.render(raw(r.changePage(ch, REPO)), {
    lang: L,
    title: `${plain(r.title(ch))} | tested-nginx`,
    other: changeUrl(other(L), ch.id),
    current: 'changes',
  })
}

export const siteHandler = (L: Lang) => (c: Context) => {
  const r = makeRender(L)
  return c.render(raw(r.sitePage()), {
    lang: L,
    title: 'tested-nginx',
    other: url(other(L), ''),
    current: 'site',
  })
}

export const sectionHandler = (L: Lang, key: string) => (c: Context) => {
  const r = makeRender(L)
  const name = r.t.sections.find(([k]) => k === key)?.[1] ?? key
  return c.render(raw(r.sectionPage(key)), {
    lang: L,
    title: `${name} | tested-nginx`,
    other: url(other(L), `${key}/`),
    current: key,
  })
}

export const upgradeIndexHandler = (L: Lang) => (c: Context) => {
  const r = makeRender(L)
  return c.render(raw(r.upgradeIndex()), {
    lang: L,
    title: `${r.t.up} | tested-nginx`,
    other: versionsUrl(other(L), ''),
    current: 'upgrade',
  })
}

const pairs = V.flatMap((a, i) => V.slice(i + 1).map((b) => `${a}-to-${b}`))
export const versionsParams = ssgParams(() => [...pairs, ...changes.map((c) => c.id)].map((slug) => ({ slug })))

export const versionsHandler = (L: Lang) => (c: Context) => {
  const slug = c.req.param('slug') ?? ''
  return pairs.includes(slug) ? upgradeHandler(L, slug)(c) : changeHandler(L)(c)
}

const upgradeHandler = (L: Lang, pair: string) => (c: Context) => {
  const [a, b] = pair.split('-to-')
  const r = makeRender(L)
  return c.render(raw(r.upgradePage(changes, a, b, versionsUrl(other(L), ''))), {
    lang: L,
    title: `${r.t.uh1(a, b)} | tested-nginx`,
    other: upgradeUrl(other(L), a, b),
    current: 'upgrade',
  })
}

export const changesHandler = (L: Lang) => (c: Context) => {
  const r = makeRender(L)
  return c.render(raw(r.changesPage(changes)), {
    lang: L,
    title: `${r.t.chh1} | tested-nginx`,
    other: versionsUrl(other(L), 'changes/'),
    current: 'changes',
  })
}
