// The samples page of the dev server (app/dev/config-check.tsx): every sample of test/fixtures/config-check with
// the answer of the real engine, and no such page in the static build.
import { toSSG } from 'hono/ssg'
import { afterEach, describe, expect, it, vi } from 'vitest'

// The app of app/server.ts, loaded anew, as the dev server (DEV true) or the SSG build (DEV false) loads it.
const server = async (dev: boolean) => {
  vi.stubEnv('DEV', dev)
  vi.resetModules()
  return (await import('../app/server')).default
}
afterEach(() => vi.unstubAllEnvs())

// Each sample's name and state, as the page lists them.
const listed = (html: string) => [...html.matchAll(/data-sample="([^"]+)" data-state="([^"]+)"/g)].map((m) => [m[1], m[2]])
// Every sample, in the order of the page, with its state at 1.30. At 1.24, 04 (ssl on) is accepted but partly
// not checked; every other sample is as at 1.30.
const at130 = [
  ['01-ok', 'accepted'],
  ['02-typo', 'stock'],
  ['03-unclosed-block', 'refused'],
  ['04-ssl-on-old-style', 'refused'],
  ['05-listen-ssl-without-certificate', 'refused'],
  ['06-easy-to-get-wrong', 'accepted'],
  ['07-duplicate-server-name', 'accepted'],
  ['08-lua-and-third-party', 'stock'],
  ['09-cannot-judge-in-browser', 'partial'],
  ['10-regex-not-readable', 'unjudged'],
  ['11-http2-on-listen', 'accepted'],
  // nginx -T output: an include that matches no file is not shown.
  ['12-include-not-given', 'accepted'],
  ['13-directive-in-wrong-place', 'refused'],
  ['paste/a-fragment-server-only.conf', 'partial'],
  ['paste/b-fragment-location-only.conf', 'partial'],
  ['paste/c-nginx-T-output.txt', 'accepted'],
  ['paste/d-nginx-T-with-error.txt', 'refused'],
  ['paste/e-nested-too-deep.conf', 'unjudged'],
  // An empty text: the page shows nothing for it.
  ['paste/f-empty.conf', 'empty'],
]
const at124 = at130.map(([name, state]) => [name, name === '04-ssl-on-old-style' ? 'partial' : state])

describe('samples page of the config check (dev server)', () => {
  it('lists every sample with its state at 1.24, in English', async () => {
    const app = await server(true)
    const res = await app.request('/dev/config-check/?v=1.24&s=all')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('<html lang="en">')
    expect(html).toContain('<link rel="stylesheet" href="/app/style.css"/>')
    expect(html).not.toContain('<script')
    expect(html).toContain('<a class="lang')
    expect(html).toContain('href="/ja/dev/config-check/?v=1.24&amp;s=all"')
    expect(listed(html)).toEqual(at124)
    expect(html).toContain('<span class="text-sm font-normal text-muted-foreground">accepted</span>')
    expect(html).toContain('nginx 1.24 would accept this configuration.')
    expect(html).not.toContain('nginx 1.30')
    // The folded list stays closed, as on the page.
    expect(html).toContain('<details class="mt-6 border-t border-border pt-4">')
    expect(html).not.toMatch(/<details[^>]* open/)
  })

  it('lists every sample with its state at 1.30, the default, in Japanese', async () => {
    const app = await server(true)
    const html = await (await app.request('/ja/dev/config-check/?s=all')).text()
    expect(html).toContain('<html lang="ja">')
    expect(html).toContain('href="/dev/config-check/?v=1.30&amp;s=all"')
    expect(html).toContain('href="/ja/dev/config-check/?v=1.30&amp;s=all" aria-current="page"')
    expect(listed(html)).toEqual(at130)
    expect(html).toContain('nginx 1.30 では、この設定を受け付けます。')
    expect(html).toContain('ほかに確かめていないこと（1 件）')
    expect(html).not.toMatch(/<details[^>]* open/)
  })

  it('takes a version the page does not offer as 1.30', async () => {
    const app = await server(true)
    const html = await (await app.request('/dev/config-check/?v=9.99')).text()
    expect(html).toContain('href="/dev/config-check/?v=1.30&amp;s=01-ok" aria-current="page"')
    expect(html).toContain('nginx 1.30 would accept this configuration.')
  })

  it('shows one sample, the first unless ?s= names another, with links to each sample and to all of them', async () => {
    const app = await server(true)
    const html = await (await app.request('/dev/config-check/')).text()
    expect(listed(html)).toEqual([at130[0]])
    // A link per sample and one to all, each keeping the version; the chosen one is current.
    expect(html).toContain('href="/dev/config-check/?v=1.30&amp;s=01-ok" aria-current="page">01-ok</a>')
    expect(html).toContain('href="/dev/config-check/?v=1.30&amp;s=02-typo">02-typo</a>')
    expect(html).toContain('href="/dev/config-check/?v=1.30&amp;s=paste%2Fa-fragment-server-only.conf">')
    expect(html).toContain('href="/dev/config-check/?v=1.30&amp;s=all">All</a>')
    const typo = await (await app.request('/ja/dev/config-check/?v=1.24&s=02-typo')).text()
    expect(listed(typo)).toEqual([at124[1]])
    // The version and language links keep the sample.
    expect(typo).toContain('href="/ja/dev/config-check/?v=1.30&amp;s=02-typo">1.30</a>')
    expect(typo).toContain('href="/dev/config-check/?v=1.24&amp;s=02-typo"')
    expect(typo).toContain('>すべて</a>')
    const paste = await (await app.request('/dev/config-check/?s=paste%2Fb-fragment-location-only.conf')).text()
    expect(listed(paste)).toEqual([at130[14]])
    const unknown = await (await app.request('/dev/config-check/?s=99-none')).text()
    expect(listed(unknown)).toEqual([at130[0]])
  })

  it('is not in the static build: no route under /dev/, and no page of it among those the SSG renders', async () => {
    expect((await server(true)).routes.some((r) => r.path.includes('/dev/'))).toBe(true)
    const app = await server(false)
    expect(app.routes.some((r) => r.path.includes('/dev/'))).toBe(false)
    expect((await app.request('/dev/config-check/')).status).toBe(404)
    const written: string[] = []
    const result = await toSSG(
      app,
      {
        writeFile: async (path) => void written.push(path),
        mkdir: async () => undefined,
      },
      { dir: 'dist' },
    )
    expect(result.success).toBe(true)
    expect(written).toContain('dist/config-check/index.html')
    expect(written).toContain('dist/ja/config-check/index.html')
    expect(written.filter((p) => p.includes('dev/'))).toEqual([])
  }, 60_000)
})
