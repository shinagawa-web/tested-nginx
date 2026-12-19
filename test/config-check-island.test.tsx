// @vitest-environment jsdom
// The island of the config check page (#207), rendered with hono/jsx/dom in jsdom. app/engine-client.ts is
// replaced: its ask answers through the real engine (src/engine-node.ts), or as a test decides.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { Hono } from 'hono'
import { render } from 'hono/jsx/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ConfigCheck from '../app/islands/config-check'
import { configCheckHandler } from '../app/pages'
import renderer from '../app/routes/_renderer'
import type { Answers, Question } from '../app/engine-worker'
import { V } from '../src/data'
import { check } from '../src/engine-node'
import { strings } from '../src/i18n'
import { configCheckProps } from '../src/island-props'

type Check = Extract<Question, { kind: 'check' }>
const { ask, preload } = vi.hoisted(() => ({
  ask: vi.fn<(q: Check) => Promise<Answers['check']>>(),
  preload: vi.fn<() => void>(),
}))
vi.mock('../app/engine-client', () => ({ ask, preload }))

const byEngine = (q: Check) => Promise.resolve(check(q.files, q.main, q.nginx))
// import.meta.url is not a file URL in jsdom.
const samples = join(import.meta.dirname, 'fixtures/config-check')
// A folder sample as nginx -T prints it: each file of /etc/nginx after its "# configuration file" line,
// nginx.conf first.
const dumpOf = (sample: string) => {
  const base = join(samples, sample, 'nginx')
  const files = readdirSync(base, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => relative(base, join(d.parentPath, d.name)))
    .sort((a, b) => (a === 'nginx.conf' ? -1 : b === 'nginx.conf' ? 1 : a < b ? -1 : 1))
  return files.map((f) => `# configuration file /etc/nginx/${f}:\n${readFileSync(join(base, f), 'utf8')}`).join('\n')
}
const pasteFile = (name: string) => readFileSync(join(samples, 'paste', name), 'utf8')

// What the server sends for an element: hono/jsx renders it to a string, which may be a promise.
const serverHtml = async (el: string | Promise<string>): Promise<string> => await el
const tick = () => new Promise((ok) => setTimeout(ok, 0))
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`#${id} is not on the page`)
  return el as T
}
const user = '/etc/nginx/nginx.conf, line 1: not checked: user "nginx" and group "nginx" cannot be looked up here'

let root: HTMLElement
beforeEach(() => {
  document.body.innerHTML = '<main id="root"></main>'
  root = $('root')
  ask.mockReset().mockImplementation(byEngine)
  preload.mockReset()
})
afterEach(async () => {
  // hono/jsx/dom runs useEffect in the next animation frame.
  await new Promise((ok) => requestAnimationFrame(ok))
})

const mount = async (L: 'en' | 'ja' = 'en') => {
  render(<ConfigCheck {...configCheckProps(L)} />, root)
  await tick()
}
const box = () => $<HTMLTextAreaElement>('cc')
const select = () => $<HTMLSelectElement>('cv')
const type = async (value: string) => {
  box().value = value
  box().dispatchEvent(new Event('input', { bubbles: true }))
  await tick()
}
const choose = async (value: string) => {
  select().value = value
  select().dispatchEvent(new Event('input', { bubbles: true }))
  select().dispatchEvent(new Event('change', { bubbles: true }))
  await tick()
}
// The text of the result: its paragraphs, and each list under its heading.
const paragraphs = () => [...$('cres').querySelectorAll(':scope > p')].map((x) => x.textContent)
const list = (heading: string) => {
  const h = [...$('cres').querySelectorAll('h3')].find((x) => x.textContent === heading)
  return h ? [...(h.nextElementSibling?.querySelectorAll('li') ?? [])].map((x) => x.textContent) : []
}
const headings = () => [...$('cres').querySelectorAll('h3')].map((x) => x.textContent)

describe('config check island', () => {
  const t = strings.en

  it('offers the minors of data/versions.json, each shown as a minor, with 1.30 chosen', async () => {
    await mount()
    const options = [...select().options]
    expect(options.map((o) => o.value)).toEqual(V)
    expect(options.map((o) => o.textContent)).toEqual(V)
    expect(select().value).toBe('1.30')
    expect(box().value).toBe('')
  })

  it('preloads the engine once on mount, and asks nothing before any input', async () => {
    await mount()
    await new Promise((ok) => requestAnimationFrame(ok))
    expect(preload).toHaveBeenCalledTimes(1)
    expect(ask).not.toHaveBeenCalled()
    expect($('cres').textContent).toBe('')
  })

  it('shows nothing for an empty box, and asks nothing', async () => {
    await mount()
    await type(pasteFile('f-empty.conf'))
    await type('  \n ')
    expect($('cres').textContent).toBe('')
    expect(ask).not.toHaveBeenCalled()
  })

  it('says that an accepted configuration is accepted, with its notes and their files and lines (01-ok)', async () => {
    await mount()
    await type(dumpOf('01-ok'))
    expect(paragraphs()).toEqual(['nginx 1.30 would accept this configuration.'])
    expect(headings()).toEqual(['Notes'])
    expect(list('Notes')).toEqual([user])
  })

  it('says that a refused configuration is refused, with the error, its file and its line (03-unclosed-block)', async () => {
    await mount()
    await type(dumpOf('03-unclosed-block'))
    expect(paragraphs()).toEqual([
      'nginx 1.30 would refuse this configuration.',
      '/etc/nginx/conf.d/site.conf, line 8: unexpected end of file, expecting "}"',
    ])
    expect(headings()).toEqual([])
  })

  it('says refused with no error when a note refuses it (02-typo)', async () => {
    await mount()
    await type(dumpOf('02-typo'))
    expect(paragraphs()).toEqual(['nginx 1.30 would refuse this configuration.'])
    expect(list('Notes')).toEqual(['/etc/nginx/conf.d/site.conf, line 5: unknown directive "proxy_pas"; did you mean "proxy_pass"?', user])
  })

  it('checks the same text again at the chosen version: ssl on is warned at 1.24 and refused at 1.25 (04)', async () => {
    await mount()
    await choose('1.24')
    expect(ask).not.toHaveBeenCalled()
    await type(dumpOf('04-ssl-on-old-style'))
    expect(ask.mock.lastCall?.[0].nginx).toBe('1.24')
    expect(paragraphs()).toEqual(['nginx 1.24 would accept this configuration.'])
    expect(headings()).toEqual(['Warnings', 'Notes'])
    expect(list('Warnings')).toEqual([
      '/etc/nginx/conf.d/site.conf, line 4: the "ssl" directive is deprecated, use the "listen ... ssl" directive instead',
    ])
    expect(list('Notes')).toEqual([
      user,
      `/etc/nginx/conf.d/site.conf, line 4: "ssl on" is accepted by nginx; twinx's server does not run it`,
      '/etc/nginx/conf.d/site.conf, line 5: not checked: file "/etc/nginx/ssl/example.crt" in "ssl_certificate" was not given',
      '/etc/nginx/conf.d/site.conf, line 6: not checked: file "/etc/nginx/ssl/example.key" in "ssl_certificate_key" was not given',
    ])
    await choose('1.25')
    expect(ask.mock.lastCall?.[0]).toEqual({ ...ask.mock.calls[0][0], nginx: '1.25' })
    expect(paragraphs()).toEqual([
      'nginx 1.25 would refuse this configuration.',
      '/etc/nginx/conf.d/site.conf, line 4: unknown directive "ssl"',
    ])
    expect(list('Warnings')).toEqual([])
    expect(list('Notes')).toEqual([user])
    expect(box().value).toBe(dumpOf('04-ssl-on-old-style'))
  })

  it('splits nginx -T output into its files, the first the main one, with the prompt lines dropped (paste/c)', async () => {
    await mount()
    await type(pasteFile('c-nginx-T-output.txt'))
    const [q] = ask.mock.calls[0]
    expect(q.kind).toBe('check')
    expect(q.main).toBe('/etc/nginx/nginx.conf')
    expect(Object.keys(q.files)).toEqual(['/etc/nginx/nginx.conf', '/etc/nginx/mime.types', '/etc/nginx/conf.d/site.conf'])
    expect(Object.values(q.files).join('\n')).not.toContain('sudo')
    expect(paragraphs()).toEqual(['nginx 1.30 would accept this configuration.'])
    expect(headings()).toEqual([])
  })

  it('gives any other text as one file, nginx.conf, and says when it was read as the inside of http (paste/a)', async () => {
    await mount()
    await type(pasteFile('a-fragment-server-only.conf'))
    expect(ask.mock.calls[0][0]).toEqual({
      kind: 'check',
      files: { 'nginx.conf': pasteFile('a-fragment-server-only.conf') },
      main: 'nginx.conf',
      nginx: '1.30',
    })
    expect(paragraphs()).toEqual([
      'nginx 1.30 would accept this configuration.',
      'The text has no http block, so it was read as the inside of http.',
    ])
    expect([...$('cres').querySelectorAll('code')].map((x) => x.textContent)).toEqual(['http', 'http'])
  })

  it('names the file of an error in nginx -T output (paste/d)', async () => {
    await mount()
    await type(pasteFile('d-nginx-T-with-error.txt'))
    expect(paragraphs()).toEqual(['nginx 1.30 would refuse this configuration.', '/etc/nginx/conf.d/site.conf, line 6: unexpected "}"'])
  })

  it('gives only the line of an error in text that is one file (paste/e), and goes on answering after it', async () => {
    await mount()
    await type(pasteFile('e-nested-too-deep.conf'))
    expect(paragraphs()).toEqual([
      'nginx 1.30 would refuse this configuration.',
      'nginx.conf, line 35: blocks are nested too deeply to be read here',
    ])
    await type(pasteFile('a-fragment-server-only.conf'))
    expect(paragraphs()[0]).toBe('nginx 1.30 would accept this configuration.')
  })

  it('shows only the answer to the latest input when the replies come out of order', async () => {
    const held: { q: Check; ok: (a: Answers['check']) => void }[] = []
    ask.mockImplementation((q) => new Promise((ok) => held.push({ q, ok })))
    await mount()
    await type(dumpOf('03-unclosed-block'))
    expect(paragraphs()).toEqual([t.cc.checking])
    await type(dumpOf('01-ok'))
    expect(held).toHaveLength(2)
    held[1].ok(check(held[1].q.files, held[1].q.main, held[1].q.nginx))
    await tick()
    expect(paragraphs()).toEqual(['nginx 1.30 would accept this configuration.'])
    held[0].ok(check(held[0].q.files, held[0].q.main, held[0].q.nginx))
    await tick()
    expect(paragraphs()).toEqual(['nginx 1.30 would accept this configuration.'])
    expect(list('Notes')).toEqual([user])
  })

  it('shows nothing when the box is emptied while an answer is pending', async () => {
    let answer = () => {}
    ask.mockImplementationOnce((q) => new Promise((ok) => (answer = () => ok(check(q.files, q.main, q.nginx)))))
    await mount()
    await type(dumpOf('01-ok'))
    await type('')
    answer()
    await tick()
    expect($('cres').textContent).toBe('')
  })

  it('says that the check could not run, and checks again on the next input', async () => {
    ask.mockRejectedValueOnce(new Error('RuntimeError: unreachable'))
    await mount()
    await type(dumpOf('01-ok'))
    expect(paragraphs()).toEqual(['The check could not be run. Change the text or the version to try again.'])
    expect(headings()).toEqual([])
    await choose('1.24')
    expect(paragraphs()).toEqual(['nginx 1.24 would accept this configuration.'])
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('ignores the failure of an ask that a newer input replaced', async () => {
    let fail: () => void = () => {}
    ask.mockImplementationOnce(() => new Promise((_, ng) => (fail = () => ng(new Error('old')))))
    await mount()
    await type('server {')
    await type(dumpOf('01-ok'))
    fail()
    await tick()
    expect(paragraphs()).toEqual(['nginx 1.30 would accept this configuration.'])
  })

  it('says each state in Japanese', async () => {
    const ja = strings.ja
    await mount('ja')
    expect($('cc').previousElementSibling?.textContent).toBe('nginx.conf か、nginx -T の出力を、この欄に貼ってください。')
    expect(document.querySelector('label[for="cv"]')?.textContent).toBe('nginx のバージョン')
    await type(dumpOf('01-ok'))
    expect(paragraphs()).toEqual(['nginx 1.30 では、この設定を受け付けます。'])
    expect(list('補足')).toEqual(['/etc/nginx/nginx.conf の 1 行目：not checked: user "nginx" and group "nginx" cannot be looked up here'])
    await type(dumpOf('03-unclosed-block'))
    expect(paragraphs()).toEqual([
      'nginx 1.30 では、この設定を受け付けません。',
      '/etc/nginx/conf.d/site.conf の 8 行目：unexpected end of file, expecting "}"',
    ])
    await choose('1.25')
    await type(dumpOf('11-http2-on-listen'))
    expect(list('警告')).toEqual([
      '/etc/nginx/conf.d/site.conf の 2 行目：the "listen ... http2" directive is deprecated, use the "http2" directive instead',
    ])
    await type(pasteFile('e-nested-too-deep.conf'))
    expect(paragraphs()[1]).toBe('nginx.conf の 35 行目：blocks are nested too deeply to be read here')
    await type(pasteFile('b-fragment-location-only.conf'))
    expect(paragraphs()).toEqual(['nginx 1.25 では、この設定を受け付けます。', 'http ブロックがないので、http の中身として読みました。'])
    ask.mockRejectedValueOnce(new Error('offline'))
    await type(dumpOf('01-ok'))
    expect(paragraphs()).toEqual(['チェックを実行できませんでした。設定かバージョンを変えると、もう一度試します。'])
    ask.mockImplementationOnce(() => new Promise(() => {}))
    await type(dumpOf('02-typo'))
    expect(paragraphs()).toEqual([ja.cc.checking])
    expect(ja.cc.checking).toBe('チェックしています…')
  })

  it('first renders what the server renders', async () => {
    for (const L of ['en', 'ja'] as const) {
      const server = document.createElement('div')
      server.innerHTML = await serverHtml(<ConfigCheck {...configCheckProps(L)} />)
      document.body.innerHTML = '<main id="root"></main>'
      root = $('root')
      await mount(L)
      expect(root.innerHTML).toBe(server.innerHTML)
      expect($('cc').getAttribute('spellcheck')).toBe('false')
    }
  })
})

describe.each(['en', 'ja'] as const)('config check page (%s)', (L) => {
  const t = strings[L]
  const [, name, line] = t.sections.find(([k]) => k === 'config-check')!
  const page = async () => {
    const app = new Hono()
    app.use(renderer)
    app.get('*', configCheckHandler(L))
    return (await app.request(L === 'ja' ? '/ja/config-check/' : '/config-check/')).text()
  }

  it('sends the name, the line, the island and its script, not the "not ready" note', async () => {
    const html = await page()
    expect(html).toContain(`<title>${name} | tested-nginx</title>`)
    expect(html).toContain(`<h1>${name}</h1><p>${line}</p>`)
    expect(html).toContain('<script type="module" async="" src="/app/client.ts"></script>')
    expect(html).toContain(`<label class="mb-2 block text-sm font-medium" for="cv">${t.cc.version}</label>`)
    expect(html).toContain('<option value="1.30" selected="">1.30</option>')
    expect(html).toContain('<textarea id="cc"')
    expect(html).toContain(`<h2>${t.cc.result}</h2><div id="cres"></div>`)
    expect(html).toContain(`<p class="mt-2 text-sm text-muted-foreground">${t.cc.local}</p>`)
    expect(html).toContain(`href="${L === 'ja' ? '/config-check/' : '/ja/config-check/'}"`)
    expect(html).not.toContain(t.notready)
  })
})
