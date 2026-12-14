import { changes, type Lang, V } from '../../src/data'
import { strings } from '../../src/i18n'
import { url } from '../../src/urls'
import { row } from './fields'

type Props = { L: Lang }

// The dark button that the first link of a section is shown as.
const btn =
  'inline-flex min-h-10 items-center gap-[.35em] rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground no-underline hover:bg-[oklch(.205_0_0/.9)]'

// One section of the top page. A section without a description or links is shown greyed out
// with the "coming later" tag; otherwise its first link is shown as a button.
const HomeBlock = ({ L, sectionKey }: Props & { sectionKey: string }) => {
  const t = strings[L]
  const b = t.home[sectionKey]
  if (!b) return null
  const when = (
    <p>
      <b>
        {t.whenh}
        {t.col}
      </b>
      {b.when}
    </p>
  )
  if (!b.what || !b.links?.length)
    return (
      <section class="text-muted-foreground [&_b]:font-medium [&_h2]:text-lg [&_h2]:font-medium">
        <h2>
          {b.h}{' '}
          <span class="ml-2 inline-block rounded-sm border border-border px-2 align-middle text-xs leading-[1.6] font-medium tracking-normal">
            {t.soon}
          </span>
        </h2>
        {when}
      </section>
    )
  const notInChanges = changes.filter((c) => !c.changes).length
  return (
    <section>
      <h2>{b.h}</h2>
      {when}
      <p>{b.what(notInChanges, t.range(V[0], V[V.length - 1]))}</p>
      <div class={`${row} items-center`}>
        {b.links.map(([label, path], i) => (
          <a class={i === 0 ? btn : undefined} href={url(L, path)}>
            {label}
          </a>
        ))}
      </div>
    </section>
  )
}

// The top page: the site name, the introduction and one block per section.
export const SitePage = ({ L }: Props) => {
  const t = strings[L]
  return (
    <>
      <h1>tested-nginx</h1>
      <p>{t.intro.join(L === 'ja' ? '' : ' ')}</p>
      {t.sections.map(([key]) => (
        <HomeBlock L={L} sectionKey={key} />
      ))}
    </>
  )
}
