import { describe, expect, it } from 'vitest'
import { SectionPage } from '../app/components/section-page'
import { SitePage } from '../app/components/site-page'
import { strings } from '../src/i18n'
import { url } from '../src/urls'

const toHtml = (html: ReturnType<typeof SitePage>) => {
  // A JSX element is typed as a string or a promise of one; these pages have no async parts.
  if (html instanceof Promise) throw new Error('the page rendered as a promise')
  return html.toString()
}

describe.each(['en', 'ja'] as const)('top page (%s)', (L) => {
  const t = strings[L]
  const html = toHtml(<SitePage L={L} />)

  it('shows a section without content greyed out, with the "coming later" tag', () => {
    expect(html).toContain(
      `<section class="text-muted-foreground [&amp;_b]:font-medium [&amp;_h2]:text-lg [&amp;_h2]:font-medium"><h2>${t.home.traps.h} <span class="ml-2 inline-block rounded-sm border border-border px-2 align-middle text-xs leading-[1.6] font-medium tracking-normal">${t.soon}</span></h2>`,
    )
    expect(html).toContain(
      `<section class="text-muted-foreground [&amp;_b]:font-medium [&amp;_h2]:text-lg [&amp;_h2]:font-medium"><h2>${t.home['config-check'].h} <span class="ml-2 inline-block rounded-sm border border-border px-2 align-middle text-xs leading-[1.6] font-medium tracking-normal">${t.soon}</span></h2>`,
    )
  })

  it('shows the first link of a section as a button and the others as plain links', () => {
    const [[first, firstPath], [second, secondPath]] = t.home.versions.links!
    expect(html).toContain(
      `<div class="flex flex-wrap gap-4 items-center"><a class="inline-flex min-h-10 items-center gap-[.35em] rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground no-underline hover:bg-[oklch(.205_0_0/.9)]" href="${url(L, firstPath)}">${first}</a><a href="${url(L, secondPath)}">${second}</a></div>`,
    )
  })

  it('shows one block per section, in the order of the sections', () => {
    const headings = [...html.matchAll(/<h2>([^<]*)/g)].map((m) => m[1].trim())
    expect(headings).toEqual(t.sections.map(([key]) => t.home[key].h))
  })
})

describe.each(['en', 'ja'] as const)('section page (%s)', (L) => {
  const t = strings[L]

  it('shows the name, the description and the "not ready" note', () => {
    const [, name, line] = t.sections.find(([k]) => k === 'traps')!
    expect(toHtml(<SectionPage L={L} sectionKey="traps" />)).toBe(
      `<h1>${name}</h1><p>${line}</p><p class="text-muted-foreground">${t.notready}</p>`,
    )
  })
})
