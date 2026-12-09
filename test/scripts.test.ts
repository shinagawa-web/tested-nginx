// The upgrade page and the change list run inline scripts built as strings in src/render.ts.
// These tests run those scripts in jsdom, so a script that does not parse or throws fails here.
import { JSDOM, VirtualConsole } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { changes, V } from '../src/data'
import { changeUrl, makeRender } from '../src/render'

const load = (body: string, path: string) => {
  const errors: unknown[] = []
  const vc = new VirtualConsole()
  vc.on('jsdomError', (e) => errors.push(e))
  const dom = new JSDOM(
    `<!DOCTYPE html><html><head><title>t</title></head><body><a class="lang" href="/ja/">ja</a><main>${body}</main></body></html>`,
    {
      url: `https://example.test${path}`,
      runScripts: 'dangerously',
      virtualConsole: vc,
    },
  )
  const doc = dom.window.document
  const $ = <T extends HTMLElement>(id: string) => doc.getElementById(id) as T
  const fire = (el: HTMLElement, type: string) => el.dispatchEvent(new dom.window.Event(type, { bubbles: true }))
  return { dom, doc, $, fire, errors }
}

const r = makeRender('en')
const [first, last] = [V[0], V[V.length - 1]]
const links = (el: HTMLElement) => [...el.querySelectorAll('tbody a')].map((a) => a.getAttribute('href'))

describe('upgrade page script', () => {
  const page = () => load(r.upgradePage(changes, first, last, '/ja/versions/'), '/versions/')

  it('runs without errors and agrees with the server-rendered table', () => {
    const { $, fire, errors } = page()
    const server = $('ures').innerHTML
    fire($('uc'), 'input')
    expect(errors).toEqual([])
    expect($('ures').innerHTML).toBe(server)
  })

  it.each(changes.map((c) => [c.id, c] as const))('%s: listed when its own test config is pasted', (_, c) => {
    const { $, fire, errors } = page()
    $<HTMLTextAreaElement>('uc').value = c.exchange.config
    fire($('uc'), 'input')
    expect(errors).toEqual([])
    expect(links($('ures'))).toContain(changeUrl('en', c.id))
  })

  it('lists only the changes that affect every config when the config is plain', () => {
    const { $, fire } = page()
    $<HTMLTextAreaElement>('uc').value = 'server {\n    listen 80;\n}'
    fire($('uc'), 'input')
    const want = changes.filter((c) => c.condition.type === 'any').map((c) => changeUrl('en', c.id))
    expect(links($('ures'))).toHaveLength(want.length)
    expect(links($('ures'))).toEqual(expect.arrayContaining(want))
  })

  it('updates the heading, URL and language link when the versions change', () => {
    const { dom, doc, $, fire, errors } = page()
    const to = V[V.length - 2]
    $<HTMLSelectElement>('ut').value = to
    fire($('ut'), 'change')
    expect(errors).toEqual([])
    expect($('uh').textContent).toBe(r.t.uh1(first, to))
    expect(doc.title).toBe(`${r.t.uh1(first, to)} | tested-nginx`)
    expect(dom.window.location.pathname).toBe(`/versions/${first}-to-${to}/`)
    expect(doc.querySelector('a.lang')?.getAttribute('href')).toBe(`/ja/versions/${first}-to-${to}/`)
  })

  it('asks for a newer version when the range is backwards', () => {
    const { $, fire } = page()
    $<HTMLSelectElement>('uf').value = last
    $<HTMLSelectElement>('ut').value = first
    fire($('ut'), 'change')
    expect($('ures').textContent).toBe(r.t.newer)
  })
})

describe('change list search script', () => {
  it('finds a change by its id and clears when the box is empty', () => {
    const { $, fire, errors } = load(r.changesPage(changes), '/versions/changes/')
    const c = changes[0]
    const q = $<HTMLInputElement>('q')
    q.value = c.id
    fire(q, 'input')
    expect(errors).toEqual([])
    expect([...$('hits').querySelectorAll('a')].map((a) => a.getAttribute('href'))).toContain(changeUrl('en', c.id))
    q.value = 'no-such-change-anywhere'
    fire(q, 'input')
    expect($('hits').textContent).toBe(r.t.none)
    q.value = ''
    fire(q, 'input')
    expect($('hits').innerHTML).toBe('')
  })
})
