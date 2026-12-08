import type { Context } from 'hono'
import { raw } from 'hono/html'
import { ssgParams } from 'hono/ssg'
import { changes, findChange, type Lang } from './data'
import { V } from './data'
import { changeUrl, makeRender, upgradeUrl, url } from './render'

const REPO = 'https://github.com/shinagawa-web/tested-nginx'
const other = (L: Lang): Lang => (L === 'ja' ? 'en' : 'ja')
const plain = (s: string) => s.replace(/`/g, '')

export const changeParams = ssgParams(() => changes.map((c) => ({ id: c.id })))

export const changeHandler = (L: Lang) => (c: Context) => {
  const ch = findChange(c.req.param('id') ?? '')
  if (!ch) return c.notFound()
  const r = makeRender(L)
  return c.render(raw(r.changePage(ch, REPO)), {
    lang: L,
    title: `${plain(r.title(ch))} | tested-nginx`,
    other: changeUrl(other(L), ch.id),
    current: 'changes',
  })
}

export const homeHandler = (L: Lang) => (c: Context) => {
  const r = makeRender(L)
  return c.render(raw(r.homePage(changes)), {
    lang: L,
    title: `${r.t.h1} | tested-nginx`,
    other: url(other(L), ''),
    current: 'home',
  })
}

const pairs = V.flatMap((a, i) => V.slice(i + 1).map((b) => ({ pair: `${a}-to-${b}` })))
export const upgradeParams = ssgParams(() => pairs)

export const upgradeHandler = (L: Lang) => (c: Context) => {
  const [a, b] = (c.req.param('pair') ?? '').split('-to-')
  if (!V.includes(a) || !V.includes(b) || V.indexOf(a) >= V.indexOf(b)) return c.notFound()
  const r = makeRender(L)
  return c.render(raw(r.upgradePage(changes, a, b, url(other(L), 'upgrade/'))), {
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
    other: url(other(L), 'changes/'),
    current: 'changes',
  })
}
