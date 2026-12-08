import type { Context } from 'hono'
import { raw } from 'hono/html'
import { ssgParams } from 'hono/ssg'
import { changes, findChange, type Lang } from './data'
import { changeUrl, makeRender, url } from './render'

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
