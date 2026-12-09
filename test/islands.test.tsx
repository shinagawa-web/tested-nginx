// @vitest-environment jsdom
// The islands in app/islands run in the browser with hono/jsx/dom. These tests render them that way in jsdom,
// and compare the first render with what the server sends.
import { render } from 'hono/jsx/dom'
import { beforeEach, describe, expect, it } from 'vitest'
import ChangeSearch from '../app/islands/change-search'
import UpgradeForm from '../app/islands/upgrade-form'
import { changes, V } from '../src/data'
import { changeUrl, makeRender } from '../src/render'

const r = makeRender('en')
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
  const props = () => r.upgradeProps(changes, first, last, '/ja/versions/')
  const mount = async () => {
    render(<UpgradeForm {...props()} />, root)
    await tick()
  }

  it('first renders what the server renders', async () => {
    const server = document.createElement('div')
    server.innerHTML = await serverHtml(<UpgradeForm {...props()} />)
    await mount()
    expect($('ures').textContent).toBe(server.querySelector('#ures')?.textContent)
    expect(links($('ures'))).toEqual(links(server.querySelector<HTMLElement>('#ures') ?? server))
    expect($('uh').textContent).toBe(r.t.uh1(first, last))
  })

  it.each(changes.map((c) => [c.id, c] as const))('%s: listed when its own test config is pasted', async (_, c) => {
    await mount()
    await type($<HTMLTextAreaElement>('uc'), c.exchange.config)
    expect(links($('ures'))).toContain(changeUrl('en', c.id))
  })

  it('lists only the changes that affect every config or a directive left at its default when the config is plain', async () => {
    await mount()
    await type($<HTMLTextAreaElement>('uc'), 'server {\n    listen 80;\n}')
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
    await type($<HTMLTextAreaElement>('uc'), `server {\n    listen 443 ssl;\n    ${line}\n}`)
    const row = [...$('ures').querySelectorAll('tbody tr')].find(
      (tr) => tr.querySelector('a')?.getAttribute('href') === changeUrl('en', id),
    )
    expect(row?.querySelector('.check')?.textContent).toBe(r.t.check(path))
    expect($('ures').querySelectorAll('.check')).toHaveLength(1)
    await type($<HTMLTextAreaElement>('uc'), 'server {\n    listen 443 ssl;\n}')
    expect(links($('ures'))).not.toContain(changeUrl('en', id))
    expect($('ures').querySelectorAll('.check')).toHaveLength(0)
  })

  it('updates the heading, URL and language link when the versions change', async () => {
    await mount()
    const to = V[V.length - 2]
    await pick($<HTMLSelectElement>('ut'), to)
    expect($('uh').textContent).toBe(r.t.uh1(first, to))
    expect(document.title).toBe(`${r.t.uh1(first, to)} | tested-nginx`)
    expect(location.pathname).toBe(`/versions/${first}-to-${to}/`)
    expect(document.querySelector('a.lang')?.getAttribute('href')).toBe(`/ja/versions/${first}-to-${to}/`)
  })

  it('asks for a newer version when the range is backwards, and keeps the last heading', async () => {
    await mount()
    await pick($<HTMLSelectElement>('uf'), last)
    expect($('ures').textContent).toBe(r.t.newer)
    expect($('uh').textContent).toBe(r.t.uh1(first, last))
    expect(location.pathname).toBe('/versions/')
  })

  it('reads a chosen folder, follows its includes and checks the result', async () => {
    await mount()
    const input = $<HTMLInputElement>('udf')
    const file = (path: string, text: string) => {
      const f = new File([text], path.split('/').pop() ?? path)
      Object.defineProperty(f, 'webkitRelativePath', { value: path })
      return f
    }
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [
        file('nginx/nginx.conf', 'http {\n    include conf.d/*.conf;\n}'),
        file('nginx/conf.d/api.conf', 'server {\n    listen 443 ssl;\n    location / { proxy_pass http://app; }\n}'),
      ],
    })
    changed(input)
    await new Promise((ok) => setTimeout(ok, 20))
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
})

describe('change search island', () => {
  it('finds a change by its id and clears when the box is empty', async () => {
    render(<ChangeSearch {...r.searchProps(changes)} />, root)
    await tick()
    const c = changes[0]
    const q = $<HTMLInputElement>('q')
    await type(q, c.id)
    expect([...$('hits').querySelectorAll('a')].map((a) => a.getAttribute('href'))).toContain(changeUrl('en', c.id))
    await type(q, 'no-such-change-anywhere')
    expect($('hits').textContent).toBe(r.t.none)
    await type(q, '')
    expect($('hits').innerHTML).toBe('')
  })
})
