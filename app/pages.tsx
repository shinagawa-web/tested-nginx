import type { Context } from 'hono'
import { ssgParams } from 'hono/ssg'
import { changes, findChange, type Lang, V } from '../src/data'
import { changeListProps, configCheckProps, upgradeProps } from '../src/island-props'
import { makeText } from '../src/text'
import { changeUrl, upgradeUrl, url, versionsUrl } from '../src/urls'
import { ChangePage } from './components/change-page'
import { SectionPage } from './components/section-page'
import { SitePage } from './components/site-page'
import ChangeList from './islands/change-list'
import ConfigCheck from './islands/config-check'
import UpgradeForm from './islands/upgrade-form'

const other = (L: Lang): Lang => (L === 'ja' ? 'en' : 'ja')
const plain = (s: string) => s.replace(/`/g, '')

const changeHandler = (L: Lang) => (c: Context) => {
  const ch = findChange(c.req.param('slug') ?? '')
  if (!ch) return c.notFound()
  return c.render(<ChangePage L={L} change={ch} />, {
    lang: L,
    title: `${plain(makeText(L).title(ch))} | tested-nginx`,
    other: changeUrl(other(L), ch.id),
    current: 'changes',
  })
}

export const siteHandler = (L: Lang) => (c: Context) =>
  c.render(<SitePage L={L} />, {
    lang: L,
    title: 'tested-nginx',
    other: url(other(L), ''),
    current: 'site',
  })

export const sectionHandler = (L: Lang, key: string) => (c: Context) => {
  const name = makeText(L).t.sections.find(([k]) => k === key)?.[1] ?? key
  return c.render(<SectionPage L={L} sectionKey={key} />, {
    lang: L,
    title: `${name} | tested-nginx`,
    other: url(other(L), `${key}/`),
    current: key,
  })
}

// The config check (#207): the section's name and line, then the island with the box, the version and the answer.
export const configCheckHandler = (L: Lang) => (c: Context) => {
  const [, name, line] = makeText(L).t.sections.find(([k]) => k === 'config-check') ?? ['', '', '']
  return c.render(
    <>
      <h1>{name}</h1>
      <p>{line}</p>
      <ConfigCheck {...configCheckProps(L)} />
    </>,
    {
      lang: L,
      title: `${name} | tested-nginx`,
      other: url(other(L), 'config-check/'),
      current: 'config-check',
      islands: true,
    },
  )
}

const pairs = V.flatMap((a, i) => V.slice(i + 1).map((b) => `${a}-to-${b}`))
export const versionsParams = ssgParams(() => [...pairs, ...changes.map((c) => c.id)].map((slug) => ({ slug })))

export const versionsHandler = (L: Lang) => (c: Context) => {
  const slug = c.req.param('slug') ?? ''
  return pairs.includes(slug) ? upgradeHandler(L, slug)(c) : changeHandler(L)(c)
}

const upgradeHandler = (L: Lang, pair: string, otherUrl?: string) => (c: Context) => {
  const [a, b] = pair.split('-to-')
  const { t } = makeText(L)
  return c.render(<UpgradeForm {...upgradeProps(L, changes, a, b, versionsUrl(other(L), ''))} />, {
    lang: L,
    title: `${t.uh1(a, b)} | tested-nginx`,
    other: otherUrl ?? upgradeUrl(other(L), a, b),
    current: 'upgrade',
    islands: true,
  })
}

export const upgradeIndexHandler = (L: Lang) => upgradeHandler(L, '1.18-to-1.30', versionsUrl(other(L), ''))

export const changesHandler = (L: Lang) => (c: Context) => {
  const { t } = makeText(L)
  return c.render(
    <>
      <h1>{t.chh1}</h1>
      <ChangeList {...changeListProps(L, changes)} />
    </>,
    {
      lang: L,
      title: `${t.chh1} | tested-nginx`,
      other: versionsUrl(other(L), 'changes/'),
      current: 'changes',
      islands: true,
    },
  )
}
