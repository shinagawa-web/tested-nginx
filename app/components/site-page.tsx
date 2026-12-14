import { changes, type Lang, V } from '../../src/data'
import { strings } from '../../src/i18n'
import { url } from '../../src/urls'

type Props = { L: Lang }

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
      <section class="later">
        <h2>
          {b.h} <span class="tag">{t.soon}</span>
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
      <div class="row" style="align-items:center">
        {b.links.map(([label, path], i) => (
          <a class={i === 0 ? 'btn' : undefined} href={url(L, path)}>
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
