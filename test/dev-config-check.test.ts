// The samples page of the dev server (app/dev/config-check.tsx): every sample of test/fixtures/config-check, and
// every case of the start tests next to what real nginx -t said, with the answer of the real engine, and no such
// page in the static build.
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
  ['12-include-not-given', 'partial'],
  ['13-directive-in-wrong-place', 'refused'],
  ['paste/a-fragment-server-only.conf', 'partial'],
  ['paste/b-fragment-location-only.conf', 'partial'],
  ['paste/c-nginx-T-output.txt', 'accepted'],
  ['paste/d-nginx-T-with-error.txt', 'refused'],
  ['paste/e-nested-too-deep.conf', 'unjudged'],
  // An empty text: the page shows nothing for it.
  ['paste/f-empty.conf', 'empty'],
]
// The fixture samples of a list, without the start cases that follow them.
const fixtures = (list: string[][]) => list.filter(([name]) => !name.startsWith('start/'))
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
    expect(fixtures(listed(html))).toEqual(at124)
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
    expect(fixtures(listed(html))).toEqual(at130)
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

  it('puts the links in two labelled rows, the samples and the start cases, each with a link to all of its group', async () => {
    const app = await server(true)
    const html = await (await app.request('/dev/config-check/?v=1.24&s=start%2Fgeo-include-wildcard')).text()
    const row = (group: string) => html.match(new RegExp(`<p [^>]*data-picker="${group}">(.*?)</p>`))?.[1] ?? ''
    const samples = row('samples')
    expect(samples).toMatch(
      /^<span class="font-semibold text-foreground">Samples of each kind of answer \(test\/fixtures\/config-check\):<\/span>/,
    )
    expect(samples).toContain('href="/dev/config-check/?v=1.24&amp;s=01-ok">01-ok</a>')
    expect(samples).toContain('href="/dev/config-check/?v=1.24&amp;s=samples">All samples</a>')
    expect(samples).not.toContain('start')
    const start = row('start')
    expect(start).toMatch(
      /^<span class="font-semibold text-foreground">Configurations run on real nginx, with what nginx -t said \(tests\/\*\.toml\):<\/span>/,
    )
    // The start/ of a case's name is left out of its link, which the row's label says.
    expect(start).toContain(
      'href="/dev/config-check/?v=1.24&amp;s=start%2Fgeo-include-wildcard" aria-current="page">geo-include-wildcard</a>',
    )
    expect(start).toContain('href="/dev/config-check/?v=1.24&amp;s=start%2Flisten-http2%2Ffix">listen-http2/fix</a>')
    expect(start).toContain('href="/dev/config-check/?v=1.24&amp;s=start">All configurations run on nginx</a>')
    expect(start).not.toContain('01-ok')
    expect(html).toContain('href="/dev/config-check/?v=1.24&amp;s=all">All</a>')
    // The version and language links keep the case.
    expect(html).toContain('href="/dev/config-check/?v=1.30&amp;s=start%2Fgeo-include-wildcard">1.30</a>')
    expect(html).toContain('href="/ja/dev/config-check/?v=1.24&amp;s=start%2Fgeo-include-wildcard"')
    // ?s=samples shows the samples alone, and its link is current.
    const group = await (await app.request('/ja/dev/config-check/?s=samples')).text()
    expect(listed(group)).toEqual(at130)
    expect(group).toContain('href="/ja/dev/config-check/?v=1.30&amp;s=samples" aria-current="page">見本すべて</a>')
    expect(group).toContain('>nginx で動かした設定すべて</a>')
  })

  it('lists the cases of the start tests after the samples, by test id and then in the order of the test', async () => {
    const app = await server(true)
    const all = listed(await (await app.request('/dev/config-check/?s=all')).text()).map(([name]) => name)
    expect(all.slice(0, at130.length)).toEqual(at130.map(([name]) => name))
    const start = all.slice(at130.length)
    expect(start.every((name) => name.startsWith('start/'))).toBe(true)
    expect(new Set(start).size).toBe(start.length)
    // A test of one case is named by its id alone; a test of several, with each case's name.
    const ids = start.map((name) => name.split('/')[1])
    expect(ids).toEqual(ids.toSorted())
    expect(start.slice(0, 3)).toEqual(['start/add-header-inherit', 'start/cache-path-min-free/test', 'start/cache-path-min-free/control'])
    expect(start.filter((name) => name.startsWith('start/listen-options-redefined/'))).toEqual([
      'start/listen-options-redefined/test',
      'start/listen-options-redefined/reversed',
      'start/listen-options-redefined/fix',
    ])
    expect(start).toContain('start/geo-include-wildcard')
    // ?s=start shows them alone, in the same order.
    const only = listed(await (await app.request('/dev/config-check/?s=start')).text()).map(([name]) => name)
    expect(only).toEqual(start)
  })

  it('shows what real nginx -t said for a start case at the version, with its output as it was', async () => {
    const app = await server(true)
    const name = 'start%2Flisten-http2%2Ftest'
    const old = await (await app.request(`/dev/config-check/?v=1.24&s=${name}`)).text()
    expect(listed(old).map(([n]) => n)).toEqual(['start/listen-http2/test'])
    expect(old).toContain('<div class="nginx-run" data-result="ok"><p>Real nginx 1.24.0, nginx -t: <code>ok</code> (exit 0)</p>')
    expect(old).toContain('<pre>nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\n')
    const now = await (await app.request(`/ja/dev/config-check/?v=1.25&s=${name}`)).text()
    expect(now).toMatch(
      /<div class="nginx-run" data-result="warn"><p>実際の nginx 1\.25\.\d+ の nginx -t： <code>warn<\/code> \(exit 0\)<\/p>/,
    )
    // The log's timestamp is left as it is.
    expect(now).toContain('<pre>2026/12/08 07:09:19 [warn] 1#1: the &quot;listen ... http2&quot; directive is deprecated')
    // The page's answer follows it.
    expect(now).toContain('nginx 1.25')
    // A test's other files are given: the geo file the include names is found.
    const geo = await (await app.request('/dev/config-check/?v=1.30&s=start%2Fgeo-include-wildcard')).text()
    expect(listed(geo)).toEqual([['start/geo-include-wildcard', 'accepted']])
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
