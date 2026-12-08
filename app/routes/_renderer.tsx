import { raw } from 'hono/html'
import { jsxRenderer } from 'hono/jsx-renderer'
import { strings, url } from '../../src/render'
import { css } from '../../src/style'

const PLAN = 'https://github.com/shinagawa-web/tested-nginx/issues/1'

export default jsxRenderer(({ children, lang, title, other, current }) => {
  const t = strings[lang]
  const sub: Record<string, [string, string, string][]> = {
    versions: [
      ['versions', 'versions/', t.overview],
      ['upgrade', 'versions/1.18-to-1.30/', t.up],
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
      </head>
      <body>
        <div class="note">
          <div class="wrap">{t.note}</div>
        </div>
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
            {section === 'versions' && `${t.tested} `}
            {t.plan} <a href={PLAN}>tested-nginx#1</a>
          </div>
        </footer>
      </body>
    </html>
  )
})
