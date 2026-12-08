import { raw } from 'hono/html'
import { jsxRenderer } from 'hono/jsx-renderer'
import { strings, url } from '../../src/render'
import { css } from '../../src/style'

const PLAN = 'https://github.com/shinagawa-web/tested-nginx/issues/1'

export default jsxRenderer(({ children, lang, title, other, current }) => {
  const t = strings[lang]
  const nav: [string, string, string][] = [
    ['versions', 'versions/', t.vers],
    ['upgrade', 'versions/1.18-to-1.30/', t.up],
    ['changes', 'versions/changes/', t.chs],
  ]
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
            <a class="brand" href={url(lang, '')}>
              tested-nginx
            </a>
            <nav>
              {nav.map(([key, path, name]) => (
                <a href={url(lang, path)} aria-current={current === key ? 'page' : undefined}>
                  {name}
                </a>
              ))}
              <a class="lang" href={other} lang={lang === 'ja' ? 'en' : 'ja'}>
                {t.other}
              </a>
            </nav>
          </div>
        </header>
        <main class="wrap">{children}</main>
        <footer>
          <div class="wrap">
            {t.foot} <a href={PLAN}>tested-nginx#1</a>
          </div>
        </footer>
      </body>
    </html>
  )
})
