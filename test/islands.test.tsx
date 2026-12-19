// @vitest-environment jsdom
// The islands in app/islands run in the browser with hono/jsx/dom. These tests render them that way in jsdom,
// and compare the first render with what the server sends.
import { render } from 'hono/jsx/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChangeList from '../app/islands/change-list'
import UpgradeForm from '../app/islands/upgrade-form'
import { changes, minor, V } from '../src/data'
import { parse } from '../src/engine-node'
import { changeListProps, upgradeProps } from '../src/island-props'
import { strings } from '../src/i18n'
import { filterChanges } from '../src/upgrade'
import { changeUrl } from '../src/urls'

const startEngine = vi.hoisted(() => vi.fn<() => Promise<unknown>>())
vi.mock('../src/engine', () => ({ startEngine }))

const t = strings.en
const [first, last] = [V[0], V[V.length - 1]]
// What the server sends for an element: hono/jsx renders it to a string, which may be a promise.
const serverHtml = async (el: string | Promise<string>): Promise<string> => await el
const tick = () => new Promise((ok) => setTimeout(ok, 0))
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`#${id} is not on the page`)
  return el as T
}
const links = (el: HTMLElement) => [...el.querySelectorAll('tbody a')].map((a) => a.getAttribute('href'))
const type = async (el: HTMLTextAreaElement | HTMLInputElement, value: string) => {
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  await tick()
}
// What a browser fires when the user picks an option or files: input, then change.
// hono/jsx/dom, like React, listens to input for onChange.
const changed = (el: HTMLElement) => {
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}
const pick = async (el: HTMLSelectElement, value: string) => {
  el.value = value
  changed(el)
  await tick()
}

let root: HTMLElement
beforeEach(() => {
  document.body.innerHTML = '<a class="lang" href="/ja/versions/">ja</a><main id="root"></main>'
  document.title = 't'
  history.replaceState(null, '', '/versions/')
  root = $('root')
})

describe('upgrade form island', () => {
  const props = () => upgradeProps('en', changes, first, last, '/ja/versions/')
  const mount = async () => {
    render(<UpgradeForm {...props()} />, root)
    await tick()
  }
  // The form loads the engine when the browser is idle. jsdom has no requestIdleCallback: the stub keeps the
  // callbacks, and idle() runs them, so a test says when the browser is idle. hono/jsx/dom runs useEffect in the
  // next animation frame, so a test waits for a frame before it looks at them, and again before it ends.
  let waiting: (() => void)[] = []
  const frame = () => new Promise((ok) => requestAnimationFrame(ok))
  const idle = () => {
    for (const f of waiting.splice(0)) f()
  }
  const loads = (n: number) => vi.waitFor(() => expect(startEngine).toHaveBeenCalledTimes(n))
  beforeEach(() => {
    waiting = []
    vi.stubGlobal('requestIdleCallback', (f: () => void) => waiting.push(f))
  })
  afterEach(async () => {
    await frame()
    vi.unstubAllGlobals()
  })
  // The form keeps the loaded engine in its module, for the whole page. These tests mount a fresh module, so
  // that no engine is loaded yet. hono is loaded afresh with it, so the render and the JSX come from that hono too.
  // before runs between the render and the frame that runs the effects, so a test can fake the timers there.
  const mountFresh = async (before = () => {}) => {
    vi.resetModules()
    const [{ default: Form }, dom, { jsx }] = await Promise.all([
      import('../app/islands/upgrade-form'),
      import('hono/jsx/dom'),
      import('hono/jsx'),
    ])
    dom.render(jsx(Form, props()), root)
    await tick()
    before()
    await frame()
  }
  const settled = () => vi.waitFor(() => expect($('ures').textContent).not.toBe(t.reading))
  const paste = async (value: string) => {
    await type($<HTMLTextAreaElement>('uc'), value)
    await settled()
  }
  const paragraphs = () => [...$('ures').querySelectorAll('p')].map((x) => x.textContent)
  const choose = async (files: Record<string, string>) => {
    const input = $<HTMLInputElement>('udf')
    const value = Object.entries(files).map(([path, text]) => {
      const f = new File([text], path.split('/').pop() ?? path)
      Object.defineProperty(f, 'webkitRelativePath', { value: path })
      return f
    })
    Object.defineProperty(input, 'files', { configurable: true, value })
    changed(input)
    await vi.waitFor(() => expect($<HTMLTextAreaElement>('uc').value).toContain('# configuration file'))
    await settled()
  }

  it('says that the engine did not load, and tries again on the next paste', async () => {
    startEngine.mockReset().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(parse)
    await mount()
    expect(startEngine).not.toHaveBeenCalled()
    await paste('listen 80;')
    expect(paragraphs()).toEqual([t.noEngine])
    expect(links($('ures'))).toEqual([])
  })

  it('loads the engine once the browser is idle, not before', async () => {
    startEngine.mockReset().mockResolvedValue(parse)
    await mountFresh()
    expect(waiting).toHaveLength(1)
    expect(startEngine).not.toHaveBeenCalled()
    idle()
    await loads(1)
    await paste('server {\n    listen 80;\n}')
    expect(links($('ures')).length).toBeGreaterThan(0)
    expect(startEngine).toHaveBeenCalledTimes(1)
  })

  // Safari, and so every browser on iOS, has no requestIdleCallback: the form waits for the load event, then 200 ms.
  // These tests remove the stub, and fake only setTimeout, since the frames and vi.waitFor need the real timers.
  describe('without requestIdleCallback', () => {
    const later = () => vi.useFakeTimers({ toFake: ['setTimeout'] })
    beforeEach(() => {
      vi.unstubAllGlobals()
    })
    afterEach(() => {
      vi.useRealTimers()
      delete (document as { readyState?: unknown }).readyState
    })

    it('loads the engine 200 ms after a page that has loaded, not before', async () => {
      expect('requestIdleCallback' in window).toBe(false)
      expect(document.readyState).toBe('complete')
      startEngine.mockReset().mockResolvedValue(parse)
      await mountFresh(later)
      await vi.advanceTimersByTimeAsync(199)
      expect(startEngine).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      vi.useRealTimers()
      await loads(1)
      await paste('server {\n    listen 80;\n}')
      expect(links($('ures')).length).toBeGreaterThan(0)
      expect(startEngine).toHaveBeenCalledTimes(1)
    })

    it('waits for the load event of a page that is still loading, then 200 ms', async () => {
      expect('requestIdleCallback' in window).toBe(false)
      Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'loading' })
      startEngine.mockReset().mockResolvedValue(parse)
      await mountFresh(later)
      await vi.advanceTimersByTimeAsync(1000)
      expect(startEngine).not.toHaveBeenCalled()
      dispatchEvent(new Event('load'))
      await vi.advanceTimersByTimeAsync(199)
      expect(startEngine).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      vi.useRealTimers()
      await loads(1)
    })
  })

  it('makes a paste during the early load wait for the same load', async () => {
    let ready: (p: unknown) => void = () => {}
    startEngine.mockReset().mockReturnValue(new Promise((ok) => (ready = ok)))
    await mountFresh()
    idle()
    await loads(1)
    await type($<HTMLTextAreaElement>('uc'), 'server {\n    listen 80;\n}')
    expect(paragraphs()).toEqual([t.reading])
    ready(parse)
    await settled()
    expect(links($('ures'))).toHaveLength(changes.filter((c) => c.condition.type === 'any' || c.condition.type === 'unset').length)
    expect(startEngine).toHaveBeenCalledTimes(1)
  })

  it('shows nothing when the early load fails, and loads again on the next paste', async () => {
    startEngine.mockReset().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(parse)
    await mountFresh()
    idle()
    await loads(1)
    await tick()
    expect($('ures').textContent).not.toContain(t.noEngine)
    await paste('server {\n    listen 80;\n}')
    expect(startEngine).toHaveBeenCalledTimes(2)
    expect(paragraphs()).not.toContain(t.noEngine)
    expect(links($('ures')).length).toBeGreaterThan(0)
  })

  it('shows only the result of the latest text while the engine loads', async () => {
    let ready: (p: unknown) => void = () => {}
    startEngine.mockReset().mockReturnValue(new Promise((ok) => (ready = ok)))
    await mount()
    const uc = $<HTMLTextAreaElement>('uc')
    await type(uc, 'listen 80')
    expect(paragraphs()).toEqual([t.reading])
    await type(uc, '')
    expect(links($('ures'))).toHaveLength(changes.length)
    await type(uc, 'server {\n    listen 80;\n}')
    expect(paragraphs()).toEqual([t.reading])
    ready(parse)
    await settled()
    expect(links($('ures'))).toHaveLength(changes.filter((c) => c.condition.type === 'any' || c.condition.type === 'unset').length)
    expect(startEngine).toHaveBeenCalledTimes(1)
  })

  it('shows the error and its line instead of the changes, then the changes once it is fixed', async () => {
    await mount()
    await paste('server {\n    listen 80\n}\n')
    expect(paragraphs()).toEqual([t.unreadable, 'Line 3: unexpected "}"'])
    expect(links($('ures'))).toEqual([])
    await paste('server {\n    listen 80;\n}\n')
    expect(links($('ures')).length).toBeGreaterThan(0)
  })

  it('names every file that has an error, in Japanese too', async () => {
    render(<UpgradeForm {...upgradeProps('ja', changes, first, last, '/versions/')} />, root)
    await tick()
    await paste('# configuration file /a/nginx.conf:\nhttp {\n}\n}\n# configuration file /a/x.conf:\nlisten 80 }\n')
    expect(paragraphs()).toEqual([
      '設定を読み取れませんでした。',
      '/a/nginx.conf の 3 行目：unexpected "}"',
      '/a/x.conf の 1 行目：unexpected "}"',
    ])
  })

  it('lists the changes for nginx -T output copied with its prompts', async () => {
    await mount()
    const dump = '# configuration file /a/nginx.conf:\nserver {\n    listen 80;\n}\n'
    await paste(dump)
    const want = links($('ures'))
    expect(want.length).toBeGreaterThan(0)
    await paste(`user@host:~$ sudo nginx -T\n${dump}\nuser@host:~$ `)
    expect(links($('ures'))).toEqual(want)
  })

  it('leaves out a saved terminal copy of nginx -T in a folder', async () => {
    await mount()
    await choose({
      'nginx/nginx.conf': 'http {\n}',
      'nginx/dump.txt': 'user@host:~$ sudo nginx -T\n# configuration file /a/nginx.conf:\nhttp {\n}\nuser@host:~$ ',
      'nginx/other.conf': 'server {\n    listen 80;\n}',
    })
    expect($<HTMLTextAreaElement>('uc').value).not.toContain('user@host')
    expect(links($('ures')).length).toBeGreaterThan(0)
  })

  it('reads a folder that also holds a certificate', async () => {
    await mount()
    await choose({
      'nginx/nginx.conf': 'http {\n    include sites-enabled/*;\n}',
      'nginx/ssl/a.pem': '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n',
    })
    expect($<HTMLTextAreaElement>('uc').value).not.toContain('CERTIFICATE')
    expect(links($('ures')).length).toBeGreaterThan(0)
  })

  it('first renders what the server renders', async () => {
    const server = document.createElement('div')
    server.innerHTML = await serverHtml(<UpgradeForm {...props()} />)
    await mount()
    expect($('ures').textContent).toBe(server.querySelector('#ures')?.textContent)
    expect(links($('ures'))).toEqual(links(server.querySelector<HTMLElement>('#ures') ?? server))
    expect($('uh').textContent).toBe(t.uh1(first, last))
  })

  it('keeps the spell check of the text area off, as the server sends it', async () => {
    const server = document.createElement('div')
    server.innerHTML = await serverHtml(<UpgradeForm {...props()} />)
    expect(server.querySelector('#uc')?.getAttribute('spellcheck')).toBe('false')
    await mount()
    expect($('uc').getAttribute('spellcheck')).toBe('false')
  })

  it.each(changes.map((c) => [c.id, c] as const))('%s: listed when its own test config is pasted', async (_, c) => {
    await mount()
    await paste(c.exchange.config)
    expect(links($('ures'))).toContain(changeUrl('en', c.id))
  })

  it('lists only the changes that affect every config or a directive left at its default when the config is plain', async () => {
    await mount()
    await paste('server {\n    listen 80;\n}')
    const want = changes.filter((c) => c.condition.type === 'any' || c.condition.type === 'unset').map((c) => changeUrl('en', c.id))
    expect(links($('ures'))).toHaveLength(want.length)
    expect(links($('ures'))).toEqual(expect.arrayContaining(want))
  })

  it.each([
    ['ssl-client-certificate-aux', 'ssl_client_certificate "/etc/ssl/ca.pem";', '/etc/ssl/ca.pem'],
    ['ssl-crl-without-crl', 'ssl_crl /etc/ssl/crl.pem;', '/etc/ssl/crl.pem'],
    ['working-directory-invalid', 'working_directory /var/lib/nginx;', '/var/lib/nginx'],
  ])('%s: says to check what the config names, and is not listed without the directive', async (id, line, path) => {
    await mount()
    await paste(`server {\n    listen 443 ssl;\n    ${line}\n}`)
    const row = [...$('ures').querySelectorAll('tbody tr')].find(
      (tr) => tr.querySelector('a')?.getAttribute('href') === changeUrl('en', id),
    )
    expect(row?.querySelector('.check')?.textContent).toBe(t.check(path))
    expect($('ures').querySelectorAll('.check')).toHaveLength(1)
    await paste('server {\n    listen 443 ssl;\n}')
    expect(links($('ures'))).not.toContain(changeUrl('en', id))
    expect($('ures').querySelectorAll('.check')).toHaveLength(0)
  })

  it('updates the heading, URL and language link when the versions change', async () => {
    await mount()
    const to = V[V.length - 2]
    await pick($<HTMLSelectElement>('ut'), to)
    expect($('uh').textContent).toBe(t.uh1(first, to))
    expect(document.title).toBe(`${t.uh1(first, to)} | tested-nginx`)
    expect(location.pathname).toBe(`/versions/${first}-to-${to}/`)
    expect(document.querySelector('a.lang')?.getAttribute('href')).toBe(`/ja/versions/${first}-to-${to}/`)
  })

  it('asks for a newer version when the range is backwards, and keeps the last heading', async () => {
    await mount()
    await pick($<HTMLSelectElement>('uf'), last)
    expect($('ures').textContent).toBe(t.newer)
    expect($('uh').textContent).toBe(t.uh1(first, last))
    expect(location.pathname).toBe('/versions/')
  })

  it('reads a chosen folder, follows its includes and checks the result', async () => {
    await mount()
    await choose({
      'nginx/nginx.conf': 'http {\n    include conf.d/*.conf;\n}',
      'nginx/conf.d/api.conf': 'server {\n    listen 443 ssl;\n    location / { proxy_pass http://app; }\n}',
    })
    const conf = $<HTMLTextAreaElement>('uc').value
    expect(conf.indexOf('# configuration file nginx/nginx.conf:')).toBe(0)
    expect(conf).toContain('proxy_pass http://app;')
    const proxied = changes.find(
      (c) =>
        c.condition.type === 'uses' &&
        ('directive' in c.condition ? c.condition.directive === 'proxy_pass' : c.condition.directives.includes('proxy_pass')),
    )
    expect(proxied).toBeDefined()
    expect(links($('ures'))).toContain(changeUrl('en', proxied?.id ?? ''))
  })

  it('says "1 change" when one change is between the versions, and when one applies', async () => {
    const i = V.findIndex((v, k) => k > 0 && changes.filter((c) => minor(c.since) === v).length === 1)
    expect(i).toBeGreaterThan(0)
    const [c] = changes.filter((x) => minor(x.since) === V[i])
    startEngine.mockReset().mockResolvedValue(parse)
    render(<UpgradeForm {...upgradeProps('en', changes, V[i - 1], V[i], '/ja/versions/')} />, root)
    await tick()
    await paste('')
    expect(paragraphs()[0]).toBe('1 change')
    await paste(c.exchange.config)
    expect(links($('ures'))).toEqual([changeUrl('en', c.id)])
    expect(paragraphs()[0]).toBe('1 change')
  })
})

describe('change list island', () => {
  const p = changeListProps('en', changes)
  const shown = () => [...document.querySelectorAll('#clist tbody a')].map((a) => a.getAttribute('href'))

  it('sends every change in the table before any script runs', async () => {
    const server = document.createElement('div')
    server.innerHTML = await serverHtml(<ChangeList {...p} />)
    expect(links(server)).toEqual(changes.map((c) => changeUrl('en', c.id)))
  })

  it('filters the table rows by word, version and CHANGES entry together', async () => {
    render(<ChangeList {...p} />, root)
    await tick()
    expect(shown()).toHaveLength(changes.length)
    const c = changes.find((x) => x.changes)!
    await type($<HTMLInputElement>('cq'), c.id)
    expect(shown()).toContain(changeUrl('en', c.id))
    await pick($<HTMLSelectElement>('cv'), p.rows.find((x) => x.href === changeUrl('en', c.id))!.minor)
    expect(shown()).toContain(changeUrl('en', c.id))
    await pick($<HTMLSelectElement>('cl'), 'no')
    expect(shown()).toHaveLength(0)
    expect($('cnone').textContent).toBe(t.nomatch)
    await pick($<HTMLSelectElement>('cl'), 'yes')
    await type($<HTMLInputElement>('cq'), '')
    await pick($<HTMLSelectElement>('cv'), '')
    expect(shown()).toHaveLength(changes.filter((x) => x.changes).length)
  })
})

describe('filterChanges', () => {
  const rows = changeListProps('en', changes).rows
  it('matches directive names and keeps every row with no filter', () => {
    expect(filterChanges(rows, { q: '', v: '', log: '' })).toHaveLength(rows.length)
    expect(filterChanges(rows, { q: 'proxy_pass', v: '', log: '' }).length).toBeGreaterThan(0)
  })
  it('narrows by version and by CHANGES entry', () => {
    const v = rows[0].minor
    expect(filterChanges(rows, { q: '', v, log: '' }).every((x) => x.minor === v)).toBe(true)
    expect(filterChanges(rows, { q: '', v: '', log: 'no' }).every((x) => !x.inlog)).toBe(true)
    expect(filterChanges(rows, { q: 'no-such-change-anywhere', v: '', log: '' })).toHaveLength(0)
  })
})
