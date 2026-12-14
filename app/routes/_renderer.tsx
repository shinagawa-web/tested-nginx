import { jsxRenderer } from 'hono/jsx-renderer'
import { updated } from '../../src/data'
import { strings } from '../../src/i18n'
import { url } from '../../src/urls'

const REPO = 'https://github.com/shinagawa-web/tested-nginx'

// The client build (vite build --mode client) writes this manifest before the pages are rendered.
const manifests = import.meta.glob<Record<string, { file: string }>>('/dist/.vite/manifest.json', { eager: true, import: 'default' })

// The URL of a built entry of the client build: app/client.ts or app/style.css.
// honox's <Script> and <Link> would take the base from import.meta.env.BASE_URL, which the SSG build resets to /,
// and <Script> would load the client on every page, since every route reaches the islands through app/pages.
const built = (entry: 'app/client.ts' | 'app/style.css') => {
  if (!import.meta.env.PROD) return `/${entry}`
  const file = Object.values(manifests)[0]?.[entry]?.file
  if (!file) throw new Error(`dist/.vite/manifest.json has no ${entry}: run vite build --mode client first`)
  return `${__BASE_PATH__}${file}`
}

// The page width and side padding of the header rows, main and footer.
const wrap = 'mx-auto max-w-4xl px-[max(5vw,--spacing(6))]'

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
        <link rel="stylesheet" href={built('app/style.css')} />
        {islands && <script type="module" async src={built('app/client.ts')} />}
      </head>
      <body class="flex min-h-dvh flex-col overflow-x-clip">
        <header class="border-b border-border pb-4">
          <div class={`${wrap} flex flex-wrap items-center gap-x-6 gap-y-1 pt-6`}>
            <div class="mr-auto wrap-anywhere text-muted-foreground">
              <a class="font-semibold tracking-[-.01em] text-foreground no-underline" href={url(lang, '')}>
                tested-nginx
              </a>
              {section && (
                <>
                  {' / '}
                  <a class="text-foreground no-underline" href={url(lang, `${section}/`)}>
                    {t.sections.find(([key]) => key === section)?.[1]}
                  </a>
                </>
              )}
            </div>
            {/* The class lang has no style: the upgrade form finds this link by it and points it at the chosen pair. */}
            <a
              class="lang rounded-md bg-muted px-3 py-1 text-sm font-medium text-foreground no-underline hover:bg-border"
              href={other}
              lang={lang === 'ja' ? 'en' : 'ja'}
            >
              {t.other}
            </a>
          </div>
          {level2 && (
            <div class={`${wrap} pt-4`}>
              <nav class="inline-flex max-w-full flex-wrap items-center gap-1 rounded-lg bg-muted p-1">
                {level2.map(([key, path, name]) => (
                  <a
                    class="rounded-sm px-3 py-1 text-sm font-medium text-muted-foreground no-underline aria-[current=page]:bg-background aria-[current=page]:text-foreground aria-[current=page]:shadow-[0_1px_2px_oklch(0_0_0/.06)]"
                    href={url(lang, path)}
                    aria-current={current === key ? 'page' : undefined}
                  >
                    {name}
                  </a>
                ))}
              </nav>
            </div>
          )}
        </header>
        <main class={`${wrap} w-full flex-[1_0_auto] pt-10 pb-16 wrap-break-word`}>{children}</main>
        <footer class="border-t border-border pt-4 pb-6 text-xs text-muted-foreground">
          <div class={wrap}>
            <p class="mb-1">
              {t.updated} {updated} ·{' '}
              <a class="text-inherit" href={`${REPO}/issues/new`}>
                {t.report}
              </a>
            </p>
            <p class="mb-1">{t.trademark}</p>
          </div>
        </footer>
      </body>
    </html>
  )
})
