import { raw } from 'hono/html'
import { jsxRenderer } from 'hono/jsx-renderer'
import { updated } from '../../src/data'
import { strings, url } from '../../src/render'
import { css } from '../../src/style'

const REPO = 'https://github.com/shinagawa-web/tested-nginx'

// The client build (vite build --mode client) writes this manifest before the pages are rendered.
const manifests = import.meta.glob<Record<string, { file: string }>>('/dist/.vite/manifest.json', { eager: true, import: 'default' })

// honox's <Script> would take the base from import.meta.env.BASE_URL, which the SSG build resets to /,
// and would load the client on every page, since every route reaches the islands through app/pages.
const clientSrc = () => {
  if (!import.meta.env.PROD) return '/app/client.ts'
  const file = Object.values(manifests)[0]?.['app/client.ts']?.file
  if (!file) throw new Error('dist/.vite/manifest.json has no app/client.ts: run vite build --mode client first')
  return `${__BASE_PATH__}${file}`
}

export default jsxRenderer(({ children, lang, title, other, current, islands }) => {
  const t = strings[lang]
  const sub: Record<string, [string, string, string][]> = {
    versions: [
      ['upgrade', 'versions/', t.up],
      ['changes', 'versions/changes/', t.chlist],
    ],
  }
  const section = t.sections.map(([key]) => key).find((key) => key === current || sub[key]?.some(([k]) => k === current))
  const level2 = section ? sub[section] : undefined
  return (
    <html lang={lang}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <style>{raw(css)}</style>
        {islands && <script type="module" async src={clientSrc()} />}
      </head>
      <body>
        <header>
          <div class="wrap">
            <div class="crumb">
              <a class="brand" href={url(lang, '')}>
                tested-nginx
              </a>
              {section && (
                <>
                  {' / '}
                  <a href={url(lang, `${section}/`)}>{t.sections.find(([key]) => key === section)?.[1]}</a>
                </>
              )}
            </div>
            <a class="lang" href={other} lang={lang === 'ja' ? 'en' : 'ja'}>
              {t.other}
            </a>
          </div>
          {level2 && (
            <div class="wrap l2">
              <nav>
                {level2.map(([key, path, name]) => (
                  <a href={url(lang, path)} aria-current={current === key ? 'page' : undefined}>
                    {name}
                  </a>
                ))}
              </nav>
            </div>
          )}
        </header>
        <main class="wrap">{children}</main>
        <footer>
          <div class="wrap">
            <p>
              {t.updated} {updated} · <a href={REPO}>{t.source}</a> · <a href={`${REPO}/issues/new`}>{t.report}</a>
            </p>
            <p>{t.trademark}</p>
          </div>
        </footer>
      </body>
    </html>
  )
})
