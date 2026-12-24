// @vitest-environment jsdom
import { Hono } from 'hono'
import { render } from 'hono/jsx/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ConfigCheck from '../app/islands/config-check'
import { configCheckHandler } from '../app/pages'
import renderer from '../app/routes/_renderer'
import type { Answers, Question } from '../app/engine-worker'
import { V } from '../src/data'
import { strings } from '../src/i18n'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dumpOf, folderSamples, pasteFile, pasteSamples, samplesDir } from '../src/config-samples'
import { configCheckProps } from '../src/island-props'
import { checkByEngine } from './fake-worker'

type Check = Extract<Question, { kind: 'check' }>
const { ask, preload } = vi.hoisted(() => ({
  ask: vi.fn<(q: Check) => Promise<Answers['check']>>(),
  preload: vi.fn<() => void>(),
}))
vi.mock('../app/engine-client', () => ({ ask, preload }))

const byEngine = (q: Check) => Promise.resolve(checkByEngine(q))

const serverHtml = async (el: string | Promise<string>): Promise<string> => await el
const tick = () => new Promise((ok) => setTimeout(ok, 0))
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`#${id} is not on the page`)
  return el as T
}
const user = '/etc/nginx/nginx.conf, line 1: User nginx, group nginx'
const nginxConf12 = readFileSync(join(samplesDir, '12-include-not-given/nginx/nginx.conf'), 'utf8')

let root: HTMLElement
beforeEach(() => {
  document.body.innerHTML = '<main id="root"></main>'
  root = $('root')
  ask.mockReset().mockImplementation(byEngine)
  preload.mockReset()
})
afterEach(async () => {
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
const paragraphs = () => [...$('cres').querySelectorAll(':scope > p')].map((x) => x.textContent)
const heading = (text: string) => [...$('cres').querySelectorAll('h3')].find((x) => x.textContent === text)
const list = (text: string) => {
  let el = heading(text)?.nextElementSibling ?? null
  while (el && el.tagName !== 'UL') el = el.nextElementSibling
  return el ? [...el.querySelectorAll('li')].map((x) => x.textContent) : []
}
const headings = () => [...$('cres').querySelectorAll('h3')].map((x) => x.textContent)
const details = () => $('cres').querySelector<HTMLDetailsElement>(':scope > details')
const summary = () => details()?.querySelector('summary')?.textContent ?? null
const unfolded = () =>
  [...$('cres').children]
    .filter((x) => x.tagName !== 'DETAILS')
    .map((x) => x.textContent)
    .join('\n')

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

  it('says that an accepted configuration is accepted, with the user note only in the folded list (01-ok)', async () => {
    await mount()
    await type(dumpOf('01-ok'))
    expect(paragraphs()).toEqual(['nginx 1.30 would accept this configuration.'])
    expect(headings()).toEqual(['Users and groups'])
    expect(summary()).toBe('Other things not checked (1)')
    expect(details()?.open).toBe(false)
    expect(details()?.querySelector('p')?.textContent).toBe(
      'Run as root, nginx -t stops with an error if the machine has no such user or group.',
    )
    expect(list('Users and groups')).toEqual([user])
    expect(unfolded()).not.toContain('user')
  })

  it('says under each group of the folded list what real nginx -t does: stops, or for CPUs only warns', async () => {
    const at = (line: number) => ({ file: '/etc/nginx/nginx.conf', line })
    ask.mockImplementation(async (q) => ({
      ...(await byEngine(q)),
      notes: [
        { message: 'not checked: user "nginx" and group "nginx" cannot be looked up here', ...at(1) },
        { message: 'not checked: host "backend" in "proxy_pass" cannot be looked up here', ...at(2) },
        { message: 'not checked: file "/etc/ssl/a.pem" in "ssl_certificate" was not given', ...at(3) },
        {
          message: 'not checked: the number of "worker_cpu_affinity" masks, the number of CPUs is not known here',
          ...at(4),
        },
      ],
    }))
    await mount()
    await type(dumpOf('01-ok'))
    expect(summary()).toBe('Other things not checked (4)')
    const noteUnder = (h: string) => heading(h)?.nextElementSibling?.textContent
    expect(noteUnder('Users and groups')).toBe('Run as root, nginx -t stops with an error if the machine has no such user or group.')
    expect(noteUnder('Host names')).toBe('If the name cannot be looked up when nginx -t runs, it stops with an error.')
    expect(noteUnder('Files named by directives')).toBe(
      'If the file is missing or unreadable on the machine nginx runs on, nginx -t stops with an error.',
    )
    expect(noteUnder('The number of CPUs')).toBe(
      'If the number of masks differs from the number of workers that worker_processes auto gives (the number of CPUs of the machine), nginx -t warns, but does not stop.',
    )
    expect(list('The number of CPUs')).toHaveLength(1)
  })

  const notes9 = [
    [3, 'include "missing.conf" not read: file "missing.conf" was not given'],
    [4, 'include "conf.d/*.conf" not read: no matching file was given'],
    [7, 'whether "fastcgi_param SCRIPT_FILENAME" applies to "fastcgi_pass" is not known: an include was not read'],
    [1, 'not checked: user "nginx" and group "nginx" cannot be looked up here'],
    [5, 'not checked: host "lb.example" in "set_real_ip_from" cannot be looked up here'],
    [3, 'host "dns.example" not resolved'],
    [5, 'not checked: file "a.crt" in "ssl_certificate" was not given'],
    [6, 'not checked: file "t.crt" in "ssl_trusted_certificate" was not given'],
    [6, 'ssl_trusted_certificate "t.crt" not loaded'],
    [8, 'ssl_client_certificate "c.crt" not loaded'],
    [2, 'not checked: the number of "worker_cpu_affinity" masks, the number of CPUs is not known here'],
  ] as const
  type Lists = Record<string, [string, string[]][]>
  it.each<{ L: 'en' | 'ja'; summary: string; lists: Lists }>([
    {
      L: 'en',
      summary: 'Other things not checked (7)',
      lists: {
        'Includes not read': [
          [
            'nginx.conf, line 3: missing.conf was not pasted. Paste the output of nginx -T, which contains the included files.',
            ['missing.conf', 'nginx -T'],
          ],
          [
            'nginx.conf, line 4: No file matching conf.d/*.conf was pasted. If files on your machine match it, paste the output of nginx -T, which contains them.',
            ['conf.d/*.conf', 'nginx -T'],
          ],
          [
            'nginx.conf, line 7: It is not known whether fastcgi_param SCRIPT_FILENAME is set for this fastcgi_pass: it may be set in an include that was not read.',
            ['fastcgi_param SCRIPT_FILENAME', 'fastcgi_pass'],
          ],
        ],
        'Users and groups': [['nginx.conf, line 1: User nginx, group nginx', ['nginx', 'nginx']]],
        'Host names': [
          ['nginx.conf, line 5: lb.example (in set_real_ip_from)', ['lb.example', 'set_real_ip_from']],
          ['nginx.conf, line 3: dns.example', ['dns.example']],
        ],
        'Files named by directives': [
          ['nginx.conf, line 5: a.crt (in ssl_certificate)', ['a.crt', 'ssl_certificate']],
          ['nginx.conf, line 6: t.crt (in ssl_trusted_certificate)', ['t.crt', 'ssl_trusted_certificate']],
          ['nginx.conf, line 8: c.crt (in ssl_client_certificate)', ['c.crt', 'ssl_client_certificate']],
        ],
        'The number of CPUs': [['nginx.conf, line 2: The number of worker_cpu_affinity masks', ['worker_cpu_affinity']]],
      },
    },
    {
      L: 'ja',
      summary: 'ほかに確かめていないこと（7 件）',
      lists: {
        '読んでいない include': [
          [
            'nginx.conf の 3 行目：missing.conf は貼られていません。include 先のファイルも入っている nginx -T の出力を貼ってください。',
            ['missing.conf', 'nginx -T'],
          ],
          [
            'nginx.conf の 4 行目：conf.d/*.conf に合うファイルは貼られていません。マシンにこれに合うファイルがあるなら、それも入っている nginx -T の出力を貼ってください。',
            ['conf.d/*.conf', 'nginx -T'],
          ],
          [
            'nginx.conf の 7 行目：この fastcgi_pass に fastcgi_param SCRIPT_FILENAME が設定されているかは、わかりません。読んでいない include の中で設定しているかもしれません。',
            ['fastcgi_pass', 'fastcgi_param SCRIPT_FILENAME'],
          ],
        ],
        ユーザーとグループ: [['nginx.conf の 1 行目：ユーザー nginx、グループ nginx', ['nginx', 'nginx']]],
        ホスト名: [
          ['nginx.conf の 5 行目：set_real_ip_from の lb.example', ['set_real_ip_from', 'lb.example']],
          ['nginx.conf の 3 行目：dns.example', ['dns.example']],
        ],
        'directive が指すファイル': [
          ['nginx.conf の 5 行目：ssl_certificate の a.crt', ['ssl_certificate', 'a.crt']],
          ['nginx.conf の 6 行目：ssl_trusted_certificate の t.crt', ['ssl_trusted_certificate', 't.crt']],
          ['nginx.conf の 8 行目：ssl_client_certificate の c.crt', ['ssl_client_certificate', 'c.crt']],
        ],
        'CPU の数': [['nginx.conf の 2 行目：worker_cpu_affinity の mask の数', ['worker_cpu_affinity']]],
      },
    },
  ])('words the includes not read and the folded list in its own words ($L)', async ({ L, summary: folded, lists }) => {
    ask.mockResolvedValueOnce({
      error: null,
      notes: notes9.map(([line, message]) => ({ message, file: 'nginx.conf', line })),
      warnings: [],
      ignored: [],
      conflicts: [],
      advice: [],
      start: [],
      refused: false,
      wrapped: false,
      loaded: [],
      geoip: [],
      variables: [],
    })
    await mount(L)
    await type('events {}\nhttp {}\n')
    expect(headings()).toEqual(Object.keys(lists))
    expect(summary()).toBe(folded)
    for (const [h, items] of Object.entries(lists)) {
      expect(list(h)).toEqual(items.map(([text]) => text))
      let ul = heading(h)?.nextElementSibling ?? null
      while (ul && ul.tagName !== 'UL') ul = ul.nextElementSibling
      const codes = [...(ul?.querySelectorAll('li') ?? [])].map((li) => [...li.querySelectorAll('code')].map((x) => x.textContent))
      expect(codes).toEqual(items.map(([, code]) => code))
    }
    const text = $('cres').textContent
    for (const [, message] of notes9) expect(text).not.toContain(message)
    expect(text).not.toMatch(/twinx|not checked:|looked up here|" not/i)
  })

  const possible = [
    [2, 'nginx refuses "modern_browser" with one parameter other than "unlisted" and prints no message'],
    [1, 'no "ssl_certificate" is defined for the "listen ... ssl" directive'],
    [1, 'no "ssl_certificate" is defined for the "listen ... quic" directive'],
    [3, 'no "ssl_certificate" is defined for the "ssl" directive'],
    [7, 'no "ssl_certificate" is defined for the "starttls" directive'],
    [1, '"ssl_protocols" must enable TLSv1.3 for the "listen ... quic" directive'],
    [3, 'no "ssl_certificate_key" is defined for certificate "a.crt"'],
    [3, 'no "ssl_certificate_key" is defined for certificate "b.crt" and the "ssl" directive'],
    [4, 'no "ssl_certificate_key" is defined for certificate "b.crt" and the "listen ... ssl" directive'],
    [3, 'no "ssl_certificate_key" is defined for the "ssl" directive'],
    [4, 'no "ssl_certificate_key" is defined for the "listen ... ssl" directive'],
    [3, 'unknown log format "main", read as "combined"'],
    [6, 'unknown log format "main"'],
    [3, 'no servers are inside upstream'],
    [1, 'no servers in upstream "u"'],
    [5, 'no port in upstream "backend"'],
    [6, '"proxy_cache" zone "z" is unknown'],
    [4, 'host not found in upstream "a b"'],
  ] as const
  it.each<{ L: 'en' | 'ja'; hs: [string, string]; items: [string, string[]][] }>([
    {
      L: 'en',
      hs: ['Missing settings', 'Possible errors'],
      items: [
        ['nginx.conf, line 2: This modern_browser has no version.', ['modern_browser']],
        [`nginx.conf, line 1: This server has listen ... ssl but no ssl_certificate.`, ['listen ... ssl', 'ssl_certificate']],
        [`nginx.conf, line 1: This server has listen ... quic but no ssl_certificate.`, ['listen ... quic', 'ssl_certificate']],
        [`nginx.conf, line 3: This server has ssl on but no ssl_certificate.`, ['ssl on', 'ssl_certificate']],
        [`nginx.conf, line 7: This server has starttls but no ssl_certificate.`, ['starttls', 'ssl_certificate']],
        [
          `nginx.conf, line 1: listen ... quic needs TLSv1.3, which ssl_protocols does not enable here.`,
          ['listen ... quic', 'TLSv1.3', 'ssl_protocols'],
        ],
        [`nginx.conf, line 3: The certificate a.crt has no ssl_certificate_key.`, ['a.crt', 'ssl_certificate_key']],
        [`nginx.conf, line 3: The certificate b.crt has no ssl_certificate_key.`, ['b.crt', 'ssl_certificate_key']],
        [`nginx.conf, line 4: The certificate b.crt has no ssl_certificate_key.`, ['b.crt', 'ssl_certificate_key']],
        [
          `nginx.conf, line 3: This server has ssl on and ssl_certificate, but no ssl_certificate_key.`,
          ['ssl on', 'ssl_certificate', 'ssl_certificate_key'],
        ],
        [
          `nginx.conf, line 4: This server has listen ... ssl and ssl_certificate, but no ssl_certificate_key.`,
          ['listen ... ssl', 'ssl_certificate', 'ssl_certificate_key'],
        ],
        [`nginx.conf, line 3: No log_format main is defined before this access_log.`, ['log_format main', 'access_log']],
        [`nginx.conf, line 6: No log_format main is defined before this access_log.`, ['log_format main', 'access_log']],
        [`nginx.conf, line 3: This upstream block has no server.`, ['upstream', 'server']],
        [`nginx.conf, line 1: Every server in upstream u is backup. At least one must not be.`, ['server', 'upstream u', 'backup']],
        [`nginx.conf, line 5: backend has no port, and no upstream backend block was found.`, ['backend', 'upstream backend']],
        [`nginx.conf, line 6: proxy_cache uses the zone z, but no proxy_cache_path defines it.`, ['proxy_cache', 'z', 'proxy_cache_path']],
        [
          'nginx.conf, line 4: If the host a b cannot be looked up on the machine nginx runs on, nginx stops with an error. Check that the name can be looked up there.',
          ['a b'],
        ],
      ],
    },
    {
      L: 'ja',
      hs: ['足りない設定', 'エラーになるかもしれないこと'],
      items: [
        ['nginx.conf の 2 行目：この modern_browser にはバージョンがありません。', ['modern_browser']],
        [
          `nginx.conf の 1 行目：この server には listen ... ssl がありますが、ssl_certificate がありません。`,
          ['listen ... ssl', 'ssl_certificate'],
        ],
        [
          `nginx.conf の 1 行目：この server には listen ... quic がありますが、ssl_certificate がありません。`,
          ['listen ... quic', 'ssl_certificate'],
        ],
        [`nginx.conf の 3 行目：この server には ssl on がありますが、ssl_certificate がありません。`, ['ssl on', 'ssl_certificate']],
        [`nginx.conf の 7 行目：この server には starttls がありますが、ssl_certificate がありません。`, ['starttls', 'ssl_certificate']],
        [
          `nginx.conf の 1 行目：listen ... quic には TLSv1.3 が要りますが、ssl_protocols で有効になっていません。`,
          ['listen ... quic', 'TLSv1.3', 'ssl_protocols'],
        ],
        [`nginx.conf の 3 行目：証明書 a.crt の ssl_certificate_key がありません。`, ['a.crt', 'ssl_certificate_key']],
        [`nginx.conf の 3 行目：証明書 b.crt の ssl_certificate_key がありません。`, ['b.crt', 'ssl_certificate_key']],
        [`nginx.conf の 4 行目：証明書 b.crt の ssl_certificate_key がありません。`, ['b.crt', 'ssl_certificate_key']],
        [
          `nginx.conf の 3 行目：この server には ssl on と ssl_certificate がありますが、ssl_certificate_key がありません。`,
          ['ssl on', 'ssl_certificate', 'ssl_certificate_key'],
        ],
        [
          `nginx.conf の 4 行目：この server には listen ... ssl と ssl_certificate がありますが、ssl_certificate_key がありません。`,
          ['listen ... ssl', 'ssl_certificate', 'ssl_certificate_key'],
        ],
        [`nginx.conf の 3 行目：この access_log より前に log_format main がありません。`, ['access_log', 'log_format main']],
        [`nginx.conf の 6 行目：この access_log より前に log_format main がありません。`, ['access_log', 'log_format main']],
        [`nginx.conf の 3 行目：この upstream ブロックには server がありません。`, ['upstream', 'server']],
        [
          `nginx.conf の 1 行目：upstream u の server はどれも backup です。backup でないものが 1 つは要ります。`,
          ['upstream u', 'server', 'backup', 'backup'],
        ],
        [`nginx.conf の 5 行目：backend にはポートがなく、upstream backend ブロックも見つかりません。`, ['backend', 'upstream backend']],
        [
          `nginx.conf の 6 行目：proxy_cache がゾーン z を使っていますが、これを定義する proxy_cache_path がありません。`,
          ['proxy_cache', 'z', 'proxy_cache_path'],
        ],
        [
          'nginx.conf の 4 行目：nginx を動かすマシンでホスト a b を引けないと、nginx はエラーで止まります。そのマシンでこの名前を引けるか確かめてください。',
          ['a b'],
        ],
      ],
    },
  ])('words the missing settings and the possible errors in its own words ($L)', async ({ L, hs, items }) => {
    ask.mockResolvedValueOnce({
      error: null,
      notes: possible.map(([line, message]) => ({ message, file: 'nginx.conf', line })),
      warnings: [],
      ignored: [],
      conflicts: [],
      advice: [],
      start: [],
      refused: false,
      wrapped: false,
      loaded: [],
      geoip: [],
      variables: [],
    })
    await mount(L)
    await type('events {}\nhttp {}\n')
    expect(paragraphs()).toEqual([
      L === 'en' ? 'nginx 1.30 would refuse this configuration.' : 'nginx 1.30 では、この設定を受け付けません。',
    ])
    expect(headings()).toEqual(hs)
    expect(list(hs[0])).toEqual(items.slice(0, -1).map(([text]) => text))
    expect(list(hs[1])).toEqual(items.slice(-1).map(([text]) => text))
    const codes = [...$('cres').querySelectorAll('li')].map((li) => [...li.querySelectorAll('code')].map((x) => x.textContent))
    expect(codes).toEqual(items.map(([, code]) => code))
    const text = $('cres').textContent
    for (const [, message] of possible) expect(text).not.toContain(message)
    expect(text).not.toMatch(/twinx|is defined for|is unknown|upstream "|" not/i)
  })

  it('says that a setting missing from the text is refused, also when an include was not read', async () => {
    const line = 'This server has listen ... ssl but no ssl_certificate.'
    await mount()
    await type('events {}\nhttp {\ninclude conf.d/*.conf;\nserver {\nlisten 443 ssl;\n}\n}\n')
    expect(paragraphs()).toEqual(['nginx 1.30 would refuse this configuration.'])
    expect(headings()).toEqual(['Missing settings', 'Includes not read'])
    expect(list('Missing settings')).toEqual([`nginx.conf, line 4: ${line}`])
  })

  it('says that a refused configuration is refused, with the error, its file and its line (03-unclosed-block)', async () => {
    await mount()
    await type(dumpOf('03-unclosed-block'))
    expect(paragraphs()).toEqual([
      'nginx 1.30 would refuse this configuration.',
      '/etc/nginx/conf.d/site.conf, line 8: unexpected end of file, expecting "}"',
      '1 } is missing. Not closed by the end of the file: server { on line 1.',
      'How to fix it: add the missing }. A block further inside that is not closed gives this error too, so also check the blocks after line 1.',
    ])
    expect(headings()).toEqual([])
    expect(details()).toBeNull()
  })

  it('says that a misspelled directive is refused, with the likely name (02-typo)', async () => {
    await mount()
    await type(dumpOf('02-typo'))
    expect(paragraphs()).toEqual(['nginx 1.30 would refuse this configuration.'])
    expect(headings()).toEqual(['Directives this nginx does not have', 'Users and groups'])
    expect(list('Directives this nginx does not have')).toEqual([
      '/etc/nginx/conf.d/site.conf, line 5: proxy_pas is not a directive; did you mean proxy_pass?',
    ])
    const li = heading('Directives this nginx does not have')?.nextElementSibling?.querySelector('li')
    expect([...(li?.querySelectorAll('code') ?? [])].map((x) => x.textContent)).toEqual(['proxy_pas', 'proxy_pass'])
    expect(list('Users and groups')).toEqual([user])
  })

  it('says which module Lua and njs need (08-lua-and-third-party)', async () => {
    await mount()
    await type(dumpOf('08-lua-and-third-party'))
    expect(paragraphs()).toEqual(['nginx 1.30 with no modules added would refuse this configuration.'])
    expect(headings()).toEqual(['Directives this nginx does not have', 'Users and groups'])
    expect(list('Directives this nginx does not have')).toEqual([
      '/etc/nginx/conf.d/site.conf, line 5: content_by_lua_block needs the Lua module (lua-nginx-module) in nginx.',
      '/etc/nginx/conf.d/site.conf, line 8: js_content needs the njs module in nginx.',
    ])
  })

  const http = (body: string) => `events {}\nhttp {\n${body}\n}\n`
  type Line = { n: number; en: string; ja: string; code: string[] }
  const needs = (n: number, d: string, m: string): Line => ({
    n,
    en: `${d} needs the ${m} module in nginx.`,
    ja: `${d} を使うには、nginx に ${m} モジュールが要ります。`,
    code: [d],
  })
  const lua = (n: number, d: string): Line => ({
    n,
    en: `${d} needs the Lua module (lua-nginx-module) in nginx.`,
    ja: `${d} を使うには、nginx に Lua モジュール（lua-nginx-module）が要ります。`,
    code: [d],
  })
  const lsiten = (n: number): Line => ({
    n,
    en: 'lsiten is not a directive; did you mean listen?',
    ja: 'lsiten という directive はありません。listen の書き間違いではありませんか。',
    code: ['lsiten', 'listen'],
  })
  const notHad: { what: string; text: string; module: boolean; lines: Line[] }[] = [
    { what: 'Lua only', text: http('lua_shared_dict d 1m;'), module: true, lines: [lua(3, 'lua_shared_dict')] },
    {
      what: 'set_by_lua, with its variable',
      text: http("server {\nset_by_lua $x 'return 1';\nset_by_lua $y 'return 1';\n}"),
      module: true,
      lines: [lua(4, 'set_by_lua'), lua(5, 'set_by_lua')],
    },
    {
      what: 'js_content',
      text: http('server {\nlocation / {\njs_content a.b;\n}\n}'),
      module: true,
      lines: [needs(5, 'js_content', 'njs')],
    },
    {
      what: 'js_preread in a stream server',
      text: 'events {}\nstream {\nserver {\nlisten 9000;\njs_preread a.b;\nproxy_pass 127.0.0.1:1;\n}\n}\n',
      module: true,
      lines: [needs(5, 'js_preread', 'njs')],
    },
    { what: 'js_set, with its variable', text: http('js_set $a b.c;'), module: true, lines: [needs(3, 'js_set', 'njs')] },
    {
      what: 'the perl directives, with the variable of perl_set',
      text: http("perl_modules p;\nperl_require a.pm;\nperl_set $a 'sub {}';\nserver {\nlocation / {\nperl a::b;\n}\n}"),
      module: true,
      lines: [needs(3, 'perl_modules', 'perl'), needs(4, 'perl_require', 'perl'), needs(5, 'perl_set', 'perl'), needs(8, 'perl', 'perl')],
    },
    {
      what: 'image_filter',
      text: http('server {\nlocation / {\nimage_filter resize 10 10;\n}\n}'),
      module: true,
      lines: [needs(5, 'image_filter', 'image_filter')],
    },
    {
      what: 'xslt_stylesheet',
      text: http('server {\nlocation / {\nxslt_stylesheet a.xslt;\n}\n}'),
      module: true,
      lines: [needs(5, 'xslt_stylesheet', 'xslt')],
    },
    {
      what: 'the other directives of image_filter and xslt',
      text: http('image_filter_buffer 1m;\nimage_filter_webp_quality 80;\nxslt_param a b;\nxml_entities a.dtd;'),
      module: true,
      lines: [
        needs(3, 'image_filter_buffer', 'image_filter'),
        needs(4, 'image_filter_webp_quality', 'image_filter'),
        needs(5, 'xslt_param', 'xslt'),
        needs(6, 'xml_entities', 'xslt'),
      ],
    },
    {
      what: 'kqueue_events',
      text: 'events {\nkqueue_events 1;\n}\nhttp {}\n',
      module: true,
      lines: [
        {
          n: 2,
          en: 'nginx 1.30 with no modules added does not have kqueue_events.',
          ja: 'kqueue_events は、モジュールを足していない nginx 1.30 にはありません。',
          code: ['kqueue_events'],
        },
      ],
    },
    {
      what: 'an unknown name',
      text: http('foo_bar 1;'),
      module: true,
      lines: [
        {
          n: 3,
          en: 'nginx 1.30 does not have foo_bar. Unless it is misspelled, it needs a module that adds it.',
          ja: 'foo_bar は、nginx 1.30 にない directive です。書き間違いでなければ、これを使えるようにするモジュールが要ります。',
          code: ['foo_bar'],
        },
      ],
    },
    { what: 'a misspelling alone', text: http('server {\nlsiten 80;\n}'), module: false, lines: [lsiten(4)] },
    {
      what: 'Lua with a misspelling',
      text: http('lua_shared_dict d 1m;\nserver {\nlsiten 80;\n}'),
      module: false,
      lines: [lua(3, 'lua_shared_dict'), lsiten(5)],
    },
    {
      what: 'image_filter with a misspelling',
      text: http('server {\nlsiten 80;\nlocation / {\nimage_filter resize 10 10;\n}\n}'),
      module: false,
      lines: [lsiten(4), needs(6, 'image_filter', 'image_filter')],
    },
    {
      what: 'removed and renamed directives',
      text: http('limit_zone a $b 1m;\nsecure_link_expires on;\nopen_file_cache_retest 1s;'),
      module: false,
      lines: [
        {
          n: 3,
          en: 'limit_zone was removed in nginx 1.7.6; use limit_conn_zone instead.',
          ja: 'limit_zone は nginx 1.7.6 で削除されました。代わりに limit_conn_zone を使います。',
          code: ['limit_zone', 'limit_conn_zone'],
        },
        {
          n: 4,
          en: 'secure_link_expires was removed in nginx 0.8.51.',
          ja: 'secure_link_expires は nginx 0.8.51 で削除されました。',
          code: ['secure_link_expires'],
        },
        {
          n: 5,
          en: 'open_file_cache_retest was renamed to open_file_cache_valid in nginx 0.6.23.',
          ja: 'open_file_cache_retest は nginx 0.6.23 で open_file_cache_valid に名前が変わりました。',
          code: ['open_file_cache_retest', 'open_file_cache_valid'],
        },
      ],
    },
  ]
  it.each(notHad)('words the directives nginx does not have: $what', async ({ text, module, lines }) => {
    for (const L of ['en', 'ja'] as const) {
      const en = L === 'en'
      const h = en ? 'Directives this nginx does not have' : 'この nginx にない directive'
      await mount(L)
      await type(text)
      expect(paragraphs()).toEqual([
        module
          ? en
            ? 'nginx 1.30 with no modules added would refuse this configuration.'
            : 'モジュールを足していない nginx 1.30 では、この設定を受け付けません。'
          : en
            ? 'nginx 1.30 would refuse this configuration.'
            : 'nginx 1.30 では、この設定を受け付けません。',
      ])
      expect(headings()).toEqual([h])
      expect(list(h)).toEqual(lines.map((l) => (en ? `nginx.conf, line ${l.n}: ${l.en}` : `nginx.conf の ${l.n} 行目：${l.ja}`)))
      const codes = [...$('cres').querySelectorAll('li')].map((li) => [...li.querySelectorAll('code')].map((x) => x.textContent))
      expect(codes).toEqual(lines.map((l) => l.code))
    }
  })

  type At = { f?: string; n: number }
  const cannot = (n: number, d: string): Line => ({
    n,
    en: `This page cannot check ${d}. Run nginx -t on the machine nginx runs on.`,
    ja: `${d} は、このページでは確かめられません。nginx を動かすマシンで nginx -t を実行してください。`,
    code: [d],
  })
  const load = (file: string, body: string) => `load_module modules/${file};\n${http(body)}`
  const brotli = (conf: string) =>
    `load_module modules/ngx_http_brotli_filter_module.so;\nload_module modules/ngx_http_brotli_static_module.so;\n${conf}`
  const loc = (body: string) => `server {\nlocation / {\n${body}\n}\n}`
  const inDump = (files: Record<string, string>) =>
    Object.entries(files)
      .map(([f, text]) => `# configuration file /etc/nginx/${f}:\n${text}`)
      .join('\n')
  type State = 'refused' | 'stock' | 'partial' | 'accepted'
  const verdicts: Record<State, { en: string; ja: string }> = {
    refused: { en: 'nginx 1.30 would refuse this configuration.', ja: 'nginx 1.30 では、この設定を受け付けません。' },
    stock: {
      en: 'nginx 1.30 with no modules added would refuse this configuration.',
      ja: 'モジュールを足していない nginx 1.30 では、この設定を受け付けません。',
    },
    partial: {
      en: 'nginx 1.30 would accept this configuration, but some of it was not checked.',
      ja: 'nginx 1.30 では受け付けます。ただし、次のことは確かめていません。',
    },
    accepted: { en: 'nginx 1.30 would accept this configuration.', ja: 'nginx 1.30 では、この設定を受け付けます。' },
  }
  type Case = {
    what: string
    text: string
    state: State
    stock?: (Line & At)[]
    features?: (Line & At)[]
    unread?: Line[]
    warnings?: (At & { message: string })[]
    error?: At & { message: string }
    explained?: Record<'en' | 'ja', string[]>
  }
  const explainedYes = (n: number, directive: string) => ({
    en: [`yes is not a value of ${directive}.`, `How to fix it: change line ${n} to ${directive} on;.`],
    ja: [`yes は ${directive} の値ではありません。`, `直し方：${n} 行目を ${directive} on; にします。`],
  })
  const modules: Case[] = [
    { what: 'geoip_country in http', text: http('geoip_country /g.dat;'), state: 'stock', stock: [needs(3, 'geoip_country', 'geoip')] },
    { what: 'geoip_proxy alone', text: http('geoip_proxy 10.0.0.0/8;'), state: 'stock', stock: [needs(3, 'geoip_proxy', 'geoip')] },
    {
      what: 'every geoip directive, one line each',
      text: http(
        'geoip_country a;\ngeoip_city b;\ngeoip_org c;\ngeoip_proxy 10.0.0.0/8;\ngeoip_proxy 10.1.0.0/16;\ngeoip_proxy_recursive on;',
      ),
      state: 'stock',
      stock: ['geoip_country', 'geoip_city', 'geoip_org', 'geoip_proxy', 'geoip_proxy', 'geoip_proxy_recursive'].map((d, i) =>
        needs(i + 3, d, 'geoip'),
      ),
    },
    {
      what: 'geoip in an included file of nginx -T output',
      text: inDump({ 'nginx.conf': http('include conf.d/*.conf;'), 'conf.d/geo.conf': '# geo\n\ngeoip_country /g.dat;\n' }),
      state: 'stock',
      stock: [{ ...needs(3, 'geoip_country', 'geoip'), f: '/etc/nginx/conf.d/geo.conf' }],
    },
    {
      what: 'geoip in stream',
      text: 'events {}\nstream {\ngeoip_country /g.dat;\n}\n',
      state: 'stock',
      stock: [needs(3, 'geoip_country', 'geoip')],
    },
    {
      what: 'geoip beside Lua',
      text: http('geoip_country /g.dat;\nlua_shared_dict d 1m;'),
      state: 'stock',
      stock: [lua(4, 'lua_shared_dict'), needs(3, 'geoip_country', 'geoip')],
    },
    {
      what: 'geoip beside an include that was not given',
      text: http('include /x/a.conf;\ninclude /x/b.conf;\ngeoip_country /g.dat;'),
      state: 'stock',
      stock: [needs(5, 'geoip_country', 'geoip')],
      unread: ['/x/a.conf', '/x/b.conf'].map((f, i) => ({
        n: i + 3,
        en: `${f} was not pasted. Paste the output of nginx -T, which contains the included files.`,
        ja: `${f} は貼られていません。include 先のファイルも入っている nginx -T の出力を貼ってください。`,
        code: [f, 'nginx -T'],
      })),
    },
    {
      what: 'names of geoip that are no directives',
      text: http('map $uri $m {\ngeoip_country 1;\n}\ntypes {\ngeoip_org x;\n}\ngeo $g {\ndefault geoip_city;\n}'),
      state: 'accepted',
    },
    {
      what: 'names of geoip and load_module in Lua code',
      text: http(loc('content_by_lua_block {\ngeoip_country x;\nload_module ngx_http_lua_module.so;\n}')),
      state: 'stock',
      stock: [lua(5, 'content_by_lua_block')],
    },
    {
      what: 'names of geoip in a block nginx does not have',
      text: http('foo_bar {\ngeoip_country x;\n}'),
      state: 'stock',
      stock: [
        {
          n: 3,
          en: 'nginx 1.30 does not have foo_bar. Unless it is misspelled, it needs a module that adds it.',
          ja: 'foo_bar は、nginx 1.30 にない directive です。書き間違いでなければ、これを使えるようにするモジュールが要ります。',
          code: ['foo_bar'],
        },
      ],
    },
    {
      what: 'a syntax error after geoip',
      text: 'events {}\nhttp {\ngeoip_country /g.dat;\n}\n}\n',
      state: 'refused',
      error: { n: 5, message: 'unexpected "}"' },
      explained: {
        en: [
          'The } on line 5 has no {. The http { on line 2 is closed by the } on line 4.',
          'How to fix it: there is one } too many, so remove one of them.',
        ],
        ja: [
          '5 行目の } には、対になる { がありません。2 行目の http { は、4 行目の } で閉じています。',
          '直し方：} が 1 つ多いので、どれか 1 つを消します。',
        ],
      },
    },
    { what: 'geoip loaded', text: load('ngx_http_geoip_module.so', 'geoip_country /g.dat;\ngeoip_proxy 10.0.0.0/8;'), state: 'accepted' },
    {
      what: 'Lua loaded',
      text: load('ngx_http_lua_module.so', loc('content_by_lua_block { ngx.say(1) }')),
      state: 'partial',
      features: [cannot(6, 'content_by_lua_block')],
    },
    {
      what: 'njs loaded',
      text: load('ngx_http_js_module.so', loc('js_content a.b;')),
      state: 'partial',
      features: [cannot(6, 'js_content')],
    },
    {
      what: 'perl loaded',
      text: load('ngx_http_perl_module.so', loc('perl a::b;')),
      state: 'partial',
      features: [cannot(6, 'perl')],
    },
    {
      what: 'image_filter loaded',
      text: load('ngx_http_image_filter_module.so', loc('image_filter resize 10 10;')),
      state: 'partial',
      features: [cannot(6, 'image_filter')],
    },
    {
      what: 'xslt loaded',
      text: load('ngx_http_xslt_filter_module.so', loc('xslt_stylesheet a.xslt;')),
      state: 'partial',
      features: [cannot(6, 'xslt_stylesheet')],
    },
    {
      what: 'a module this site does not know loaded',
      text: load('ngx_http_foo_module.so', 'foo on;'),
      state: 'partial',
      features: [cannot(4, 'foo')],
    },
    {
      what: 'load_module in an included file',
      text: inDump({
        'nginx.conf': `include modules-enabled/*.conf;\n${http('js_import a.js;')}`,
        'modules-enabled/50-njs.conf': 'load_module /usr/lib/nginx/modules/ngx_http_js_module.so;\n',
      }),
      state: 'partial',
      features: [{ ...cannot(4, 'js_import'), f: '/etc/nginx/nginx.conf' }],
    },
    {
      what: 'js_set with its variable, njs loaded',
      text: load('ngx_http_js_module.so', `js_set $a b.c;\n${loc('return 200 $a;')}`),
      state: 'partial',
      features: [cannot(4, 'js_set')],
    },
    {
      what: 'perl_set with its variable, perl loaded',
      text: load('ngx_http_perl_module.so', `perl_set $a 'sub {}';\n${loc('return 200 $a;')}`),
      state: 'partial',
      features: [cannot(4, 'perl_set')],
    },
    {
      what: 'only njs loaded, with Lua used too',
      text: load('ngx_http_js_module.so', 'js_import a.js;\nlua_shared_dict d 1m;'),
      state: 'stock',
      stock: [lua(5, 'lua_shared_dict')],
      features: [cannot(4, 'js_import')],
    },
    {
      what: 'njs loaded, with a misspelling',
      text: load('ngx_http_js_module.so', 'js_import a.js;\nserver {\nlsiten 80;\n}'),
      state: 'refused',
      stock: [lsiten(6)],
      features: [cannot(4, 'js_import')],
    },
    {
      what: 'njs loaded, with no events block',
      text: 'load_module modules/ngx_http_js_module.so;\njs_import a.js;\n',
      state: 'refused',
      features: [cannot(2, 'js_import')],
      error: { n: 0, message: 'no "events" section in configuration' },
    },
    { what: 'brotli loaded', text: brotli(http('brotli on;\nbrotli_static on;\nbrotli_comp_level 6;')), state: 'accepted' },
    {
      what: 'brotli loaded, with a bad value',
      text: brotli(http('brotli yes;')),
      state: 'refused',
      error: { n: 5, message: 'invalid value "yes" in "brotli" directive, it must be "on" or "off"' },
      explained: explainedYes(5, 'brotli'),
    },
    {
      what: 'brotli loaded, with a level of 20',
      text: brotli(http('brotli_comp_level 20;')),
      state: 'refused',
      error: { n: 5, message: 'value must be between 0 and 11' },
      explained: {
        en: ['brotli_comp_level takes a number from 0 to 11.'],
        ja: ['brotli_comp_level に書けるのは、0 から 11 までです。'],
      },
    },
    {
      what: 'brotli loaded, in events',
      text: brotli('events {\nbrotli on;\n}\nhttp {}\n'),
      state: 'refused',
      error: { n: 4, message: '"brotli" directive is not allowed here' },
    },
    {
      what: 'brotli not loaded',
      text: http('brotli yes;\nbrotli_static on;'),
      state: 'stock',
      stock: [needs(3, 'brotli', 'brotli'), needs(4, 'brotli_static', 'brotli')],
    },
    {
      what: 'only the filter module of brotli loaded, with brotli_static used',
      text: load('ngx_http_brotli_filter_module.so', 'brotli on;\nbrotli_static on;'),
      state: 'stock',
      stock: [needs(5, 'brotli_static', 'brotli')],
    },
    {
      what: 'an error of brotli before one of gzip',
      text: brotli(http('brotli yes;\ngzip yes;')),
      state: 'refused',
      error: { n: 5, message: 'invalid value "yes" in "brotli" directive, it must be "on" or "off"' },
      explained: explainedYes(5, 'brotli'),
    },
    {
      what: 'an error of brotli after one of gzip',
      text: brotli(http('gzip yes;\nbrotli yes;')),
      state: 'refused',
      error: { n: 5, message: 'invalid value "yes" in "gzip" directive, it must be "on" or "off"' },
      explained: explainedYes(5, 'gzip'),
    },
    {
      what: 'an error of brotli, with no events block',
      text: brotli('brotli on;\n'),
      state: 'refused',
      error: { n: 3, message: '"brotli" directive is not allowed here' },
    },
    {
      what: 'a type written twice in brotli_types',
      text: brotli(http('brotli_types text/css text/css;')),
      state: 'accepted',
      warnings: [{ n: 5, message: 'duplicate MIME type "text/css"' }],
    },
    {
      what: 'brotli in an included file of nginx -T output',
      text: inDump({ 'nginx.conf': brotli(http('include conf.d/*.conf;')), 'conf.d/br.conf': 'brotli on;\nbrotli_window 3k;\n' }),
      state: 'refused',
      error: {
        f: '/etc/nginx/conf.d/br.conf',
        n: 2,
        message: '"brotli_window" directive must be 1k, 2k, 4k, 8k, 16k, 32k, 64k, 128k, 256k, 512k, 1m, 2m, 4m, 8m or 16m',
      },
    },
    {
      what: 'brotli loaded, with a misspelling',
      text: brotli(http('brotli on;\nserver {\nlsiten 80;\n}')),
      state: 'refused',
      stock: [lsiten(7)],
    },
    {
      what: 'subs_filter and geoip2_proxy not loaded',
      text: http('subs_filter a b;\ngeoip2_proxy 10.0.0.0/8;'),
      state: 'stock',
      stock: [needs(3, 'subs_filter', 'subs_filter'), needs(4, 'geoip2_proxy', 'geoip2')],
    },
    {
      what: 'subs_filter loaded',
      text: load('ngx_http_subs_filter_module.so', 'subs_filter a b;'),
      state: 'partial',
      features: [cannot(4, 'subs_filter')],
    },
    {
      what: 'geoip2 loaded',
      text: load('ngx_http_geoip2_module.so', 'geoip2_proxy 10.0.0.0/8;'),
      state: 'partial',
      features: [cannot(4, 'geoip2_proxy')],
    },
    {
      what: 'a variable of geoip2, geoip2 loaded',
      text: load('ngx_http_geoip2_module.so', `geoip2 /a {\n$c country iso_code;\n}\nmap $c $d {\na b;\n}\nlog_format m $c;`),
      state: 'partial',
      features: [cannot(4, 'geoip2')],
    },
    {
      what: 'an error after a variable of geoip2',
      text: load('ngx_http_geoip2_module.so', `geoip2 /a {\n$c country iso_code;\n}\nlog_format m $c;\ngzip yes;`),
      state: 'refused',
      features: [cannot(4, 'geoip2')],
      error: { n: 8, message: 'invalid value "yes" in "gzip" directive, it must be "on" or "off"' },
      explained: explainedYes(8, 'gzip'),
    },
    {
      what: 'a variable of geoip2, geoip2 not loaded',
      text: http(`geoip2 /a {\n$c country iso_code;\n}\nlog_format m $c;`),
      state: 'refused',
      stock: [needs(3, 'geoip2', 'geoip2')],
      error: { n: 0, message: 'unknown "c" variable' },
    },
    {
      what: 'a variable of geoip2 in an included file of nginx -T output',
      text: inDump({
        'nginx.conf': load('ngx_http_geoip2_module.so', 'include conf.d/*.conf;\nlog_format m $c;'),
        'conf.d/geo.conf': 'geoip2 /a {\n$c country iso_code;\n}\n',
      }),
      state: 'partial',
      features: [{ ...cannot(1, 'geoip2'), f: '/etc/nginx/conf.d/geo.conf' }],
    },
    {
      what: 'js_var with its variable, njs loaded',
      text: load('ngx_http_js_module.so', `js_var $v;\n${loc('return 200 $v;')}`),
      state: 'partial',
      features: [cannot(4, 'js_var')],
    },
    {
      what: 'js_set with its variable in stream, njs loaded',
      text: 'load_module modules/ngx_stream_js_module.so;\nevents {}\nstream {\njs_set $v a.b;\nserver {\nlisten 1;\nreturn $v;\n}\n}\n',
      state: 'partial',
      features: [cannot(4, 'js_set')],
    },
    {
      what: 'a misspelled variable, njs loaded',
      text: load('ngx_http_js_module.so', 'log_format m $urii;'),
      state: 'refused',
      error: { n: 0, message: 'unknown "urii" variable' },
      explained: {
        en: [
          'On line 4, log_format uses $urii, which is not a variable in nginx.',
          'How to fix it: if you meant $uri, write that instead.',
        ],
        ja: ['4 行目の log_format で使っている $urii という変数は、nginx にありません。', '直し方：$uri の間違いなら、そう書き直します。'],
      },
    },
    {
      what: 'the variable of brotli, brotli loaded',
      text: load('ngx_http_brotli_filter_module.so', 'log_format m $brotli_ratio;'),
      state: 'accepted',
    },
    {
      what: 'the variable of brotli, brotli not loaded',
      text: http('log_format m $brotli_ratio;'),
      state: 'refused',
      error: { n: 0, message: 'unknown "brotli_ratio" variable' },
    },
    {
      what: 'variables of a module this site does not know',
      text: load('ngx_http_vts_module.so', 'log_format m $vts_x;\nlog_format n $vts_x;\nmap $vts_y $d {\na b;\n}'),
      state: 'partial',
      features: [cannot(0, '$vts_y'), cannot(4, '$vts_x')],
    },
  ]
  it.each(modules)(
    'knows geoip and the loaded modules: $what',
    async ({ text, state, stock = [], features = [], unread = [], warnings = [], error, explained }) => {
      for (const L of ['en', 'ja'] as const) {
        const en = L === 'en'
        const place = ({ f = 'nginx.conf', n }: At) => (n === 0 ? '' : en ? `${f}, line ${n}: ` : `${f} の ${n} 行目：`)
        await mount(L)
        await type(text)
        expect(paragraphs()).toEqual([verdicts[state][L], ...(error ? [place(error) + error.message] : []), ...(explained?.[L] ?? [])])
        const groups = [
          { h: en ? 'Directives this nginx does not have' : 'この nginx にない directive', lines: stock },
          { h: en ? 'Includes not read' : '読んでいない include', lines: unread },
          { h: en ? 'Check these yourself' : '自分で確かめること', lines: features },
        ].filter((g) => g.lines.length > 0)
        const saidH = en ? 'What nginx says' : 'nginx が出すメッセージ'
        expect([...$('cres').querySelectorAll(':scope > h3')].map((x) => x.textContent)).toEqual([
          ...groups.map((g) => g.h),
          ...(warnings.length > 0 ? [saidH] : []),
        ])
        expect(heading(saidH) ? list(saidH) : []).toEqual(warnings.map((w) => place(w) + w.message))
        for (const { h, lines } of groups) {
          expect(list(h)).toEqual(lines.map((l) => place(l) + l[L]))
          const lis = [...(heading(h)?.nextElementSibling?.querySelectorAll('li') ?? [])]
          expect(lis.map((li) => [...li.querySelectorAll('code')].map((x) => x.textContent))).toEqual(
            lines.map((l) => (l.en.includes('nginx -t') ? [...l.code, 'nginx -t'] : l.code)),
          )
        }
      }
    },
  )

  it('says which module image_filter and xslt_stylesheet need (09-cannot-judge-in-browser)', async () => {
    await mount()
    await type(dumpOf('09-cannot-judge-in-browser'))
    expect(paragraphs()).toEqual(['nginx 1.30 with no modules added would refuse this configuration.'])
    expect(headings()).toEqual(['Directives this nginx does not have', 'Users and groups'])
    expect(list('Directives this nginx does not have')).toEqual([
      '/etc/nginx/conf.d/site.conf, line 5: image_filter needs the image_filter module in nginx.',
      '/etc/nginx/conf.d/site.conf, line 8: xslt_stylesheet needs the xslt module in nginx.',
    ])
  })

  it.each([
    {
      L: 'en' as const,
      partial: 'nginx 1.30 would accept this configuration, but some of it was not checked.',
      stock: 'nginx 1.30 with no modules added would refuse this configuration.',
      stockH: 'Directives this nginx does not have',
      featuresH: 'Check these yourself',
      module: 'nginx.conf, line 6: image_filter needs the image_filter module in nginx.',
      feature: 'nginx.conf, line 3: This page cannot check charset_map. Run nginx -t on the machine nginx runs on.',
    },
    {
      L: 'ja' as const,
      partial: 'nginx 1.30 では受け付けます。ただし、次のことは確かめていません。',
      stock: 'モジュールを足していない nginx 1.30 では、この設定を受け付けません。',
      stockH: 'この nginx にない directive',
      featuresH: '自分で確かめること',
      module: 'nginx.conf の 6 行目：image_filter を使うには、nginx に image_filter モジュールが要ります。',
      feature: 'nginx.conf の 3 行目：charset_map は、このページでは確かめられません。nginx を動かすマシンで nginx -t を実行してください。',
    },
  ])('shows charset_map to utf-8 alone, and with image_filter ($L)', async ({ L, partial, stock, stockH, featuresH, module, feature }) => {
    const charset = (body: string) => http(`charset_map koi8-r utf-8 { C0 D18E; }\nserver {\n${body}\n}`)
    await mount(L)
    await type(charset(''))
    expect(paragraphs()).toEqual([partial])
    expect(heading(stockH)).toBeUndefined()
    expect(list(featuresH)).toEqual([feature])
    await type(charset('location / {\nimage_filter resize 10 10;\n}'))
    expect(paragraphs()).toEqual([stock])
    expect(headings().slice(0, 2)).toEqual([stockH, featuresH])
    expect(list(stockH)).toEqual([module])
    expect(list(featuresH)).toEqual([feature])
  })

  const toCheck: [message: string, code: string][] = [
    ['"ssl_engine" directive is not supported by twinx: it needs an OpenSSL ENGINE', 'ssl_engine'],
    ['"proxy_socket_rcvbuf" directive is not implemented by twinx', 'proxy_socket_rcvbuf'],
    ['"ssl_ciphers" value "@SECLEVEL=0:ECDHE" is not implemented by twinx', 'ssl_ciphers @SECLEVEL=0:ECDHE'],
    ['"ssl_ciphers" allowing only DHE cipher suites is not implemented by twinx', 'ssl_ciphers'],
    ['"proxy_ssl_ciphers" value "AES128-SHA" is not implemented by twinx', 'proxy_ssl_ciphers AES128-SHA'],
    ['"proxy_ssl_ciphers" allowing only DHE cipher suites is not implemented by twinx', 'proxy_ssl_ciphers'],
    ['"ssl_ecdh_curve" value "X448" is not implemented by twinx', 'ssl_ecdh_curve X448'],
    ['"Groups X448" in "ssl_conf_command" is not implemented by twinx', 'Groups X448'],
    ['"charset_map" to "utf-8" is not implemented by twinx', 'charset_map'],
    ['the value of $a ("x_set") is not known', '$a'],
  ]
  it.each<{ L: 'en' | 'ja'; h: string; verdict: string; line: (n: number, x: string) => string }>([
    {
      L: 'en',
      h: 'Check these yourself',
      verdict: 'nginx 1.30 would accept this configuration, but some of it was not checked.',
      line: (n, x) => `nginx.conf, line ${n}: This page cannot check ${x}. Run nginx -t on the machine nginx runs on.`,
    },
    {
      L: 'ja',
      h: '自分で確かめること',
      verdict: 'nginx 1.30 では受け付けます。ただし、次のことは確かめていません。',
      line: (n, x) =>
        `nginx.conf の ${n} 行目：${x} は、このページでは確かめられません。nginx を動かすマシンで nginx -t を実行してください。`,
    },
  ])('says what to do for each feature the page cannot check ($L)', async ({ L, h, verdict, line }) => {
    ask.mockResolvedValueOnce({
      error: null,
      notes: toCheck.map(([message], i) => ({ message, file: 'nginx.conf', line: i + 1 })),
      warnings: [],
      ignored: [],
      conflicts: [],
      advice: [],
      start: [],
      refused: false,
      wrapped: false,
      loaded: [],
      geoip: [],
      variables: [],
    })
    await mount(L)
    await type('events {}\nhttp {}\n')
    expect(paragraphs()).toEqual([verdict])
    expect(headings()).toEqual([h])
    expect(list(h)).toEqual(toCheck.map(([, x], i) => line(i + 1, x)))
    const codes = [...$('cres').querySelectorAll('li')].map((li) => [...li.querySelectorAll('code')].map((x) => x.textContent))
    expect(codes).toEqual(toCheck.map(([, x]) => [x, 'nginx -t']))
  })

  it.each([
    ['proxy_ssl_alpn', 'events {}\nstream {\nserver {\nlisten 9000;\nproxy_pass 127.0.0.1:1;\nproxy_ssl_alpn h2;\n}\n}\n'],
    ['tunnel_pass', 'events {}\nhttp {\nserver {\nlisten 80;\ntunnel_pass;\ntunnel_read_timeout 5s;\n}\n}\n'],
    ['json_set', 'events {}\nhttp {\njson_set $a $request_body name;\n}\n'],
    ['set $proxy_host', 'events {}\nhttp {\nserver {\nlisten 80;\nset $proxy_host x;\n}\n}\n'],
    ['$upstream_cache_etag', 'events {}\nhttp {\nlog_format m $upstream_cache_etag;\n}\n'],
  ])('says plainly accepted, and nothing else, for a feature nginx is known to accept (%s)', async (_, text) => {
    await mount()
    await choose('1.31')
    await type(text)
    expect((await ask.mock.results[0].value).notes).not.toEqual([])
    expect($('cres').textContent).toBe('nginx 1.31 would accept this configuration.')
    await mount('ja')
    await choose('1.31')
    await type(text)
    expect($('cres').textContent).toBe('nginx 1.31 では、この設定を受け付けます。')
  })

  it('says that the page cannot judge a regex it cannot read, not that nginx refuses it (10)', async () => {
    await mount()
    await type(dumpOf('10-regex-not-readable'))
    expect(paragraphs()).toEqual([
      'This page cannot judge this configuration.',
      '/etc/nginx/conf.d/site.conf, line 4: The browser check cannot judge this: ^/(a)?(?(1)b|c)$',
    ])
    expect(headings()).toEqual(['Users and groups'])
  })

  it('says accepted for nginx -T output with an include that matches no file, and shows nothing for it (12)', async () => {
    await mount()
    await type(dumpOf('12-include-not-given'))
    expect(paragraphs()).toEqual(['nginx 1.30 would accept this configuration.'])
    expect(headings()).toEqual(['Users and groups'])
    expect($('cres').textContent).not.toContain('sites-enabled')
  })

  it('says accepted but partly not checked for an include that was not read, with its file and line (12, nginx.conf alone)', async () => {
    await mount()
    await type(nginxConf12)
    expect(paragraphs()).toEqual(['nginx 1.30 would accept this configuration, but some of it was not checked.'])
    expect(headings()).toEqual(['Includes not read', 'Users and groups'])
    expect(list('Includes not read')).toContain(
      'nginx.conf, line 12: No file matching /etc/nginx/sites-enabled/* was pasted. If files on your machine match it, paste the output of nginx -T, which contains them.',
    )
  })

  it('shows a note of no known template under the verdict, not folded, and never a message that names twinx', async () => {
    const answer = (notes: { message: string; file: string; line: number }[]) => ({
      error: null,
      notes,
      warnings: [],
      ignored: [],
      conflicts: [],
      advice: [],
      start: [],
      refused: false,
      wrapped: false,
      loaded: [],
      geoip: [],
      variables: [],
    })
    ask.mockResolvedValueOnce(answer([{ message: 'a note the page does not know', file: 'nginx.conf', line: 3 }]))
    await mount()
    await type('events {}\nhttp {}\n')
    expect(paragraphs()).toEqual(['nginx 1.30 would accept this configuration, but some of it was not checked.'])
    expect(headings()).toEqual(['Other notes'])
    expect(list('Other notes')).toEqual(['nginx.conf, line 3: a note the page does not know'])
    expect(heading('Other notes')?.closest('details')).toBeNull()
    expect(details()).toBeNull()
    ask.mockResolvedValueOnce(answer([{ message: 'something twinx does not do', file: 'nginx.conf', line: 4 }]))
    await type('events {}\nhttp { }\n')
    expect(list('Other notes')).toEqual(['nginx.conf, line 4: The browser check cannot judge this part.'])
  })

  it("shows this site's advice apart from what nginx says (06-easy-to-get-wrong)", async () => {
    await mount()
    await type(dumpOf('06-easy-to-get-wrong'))
    expect(paragraphs()).toEqual(['nginx 1.30 would accept this configuration.'])
    expect(headings()).toEqual(['Advice from this site', 'Users and groups'])
    const box = heading('Advice from this site')?.parentElement
    expect(box?.tagName).toBe('SECTION')
    expect(box?.querySelector(':scope > p')).toBeNull()
    expect(list('Advice from this site')).toEqual([
      '/etc/nginx/conf.d/site.conf, line 5: X-Frame-Options is not sent with error responses such as 404 and 500.How to fix it: to send it with error responses too, write always at the end of the line.',
      '/etc/nginx/conf.d/site.conf, line 8: The location /app does not end with /, but the URL of proxy_pass does. So a request for /app/x is sent on as //x.How to fix it: change location /app { on line 7 to location /app/ {. Then /app/x is sent on as /x, and a request for /app is redirected to /app/.',
      '/etc/nginx/conf.d/site.conf, line 11: This location has its own add_header, so what is set outside it has no effect here: X-Frame-Options (line 5).How to fix it: if it should apply here too, add add_header_inherit merge; to this location.',
      '/etc/nginx/conf.d/site.conf, line 15: For a request that matches this if, try_files on line 14 is not run.How to fix it: move this if out of the location, into the server.',
      '/etc/nginx/conf.d/site.conf, line 22: This location is never used: location ~ .* on line 19, written before it, handles all of the same requests.How to fix it: move this location before location ~ .* on line 19.',
    ])
  })

  it.each<{ L: 'en' | 'ja'; verdict: string; heading: string; items: string[] }>([
    {
      L: 'en',
      verdict: 'nginx 1.30 would accept this configuration.',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 4: \u201c \u201d are not read as quotes. They become part of the value of return. nginx -t gives no error for this.How to fix it: change line 4 to return 301 "http://a/";.',
        'nginx.conf, line 5: This line has invisible characters (U+00A0). They become part of the value of location. nginx -t gives no error for this.How to fix it: change line 5 to location /e { }.',
      ],
    },
    {
      L: 'ja',
      verdict: 'nginx 1.30 では、この設定を受け付けます。',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 4 行目：\u201c \u201d は、引用符として扱われません。return の値の一部になります。nginx -t では、エラーになりません。直し方：4 行目を return 301 "http://a/"; にします。',
        'nginx.conf の 5 行目：見えない文字（U+00A0）があります。location の値の一部になります。nginx -t では、エラーになりません。直し方：5 行目を location /e { } にします。',
      ],
    },
  ])('advises on curly quotes and invisible characters that nginx accepts ($L)', async ({ L, verdict, heading: h, items }) => {
    await mount(L)
    await type('events {}\nhttp {\nserver {\nreturn 301 \u201chttp://a/\u201d;\nlocation /e\u00a0{ }\n}\n}\n')
    expect(paragraphs()).toEqual([verdict])
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; verdict: string; heading: string; items: string[] }>([
    {
      L: 'en',
      verdict: 'nginx 1.30 would accept this configuration.',
      heading: 'Advice from this site',
      items: [
        '/etc/nginx/conf.d/a.conf, line 2: location /a does not end in /, so a request that starts with /a../ can read the files in /srv/, the folder above the alias. nginx -t gives no error for this.How to fix it: change line 2 to location /a/ {. To answer /a without the / too, add location = /a { return 301 /a/; } as well.',
        '/etc/nginx/conf.d/b.conf, line 3: alias /srv/pub does not end in /, so for a request for /b/x.html nginx looks for /srv/pubx.html. nginx -t gives no error for this.How to fix it: change line 3 to alias /srv/pub/;.',
      ],
    },
    {
      L: 'ja',
      verdict: 'nginx 1.30 では、この設定を受け付けます。',
      heading: 'このサイトからの助言',
      items: [
        '/etc/nginx/conf.d/a.conf の 2 行目：location /a が / で終わっていないので、/a../ で始まるリクエストで、alias の 1 つ上の /srv/ にあるファイルが読めてしまいます。nginx -t では、エラーになりません。直し方：2 行目を location /a/ { にします。/ のない /a にも答えるなら、location = /a { return 301 /a/; } も足します。',
        '/etc/nginx/conf.d/b.conf の 3 行目：alias /srv/pub が / で終わっていないので、/b/x.html へのリクエストで /srv/pubx.html を探してしまいます。nginx -t では、エラーになりません。直し方：3 行目を alias /srv/pub/; にします。',
      ],
    },
  ])('advises on a location and its alias of which one ends in a slash ($L)', async ({ L, verdict, heading: h, items }) => {
    await mount(L)
    await type(
      [
        '# configuration file /etc/nginx/nginx.conf:\nevents {}\nhttp {\ninclude /etc/nginx/conf.d/*.conf;\n}\n',
        '# configuration file /etc/nginx/conf.d/a.conf:\nserver {\nlocation /a {\nalias /srv/pub/;\n}\n}\n',
        '# configuration file /etc/nginx/conf.d/b.conf:\nserver {\nlocation /b/ {\nalias /srv/pub;\n}\n}\n',
      ].join('\n'),
    )
    expect(paragraphs()).toEqual([verdict])
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: $uri has %0a in the request turned into a real line break, so a link can add headers such as Set-Cookie to this redirect. nginx -t gives no error for this.How to fix it: change line 5 to return 301 https://$host$request_uri;.',
        'nginx.conf, line 8: ${uri} has %0a in the request turned into a real line break, so a link can add headers such as Set-Cookie to this redirect. nginx -t gives no error for this.How to fix it: use $request_uri, which stays as it was sent. It also has the part after ?.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：$uri では、リクエストの %0a が本物の改行に戻るので、細工した URL で、このリダイレクトの応答に Set-Cookie などのヘッダーを足せてしまいます。nginx -t では、エラーになりません。直し方：5 行目を return 301 https://$host$request_uri; にします。',
        'nginx.conf の 8 行目：${uri} では、リクエストの %0a が本物の改行に戻るので、細工した URL で、このリダイレクトの応答に Set-Cookie などのヘッダーを足せてしまいます。nginx -t では、エラーになりません。直し方：届いたままの値の $request_uri を使います。? から後ろも含まれます。',
      ],
    },
  ])('advises on a decoded path in a redirect ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    await type(inHttp('server {\nlocation /a {\nreturn 301 https://$host$uri;\n}\nlocation /b {\nreturn 301 ${uri}/;\n}\n}'))
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: $uri has %0a in the request turned into a real line break, so a link can add headers such as Set-Cookie to the response. nginx -t gives no error for this.How to fix it: change line 5 to add_header X-P $request_uri;. $request_uri also has the part after ?.',
        'nginx.conf, line 9: ${uri} has %0a in the request turned into a real line break, so a link can add headers such as Set-Cookie to the response. nginx -t gives no error for this.How to fix it: use $request_uri, which stays as it was sent. It also has the part after ?.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：$uri では、リクエストの %0a が本物の改行に戻るので、細工した URL で、応答に Set-Cookie などのヘッダーを足せてしまいます。nginx -t では、エラーになりません。直し方：5 行目を add_header X-P $request_uri; にします。$request_uri には、? から後ろも含まれます。',
        'nginx.conf の 9 行目：${uri} では、リクエストの %0a が本物の改行に戻るので、細工した URL で、応答に Set-Cookie などのヘッダーを足せてしまいます。nginx -t では、エラーになりません。直し方：届いたままの値の $request_uri を使います。? から後ろも含まれます。',
      ],
    },
  ])('advises on a decoded path in an added header ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    const pass = 'proxy_pass http://127.0.0.1:81;'
    await type(inHttp(`server {\nlocation /a {\nadd_header X-P $uri;\n${pass}\n}\nlocation /b {\nadd_header X-P \${uri}b;\n${pass}\n}\n}`))
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 4: A request such as /admin/x.php goes to location ~ \\.php$ on line 7, so the restriction in location /admin/ does not apply to it. nginx -t gives no error for this.How to fix it: put a copy of location ~ \\.php$ inside location /admin/. Do not use ^~ for this: it makes nginx send the PHP source as it is.',
        'nginx.conf, line 12: A request such as /b/x.php goes to location ~ \\.php$ on line 1 of php.conf, so the restriction in location /b does not apply to it. nginx -t gives no error for this.How to fix it: put a copy of location ~ \\.php$ inside location /b. Do not use ^~ for this: it makes nginx send the PHP source as it is.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 4 行目：/admin/x.php のようなリクエストは 7 行目の location ~ \\.php$ に行くので、location /admin/ の制限が効きません。nginx -t では、エラーになりません。直し方：location ~ \\.php$ のブロックを、location /admin/ の中にもそのまま書きます。^~ を付ける方法では、PHP のソースがそのまま送られてしまいます。',
        'nginx.conf の 12 行目：/b/x.php のようなリクエストは php.conf の 1 行目の location ~ \\.php$ に行くので、location /b の制限が効きません。nginx -t では、エラーになりません。直し方：location ~ \\.php$ のブロックを、location /b の中にもそのまま書きます。^~ を付ける方法では、PHP のソースがそのまま送られてしまいます。',
      ],
    },
  ])('advises on a restriction that PHP files get around ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    const php = 'location ~ \\.php$ {\nfastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name; fastcgi_pass 127.0.0.1:9000;\n}'
    await type(
      [
        '# configuration file nginx.conf:\nevents {}\nhttp {\nserver {\nlocation /admin/ {\ndeny all;\n}\n' + php,
        '}\nserver {\nlocation /b {\ndeny all;\n}\ninclude php.conf;\n}\n}\n',
        `# configuration file php.conf:\n${php}\n`,
      ].join('\n'),
    )
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: $arg_u comes from the request, so anyone can make nginx connect to a server they choose, also one that only nginx can reach. nginx -t gives no error for this.How to fix it: if there is one server, write it in proxy_pass without $arg_u. To choose among several, list the allowed ones in http, such as map $arg_u $backend { app1 10.0.0.1:8080; }, and use $backend.',
        'nginx.conf, line 8: ${cookie_u} comes from the request, so anyone can make nginx connect to a server they choose, also one that only nginx can reach. nginx -t gives no error for this.How to fix it: if there is one server, write it in proxy_pass without ${cookie_u}. To choose among several, list the allowed ones in http, such as map $cookie_u $backend { app1 10.0.0.1:8080; }, and use $backend.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：$arg_u はリクエストで決まる値なので、外部から見えないサーバーも含めて、nginx の接続先を誰でも選べてしまいます。nginx -t では、エラーになりません。直し方：接続先が 1 つなら、$arg_u を使わずに、そのサーバーを proxy_pass に書きます。いくつかから選ぶなら、map $arg_u $backend { app1 10.0.0.1:8080; } のように、許可するものだけを http の中に並べ、$backend を使います。',
        'nginx.conf の 8 行目：${cookie_u} はリクエストで決まる値なので、外部から見えないサーバーも含めて、nginx の接続先を誰でも選べてしまいます。nginx -t では、エラーになりません。直し方：接続先が 1 つなら、${cookie_u} を使わずに、そのサーバーを proxy_pass に書きます。いくつかから選ぶなら、map $cookie_u $backend { app1 10.0.0.1:8080; } のように、許可するものだけを http の中に並べ、$backend を使います。',
      ],
    },
  ])('advises on a server that the request chooses ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    await type(inHttp('server {\nlocation /a {\nproxy_pass http://$arg_u;\n}\nlocation /b {\nproxy_pass http://${cookie_u};\n}\n}'))
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: $http_origin allows whichever site asks, so with Access-Control-Allow-Credentials a page of any site can read the responses with the cookies of your visitors. nginx -t gives no error for this.How to fix it: list the allowed sites in http, such as map $http_origin $allowed_origin { https://app.example.com $http_origin; }, and write $allowed_origin instead of $http_origin. For other sites the header is then not sent.',
        'nginx.conf, line 9: ${http_origin} allows whichever site asks, so with Access-Control-Allow-Credentials a page of any site can read the responses with the cookies of your visitors. nginx -t gives no error for this.How to fix it: list the allowed sites in http, such as map $http_origin $allowed_origin { https://app.example.com $http_origin; }, and write $allowed_origin instead of ${http_origin}. For other sites the header is then not sent.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：$http_origin は、アクセス元のサイトをそのまま許可します。Access-Control-Allow-Credentials もあるので、どのサイトのページからでも、ログイン中の利用者の Cookie を使って応答を読めてしまいます。nginx -t では、エラーになりません。直し方：map $http_origin $allowed_origin { https://app.example.com $http_origin; } のように、許可するサイトを http の中に並べ、$http_origin の代わりに $allowed_origin を書きます。ほかのサイトには、このヘッダーが送られなくなります。',
        'nginx.conf の 9 行目：${http_origin} は、アクセス元のサイトをそのまま許可します。Access-Control-Allow-Credentials もあるので、どのサイトのページからでも、ログイン中の利用者の Cookie を使って応答を読めてしまいます。nginx -t では、エラーになりません。直し方：map $http_origin $allowed_origin { https://app.example.com $http_origin; } のように、許可するサイトを http の中に並べ、${http_origin} の代わりに $allowed_origin を書きます。ほかのサイトには、このヘッダーが送られなくなります。',
      ],
    },
  ])('advises on a header that allows every site ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    const credentials = 'add_header Access-Control-Allow-Credentials true;'
    const a = `location /a {\nadd_header Access-Control-Allow-Origin $http_origin;\n${credentials}\n}`
    const b = `location /b {\nadd_header Access-Control-Allow-Origin \${http_origin};\n${credentials}\n}`
    await type(inHttp(`server {\n${a}\n${b}\n}`))
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 4: With set_real_ip_from 0.0.0.0/0, nginx believes the address that any client writes in a header, so a client that reaches nginx directly can get past allow and deny. nginx -t gives no error for this.How to fix it: write only the address of your proxy, such as set_real_ip_from 10.0.0.5;. If there is no proxy in front of nginx, remove the line.',
        'nginx.conf, line 5: With set_real_ip_from ::/0, nginx believes the address that any client writes in a header, so a client that reaches nginx directly can get past allow and deny. nginx -t gives no error for this.How to fix it: write only the address of your proxy, such as set_real_ip_from 10.0.0.5;. If there is no proxy in front of nginx, remove the line.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 4 行目：set_real_ip_from が 0.0.0.0/0 だと、誰がヘッダーに書いたアドレスでも、nginx は接続元として信じます。nginx に直接つながる相手なら、アドレスを偽って allow や deny を通り抜けられます。nginx -t では、エラーになりません。直し方：set_real_ip_from 10.0.0.5; のように、手前にあるプロキシのアドレスだけを書きます。手前にプロキシがなければ、この行を消します。',
        'nginx.conf の 5 行目：set_real_ip_from が ::/0 だと、誰がヘッダーに書いたアドレスでも、nginx は接続元として信じます。nginx に直接つながる相手なら、アドレスを偽って allow や deny を通り抜けられます。nginx -t では、エラーになりません。直し方：set_real_ip_from 10.0.0.5; のように、手前にあるプロキシのアドレスだけを書きます。手前にプロキシがなければ、この行を消します。',
      ],
    },
  ])('advises on an address that any client can write ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    await type(inHttp('server {\nset_real_ip_from 0.0.0.0/0;\nset_real_ip_from ::/0;\nallow 192.0.2.1;\ndeny all;\n}'))
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: X-Frame-Options is not sent with error responses such as 404 and 500.How to fix it: to send it with error responses too, write always at the end of the line.',
        'nginx.conf, line 8: X-Frame-Options, X-Content-Type-Options, Referrer-Policy are not sent with error responses such as 404 and 500.How to fix it: to send them with error responses too, write always at the end of each line.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：X-Frame-Options は、404 や 500 などのエラー応答には付きません。直し方：エラー応答にも付けるなら、最後に always を書きます。',
        'nginx.conf の 8 行目：X-Frame-Options、X-Content-Type-Options、Referrer-Policy は、404 や 500 などのエラー応答には付きません。直し方：エラー応答にも付けるなら、最後に always を書きます。',
      ],
    },
  ])('advises on a header that error responses do not get ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    const frame = 'add_header X-Frame-Options DENY;'
    const others = 'add_header X-Content-Type-Options nosniff;\nadd_header Referrer-Policy no-referrer;'
    await type(inHttp(`server {\nlocation /a {\n${frame}\n}\nlocation /b {\n${frame}\n${others}\n}\n}`))
    expect(list(h)).toEqual(items)
    const names = [...$('cres').querySelectorAll('li code')].map((x) => x.textContent)
    expect(names).toEqual(expect.arrayContaining(['X-Frame-Options', 'X-Content-Type-Options', 'Referrer-Policy', 'always']))
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: With autoindex on, anyone who opens a directory without an index file sees the list of its files.How to fix it: if you do not mean to show the list, remove this line.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：autoindex on があるので、index ファイルのないディレクトリを開くと、ファイルの一覧が誰にでも見えます。直し方：一覧を見せるつもりがなければ、この行を消します。',
      ],
    },
  ])('advises on a list of files that anyone can see ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    await type(inHttp('server {\nlocation /a {\nautoindex on;\n}\n}'))
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; verdict: string; heading: string; items: string[] }>([
    {
      L: 'en',
      verdict: 'nginx 1.30 would accept this configuration.',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 6: With a variable in proxy_pass, nginx looks up the IP address of localhost on every request. There is no resolver, so it cannot, and it answers 502. nginx -t gives no error for this.How to fix it: change line 6 to proxy_pass http://127.0.0.1:81$request_uri;.',
        'nginx.conf, line 9: With a variable and a port in proxy_pass, the upstream u is not used. There is no resolver either, so nginx answers 502. nginx -t gives no error for this.How to fix it: change line 9 to proxy_pass http://u$request_uri;.',
        'nginx.conf, line 12: With a variable in proxy_pass, nginx looks up the IP address of app on every request. There is no resolver, so it cannot, and it answers 502. nginx -t gives no error for this.How to fix it: add upstream app { server app:81; } inside http, and change line 12 to proxy_pass http://app$request_uri;. If the IP address of app can change, name a DNS server with resolver instead.',
        'nginx.conf, line 15: With a variable in proxy_pass, nginx looks up the IP address of web on every request. There is no resolver, so it cannot, and it answers 502. nginx -t gives no error for this.How to fix it: add upstream web { server web:80; } inside http. If the IP address of web can change, name a DNS server with resolver instead.',
        'nginx.conf, line 18: With a variable in proxy_pass, nginx looks up the IP address of api on every request. There is no resolver, so it cannot, and it answers 502. nginx -t gives no error for this.How to fix it: name a DNS server with resolver.',
      ],
    },
    {
      L: 'ja',
      verdict: 'nginx 1.30 では、この設定を受け付けます。',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 6 行目：proxy_pass に変数があると、nginx はリクエストのたびに localhost の IP アドレスを調べます。resolver がないので調べられず、502 を返します。nginx -t では、エラーになりません。直し方：6 行目を proxy_pass http://127.0.0.1:81$request_uri; にします。',
        'nginx.conf の 9 行目：proxy_pass に変数とポートがあると、upstream の u は使われません。resolver もないので、502 を返します。nginx -t では、エラーになりません。直し方：9 行目を proxy_pass http://u$request_uri; にします。',
        'nginx.conf の 12 行目：proxy_pass に変数があると、nginx はリクエストのたびに app の IP アドレスを調べます。resolver がないので調べられず、502 を返します。nginx -t では、エラーになりません。直し方：http の中に upstream app { server app:81; } を足し、12 行目を proxy_pass http://app$request_uri; にします。app の IP アドレスが変わるなら、代わりに resolver で DNS サーバーを指定します。',
        'nginx.conf の 15 行目：proxy_pass に変数があると、nginx はリクエストのたびに web の IP アドレスを調べます。resolver がないので調べられず、502 を返します。nginx -t では、エラーになりません。直し方：http の中に upstream web { server web:80; } を足します。web の IP アドレスが変わるなら、代わりに resolver で DNS サーバーを指定します。',
        'nginx.conf の 18 行目：proxy_pass に変数があると、nginx はリクエストのたびに api の IP アドレスを調べます。resolver がないので調べられず、502 を返します。nginx -t では、エラーになりません。直し方：resolver で DNS サーバーを指定します。',
      ],
    },
  ])('advises on a proxy_pass with a variable and no resolver ($L)', async ({ L, verdict, heading: h, items }) => {
    await mount(L)
    const urls = ['localhost:81', 'u:81', 'app:81', 'web', 'api:$server_port']
    const locations = urls.map((host, i) => `location /${i} {\nproxy_pass http://${host}$request_uri;\n}`).join('\n')
    await type(`# configuration file nginx.conf:\nevents {}\nhttp {\nupstream u { server 127.0.0.1:81; }\nserver {\n${locations}\n}\n}\n`)
    expect(paragraphs()).toEqual([verdict])
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: listen 443 has no ssl, so https connections to it fail. nginx -t gives no error for this.How to fix it: change line 5 to listen 443 ssl;.',
        'nginx.conf, line 10: listen 127.0.0.1:443 has no ssl, so https connections to it fail. nginx -t gives no error for this.How to fix it: change line 10 to listen 127.0.0.1:443 ssl;, and name the certificate and its key with ssl_certificate and ssl_certificate_key.',
        'nginx.conf, line 13: listen 80 has ssl, so http requests to it get a 400. nginx -t gives no error for this.How to fix it: change line 13 to listen 80;.',
        'nginx.conf, line 20: This server takes https too, so it redirects again after the redirect to https. nginx -t gives no error for this.How to fix it: put the redirect in a server of its own that has only listen 81.',
        'nginx.conf, line 26: This server takes https too, so it redirects again after the redirect to https. nginx -t gives no error for this.How to fix it: remove line 26.',
        'nginx.conf, line 31: listen [::]:443 has no ssl, so https connections to it fail. nginx -t gives no error for this.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：listen 443 に ssl がないので、https ではつながりません。nginx -t では、エラーになりません。直し方：5 行目を listen 443 ssl; にします。',
        'nginx.conf の 10 行目：listen 127.0.0.1:443 に ssl がないので、https ではつながりません。nginx -t では、エラーになりません。直し方：10 行目を listen 127.0.0.1:443 ssl; にして、ssl_certificate と ssl_certificate_key で証明書と秘密鍵を指定します。',
        'nginx.conf の 13 行目：listen 80 に ssl があるので、http でつなぐと 400 を返します。nginx -t では、エラーになりません。直し方：13 行目を listen 80; にします。',
        'nginx.conf の 20 行目：この server は https も受けるので、https に転送した後も、また転送します。nginx -t では、エラーになりません。直し方：転送は、listen 81 だけの server に分けて書きます。',
        'nginx.conf の 26 行目：この server は https も受けるので、https に転送した後も、また転送します。nginx -t では、エラーになりません。直し方：26 行目を消します。',
        'nginx.conf の 31 行目：listen [::]:443 に ssl がないので、https ではつながりません。nginx -t では、エラーになりません。',
      ],
    },
  ])('advises on https mistakes ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    await choose('1.24')
    const pair = ['ssl_certificate /c.pem;', 'ssl_certificate_key /k.pem;']
    const servers = [
      ['listen 443;', ...pair],
      ['listen 127.0.0.1:443;'],
      ['listen 80 ssl;', ...pair],
      ['listen 81;', 'listen 445 ssl;', 'return 301 https://$host:445$request_uri;', ...pair],
      ['listen 446 ssl;', 'return 301 https://$host:446$request_uri;', ...pair],
      ['listen [::]:443', 'default_server;', ...pair],
    ].map((lines) => `server {\n${lines.join('\n')}\n}`)
    await type(`# configuration file nginx.conf:\nevents {}\nhttp {\n\n${servers.join('\n')}\n}\n`)
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 4: The last value of try_files, $uri/, is where a request goes when no file is there. It leads back to the same place, so nginx answers 500, not 404. nginx -t gives no error for this.How to fix it: change line 4 to location /a { try_files $uri $uri/ =404; }.',
        'nginx.conf, line 5: The last value of try_files, index.html, does not start with /, so it does not lead to the file in root. nginx -t gives no error for this.How to fix it: change line 5 to location /b { try_files $uri /index.html; }.',
        'nginx.conf, line 6: There is no location named @nope. When no file is there, nginx answers 500. nginx -t gives no error for this.How to fix it: add location @nope { … } to the same server, or change @nope to =404.',
        'nginx.conf, line 7: There is no location named @bakend. When no file is there, nginx answers 500. nginx -t gives no error for this.How to fix it: change line 7 to location /d { try_files $uri @backend; }.',
        'nginx.conf, line 9: The last value of try_files, $uri/, is where a request goes when no file is there. It leads back to the same place, so nginx answers 500, not 404. nginx -t gives no error for this.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 4 行目：try_files の最後の $uri/ は、ファイルがないときの転送先です。同じ場所に戻るので、404 ではなく 500 を返します。nginx -t では、エラーになりません。直し方：4 行目を location /a { try_files $uri $uri/ =404; } にします。',
        'nginx.conf の 5 行目：try_files の最後の index.html は / で始まっていないので、root の中のファイルになりません。nginx -t では、エラーになりません。直し方：5 行目を location /b { try_files $uri /index.html; } にします。',
        'nginx.conf の 6 行目：@nope という名前の location がありません。ほかのファイルがないときに、500 を返します。nginx -t では、エラーになりません。直し方：同じ server に location @nope { … } を足すか、@nope を =404 にします。',
        'nginx.conf の 7 行目：@bakend という名前の location がありません。ほかのファイルがないときに、500 を返します。nginx -t では、エラーになりません。直し方：7 行目を location /d { try_files $uri @backend; } にします。',
        'nginx.conf の 9 行目：try_files の最後の $uri/ は、ファイルがないときの転送先です。同じ場所に戻るので、404 ではなく 500 を返します。nginx -t では、エラーになりません。',
      ],
    },
  ])('advises on the last value of try_files ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    const locations = [
      ...['$uri $uri/', '$uri index.html', '$uri @nope', '$uri @bakend'].map((v, i) => `location /${'abcd'[i]} { try_files ${v}; }`),
      'location @backend { return 204; }',
      'location /e { try_files $uri\n$uri/; }',
    ]
    await type(inHttp(`server {\n${locations.join('\n')}\n}`))
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 4: The whole path of the request is added to root. For a request for /static/x.html, nginx looks for /srv/w/static/static/x.html. nginx -t gives no error for this.How to fix it: change line 4 to location /static { root /srv/w; }.',
        'nginx.conf, line 5: The whole path of the request is added to root. For a request for /b/x.html, nginx looks for /srv/b/b/x.html. nginx -t gives no error for this.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 4 行目：root には、リクエストのパス全体が足されます。/static/x.html へのリクエストで /srv/w/static/static/x.html を探してしまいます。nginx -t では、エラーになりません。直し方：4 行目を location /static { root /srv/w; } にします。',
        'nginx.conf の 5 行目：root には、リクエストのパス全体が足されます。/b/x.html へのリクエストで /srv/b/b/x.html を探してしまいます。nginx -t では、エラーになりません。',
      ],
    },
  ])('advises on a root that repeats the path of its location ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    await type(inHttp('server {\nlocation /static { root /srv/w/static; }\nlocation /b { root\n/srv/b; }\n}'))
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: return stands directly in the server, so every request ends there. location /ok on line 6 is never used. nginx -t gives no error for this.How to fix it: change line 5 to location / { return 301 /x; }.',
        'nginx.conf, line 10: rewrite stands directly in the server, so every request ends there. location / on line 11 and location = /b on line 12 are never used. nginx -t gives no error for this.How to fix it: if the locations are not needed, remove them. If they are, remove the rewrite on line 10.',
        'nginx.conf, line 16: return stands directly in the server, so every request ends there. location /0 on line 17, location /1 on line 18, location /2 on line 19, location /3 on line 20, location /4 on line 21, and 1 more are never used. nginx -t gives no error for this.How to fix it: change line 16 to location / { return 404; }.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：return が server の直下にあるので、すべてのリクエストがここで終わります。6 行目の location /ok は使われません。nginx -t では、エラーになりません。直し方：5 行目を location / { return 301 /x; } にします。',
        'nginx.conf の 10 行目：rewrite が server の直下にあるので、すべてのリクエストがここで終わります。11 行目の location /、12 行目の location = /b は使われません。nginx -t では、エラーになりません。直し方：location が要らないなら、消します。使うなら、10 行目の rewrite を消します。',
        'nginx.conf の 16 行目：return が server の直下にあるので、すべてのリクエストがここで終わります。17 行目の location /0、18 行目の location /1、19 行目の location /2、20 行目の location /3、21 行目の location /4、ほか 1 件 は使われません。nginx -t では、エラーになりません。直し方：16 行目を location / { return 404; } にします。',
      ],
    },
  ])('advises on locations that a return or rewrite in the server hides ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    const servers = [
      'server {\nlisten 81;\nreturn 301 /x;\nlocation /ok { root /a; }\n}',
      'server {\nlisten 82;\nrewrite ^ /y permanent;\nlocation / { root /a; }\nlocation = /b { root /a; }\n}',
      `server {\nlisten 83;\nreturn 404;\n${[0, 1, 2, 3, 4, 5].map((n) => `location /${n} { root /a; }`).join('\n')}\n}`,
    ]
    await type(inHttp(servers.join('\n')))
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: This proxy_pass sends the request back to the same server (listen 81 on line 4). nginx passes it on again and again and then answers 500 or 502. nginx -t gives no error for this.How to fix it: change proxy_pass to the port of the application.',
        'nginx.conf, line 8: This proxy_pass sends the request back to the same server. nginx passes it on again and again and then answers 500 or 502. nginx -t gives no error for this.How to fix it: change proxy_pass to the port of the application.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：この proxy_pass の転送先は、この server 自身です（4 行目の listen 81）。転送を繰り返して、500 か 502 を返します。nginx -t では、エラーになりません。直し方：proxy_pass を、転送したいアプリのポートに変えます。',
        'nginx.conf の 8 行目：この proxy_pass の転送先は、この server 自身です。転送を繰り返して、500 か 502 を返します。nginx -t では、エラーになりません。直し方：proxy_pass を、転送したいアプリのポートに変えます。',
      ],
    },
  ])('advises on a proxy_pass to its own server ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    const own = 'server {\nlisten 81;\nlocation / { proxy_pass http://127.0.0.1:81; }\n}'
    await type(inHttp(`${own}\nserver {\nlocation / { proxy_pass http://localhost; }\n}`))
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 4: server_name takes no port. The name a.test:88 matches no request. nginx -t gives no error for this.How to fix it: change line 4 to server_name a.test;.',
        'nginx.conf, line 5: Names in server_name are separated by spaces, not by ,. The name b.test, matches no request. nginx -t gives no error for this.How to fix it: change line 5 to server_name b.test c.test;.',
        'nginx.conf, line 6: Names in server_name are separated by spaces, not by ,. The name d.test, matches no request. nginx -t gives no error for this.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 4 行目：server_name にはポートを書けません。a.test:88 という名前は、どのリクエストとも一致しません。nginx -t では、エラーになりません。直し方：4 行目を server_name a.test; にします。',
        'nginx.conf の 5 行目：server_name の名前は、, ではなく空白で区切ります。b.test, という名前は、どのリクエストとも一致しません。nginx -t では、エラーになりません。直し方：5 行目を server_name b.test c.test; にします。',
        'nginx.conf の 6 行目：server_name の名前は、, ではなく空白で区切ります。d.test, という名前は、どのリクエストとも一致しません。nginx -t では、エラーになりません。',
      ],
    },
  ])('advises on a server_name with a port or a comma ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    await type(inHttp('server {\nserver_name a.test:88;\nserver_name b.test, c.test;\nserver_name d.test,\ne.test;\n}'))
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 7: Browsers of today connect with TLS 1.2 or later only. With only TLSv1 TLSv1.1 they cannot connect. nginx -t gives no error for this.How to fix it: change line 7 to ssl_protocols TLSv1.2 TLSv1.3;.',
        'nginx.conf, line 13: Browsers of today connect with TLS 1.2 or later only. With only SSLv3 TLSv1 they cannot connect. nginx -t gives no error for this.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 7 行目：今のブラウザは、TLS 1.2 以上でしか接続しません。TLSv1 TLSv1.1 だけでは、つながりません。nginx -t では、エラーになりません。直し方：7 行目を ssl_protocols TLSv1.2 TLSv1.3; にします。',
        'nginx.conf の 13 行目：今のブラウザは、TLS 1.2 以上でしか接続しません。SSLv3 TLSv1 だけでは、つながりません。nginx -t では、エラーになりません。',
      ],
    },
  ])('advises on ssl_protocols without TLS 1.2 or later ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    await type(
      inHttp(
        ['443', '444']
          .map((port, i) => {
            const own = `listen ${port} ssl;\nssl_certificate a.pem;\nssl_certificate_key a.key;`
            return `server {\n${own}\nssl_protocols ${['TLSv1 TLSv1.1', 'SSLv3\nTLSv1'][i]};\n}`
          })
          .join('\n'),
      ),
    )
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 6: allow alone does not keep other addresses out. nginx -t gives no error for this. The deny outside does not count inside a server that has an allow.How to fix it: add deny all; after line 6.',
        'nginx.conf, line 7: allow alone does not keep other addresses out. nginx -t gives no error for this. The deny outside does not count inside a location that has an allow.How to fix it: change line 7 to location /a { allow 10.0.0.1; deny all; }.',
        'nginx.conf, line 8: allow alone does not keep other addresses out. nginx -t gives no error for this. The deny outside does not count inside a location that has an allow.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 6 行目：allow だけでは、ほかのアドレスからのアクセスを止められません。nginx -t では、エラーになりません。外側の deny は、allow を書いた server の中では効きません。直し方：6 行目の次に deny all; を足します。',
        'nginx.conf の 7 行目：allow だけでは、ほかのアドレスからのアクセスを止められません。nginx -t では、エラーになりません。外側の deny は、allow を書いた location の中では効きません。直し方：7 行目を location /a { allow 10.0.0.1; deny all; } にします。',
        'nginx.conf の 8 行目：allow だけでは、ほかのアドレスからのアクセスを止められません。nginx -t では、エラーになりません。外側の deny は、allow を書いた location の中では効きません。',
      ],
    },
  ])('advises on an allow without a deny ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    await type(
      inHttp('deny all;\nserver {\nlisten 81;\nallow 10.0.0.1;\nlocation /a { allow 10.0.0.1; }\nlocation /b { allow\n10.0.0.1; }\n}'),
    )
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: allow alone does not keep other addresses out. nginx -t gives no error for this.How to fix it: add deny all; after line 5.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：allow だけでは、ほかのアドレスからのアクセスを止められません。nginx -t では、エラーになりません。直し方：5 行目の次に deny all; を足します。',
      ],
    },
  ])('advises on an allow without any deny around it ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    await type(inHttp('server {\nlocation /a {\nallow 10.0.0.1;\n}\n}'))
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 6: WebSocket cannot be passed on. Without proxy_http_version, nginx 1.24 passes requests on as HTTP/1.0. nginx -t gives no error for this.How to fix it: add proxy_http_version 1.1; in the same block.',
        'nginx.conf, line 11: WebSocket cannot be passed on, because HTTP/1.0 does not have it. nginx -t gives no error for this.How to fix it: change line 11 to proxy_http_version 1.1;.',
        'nginx.conf, line 18: WebSocket cannot be passed on. The Connection header is needed too. nginx -t gives no error for this.How to fix it: add proxy_set_header Connection "upgrade"; in the same block.',
        'nginx.conf, line 22: WebSocket cannot be passed on. It also needs HTTP/1.1 and the Connection header. nginx -t gives no error for this.How to fix it: add proxy_http_version 1.1; and proxy_set_header Connection "upgrade"; in the same block.',
        'nginx.conf, line 26: WebSocket cannot be passed on, because HTTP/1.0 does not have it. nginx -t gives no error for this.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 6 行目：WebSocket を転送できません。nginx 1.24 は、proxy_http_version がないと HTTP/1.0 で転送します。nginx -t では、エラーになりません。直し方：同じブロックに proxy_http_version 1.1; を足します。',
        'nginx.conf の 11 行目：WebSocket を転送できません。HTTP/1.0 では使えないからです。nginx -t では、エラーになりません。直し方：11 行目を proxy_http_version 1.1; にします。',
        'nginx.conf の 18 行目：WebSocket を転送できません。Connection ヘッダーも要ります。nginx -t では、エラーになりません。直し方：同じブロックに proxy_set_header Connection "upgrade"; を足します。',
        'nginx.conf の 22 行目：WebSocket を転送できません。HTTP/1.1 での転送と、Connection ヘッダーも要ります。nginx -t では、エラーになりません。直し方：同じブロックに proxy_http_version 1.1;、proxy_set_header Connection "upgrade"; を足します。',
        'nginx.conf の 26 行目：WebSocket を転送できません。HTTP/1.0 では使えないからです。nginx -t では、エラーになりません。',
      ],
    },
  ])('advises on a location that cannot pass WebSocket on ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    await choose('1.24')
    const upgrade = 'proxy_set_header Upgrade $http_upgrade;'
    const connection = 'proxy_set_header Connection "upgrade";'
    const locations = [
      [upgrade, connection],
      ['proxy_http_version 1.0;', upgrade, connection],
      ['proxy_http_version 1.1;', upgrade],
      [upgrade],
      ['proxy_http_version', '1.0;', upgrade, connection],
    ].map((lines, i) => `location /${i} {\n${lines.join('\n')}\nproxy_pass http://127.0.0.1:81;\n}`)
    await type(`# configuration file nginx.conf:\nevents {}\nhttp {\n\nserver {\n${locations.join('\n')}\n}\n}\n`)
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: index a has no ; at its end. nginx gives no error, but root on line 6 is read as a value of index, so it has no effect.How to fix it: make line 5 index a;.',
        'nginx.conf, line 6: root /b has no ; at its end. nginx gives no error, but autoindex on line 7 is read as a value of index, so it has no effect.How to fix it: make line 6 root /b;.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：index a の末尾に ; がありません。nginx はエラーを出しませんが、6 行目の root は index の値として読まれるので、効きません。直し方：5 行目を index a; にします。',
        'nginx.conf の 6 行目：root /b の末尾に ; がありません。nginx はエラーを出しませんが、7 行目の autoindex は index の値として読まれるので、効きません。直し方：6 行目を root /b; にします。',
      ],
    },
  ])('advises on a missing ";" that nginx accepts, with the advice of the engine ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    const text = 'events {}\nhttp {\nserver {\nlisten 80;\nindex a\nroot /b\nautoindex on;\n}\n}\n'
    await type(text)
    expect(list(h)).toEqual(items)
    expect([...(heading(h)?.parentElement?.querySelector('li')?.querySelectorAll('code') ?? [])].map((x) => x.textContent)).toEqual([
      'index a',
      ';',
      'root',
      'index',
      'index a;',
    ])
    ask.mockImplementation(async (q) => ({ ...(await byEngine(q)), advice: [{ message: 'x', file: 'nginx.conf', line: 4 }] }))
    await type(`${text}\n`)
    expect(list(h)).toEqual([L === 'en' ? 'nginx.conf, line 4: x' : 'nginx.conf の 4 行目：x', ...items])
  })

  it.each<{ L: 'en' | 'ja'; heading: string; merge: string; repeat: string }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      merge:
        'nginx.conf, line 6: This location has its own add_header, so what is set outside it has no effect here: A (line 1 of a.conf) and B (line 4).How to fix it: if it should apply here too, add add_header_inherit merge; to this location.',
      repeat:
        'nginx.conf, line 11: This location has its own proxy_set_header, so what is set outside it has no effect here: H1 (line 4), H2 (line 5), H3 (line 6), H4 (line 7), H5 (line 8), and 2 more.How to fix it: if it should apply here too, write the same proxy_set_header in this location as well.',
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      merge:
        'nginx.conf の 6 行目：この location に add_header があるので、外側にある A（a.conf の 1 行目）、B（4 行目） は、ここでは効きません。直し方：ここでも効かせるなら、この location の中に add_header_inherit merge; を足します。',
      repeat:
        'nginx.conf の 11 行目：この location に proxy_set_header があるので、外側にある H1（4 行目）、H2（5 行目）、H3（6 行目）、H4（7 行目）、H5（8 行目）、ほか 2 件 は、ここでは効きません。直し方：ここでも効かせるなら、その proxy_set_header の行を、この location の中にも書きます。',
    },
  ])('explains settings from outside that have no effect ($L)', async ({ L, heading: h, merge, repeat }) => {
    await mount(L)
    const included = 'events {}\nhttp { server {\ninclude a.conf;\nadd_header B 1;\nlocation / {\nadd_header C 1;\n}\n}\n}\n'
    await type(`# configuration file nginx.conf:\n${included}\n# configuration file a.conf:\nadd_header A 1;\n`)
    expect(list(h)).toEqual([merge])
    expect([...(heading(h)?.parentElement?.querySelectorAll('code') ?? [])].map((x) => x.textContent)).toEqual(
      L === 'en'
        ? ['location', 'add_header', 'A', 'a.conf', 'B', 'add_header_inherit merge;', 'location']
        : ['location', 'add_header', 'A', 'a.conf', 'B', 'location', 'add_header_inherit merge;'],
    )
    const seven = [1, 2, 3, 4, 5, 6, 7].map((n) => `proxy_set_header H${n} 1;\n`).join('')
    await type(`events {}\nhttp {\nserver {\n${seven}location / { proxy_set_header Z 1; }\n}\n}\n`)
    expect(list(h)).toEqual([repeat])
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: The location /w/ ends with /, but the URL of proxy_pass does not. So a request for /w/x is sent on as /webx.How to fix it: change proxy_pass http://h/web; on line 5 to proxy_pass http://h/web/;. Then /w/x is sent on as /web/x.',
        'nginx.conf, line 8: The location /ws/ ends with /, but the URL of proxy_pass does not. So a request for /ws/x is sent on as /s.phpx.How to fix it: if only requests for /ws/ should be sent on, change location /ws/ { on line 7 to location = /ws/ {.',
        'p.conf, line 1: The location /app does not end with /, but the URL of proxy_pass does. So a request for /app/x is sent on as //x.How to fix it: change location /app { on line 3 of nginx.conf to location /app/ {. Then /app/x is sent on as /x, and a request for /app is redirected to /app/.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：/w/ の location は / で終わっていますが、proxy_pass の URL は / で終わっていません。そのため、/w/x へのリクエストは /webx として転送されます。直し方：5 行目の proxy_pass http://h/web; を proxy_pass http://h/web/; にします。/w/x は /web/x として転送されます。',
        'nginx.conf の 8 行目：/ws/ の location は / で終わっていますが、proxy_pass の URL は / で終わっていません。そのため、/ws/x へのリクエストは /s.phpx として転送されます。直し方：/ws/ へのリクエストだけを転送するなら、7 行目の location /ws/ { を location = /ws/ { にします。',
        'p.conf の 1 行目：/app の location は / で終わっていませんが、proxy_pass の URL は / で終わっています。そのため、/app/x へのリクエストは //x として転送されます。直し方：nginx.conf の 3 行目の location /app { を location /app/ { にします。/app/x は /x として転送されます。/app へのリクエストは、/app/ へリダイレクトされます。',
      ],
    },
  ])('explains a "/" that only the location or the URL of proxy_pass ends with ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    const text =
      'events {}\nhttp { server {\nlocation /app { include p.conf; }\nlocation /w/ {\nproxy_pass http://h/web;\n}\nlocation /ws/ {\nproxy_pass http://h/s.php;\n}\n}\n}\n'
    await type(`# configuration file nginx.conf:\n${text}\n# configuration file p.conf:\nproxy_pass http://h/;\n`)
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 3: A request such as /api/app.js is handled by location ~* \\.(js|css)$ on line 1 of p.conf, not by this location, because nginx chooses a regex location first.How to fix it: to handle it in this location, change location /api/ { on line 3 to location ^~ /api/ {.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 3 行目：/api/app.js のようなリクエストは、この location ではなく、p.conf の 1 行目の location ~* \\.(js|css)$ で処理されます。正規表現の location が先に選ばれるからです。直し方：この location で処理するなら、3 行目の location /api/ { を location ^~ /api/ { にします。',
      ],
    },
  ])('explains a regex location that takes files from a proxied one ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    const text = 'events {}\nhttp { server {\nlocation /api/ { proxy_pass http://h; }\ninclude p.conf;\n}\n}\n'
    await type(`# configuration file nginx.conf:\n${text}\n# configuration file p.conf:\nlocation ~* \\.(js|css)$ { expires 30d; }\n`)
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: For a request that matches this if, try_files on line 1 of p.conf is not run.How to fix it: move this if out of the location, into the server.',
        'nginx.conf, line 6: For a request that matches this if, try_files on line 1 of p.conf is not run.How to fix it: take this if out, and set the value with a map in http.',
        'nginx.conf, line 9: This fastcgi_pass gets no fastcgi_param at all, so PHP runs nothing and answers with an empty page.How to fix it: add include fastcgi_params; and fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name; next to this fastcgi_pass.',
        'nginx.conf, line 11: This location is never used: location ~ \\.php$ on line 8, written before it, handles all of the same requests.How to fix it: remove one of them. If you need the settings of both, put them together in one location.',
        'nginx.conf, line 14: This fastcgi_pass gets no SCRIPT_FILENAME, so PHP does not know which file to run and answers File not found.How to fix it: add fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name; next to this fastcgi_pass.',
        'nginx.conf, line 17: This location is never used: location ~ .* on line 1 of q.conf, written before it, handles all of the same requests.How to fix it: move this location before location ~ .* on line 1 of q.conf.',
        'nginx.conf, line 22: This fastcgi_pass gets no SCRIPT_FILENAME, so PHP does not know which file to run and answers File not found.How to fix it: add fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name; next to the fastcgi_param on line 20.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：この if に当たるリクエストでは、p.conf の 1 行目の try_files は動きません。直し方：この if を、location の外の server に移します。',
        'nginx.conf の 6 行目：この if に当たるリクエストでは、p.conf の 1 行目の try_files は動きません。直し方：この if をやめて、http に書く map で値を決めます。',
        'nginx.conf の 9 行目：この fastcgi_pass には fastcgi_param が 1 つも渡らないので、PHP は何も動かさず、空のページを返します。直し方：この fastcgi_pass と同じ場所に、include fastcgi_params;、fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name; を足します。',
        'nginx.conf の 11 行目：この location は使われません。先に書いてある 8 行目の location ~ \\.php$ が、同じリクエストを全部処理するからです。直し方：どちらかを消します。両方の設定が要るなら、1 つの location にまとめます。',
        'nginx.conf の 14 行目：この fastcgi_pass には SCRIPT_FILENAME が渡らないので、PHP はどのファイルを動かすかがわからず、File not found. を返します。直し方：この fastcgi_pass と同じ場所に、fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name; を足します。',
        'nginx.conf の 17 行目：この location は使われません。先に書いてある q.conf の 1 行目の location ~ .* が、同じリクエストを全部処理するからです。直し方：この location を、q.conf の 1 行目の location ~ .* より前に移します。',
        'nginx.conf の 22 行目：この fastcgi_pass には SCRIPT_FILENAME が渡らないので、PHP はどのファイルを動かすかがわからず、File not found. を返します。直し方：20 行目の fastcgi_param と同じ場所に、fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name; を足します。',
      ],
    },
  ])('explains if with try_files, SCRIPT_FILENAME and a location never used ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    const text =
      'events {}\nhttp { server {\nlocation / {\ninclude p.conf;\nif ($uri) { set $a 1; }\nif ($args) { add_header A 1; }\n}\nlocation ~ \\.php$ {\nfastcgi_pass h:1;\n}\nlocation ~ \\.php$ { return 404; }\nlocation /php1 {\nfastcgi_param A 1;\nfastcgi_pass h:1;\n}\ninclude q.conf;\nlocation ~ a { return 404; }\n}\nserver { listen 81;\nfastcgi_param A 1;\nlocation /php {\nfastcgi_pass h:1;\n}\n}\n}\n'
    const parts = '# configuration file p.conf:\ntry_files $uri =404;\n\n# configuration file q.conf:\nlocation ~ .* { return 403; }\n'
    await type(`# configuration file nginx.conf:\n${text}\n${parts}`)
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: With autoindex on, anyone who opens a directory without an index file sees the list of its files.How to fix it: if you do not mean to show the list, remove this line.',
        'nginx.conf, line 8: With a variable in proxy_pass, nginx looks up the IP address of localhost on every request. There is no resolver, so it cannot, and it answers 502. nginx -t gives no error for this.How to fix it: change line 8 to proxy_pass http://127.0.0.1:81$request_uri;.',
        'nginx.conf, line 11: X-Frame-Options is not sent with error responses such as 404 and 500.How to fix it: to send it with error responses too, write always at the end of the line.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：autoindex on があるので、index ファイルのないディレクトリを開くと、ファイルの一覧が誰にでも見えます。直し方：一覧を見せるつもりがなければ、この行を消します。',
        'nginx.conf の 8 行目：proxy_pass に変数があると、nginx はリクエストのたびに localhost の IP アドレスを調べます。resolver がないので調べられず、502 を返します。nginx -t では、エラーになりません。直し方：8 行目を proxy_pass http://127.0.0.1:81$request_uri; にします。',
        'nginx.conf の 11 行目：X-Frame-Options は、404 や 500 などのエラー応答には付きません。直し方：エラー応答にも付けるなら、最後に always を書きます。',
      ],
    },
  ])('gives the advice of several kinds in the order of the lines ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    const passed = 'location /b {\nproxy_pass http://localhost:81$request_uri;\n}'
    await type(inHttp(`server {\nlocation /a {\nautoindex on;\n}\n${passed}\nlocation /c {\nadd_header X-Frame-Options DENY;\n}\n}`))
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 5: X-Frame-Options is not sent with error responses such as 404 and 500.How to fix it: to send it with error responses too, write always at the end of the line.',
        'nginx.conf, line 5: With autoindex on, anyone who opens a directory without an index file sees the list of its files.How to fix it: if you do not mean to show the list, remove this line.',
        'nginx.conf, line 8: X-Frame-Options is not sent with error responses such as 404 and 500.How to fix it: to send it with error responses too, write always at the end of the line.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 5 行目：X-Frame-Options は、404 や 500 などのエラー応答には付きません。直し方：エラー応答にも付けるなら、最後に always を書きます。',
        'nginx.conf の 5 行目：autoindex on があるので、index ファイルのないディレクトリを開くと、ファイルの一覧が誰にでも見えます。直し方：一覧を見せるつもりがなければ、この行を消します。',
        'nginx.conf の 8 行目：X-Frame-Options は、404 や 500 などのエラー応答には付きません。直し方：エラー応答にも付けるなら、最後に always を書きます。',
      ],
    },
  ])('keeps two pieces of advice for one line together, in the order of the kinds ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    const frame = 'add_header X-Frame-Options DENY;'
    await type(inHttp(`server {\nlocation /a {\nautoindex on; ${frame}\n}\nlocation /b {\n${frame}\n}\n}`))
    expect(list(h)).toEqual(items)
  })

  it.each<{ L: 'en' | 'ja'; heading: string; items: string[] }>([
    {
      L: 'en',
      heading: 'Advice from this site',
      items: [
        'nginx.conf, line 7: With autoindex on, anyone who opens a directory without an index file sees the list of its files.How to fix it: if you do not mean to show the list, remove this line.',
        'b.conf, line 4: With autoindex on, anyone who opens a directory without an index file sees the list of its files.How to fix it: if you do not mean to show the list, remove this line.',
        'b.conf, line 5: X-Frame-Options is not sent with error responses such as 404 and 500.How to fix it: to send it with error responses too, write always at the end of the line.',
        'a.conf, line 3: With autoindex on, anyone who opens a directory without an index file sees the list of its files.How to fix it: if you do not mean to show the list, remove this line.',
      ],
    },
    {
      L: 'ja',
      heading: 'このサイトからの助言',
      items: [
        'nginx.conf の 7 行目：autoindex on があるので、index ファイルのないディレクトリを開くと、ファイルの一覧が誰にでも見えます。直し方：一覧を見せるつもりがなければ、この行を消します。',
        'b.conf の 4 行目：autoindex on があるので、index ファイルのないディレクトリを開くと、ファイルの一覧が誰にでも見えます。直し方：一覧を見せるつもりがなければ、この行を消します。',
        'b.conf の 5 行目：X-Frame-Options は、404 や 500 などのエラー応答には付きません。直し方：エラー応答にも付けるなら、最後に always を書きます。',
        'a.conf の 3 行目：autoindex on があるので、index ファイルのないディレクトリを開くと、ファイルの一覧が誰にでも見えます。直し方：一覧を見せるつもりがなければ、この行を消します。',
      ],
    },
  ])('gives the advice in the order in which the files were pasted, then of the lines ($L)', async ({ L, heading: h, items }) => {
    await mount(L)
    const main = inHttp('include a.conf;\ninclude b.conf;\nserver {\nlocation /n {\nautoindex on;\n}\n}')
    const b = 'server {\nlisten 82;\nlocation /b {\nautoindex on;\nadd_header X-Frame-Options DENY;\n}\n}\n'
    const a = 'server {\nlisten 81;\nautoindex on;\n}\n'
    await type(`# configuration file nginx.conf:\n${main}\n# configuration file b.conf:\n${b}\n# configuration file a.conf:\n${a}`)
    expect(list(h)).toEqual(items)
  })

  it('gives advice without a line after the rest of its file, and advice without a file last', async () => {
    const at = (file: string | null, line: number | null, message: string) => ({ message, file, line })
    const advice = [at(null, null, 'no file'), at('nginx.conf', null, 'no line'), at('a.conf', 1, 'x'), at('nginx.conf', 3, 'y')]
    ask.mockImplementation(async (q) => ({ ...(await byEngine(q)), advice }))
    await mount()
    await type(`# configuration file nginx.conf:\n${inHttp('include a.conf;')}\n# configuration file a.conf:\ngzip on;\n`)
    expect(list('Advice from this site')).toEqual(['nginx.conf, line 3: y', 'no line', 'a.conf, line 1: x', 'no file'])
  })

  it('shows a conflict under what nginx says, as the engine gives it (07-duplicate-server-name)', async () => {
    await mount()
    await type(dumpOf('07-duplicate-server-name'))
    expect(paragraphs()).toEqual(['nginx 1.30 would accept this configuration.'])
    expect(headings()).toEqual(['What nginx says', 'Users and groups'])
    expect(list('What nginx says')).toEqual([
      'conflicting server name "example.com" on 0.0.0.0:80, ignored' +
        'The server blocks on line 1 of /etc/nginx/conf.d/site.conf and line 6 of /etc/nginx/conf.d/site.conf have the name example.com. ' +
        'On a port they share, only the first one, on line 1 of /etc/nginx/conf.d/site.conf, is used for example.com.' +
        'How to fix it: remove any server you do not need, or change its server_name to another name. ' +
        'If you need the settings of each, put them together in one server.',
    ])
  })

  it('says to write ssl on listen when the servers are not in the text', async () => {
    await mount()
    await type('events {}\nhttp {\nssl on;\n}\n')
    expect(paragraphs().slice(-2)).toEqual([
      'ssl was removed in nginx 1.25.1. Write ssl on listen instead.',
      'How to fix it: remove ssl on; on line 3.',
    ])
  })

  it('checks the same text again at the chosen version: ssl on is warned at 1.24 and refused at 1.25 (04)', async () => {
    await mount()
    await choose('1.24')
    expect(ask).not.toHaveBeenCalled()
    await type(dumpOf('04-ssl-on-old-style'))
    expect(ask.mock.lastCall?.[0].nginx).toBe('1.24')
    expect(paragraphs()).toEqual(['nginx 1.24 would accept this configuration.'])
    expect(headings()).toEqual(['What nginx says', 'Users and groups', 'Files named by directives'])
    expect(list('What nginx says')).toEqual([
      '/etc/nginx/conf.d/site.conf, line 4: the "ssl" directive is deprecated, use the "listen ... ssl" directive instead' +
        'ssl is the old way to write this, and an error from nginx 1.25.1. Write ssl on listen instead.' +
        'How to fix it: remove ssl on; on line 4. Change line 2 to listen 443 ssl;.',
    ])
    expect(summary()).toBe('Other things not checked (3)')
    expect(list('Files named by directives')).toEqual([
      '/etc/nginx/conf.d/site.conf, line 5: /etc/nginx/ssl/example.crt (in ssl_certificate)',
      '/etc/nginx/conf.d/site.conf, line 6: /etc/nginx/ssl/example.key (in ssl_certificate_key)',
    ])
    await choose('1.25')
    expect(ask.mock.lastCall?.[0]).toEqual({ ...ask.mock.calls[0][0], nginx: '1.25' })
    expect(paragraphs()).toEqual([
      'nginx 1.25 would refuse this configuration.',
      '/etc/nginx/conf.d/site.conf, line 4: unknown directive "ssl"',
      'ssl was removed in nginx 1.25.1. Write ssl on listen instead.',
      'How to fix it: remove ssl on; on line 4. Change line 2 to listen 443 ssl;.',
    ])
    expect(headings()).toEqual(['Users and groups'])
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

  it('gives any other text as one file, nginx.conf, and refuses a server alone (paste/a)', async () => {
    await mount()
    await type(pasteFile('a-fragment-server-only.conf'))
    expect(ask.mock.calls[0][0]).toEqual({
      kind: 'check',
      files: { 'nginx.conf': pasteFile('a-fragment-server-only.conf') },
      main: 'nginx.conf',
      nginx: '1.30',
    })
    expect(paragraphs()).toEqual([
      'nginx 1.30 would refuse this configuration.',
      'nginx.conf, line 1: "server" directive is not allowed here',
    ])
    expect(headings()).toEqual([])
  })

  it('refuses locations alone (paste/b), and a text with no events block', async () => {
    await mount()
    await type(pasteFile('b-fragment-location-only.conf'))
    expect(paragraphs()).toEqual([
      'nginx 1.30 would refuse this configuration.',
      'nginx.conf, line 1: "location" directive is not allowed here',
    ])
    expect(headings()).toEqual([])
    await type('# a comment\n')
    expect(paragraphs()).toEqual(['nginx 1.30 would refuse this configuration.', 'no "events" section in configuration'])
    expect(headings()).toEqual([])
  })

  it('names the file of an error in nginx -T output (paste/d)', async () => {
    await mount()
    await type(pasteFile('d-nginx-T-with-error.txt'))
    expect(paragraphs().slice(0, 2)).toEqual([
      'nginx 1.30 would refuse this configuration.',
      '/etc/nginx/conf.d/site.conf, line 6: unexpected "}"',
    ])
  })

  const listen = 'events {}\nhttp {\nserver {\n  listen 80 # all\n  server_name a;\n}\n}\n'
  const beforeEnd = 'events {}\nhttp {\nserver {\nroot /a\n}\n}\n'
  it.each<{ L: 'en' | 'ja'; what: string; text: string; said: [string, string[]][] }>([
    {
      L: 'en',
      what: 'a directive after it',
      text: listen,
      said: [
        ['nginx.conf, line 5: invalid parameter "server_name"', []],
        [
          'Line 4, listen 80, has no ; at its end, so server_name on line 5 is read as a value of listen.',
          ['listen 80', ';', 'server_name', 'listen'],
        ],
        ['How to fix it: make line 4 listen 80;.', ['listen 80;']],
      ],
    },
    {
      L: 'ja',
      what: 'a directive after it',
      text: listen,
      said: [
        ['nginx.conf の 5 行目：invalid parameter "server_name"', []],
        [
          '4 行目の listen 80 の末尾に ; がありません。そのため、5 行目の server_name まで listen の値として読まれています。',
          ['listen 80', ';', 'server_name', 'listen'],
        ],
        ['直し方：4 行目を listen 80; にします。', ['listen 80;']],
      ],
    },
    {
      L: 'en',
      what: 'a "}" after it',
      text: beforeEnd,
      said: [
        ['nginx.conf, line 5: unexpected "}"', []],
        ['Line 4, root /a, has no ; at its end.', ['root /a', ';']],
        ['How to fix it: make line 4 root /a;.', ['root /a;']],
      ],
    },
    {
      L: 'ja',
      what: 'a "}" after it',
      text: beforeEnd,
      said: [
        ['nginx.conf の 5 行目：unexpected "}"', []],
        ['4 行目の root /a の末尾に ; がありません。', ['root /a', ';']],
        ['直し方：4 行目を root /a; にします。', ['root /a;']],
      ],
    },
  ])('explains a missing ";" right under the error, and how to fix it ($L, $what)', async ({ L, text, said }) => {
    await mount(L)
    await type(text)
    const shown = [...$('cres').children].slice(1)
    expect(shown.map((x) => [x.textContent, [...x.querySelectorAll('code')].map((c) => c.textContent)])).toEqual(said)
    expect(shown.map((x) => x.outerHTML.startsWith('<p class="wrap-anywhere">'))).toEqual([true, true, true])
    expect([...$('cres').querySelectorAll('strong')].map((x) => x.textContent?.trim())).toEqual([
      L === 'en' ? 'How to fix it:' : '直し方：',
    ])
  })

  it.each<{ L: 'en' | 'ja'; said: string[] }>([
    {
      L: 'en',
      said: [
        'Line 5, server_name a.com www.a.com, has no ; at its end, so ssl_certificate on line 6 is read as a value of server_name.',
        'How to fix it: make line 5 server_name a.com www.a.com;.',
      ],
    },
    {
      L: 'ja',
      said: [
        '5 行目の server_name a.com www.a.com の末尾に ; がありません。そのため、6 行目の ssl_certificate まで server_name の値として読まれています。',
        '直し方：5 行目を server_name a.com www.a.com; にします。',
      ],
    },
  ])('explains a missing ";" that swallows a certificate, and nothing else ($L)', async ({ L, said }) => {
    await mount(L)
    await type(
      'events {}\nhttp {\nserver {\n  listen 443 ssl;\n  server_name a.com www.a.com\n  ssl_certificate a.com/a.pem;\n  ssl_certificate_key /a.key;\n}\n}\n',
    )
    expect(paragraphs()[1]).toContain('no "ssl_certificate" is defined for the "listen ... ssl" directive')
    expect(paragraphs().slice(2)).toEqual(said)
    expect([...$('cres').querySelectorAll('strong')]).toHaveLength(1)
  })

  it('shows the text of the line as it is, also with braces in it', async () => {
    await mount()
    await type('events {}\nhttp {\nserver {\nreturn 200 "{n} {d} `x`"\nroot /a;\n}\n}\n')
    expect(paragraphs().slice(2)).toEqual([
      'Line 4, return 200 "{n} {d} `x`", has no ; at its end, so root on line 5 is read as a value of return.',
      'How to fix it: make line 4 return 200 "{n} {d} `x`";.',
    ])
  })

  const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
  const LONG_NAME = 'a'.repeat(47)
  const LOG_MAIN = `log_format main '$remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent "$http_referer" "$http_user_agent" "$http_x_forwarded_for"';`
  const withInclude = (main: string, included: string) =>
    `# configuration file /n/nginx.conf:\n${main}\n# configuration file /n/a.conf:\n${included}\n`
  it.each<{ what: string; text: string; en: string[]; ja: string[]; code: string[]; codeJa?: string[] }>([
    {
      what: 'a server outside every block',
      text: 'events {}\nhttp {\n}\nserver {\n}\n',
      en: [
        'server is outside every block. It can only be in http, stream or mail.',
        'How to fix it: if it is for a web server, move it into http.',
      ],
      ja: [
        'server を、どのブロックの中でもないところに書いています。server を書けるのは、http、stream、mail の中です。',
        '直し方：Web サーバーの設定なら、http の中に移します。',
      ],
      code: ['http', 'mail', 'server', 'stream'],
    },
    {
      what: 'a listen outside every block',
      text: 'events {}\nhttp {\n}\nlisten 80;\n',
      en: [
        'listen is outside every block. It can only be in server.',
        'How to fix it: if it is for a web server, move it into server in http.',
      ],
      ja: [
        'listen を、どのブロックの中でもないところに書いています。listen を書けるのは、server の中です。',
        '直し方：Web サーバーの設定なら、http の中の server の中に移します。',
      ],
      code: ['http', 'listen', 'server'],
    },
    {
      what: 'a proxy_pass outside every block',
      text: 'events {}\nhttp {\n}\nproxy_pass http://127.0.0.1;\n',
      en: [
        'proxy_pass is outside every block. It can only be in location, if in location, limit_except or server in stream.',
        'How to fix it: if it is for a web server, move it into location in http.',
      ],
      ja: [
        'proxy_pass を、どのブロックの中でもないところに書いています。proxy_pass を書けるのは、location、location の中の if、limit_except、stream の中の server の中です。',
        '直し方：Web サーバーの設定なら、http の中の location の中に移します。',
      ],
      code: ['http', 'if', 'limit_except', 'location', 'proxy_pass', 'server', 'stream'],
    },
    {
      what: 'a location outside every block',
      text: 'events {}\nhttp {\n}\nlocation / {\n}\n',
      en: ['location is outside every block. It can only be in server or location.', 'How to fix it: move it into one of these.'],
      ja: [
        'location を、どのブロックの中でもないところに書いています。location を書けるのは、server、location の中です。',
        '直し方：このどれかの中に移します。',
      ],
      code: ['location', 'server'],
    },
    {
      what: 'a proxy_pass in a server',
      text: inHttp('server {\nproxy_pass http://127.0.0.1;\n}'),
      en: [
        'proxy_pass is in the server block that starts on line 3. It can only be in location, if in location or limit_except.',
        'How to fix it: move it into one of these.',
      ],
      ja: [
        'proxy_pass を、3 行目の server の中に書いています。proxy_pass を書けるのは、location、location の中の if、limit_except の中です。',
        '直し方：このどれかの中に移します。',
      ],
      code: ['if', 'limit_except', 'location', 'proxy_pass', 'server'],
    },
    {
      what: 'a server in a server',
      text: inHttp('server {\nserver {\n}\n}'),
      en: ['server is in the server block that starts on line 3. It can only be in http.', 'How to fix it: move it into http.'],
      ja: ['server を、3 行目の server の中に書いています。server を書けるのは、http の中です。', '直し方：http の中に移します。'],
      code: ['http', 'server'],
    },
    {
      what: 'a user in http',
      text: inHttp('user nginx;'),
      en: [
        'user is in the http block that starts on line 2. It can only be outside every block.',
        'How to fix it: move it outside every block.',
      ],
      ja: [
        'user を、2 行目の http の中に書いています。user を書けるのは、どのブロックの中でもないところです。',
        '直し方：どのブロックの中でもないところに移します。',
      ],
      code: ['http', 'user'],
    },
    {
      what: 'an error_log in an upstream',
      text: inHttp('upstream u {\nerror_log /a;\n}'),
      en: [
        'error_log is in the upstream block that starts on line 3. It can only be outside every block, or in http, server or location.',
        'How to fix it: move it to one of these places.',
      ],
      ja: [
        'error_log を、3 行目の upstream の中に書いています。error_log を書けるのは、どのブロックの中でもないところか、http、server、location の中です。',
        '直し方：このどれかに移します。',
      ],
      code: ['error_log', 'http', 'location', 'server', 'upstream'],
    },
    {
      what: 'an http in an included file',
      text: withInclude(inHttp('include a.conf;'), 'http {\n}'),
      en: [
        'http is in the http block that starts on line 2 of /n/nginx.conf. It can only be outside every block.',
        'How to fix it: move it outside every block.',
      ],
      ja: [
        'http を、/n/nginx.conf の 2 行目の http の中に書いています。http を書けるのは、どのブロックの中でもないところです。',
        '直し方：どのブロックの中でもないところに移します。',
      ],
      code: ['/n/nginx.conf', 'http'],
    },
    {
      what: 'a second gzip',
      text: inHttp('gzip on;\ngzip off;'),
      en: [
        'gzip can appear only once in the same block. It is also on line 3.',
        'How to fix it: remove the one you do not need, on line 3 or line 4.',
      ],
      ja: [
        'gzip は、同じブロックに 1 回しか書けません。3 行目にも書いてあります。',
        '直し方：3 行目と 4 行目のうち、要らないほうを消します。',
      ],
      code: ['gzip'],
    },
    {
      what: 'a second pid',
      text: 'events {}\npid /a;\npid /b;\n',
      en: ['pid can appear only once. It is also on line 2.', 'How to fix it: remove the one you do not need, on line 2 or line 3.'],
      ja: ['pid は、1 回しか書けません。2 行目にも書いてあります。', '直し方：2 行目と 3 行目のうち、要らないほうを消します。'],
      code: ['pid'],
    },
    {
      what: 'a second gzip in an included file',
      text: withInclude(inHttp('gzip on;\ninclude a.conf;'), 'gzip on;'),
      en: [
        'gzip can appear only once in the same block. It is also on line 3 of /n/nginx.conf.',
        'How to fix it: remove the one you do not need, on line 3 of /n/nginx.conf or line 1 of /n/a.conf.',
      ],
      ja: [
        'gzip は、同じブロックに 1 回しか書けません。/n/nginx.conf の 3 行目にも書いてあります。',
        '直し方：/n/nginx.conf の 3 行目と /n/a.conf の 1 行目のうち、要らないほうを消します。',
      ],
      code: ['/n/a.conf', '/n/nginx.conf', 'gzip'],
    },
    {
      what: 'a second http',
      text: 'events {}\nhttp {\n}\nhttp {\n}\n',
      en: ['http can appear only once. It is also on line 2.', 'How to fix it: merge the http blocks on lines 2 and 4 into one.'],
      ja: ['http は、1 回しか書けません。2 行目にも書いてあります。', '直し方：2 行目と 4 行目の http を 1 つにまとめます。'],
      code: ['http'],
    },
    {
      what: 'a second http in an included file',
      text: withInclude('events {}\nhttp {\n}\ninclude a.conf;', 'http {\n}'),
      en: [
        'http can appear only once. It is also on line 2 of /n/nginx.conf.',
        'How to fix it: merge the http blocks on line 2 of /n/nginx.conf and line 1 of /n/a.conf into one.',
      ],
      ja: [
        'http は、1 回しか書けません。/n/nginx.conf の 2 行目にも書いてあります。',
        '直し方：/n/nginx.conf の 2 行目と /n/a.conf の 1 行目の http を 1 つにまとめます。',
      ],
      code: ['/n/a.conf', '/n/nginx.conf', 'http'],
    },
    {
      what: 'one } missing after other blocks',
      text: 'events {}\nhttp {\nserver {\n}\n',
      en: [
        '1 } is missing. Not closed by the end of the file: http { on line 2.',
        'How to fix it: add the missing }. A block further inside that is not closed gives this error too, so also check the blocks after line 2.',
      ],
      ja: [
        '} が 1 つ足りません。最後まで閉じていないのは、2 行目の http { です。',
        '直し方：足りない } を足します。途中のブロックの閉じ忘れでも、このエラーになります。2 行目より後のブロックも確かめてください。',
      ],
      code: ['http {', '}'],
    },
    {
      what: 'a line of dots',
      text: 'events {}\nhttp {\n...\n}\n',
      en: [
        'The ... on line 3 stands for settings that were left out. nginx does not take it.',
        'How to fix it: remove the ... on line 3, or write the settings that were left out.',
      ],
      ja: [
        '3 行目の ... は、設定の一部を省いた印です。nginx の設定としては書けません。',
        '直し方：3 行目の ... を消すか、省かれている設定を書きます。',
      ],
      code: ['...'],
    },
    {
      what: 'a comment with //',
      text: 'events {}\nhttp {\ngzip on; // text\n}\n',
      en: ['Comments in nginx start with #. // does not start one.', 'How to fix it: change line 3 to gzip on; # text.'],
      ja: ['nginx のコメントは # で始めます。// はコメントになりません。', '直し方：3 行目を gzip on; # text にします。'],
      code: ['#', '//', 'gzip on; # text'],
    },
    {
      what: 'a line of dots before a directive',
      text: 'events {}\nhttp {\n...\ngzip on;\n}\n',
      en: [
        'The ... on line 3 stands for settings that were left out. nginx does not take it.',
        'How to fix it: remove the ... on line 3, or write the settings that were left out.',
      ],
      ja: [
        '3 行目の ... は、設定の一部を省いた印です。nginx の設定としては書けません。',
        '直し方：3 行目の ... を消すか、省かれている設定を書きます。',
      ],
      code: ['...'],
    },
    {
      what: 'a comment with // before a directive',
      text: 'events {}\nhttp {\ngzip on; // text\ngzip_vary on;\n}\n',
      en: ['Comments in nginx start with #. // does not start one.', 'How to fix it: change line 3 to gzip on; # text.'],
      ja: ['nginx のコメントは # で始めます。// はコメントになりません。', '直し方：3 行目を gzip on; # text にします。'],
      code: ['#', '//', 'gzip on; # text'],
    },
    {
      what: 'line numbers',
      text: 'events {}\nhttp {\n3 gzip on;\n4 gzip_vary on;\n}\n',
      en: ['There are line numbers in front of the lines.', 'How to fix it: remove the numbers in front of lines 3 to 4.'],
      ja: ['行の先頭に、行番号が混ざっています。', '直し方：3 行目から 4 行目の、先頭の数字を消します。'],
      code: [],
    },
    {
      what: 'line numbers with a colon',
      text: 'events {}\nhttp {\n3: gzip on;\n4: gzip_vary on;\n}\n',
      en: ['There are line numbers in front of the lines.', 'How to fix it: remove the numbers and the : in front of lines 3 to 4.'],
      ja: ['行の先頭に、行番号が混ざっています。', '直し方：3 行目から 4 行目の、先頭の数字と : を消します。'],
      code: [':'],
    },
    {
      what: 'a Markdown fence with no end',
      text: 'events {}\nhttp {\n```\ngzip on;\n}\n',
      en: ['``` belongs to Markdown, not to the nginx configuration.', 'How to fix it: remove line 3.'],
      ja: ['``` は Markdown の記号で、nginx の設定ではありません。', '直し方：3 行目を消します。'],
      code: ['```'],
    },
    {
      what: 'two Markdown fences',
      text: 'events {}\nhttp {\n```nginx\ngzip on;\n```\n}\n',
      en: ['``` belongs to Markdown, not to the nginx configuration.', 'How to fix it: remove lines 3 and 5.'],
      ja: ['``` は Markdown の記号で、nginx の設定ではありません。', '直し方：3 行目と 5 行目を消します。'],
      code: ['```'],
    },
    {
      what: 'a backtick before a directive',
      text: 'events {}\nhttp {\n`gzip on;`\n}\n',
      en: ['` belongs to Markdown, not to the nginx configuration.', 'How to fix it: remove the ` on line 3.'],
      ja: ['` は Markdown の記号で、nginx の設定ではありません。', '直し方：3 行目の ` を消します。'],
      code: ['`'],
    },
    {
      what: 'backticks around a block',
      text: 'events {}\nhttp {\n`server {\n}`\n}\n',
      en: ['` belongs to Markdown, not to the nginx configuration.', 'How to fix it: remove the ` on lines 3 and 4.'],
      ja: ['` は Markdown の記号で、nginx の設定ではありません。', '直し方：3 行目と 4 行目の ` を消します。'],
      code: ['`'],
    },
    {
      what: 'a prompt of the shell',
      text: 'root@web:~# cat a.conf\nevents {}\nhttp {\ngzip on;\n}\n',
      en: ['Line 1 comes from a terminal. It is not nginx configuration.', 'How to fix it: remove line 1.'],
      ja: ['1 行目は端末の表示で、nginx の設定ではありません。', '直し方：1 行目を消します。'],
      code: [],
    },
    {
      what: 'the name of a file',
      text: 'events {}\nhttp {\n/etc/nginx/conf.d/a.conf:\nserver {\n}\n}\n',
      en: ['Line 3 is a file name. It is not nginx configuration.', 'How to fix it: remove line 3.'],
      ja: ['3 行目はファイル名で、nginx の設定ではありません。', '直し方：3 行目を消します。'],
      code: [],
    },
    {
      what: 'a line of a log',
      text: '2024/10/05 12:00:00 [error] 1#1: x\nevents {}\nhttp {\ngzip on;\n}\n',
      en: ['Line 1 comes from a log. It is not nginx configuration.', 'How to fix it: remove line 1.'],
      ja: ['1 行目はログで、nginx の設定ではありません。', '直し方：1 行目を消します。'],
      code: [],
    },
    {
      what: 'a mark of a list',
      text: 'events {}\nhttp {\n- gzip on;\n}\n',
      en: ['There is a - in front of the line that is not part of the configuration.', 'How to fix it: change line 3 to gzip on;.'],
      ja: ['行の先頭に、設定ではない - があります。', '直し方：3 行目を gzip on; にします。'],
      code: ['-', 'gzip on;'],
    },
    {
      what: 'the old line of a diff',
      text: 'events {}\nhttp {\n- gzip on;\n+ gzip off;\n}\n',
      en: ['There is a - in front of the line that is not part of the configuration.', 'How to fix it: remove line 3.'],
      ja: ['行の先頭に、設定ではない - があります。', '直し方：3 行目を消します。'],
      code: ['-'],
    },
    {
      what: 'the tag of PHP before a configuration',
      text: '<?php\nevents {}\nhttp {\ngzip on;\n}\n',
      en: ['This is PHP code, not nginx configuration.', 'How to fix it: remove line 1.'],
      ja: ['これは PHP のコードで、nginx の設定ではありません。', '直し方：1 行目を消します。'],
      code: [],
    },
    {
      what: 'a character that only looks like a space',
      text: 'events {}\nhttp {\n\u00a0gzip on;\n}\n',
      en: [
        'On line 3, there is an invisible character that is not a normal space. It often comes with text copied from a web page.',
        'How to fix it: delete the spaces on that line and type them again.',
      ],
      ja: [
        '3 行目に、普通の空白ではない、見えない文字が入っています。Web ページなどからコピーすると入ることがあります。',
        '直し方：その行の空白を消して、打ち直します。',
      ],
      code: [],
    },
    {
      what: 'invisible characters of no width on seven lines',
      text: `events {}\nhttp {\n${'\u200bgzip_vary on;\n'.repeat(7)}}\n`.replace(/gzip_vary on;\n(?=[^}])/g, '# x\n'),
      en: [
        'On line 3, line 4, line 5, line 6, line 7, and 2 more, there is an invisible character that is not a normal space. It often comes with text copied from a web page.',
        'How to fix it: delete those lines and type them again.',
      ],
      ja: [
        '3 行目、4 行目、5 行目、6 行目、7 行目、ほか 2 件に、普通の空白ではない、見えない文字が入っています。Web ページなどからコピーすると入ることがあります。',
        '直し方：それらの行を消して、打ち直します。',
      ],
      code: [],
    },
    {
      what: 'quotes that are not straight',
      text: 'events {}\nhttp {\nadd_header A \u201cb c\u201d;\n}\n',
      en: ['On line 3, the quotes are \u201c \u201d. nginx takes only " or \'.', 'How to fix it: change line 3 to add_header A "b c";.'],
      ja: [
        '3 行目の引用符が、\u201c \u201d になっています。nginx の引用符は " か \' です。',
        '直し方：3 行目を add_header A "b c"; にします。',
      ],
      code: ['\u201c', '\u201d', '"', "'", 'add_header A "b c";'],
    },
    {
      what: 'a full-width ;',
      text: 'events {}\nhttp {\ngzip on\uff1b\n}\n',
      en: ['The \uff1b on line 3 is a full-width character. nginx takes only the normal one.', 'How to fix it: change line 3 to gzip on;.'],
      ja: ['3 行目の \uff1b は全角です。nginx には半角で書きます。', '直し方：3 行目を gzip on; にします。'],
      code: ['\uff1b', 'gzip on;'],
    },
    {
      what: 'full-width braces',
      text: 'events {}\nhttp \uff5b\ngzip on;\n\uff5d\n',
      en: [
        'The \uff5b \uff5d on line 2 and line 4 are full-width characters. nginx takes only the normal ones.',
        'How to fix it: write those lines again with { }.',
      ],
      ja: ['2 行目、4 行目の \uff5b \uff5d は全角です。nginx には半角で書きます。', '直し方：それらの行を、半角の { } で書き直します。'],
      code: ['\uff5b', '\uff5d', '{', '}'],
    },
    {
      what: 'a quote that is not closed',
      text: 'events {}\nhttp {\nadd_header A "b;\nadd_header B "c d";\n}\n',
      en: ['The " on line 3 is not closed.', 'How to fix it: change line 3 to add_header A "b";.'],
      ja: ['3 行目の " が閉じていません。', '直し方：3 行目を add_header A "b"; にします。'],
      code: ['"', 'add_header A "b";'],
    },
    {
      what: 'a line that nano cut off',
      text: 'events {}\nhttp {\nssl_ciphers "ECDHE-ECDSA-AES128-GCM-SHA256:CHACHA2$\ngzip on;\n}\n',
      en: [
        'Line 3 is cut off. The $ at its end is how the editor nano shows that the line goes on outside the screen.',
        'How to fix it: copy line 3 again from the file.',
      ],
      ja: [
        '3 行目は途中で切れています。行末の $ は、エディタの nano で、続きが画面の外にある印です。',
        '直し方：ファイルから 3 行目を写し直します。',
      ],
      code: ['$'],
    },
    {
      what: 'a ; after }',
      text: 'events {};\nhttp {}\n',
      en: ['Line 1 has one ; too many.', 'How to fix it: remove the ; on line 1.'],
      ja: ['1 行目の ; が 1 つ多いです。', '直し方：1 行目の ; を消します。'],
      code: [';'],
    },
    {
      what: 'a place in a template',
      text: 'events {}\nhttp {\nserver {\nserver_name {{ host }};\n}\n}\n',
      en: [
        '{{ host }} is a place in a template that a value goes into. It has not been filled in.',
        'How to fix it: put the actual value in place of {{ host }}.',
      ],
      ja: ['{{ host }} は、ひな形で値が入る場所です。まだ値に置き換わっていません。', '直し方：{{ host }} を実際の値に書き換えます。'],
      code: ['{{ host }}'],
    },
    {
      what: 'an instruction of a template',
      text: 'events {}\nhttp {\n{% if a %}\ngzip on;\n{% endif %}\n}\n',
      en: [
        '{% if a %} is an instruction of a template. nginx does not take it.',
        'How to fix it: use the file that is made from the template.',
      ],
      ja: ['{% if a %} は、ひな形の命令です。nginx の設定としては書けません。', '直し方：ひな形から作った後のファイルを使います。'],
      code: ['{% if a %}'],
    },
    {
      what: 'a regular expression with braces',
      text: 'events {}\nhttp {\nserver {\nlocation ~ ^/[0-9]{4}$ { }\n}\n}\n',
      en: ['A regular expression with { or } in it goes in quotes.', 'How to fix it: change line 4 to location ~ "^/[0-9]{4}$" { }.'],
      ja: ['正規表現に { か } があるときは、引用符で囲みます。', '直し方：4 行目を location ~ "^/[0-9]{4}$" { } にします。'],
      code: ['{', '}', 'location ~ "^/[0-9]{4}$" { }'],
    },
    {
      what: 'text right after a closing quote',
      text: 'events {}\nhttp {\ngzip_disable ""msie6"";\n}\n',
      en: [
        'msie6"" comes right after a closing quote. A space or ; must come there.',
        'How to fix it: change line 3 to gzip_disable "msie6";.',
      ],
      ja: ['閉じる引用符のすぐ後ろに、msie6"" があります。空白か ; が要ります。', '直し方：3 行目を gzip_disable "msie6"; にします。'],
      code: ['msie6""', ';', 'gzip_disable "msie6";'],
    },
    {
      what: 'no space between if and (',
      text: 'events {}\nhttp {\nserver {\nif($uri = /a) { return 404; }\n}\n}\n',
      en: ['A space must come between if and (.', 'How to fix it: change line 4 to if ($uri = /a) { return 404; }.'],
      ja: ['if と ( の間に、空白が要ります。', '直し方：4 行目を if ($uri = /a) { return 404; } にします。'],
      code: ['if', '(', 'if ($uri = /a) { return 404; }'],
    },
    {
      what: 'two hosts in one if',
      text: 'events {}\nhttp {\nserver {\nif ($host = a.com || $host = b.com) { return 404; }\n}\n}\n',
      en: ['An if takes one condition only.', 'How to fix it: change line 4 to if ($host ~ ^(a\\.com|b\\.com)$) { return 404; }.'],
      ja: ['1 つの if に書ける条件は、1 つだけです。', '直し方：4 行目を if ($host ~ ^(a\\.com|b\\.com)$) { return 404; } にします。'],
      code: ['if', 'if ($host ~ ^(a\\.com|b\\.com)$) { return 404; }'],
    },
    {
      what: 'two conditions in one if',
      text: 'events {}\nhttp {\nserver {\nif ($uri = /a && $host = b) { return 404; }\n}\n}\n',
      en: ['An if takes one condition only.', 'How to fix it: make a variable from the conditions with map, and test that variable in if.'],
      ja: ['1 つの if に書ける条件は、1 つだけです。', '直し方：条件ごとに map で変数を作り、その変数を if で調べます。'],
      code: ['if', 'map'],
    },
    {
      what: '! before a variable',
      text: 'events {}\nhttp {\nserver {\nif (!$uri) { return 404; }\n}\n}\n',
      en: [
        '! cannot come before a variable.',
        'How to fix it: change line 4 to if ($uri = "") { return 404; }. To include the value 0 too, use if ($uri ~ ^0?$).',
      ],
      ja: [
        '! は、変数の前には付けられません。',
        '直し方：4 行目を if ($uri = "") { return 404; } にします。値が 0 のときも含めるなら、if ($uri ~ ^0?$) にします。',
      ],
      code: ['!', 'if ($uri = "") { return 404; }', '0', 'if ($uri ~ ^0?$)'],
    },
    {
      what: 'no space around =',
      text: 'events {}\nhttp {\nserver {\nif ($uri=/a) { return 404; }\n}\n}\n',
      en: ['A space must come before and after =.', 'How to fix it: change line 4 of nginx.conf to if ($uri = /a) { return 404; }.'],
      ja: ['= の前後に、空白が要ります。', '直し方：nginx.conf の 4 行目を if ($uri = /a) { return 404; } にします。'],
      code: ['=', 'nginx.conf', 'if ($uri = /a) { return 404; }'],
    },
    {
      what: 'else after an if that returns',
      text: 'events {}\nhttp {\nserver {\nif ($uri = /a) { return 404; } else { return 403; }\n}\n}\n',
      en: ['nginx has no else.', 'How to fix it: the if before ends the request, so take else away and write what is in it after the if.'],
      ja: ['nginx に else はありません。', '直し方：前の if で処理が終わるので、else を外して中身だけを if の後ろに書きます。'],
      code: ['else', 'if'],
    },
    {
      what: 'else if',
      text: 'events {}\nhttp {\nserver {\nif ($uri = /a) { return 404; } else if ($uri = /b) { return 403; }\n}\n}\n',
      en: ['nginx has no else if.', 'How to fix it: write another if with the opposite of the condition before.'],
      ja: ['nginx に else if はありません。', '直し方：前の if と逆の条件の if を、別に書きます。'],
      code: ['else if', 'if'],
    },
    {
      what: 'two } too many',
      text: 'events {}\nhttp {\n}\n}\n}\n',
      en: [
        'The } on line 4 has no {. The http { on line 2 is closed by the } on line 3.',
        'How to fix it: there are 2 } too many, so remove 2 of them.',
      ],
      ja: [
        '4 行目の } には、対になる { がありません。2 行目の http { は、3 行目の } で閉じています。',
        '直し方：} が 2 つ多いので、2 つ消します。',
      ],
      code: ['http {', '{', '}'],
    },
    {
      what: 'a } too many with a block after it',
      text: 'events {\n}\n}\nhttp {\n}\n',
      en: [
        'The } on line 3 has no {. The events { on line 1 is closed by the } on line 2.',
        'How to fix it: look for a } too many before line 2. If there is none, remove the } on line 3.',
      ],
      ja: [
        '3 行目の } には、対になる { がありません。1 行目の events { は、2 行目の } で閉じています。',
        '直し方：2 行目より前に、余分な } がないかを見ます。なければ、3 行目の } を消します。',
      ],
      code: ['events {', '{', '}'],
    },
    {
      what: 'one } missing with no block after it',
      text: 'events {}\nhttp {\ngzip on;\n',
      en: ['1 } is missing. Not closed by the end of the file: http { on line 2.', 'How to fix it: add the missing }.'],
      ja: ['} が 1 つ足りません。最後まで閉じていないのは、2 行目の http { です。', '直し方：足りない } を足します。'],
      code: ['http {', '}'],
    },
    {
      what: 'two } missing',
      text: 'events {}\nhttp {\nserver {\nlisten 80;\n',
      en: [
        '2 } are missing. Not closed by the end of the file: http { on line 2 and server { on line 3.',
        'How to fix it: add the missing }.',
      ],
      ja: ['} が 2 つ足りません。最後まで閉じていないのは、2 行目の http {、3 行目の server { です。', '直し方：足りない } を足します。'],
      code: ['http {', 'server {', '}'],
    },
    {
      what: 'three } missing',
      text: 'events {}\nhttp {\nserver {\nlocation / {\n}\nlocation ~ "a{2}" {\n',
      en: [
        '3 } are missing. Not closed by the end of the file: http { on line 2, server { on line 3 and location ~ "a{2}" { on line 6.',
        'How to fix it: add the missing }. A block further inside that is not closed gives this error too, so also check the blocks after line 2.',
      ],
      ja: [
        '} が 3 つ足りません。最後まで閉じていないのは、2 行目の http {、3 行目の server {、6 行目の location ~ "a{2}" { です。',
        '直し方：足りない } を足します。途中のブロックの閉じ忘れでも、このエラーになります。2 行目より後のブロックも確かめてください。',
      ],
      code: ['http {', 'location ~ "a{2}" {', 'server {', '}'],
    },
    {
      what: 'a server not closed before a server',
      text: 'events {}\nhttp {\nserver {\nlisten 80;\nserver {\nlisten 81;\n}\n}\n',
      en: [
        'server { on line 3 does not seem to be closed, so server on line 5 is read as being inside it.',
        'How to fix it: add a } before server on line 5.',
      ],
      ja: [
        '3 行目の server { が閉じていないようです。そのため、5 行目の server が、その中に書かれたことになっています。',
        '直し方：5 行目の server の前に } を足します。',
      ],
      code: ['server', 'server {', '}'],
    },
    {
      what: 'a location and a server not closed before a server',
      text: 'events {}\nhttp {\nserver {\nlocation / {\nserver {\nlisten 81;\n}\n}\n',
      en: [
        'server { on line 3 and location / { on line 4 do not seem to be closed, so server on line 5 is read as being inside them.',
        'How to fix it: add 2 } before server on line 5.',
      ],
      ja: [
        '3 行目の server {、4 行目の location / { が閉じていないようです。そのため、5 行目の server が、その中に書かれたことになっています。',
        '直し方：5 行目の server の前に } を 2 つ足します。',
      ],
      code: ['location / {', 'server', 'server {', '}'],
    },
    {
      what: 'a location closed by the } of its server',
      text: 'events {}\nhttp {\nserver {\nlocation / {\n}\nserver {\nlisten 81;\n}\n}\n',
      en: [
        'server { on line 3 does not seem to be closed, so server on line 6 is read as being inside it.',
        'How to fix it: add a } before server on line 6. A block further inside that is not closed gives this error too, so also check the blocks after line 3.',
      ],
      ja: [
        '3 行目の server { が閉じていないようです。そのため、6 行目の server が、その中に書かれたことになっています。',
        '直し方：6 行目の server の前に } を足します。途中のブロックの閉じ忘れでも、このエラーになります。3 行目より後のブロックも確かめてください。',
      ],
      code: ['server', 'server {', '}'],
    },
    {
      what: 'two values for root',
      text: inHttp('root /a /b;'),
      en: ['root takes 1 value, but there are 2.', 'How to fix it: keep only 1 value. If a value contains spaces, put " around it.'],
      ja: ['root に書ける値は 1 つですが、2 つあります。', '直し方：値を 1 つにします。空白を含む値なら、" で囲みます。'],
      code: ['"', 'root'],
    },
    {
      what: 'ten values for root',
      text: inHttp('root 1 2 3 4 5 6 7 8 9 10;'),
      en: ['root takes 1 value, but there are 10.', 'How to fix it: keep only 1 value. If a value contains spaces, put " around it.'],
      ja: ['root に書ける値は 1 つですが、10 個あります。', '直し方：値を 1 つにします。空白を含む値なら、" で囲みます。'],
      code: ['"', 'root'],
    },
    {
      what: 'two values for a flag',
      text: inHttp('gzip on off;'),
      en: ['gzip takes 1 value, but there are 2.', 'How to fix it: keep only 1 value.'],
      ja: ['gzip に書ける値は 1 つですが、2 つあります。', '直し方：値を 1 つにします。'],
      code: ['gzip'],
    },
    {
      what: 'three values for expires',
      text: inHttp('expires 1 2 3;'),
      en: [
        'expires takes at most 2 values, but there are 3.',
        'How to fix it: keep at most 2 values. If a value contains spaces, put " around it.',
      ],
      ja: ['expires に書ける値は 2 つまでですが、3 つあります。', '直し方：値を 2 つまでに減らします。空白を含む値なら、" で囲みます。'],
      code: ['"', 'expires'],
    },
    {
      what: 'a value for ip_hash',
      text: inHttp('upstream u {\nserver 127.0.0.1;\nip_hash 1;\n}'),
      en: ['ip_hash takes no value, but there is 1.', 'How to fix it: remove the value.'],
      ja: ['ip_hash に値は書けませんが、1 つあります。', '直し方：値を消します。'],
      code: ['ip_hash'],
    },
    {
      what: 'no value for root',
      text: inHttp('root;'),
      en: ['root needs 1 value, but there is none.', 'How to fix it: add the missing value.'],
      ja: ['root には値が 1 つ要りますが、1 つもありません。', '直し方：足りない値を足します。'],
      code: ['root'],
    },
    {
      what: 'one value for proxy_set_header',
      text: inHttp('proxy_set_header A;'),
      en: ['proxy_set_header needs 2 values, but there is only 1.', 'How to fix it: add the missing value.'],
      ja: ['proxy_set_header には値が 2 つ要りますが、1 つしかありません。', '直し方：足りない値を足します。'],
      code: ['proxy_set_header'],
    },
    {
      what: 'no value for index',
      text: inHttp('index;'),
      en: ['index needs at least 1 value, but there is none.', 'How to fix it: add the missing value.'],
      ja: ['index には値が 1 つ以上要りますが、1 つもありません。', '直し方：足りない値を足します。'],
      code: ['index'],
    },
    {
      what: 'one value for error_page',
      text: inHttp('error_page 404;'),
      en: ['error_page needs at least 2 values, but there is only 1.', 'How to fix it: add the missing value.'],
      ja: ['error_page には値が 2 つ以上要りますが、1 つしかありません。', '直し方：足りない値を足します。'],
      code: ['error_page'],
    },
    {
      what: 'a path in proxy_pass in a regex location',
      text: inHttp('server { location ~ a {\nproxy_pass http://127.0.0.1:81/v1/one.xml;\n} }'),
      en: [
        'The URL of proxy_pass has the path /v1/one.xml. The URL cannot have a path in a location given by a regular expression.',
        'How to fix it: change proxy_pass on line 4 to proxy_pass http://127.0.0.1:81;. The original path is then sent as it is. To always send requests to /v1/one.xml, also add rewrite ^ /v1/one.xml break; before it.',
      ],
      ja: [
        'proxy_pass の URL に、パス /v1/one.xml が付いています。正規表現の location の中では、URL にパスを付けられません。',
        '直し方：4 行目の proxy_pass を proxy_pass http://127.0.0.1:81; にします。元のパスがそのまま送られます。いつも /v1/one.xml に送るなら、その前に rewrite ^ /v1/one.xml break; も足します。',
      ],
      code: ['/v1/one.xml', 'location', 'proxy_pass', 'proxy_pass http://127.0.0.1:81;', 'rewrite ^ /v1/one.xml break;'],
    },
    {
      what: 'a path in proxy_pass in a named location',
      text: inHttp('server { location @x {\nproxy_pass http://127.0.0.1:81/v1/;\n} }'),
      en: [
        'The URL of proxy_pass has the path /v1/. The URL cannot have a path in a named location.',
        'How to fix it: change proxy_pass on line 4 to proxy_pass http://127.0.0.1:81;. The original path is then sent as it is. To send a different path, also add a rewrite before it. For example, to change /api/ to /v1/, add rewrite ^/api/(.*)$ /v1/$1 break;.',
      ],
      ja: [
        'proxy_pass の URL に、パス /v1/ が付いています。名前付きの location の中では、URL にパスを付けられません。',
        '直し方：4 行目の proxy_pass を proxy_pass http://127.0.0.1:81; にします。元のパスがそのまま送られます。パスを変えて送るなら、その前に rewrite も足します。たとえば /api/ を /v1/ に変えるなら、rewrite ^/api/(.*)$ /v1/$1 break; です。',
      ],
      code: ['/api/', '/v1/', 'location', 'proxy_pass', 'proxy_pass http://127.0.0.1:81;', 'rewrite', 'rewrite ^/api/(.*)$ /v1/$1 break;'],
    },
    {
      what: 'only "/" in proxy_pass in an if',
      text: inHttp('server { location /b { if ($uri) {\nproxy_pass http://127.0.0.1:81/;\n} } }'),
      en: [
        'The URL of proxy_pass has the path /. The URL cannot have a path in an if block.',
        'How to fix it: change proxy_pass on line 4 to proxy_pass http://127.0.0.1:81;. The original path is then sent as it is. To send a different path, also add a rewrite before it. For example, to remove /api from the start, add rewrite ^/api/(.*)$ /$1 break;.',
      ],
      ja: [
        'proxy_pass の URL に、パス / が付いています。if の中では、URL にパスを付けられません。',
        '直し方：4 行目の proxy_pass を proxy_pass http://127.0.0.1:81; にします。元のパスがそのまま送られます。パスを変えて送るなら、その前に rewrite も足します。たとえば先頭の /api を消すなら、rewrite ^/api/(.*)$ /$1 break; です。',
      ],
      code: ['/', '/api', 'if', 'proxy_pass', 'proxy_pass http://127.0.0.1:81;', 'rewrite', 'rewrite ^/api/(.*)$ /$1 break;'],
    },
    {
      what: 'a path in proxy_pass in an if of the same location',
      text: inHttp('server { location /blog { if ($uri) {\nproxy_pass http://127.0.0.1:81/blog;\n} } }'),
      en: [
        'The URL of proxy_pass has the path /blog. The URL cannot have a path in an if block.',
        'How to fix it: change proxy_pass on line 4 to proxy_pass http://127.0.0.1:81;. The original path is then sent as it is.',
      ],
      ja: [
        'proxy_pass の URL に、パス /blog が付いています。if の中では、URL にパスを付けられません。',
        '直し方：4 行目の proxy_pass を proxy_pass http://127.0.0.1:81; にします。元のパスがそのまま送られます。',
      ],
      code: ['/blog', 'if', 'proxy_pass', 'proxy_pass http://127.0.0.1:81;'],
    },
    {
      what: 'a path in proxy_pass in a limit_except',
      text: inHttp('server { location / { limit_except GET {\nproxy_pass http://127.0.0.1:81/blog;\n} } }'),
      en: [
        'The URL of proxy_pass has the path /blog. The URL cannot have a path in a limit_except block.',
        'How to fix it: change proxy_pass on line 4 to proxy_pass http://127.0.0.1:81;. The original path is then sent as it is.',
      ],
      ja: [
        'proxy_pass の URL に、パス /blog が付いています。limit_except の中では、URL にパスを付けられません。',
        '直し方：4 行目の proxy_pass を proxy_pass http://127.0.0.1:81; にします。元のパスがそのまま送られます。',
      ],
      code: ['/blog', 'limit_except', 'proxy_pass', 'proxy_pass http://127.0.0.1:81;'],
    },
    {
      what: 'a path in proxy_pass after a rewrite',
      text: inHttp('server { location ~ a { rewrite ^ /b break;\nproxy_pass http://127.0.0.1:81/blog;\n} }'),
      en: [
        'The URL of proxy_pass has the path /blog. The URL cannot have a path in a location given by a regular expression.',
        'How to fix it: change proxy_pass on line 4 to proxy_pass http://127.0.0.1:81;.',
      ],
      ja: [
        'proxy_pass の URL に、パス /blog が付いています。正規表現の location の中では、URL にパスを付けられません。',
        '直し方：4 行目の proxy_pass を proxy_pass http://127.0.0.1:81; にします。',
      ],
      code: ['/blog', 'location', 'proxy_pass', 'proxy_pass http://127.0.0.1:81;'],
    },
    {
      what: 'an environment variable',
      text: inHttp('server {\nlocation / {\nproxy_pass http://${UPSTREAM};\n}\n}'),
      en: [
        'On line 5, proxy_pass uses ${UPSTREAM}, which is not a variable in nginx. If it is an environment variable, nginx does not read environment variables written in its configuration.',
        'How to fix it: write the value itself. With the official Docker image, you can instead put a file of conf.d in /etc/nginx/templates/ under a name such as default.conf.template: environment variables in it are replaced with their values at start.',
      ],
      ja: [
        '5 行目の proxy_pass で使っている ${UPSTREAM} という変数は、nginx にありません。環境変数だとすると、nginx は設定に書いた環境変数を読みません。',
        '直し方：値を直接書きます。Docker の公式イメージなら、conf.d に置く設定を /etc/nginx/templates/ に default.conf.template のような名前で置くと、起動するときに環境変数の値に置き換わります。',
      ],
      code: ['conf.d', '/etc/nginx/templates/', 'default.conf.template', '${UPSTREAM}', 'proxy_pass'],
    },
    {
      what: 'an environment variable in an included file',
      text: withInclude(inHttp('include a.conf;'), 'server {\nroot $APP_ROOT;\n}'),
      en: [
        'On line 2 of /n/a.conf, root uses $APP_ROOT, which is not a variable in nginx. If it is an environment variable, nginx does not read environment variables written in its configuration.',
        'How to fix it: write the value itself. With the official Docker image, you can instead put a file of conf.d in /etc/nginx/templates/ under a name such as default.conf.template: environment variables in it are replaced with their values at start.',
      ],
      ja: [
        '/n/a.conf の 2 行目の root で使っている $APP_ROOT という変数は、nginx にありません。環境変数だとすると、nginx は設定に書いた環境変数を読みません。',
        '直し方：値を直接書きます。Docker の公式イメージなら、conf.d に置く設定を /etc/nginx/templates/ に default.conf.template のような名前で置くと、起動するときに環境変数の値に置き換わります。',
      ],
      code: ['conf.d', '/etc/nginx/templates/', 'default.conf.template', '$APP_ROOT', '/n/a.conf', 'root'],
    },
    {
      what: 'a variable with a "-"',
      text: inHttp('log_format a $remote-addr;'),
      en: [
        'On line 3, log_format uses $remote-addr, which is not a variable in nginx. The name of a variable cannot contain -.',
        'How to fix it: if you meant $remote_addr, write that instead.',
      ],
      ja: [
        '3 行目の log_format で使っている $remote-addr という変数は、nginx にありません。変数の名前に - は使えません。',
        '直し方：$remote_addr の間違いなら、そう書き直します。',
      ],
      code: ['$remote-addr', '$remote_addr', '-', 'log_format'],
    },
    {
      what: 'a variable like another',
      text: inHttp('log_format a $user_agent;'),
      en: [
        'On line 3, log_format uses $user_agent, which is not a variable in nginx.',
        'How to fix it: if you meant $http_user_agent, write that instead.',
      ],
      ja: [
        '3 行目の log_format で使っている $user_agent という変数は、nginx にありません。',
        '直し方：$http_user_agent の間違いなら、そう書き直します。',
      ],
      code: ['$user_agent', '$http_user_agent', 'log_format'],
    },
    {
      what: 'a missing map for $connection_upgrade',
      text: inHttp('proxy_set_header Connection $connection_upgrade;'),
      en: [
        'On line 3, proxy_set_header uses $connection_upgrade, which is not a variable in nginx.',
        "How to fix it: add this map inside http: map $http_upgrade $connection_upgrade { default upgrade; '' close; }",
      ],
      ja: [
        '3 行目の proxy_set_header で使っている $connection_upgrade という変数は、nginx にありません。',
        "直し方：http の中に、次の map を足します。map $http_upgrade $connection_upgrade { default upgrade; '' close; }",
      ],
      code: [
        '$connection_upgrade',
        'proxy_set_header',
        'http',
        'map',
        "map $http_upgrade $connection_upgrade { default upgrade; '' close; }",
      ],
    },
    {
      what: 'a variable defined nowhere',
      text: inHttp('server {\nreturn 200 ${bad_bot};\n}'),
      en: [
        'On line 4, return uses ${bad_bot}, which is not a variable in nginx. No line in this configuration defines $bad_bot either.',
        'How to fix it: if the name is misspelled, correct it. Otherwise, add a line that defines $bad_bot, for example with set or map.',
      ],
      ja: [
        '4 行目の return で使っている ${bad_bot} という変数は、nginx にありません。この設定の中にも、$bad_bot を決めている行がありません。',
        '直し方：名前の打ち間違いなら直します。そうでなければ、set や map などで $bad_bot を決める行を足します。',
      ],
      code: ['${bad_bot}', '$bad_bot', 'return', 'set', 'map'],
    },
    {
      what: 'a certificate with a variable defined nowhere',
      text: inHttp('server {\nlisten 443 ssl;\nssl_certificate $cert_path;\nssl_certificate_key /a/b.key;\n}'),
      en: [
        'On line 5, ssl_certificate uses $cert_path, which is not a variable in nginx. No line in this configuration defines $cert_path either.',
        'How to fix it: if the name is misspelled, correct it. Otherwise, add a line that defines $cert_path, for example with set or map.',
      ],
      ja: [
        '5 行目の ssl_certificate で使っている $cert_path という変数は、nginx にありません。この設定の中にも、$cert_path を決めている行がありません。',
        '直し方：名前の打ち間違いなら直します。そうでなければ、set や map などで $cert_path を決める行を足します。',
      ],
      code: ['$cert_path', 'ssl_certificate', 'set', 'map'],
    },
    {
      what: '$0 in a rewrite',
      text: inHttp('server {\nrewrite ^/a /b/$0 last;\n}'),
      en: [
        'On line 4, rewrite uses $0, which is not a variable in nginx. What you can use is $1 to $9, which stand for the parts of the regular expression inside ( ).',
        'How to fix it: to use the whole match, put ( ) around the whole regular expression and write $1. Line 4 then becomes rewrite ^(/a) /b/$1 last;.',
      ],
      ja: [
        '4 行目の rewrite で使っている $0 という変数は、nginx にありません。使えるのは、正規表現の ( ) で囲んだ部分を表す $1 から $9 です。',
        '直し方：全体を使うには、正規表現の全体を ( ) で囲み、$1 と書きます。4 行目を rewrite ^(/a) /b/$1 last; にします。',
      ],
      code: ['rewrite', '$0', '$1', '$9', '( )', 'rewrite ^(/a) /b/$1 last;'],
    },
    {
      what: '$0 in a rewrite with groups',
      text: withInclude(inHttp('include a.conf;'), 'server {\nrewrite ^/(a)$ /b/$0 last;\n}'),
      en: [
        'On line 2 of /n/a.conf, rewrite uses $0, which is not a variable in nginx. What you can use is $1 to $9, which stand for the parts of the regular expression inside ( ).',
        'How to fix it: to use the whole match, put ( ) around the whole regular expression and write $1.',
      ],
      ja: [
        '/n/a.conf の 2 行目の rewrite で使っている $0 という変数は、nginx にありません。使えるのは、正規表現の ( ) で囲んだ部分を表す $1 から $9 です。',
        '直し方：全体を使うには、正規表現の全体を ( ) で囲み、$1 と書きます。',
      ],
      code: ['/n/a.conf', 'rewrite', '$0', '$1', '$9', '( )'],
    },
    {
      what: '$0 outside a rewrite',
      text: inHttp('server {\nreturn 200 $0;\n}'),
      en: [
        'On line 4, return uses $0, which is not a variable in nginx. What you can use is $1 to $9, which stand for the parts of the regular expression inside ( ).',
      ],
      ja: [
        '4 行目の return で使っている $0 という変数は、nginx にありません。使えるのは、正規表現の ( ) で囲んだ部分を表す $1 から $9 です。',
      ],
      code: ['return', '$0', '$1', '$9', '( )'],
    },
    {
      what: '$2 directly in an if',
      text: inHttp('server {\nif ($2) {\nreturn 403;\n}\n}'),
      en: [
        'On line 4, $2 cannot be written directly in if.',
        'How to fix it: put it in a variable first, as in set $x $2;, and then write if ($x).',
      ],
      ja: ['4 行目の if の中に $2 を直接は書けません。', '直し方：set $x $2; のように変数に入れてから、if ($x) と書きます。'],
      code: ['$2', 'if', 'set $x $2;', 'if ($x)'],
    },
    {
      what: '$1 in braces directly in an if',
      text: inHttp('server {\nif (${1}) {\nreturn 403;\n}\n}'),
      en: [
        'On line 4, ${1} cannot be written directly in if.',
        'How to fix it: put it in a variable first, as in set $x $1;, and then write if ($x).',
      ],
      ja: ['4 行目の if の中に ${1} を直接は書けません。', '直し方：set $x $1; のように変数に入れてから、if ($x) と書きます。'],
      code: ['${1}', 'if', 'set $x $1;', 'if ($x)'],
    },
    {
      what: '$1 in braces',
      text: inHttp('server {\nrewrite ^/(a) /b/${1} last;\n}'),
      en: ['On line 4, ${1} in rewrite does not work with braces.', 'How to fix it: write $1 instead.'],
      ja: ['4 行目の rewrite の ${1} は、波かっこを付けると使えません。', '直し方：$1 と書きます。'],
      code: ['${1}', 'rewrite', '$1'],
    },
    {
      what: '$1 in braces in an included file',
      text: withInclude(inHttp('include a.conf;'), 'server {\nreturn 200 ${1};\n}'),
      en: ['On line 2 of /n/a.conf, ${1} in return does not work with braces.', 'How to fix it: write $1 instead.'],
      ja: ['/n/a.conf の 2 行目の return の ${1} は、波かっこを付けると使えません。', '直し方：$1 と書きます。'],
      code: ['/n/a.conf', '${1}', 'return', '$1'],
    },
    {
      what: '$1 and text in log_format',
      text: inHttp('log_format m "$1x";'),
      en: [
        'On line 3, $1x cannot be written in log_format.',
        'How to fix it: where the regular expression is, put it in a variable, as in set $x $1;, and write $x in log_format.',
      ],
      ja: [
        '3 行目の log_format の中に $1x は書けません。',
        '直し方：正規表現を書いた場所で set $x $1; のように変数に入れ、log_format には $x と書きます。',
      ],
      code: ['$1x', 'log_format', 'set $x $1;', '$x'],
    },
    {
      what: 'two default servers',
      text: inHttp('server { listen 80 default_server; }\nserver { listen *:80 default_server; }'),
      en: [
        'Only one server can have default_server for 0.0.0.0:80. It is also on line 3.',
        'How to fix it: remove default_server from one of them.',
      ],
      ja: [
        '0.0.0.0:80 の default_server は、1 つの server にしか書けません。3 行目にも書いてあります。',
        '直し方：どちらか片方の default_server を消します。',
      ],
      code: ['0.0.0.0:80', 'default_server', 'server'],
    },
    {
      what: 'two default servers, the later in an included file',
      text: withInclude(inHttp('server { listen 80 default_server; }\ninclude a.conf;'), 'server { listen 80 default; }'),
      en: [
        'Only one server can have default for 0.0.0.0:80. It is also on line 3 of /n/nginx.conf.',
        'How to fix it: remove default from one of them.',
      ],
      ja: [
        '0.0.0.0:80 の default は、1 つの server にしか書けません。/n/nginx.conf の 3 行目にも書いてあります。',
        '直し方：どちらか片方の default を消します。',
      ],
      code: ['/n/nginx.conf', '0.0.0.0:80', 'default', 'server'],
    },
    {
      what: 'the same listen twice',
      text: inHttp('server {\nlisten 80;\nlisten *:80;\n}'),
      en: ['This server already listens on 0.0.0.0:80 on line 4.', 'How to fix it: remove one of the two.'],
      ja: ['この server には、同じ 0.0.0.0:80 で待ち受ける listen が 4 行目にもあります。', '直し方：どちらか片方を消します。'],
      code: ['0.0.0.0:80', 'server'],
      codeJa: ['0.0.0.0:80', 'listen', 'server'],
    },
    {
      what: 'the same listen twice, one with an option',
      text: inHttp('server {\nlisten 80;\nlisten *:80 bind;\n}'),
      en: [
        'This server already listens on 0.0.0.0:80 on line 4.',
        'How to fix it: remove one of the two. If you need the options of both, put them on one line.',
      ],
      ja: [
        'この server には、同じ 0.0.0.0:80 で待ち受ける listen が 4 行目にもあります。',
        '直し方：どちらか片方を消します。両方のオプションが要るなら、1 行にまとめます。',
      ],
      code: ['0.0.0.0:80', 'server'],
      codeJa: ['0.0.0.0:80', 'listen', 'server'],
    },
    {
      what: 'an option of the socket twice',
      text: inHttp('server { listen [::]:80 ipv6only=on; }\nserver { listen [::]:80 ipv6only=on; }'),
      en: [
        'ipv6only=on applies to all of [::]:80, so it can be on only one listen. The listen on line 3 already has it.',
        'How to fix it: remove ipv6only=on from the listen on line 4.',
      ],
      ja: [
        'ipv6only=on は [::]:80 全体の設定なので、1 つの listen にしか書けません。3 行目の listen に、もう書いてあります。',
        '直し方：4 行目の listen から ipv6only=on を消します。',
      ],
      code: ['[::]:80', 'ipv6only=on', 'listen'],
    },
    {
      what: 'two options of the socket twice',
      text: inHttp('server { listen 80 bind reuseport; }\nserver { listen 80 reuseport bind; }'),
      en: [
        'reuseport and bind apply to all of 0.0.0.0:80, so they can be on only one listen. The listen on line 3 already has them.',
        'How to fix it: remove reuseport and bind from the listen on line 4.',
      ],
      ja: [
        'reuseport、bind は 0.0.0.0:80 全体の設定なので、1 つの listen にしか書けません。3 行目の listen に、もう書いてあります。',
        '直し方：4 行目の listen から reuseport、bind を消します。',
      ],
      code: ['0.0.0.0:80', 'bind', 'listen', 'reuseport'],
    },
    {
      what: 'other options of the socket',
      text: inHttp('server { listen 80 bind; }\nserver { listen 80 reuseport backlog=5; }'),
      en: [
        'Settings for all of 0.0.0.0:80, such as reuseport and backlog=5, go together on one listen. The listen on line 3 already has some.',
        'How to fix it: remove reuseport and backlog=5 from line 4, and add them to the listen on line 3 if you need them.',
      ],
      ja: [
        '0.0.0.0:80 全体の設定（reuseport、backlog=5 など）は、1 つの listen にまとめて書きます。3 行目の listen に、もう書いてあります。',
        '直し方：4 行目の reuseport、backlog=5 を消し、要るなら 3 行目の listen に足します。',
      ],
      code: ['0.0.0.0:80', 'backlog=5', 'listen', 'reuseport'],
    },
    {
      what: 'a log format defined nowhere',
      text: inHttp('access_log /a main;'),
      en: ['main, used on line 3, is not defined anywhere.', `How to fix it: add ${LOG_MAIN} inside http, above line 3, or remove main.`],
      ja: [
        '3 行目で使っている main が、どこにも定義されていません。',
        `直し方：http の中の、3 行目より前に ${LOG_MAIN} を足すか、main を消します。`,
      ],
      code: ['main', 'http', LOG_MAIN],
    },
    {
      what: 'a log format defined nowhere, in an included file, with more after it',
      text: withInclude(inHttp('include a.conf;'), 'access_log /a main buffer=1k;'),
      en: [
        'main, used on line 1 of /n/a.conf, is not defined anywhere.',
        `How to fix it: add ${LOG_MAIN} inside http, before that include, or change main to combined.`,
      ],
      ja: [
        '/n/a.conf の 1 行目で使っている main が、どこにも定義されていません。',
        `直し方：http の中の、その include より前に ${LOG_MAIN} を足すか、main を combined にします。`,
      ],
      code: ['main', '/n/a.conf', 'http', 'include', 'combined', LOG_MAIN],
    },
    {
      what: 'a log format defined later',
      text: inHttp('access_log /a main;\nlog_format main a;'),
      en: [
        'main, used on line 3, is defined only later, on line 4. A log_format must come before it is used.',
        'How to fix it: move the log_format on line 4 above line 3.',
      ],
      ja: [
        '3 行目で使っている main は、それより後ろの 4 行目で定義されています。log_format は、使う行より前に要ります。',
        '直し方：4 行目の log_format を、3 行目より前に移します。',
      ],
      code: ['main', 'log_format'],
    },
    {
      what: 'a log format defined after the include that uses it',
      text: withInclude(inHttp('include a.conf;\nlog_format main a;'), 'access_log /a main;'),
      en: [
        'main, used on line 1 of /n/a.conf, is defined only later, on line 4. A log_format must come before it is used.',
        'How to fix it: move the log_format on line 4 before that include.',
      ],
      ja: [
        '/n/a.conf の 1 行目で使っている main は、それより後ろの 4 行目で定義されています。log_format は、使う行より前に要ります。',
        '直し方：4 行目の log_format を、その include より前に移します。',
      ],
      code: ['main', '/n/a.conf', 'log_format', 'include'],
    },
    {
      what: 'a log format after a missing ";" in an included file',
      text: withInclude(inHttp('include a.conf;\naccess_log /a main;'), 'index a\nlog_format main a;'),
      en: [
        'Line 1 of /n/a.conf, index a, has no ; at its end, so log_format on line 2 is read as a value of index.',
        'How to fix it: make line 1 index a;.',
      ],
      ja: [
        '/n/a.conf の 1 行目の index a の末尾に ; がありません。そのため、2 行目の log_format まで index の値として読まれています。',
        '直し方：1 行目を index a; にします。',
      ],
      code: ['/n/a.conf', 'index a', ';', 'log_format', 'index', 'index a;'],
    },
    {
      what: 'a log format with a similar name',
      text: inHttp('log_format main a;\naccess_log /a mian;'),
      en: ['mian, used on line 4, is not defined anywhere.', 'How to fix it: if you meant main, write that instead.'],
      ja: ['4 行目で使っている mian が、どこにも定義されていません。', '直し方：main の間違いなら、そう書き直します。'],
      code: ['mian', 'main'],
    },
    {
      what: 'a log level on access_log',
      text: inHttp('access_log /a warn;'),
      en: ['warn on line 3 is a log level. error_log takes one, access_log does not.', 'How to fix it: remove warn.'],
      ja: ['3 行目の warn はログの段階で、access_log には書けません。書けるのは error_log です。', '直し方：warn を消します。'],
      code: ['warn', 'error_log', 'access_log'],
    },
    {
      what: 'a log level on access_log with more after it',
      text: inHttp('access_log /a warn buffer=1k;'),
      en: ['warn on line 3 is a log level. error_log takes one, access_log does not.', 'How to fix it: change warn to combined.'],
      ja: ['3 行目の warn はログの段階で、access_log には書けません。書けるのは error_log です。', '直し方：warn を combined にします。'],
      code: ['warn', 'error_log', 'access_log', 'combined'],
    },
    {
      what: 'a cache zone defined nowhere',
      text: inHttp('server {\nfastcgi_cache a;\n}'),
      en: [
        'a, used on line 4, is not defined anywhere.',
        'How to fix it: add fastcgi_cache_path /var/cache/nginx keys_zone=a:10m; inside http.',
      ],
      ja: [
        '4 行目で使っている a が、どこにも定義されていません。',
        '直し方：http の中に fastcgi_cache_path /var/cache/nginx keys_zone=a:10m; を足します。',
      ],
      code: ['a', 'fastcgi_cache_path /var/cache/nginx keys_zone=a:10m;', 'http'],
    },
    {
      what: 'a zone of limit_req defined nowhere',
      text: inHttp('limit_req zone=one;'),
      en: [
        'one, used on line 3, is not defined anywhere.',
        'How to fix it: add limit_req_zone $binary_remote_addr zone=one:10m rate=10r/s; inside http.',
      ],
      ja: [
        '3 行目で使っている one が、どこにも定義されていません。',
        '直し方：http の中に limit_req_zone $binary_remote_addr zone=one:10m rate=10r/s; を足します。',
      ],
      code: ['one', 'limit_req_zone $binary_remote_addr zone=one:10m rate=10r/s;', 'http'],
    },
    {
      what: 'a zone of limit_conn defined nowhere',
      text: inHttp('limit_conn addr 1;'),
      en: [
        'addr, used on line 3, is not defined anywhere.',
        'How to fix it: add limit_conn_zone $binary_remote_addr zone=addr:10m; inside http.',
      ],
      ja: [
        '3 行目で使っている addr が、どこにも定義されていません。',
        '直し方：http の中に limit_conn_zone $binary_remote_addr zone=addr:10m; を足します。',
      ],
      code: ['addr', 'limit_conn_zone $binary_remote_addr zone=addr:10m;', 'http'],
    },
    {
      what: 'a key without a certificate in the default server, on port 80',
      text: inHttp('server { listen 80; }\nserver {\nlisten 80 ssl default_server;\nssl_certificate_key /k.pem;\n}'),
      en: [
        'There is an ssl_certificate_key, but no ssl_certificate.',
        'How to fix it: add ssl_certificate path/to/certificate; inside this server. If you do not want TLS, take ssl out of listen.',
      ],
      ja: [
        'ssl_certificate_key はありますが、ssl_certificate がありません。',
        '直し方：この server の中に ssl_certificate 証明書のパス; を足します。TLS を使わないなら、listen から ssl を消します。',
      ],
      code: ['ssl_certificate_key', 'ssl_certificate', 'server', 'ssl', 'listen', 'ssl_certificate path/to/certificate;'],
      codeJa: ['ssl_certificate_key', 'ssl_certificate', 'server', 'ssl', 'listen', 'ssl_certificate 証明書のパス;'],
    },
    {
      what: 'a certificate without a key, in an included file',
      text: withInclude(inHttp('include a.conf;'), 'server {\nlisten 443 ssl;\nssl_certificate /c.pem;\n}'),
      en: [
        'There is no ssl_certificate_key for ssl_certificate /c.pem; on line 3 of /n/a.conf.',
        'How to fix it: add ssl_certificate_key path/to/key; to the same block.',
      ],
      ja: [
        '/n/a.conf の 3 行目の ssl_certificate /c.pem; に対する ssl_certificate_key がありません。',
        '直し方：同じブロックの中に ssl_certificate_key 秘密鍵のパス; を足します。',
      ],
      code: ['ssl_certificate /c.pem;', 'ssl_certificate_key', '/n/a.conf', 'ssl_certificate_key path/to/key;'],
      codeJa: ['ssl_certificate /c.pem;', 'ssl_certificate_key', '/n/a.conf', 'ssl_certificate_key 秘密鍵のパス;'],
    },
    {
      what: 'the same location twice, with other contents',
      text: inHttp('server {\nlocation = /a { return 200; }\nlocation = /a { return 204; }\n}'),
      en: ['The same location = /a is on line 4 too.', 'How to fix it: put what both hold into one location, and remove the other.'],
      ja: ['同じ location = /a が、4 行目にもあります。', '直し方：2 つの中身を 1 つの location にまとめて、もう 1 つを消します。'],
      code: ['location = /a', 'location'],
    },
    {
      what: 'the same path with "^~", the earlier in an included file',
      text: withInclude(inHttp('server {\ninclude a.conf;\nlocation /a { return 200; }\n}'), 'location ^~ /a { return 200; }'),
      en: [
        'There is also location ^~ /a on line 1 of /n/a.conf, with the same path. ^~ does not make it another location.',
        'How to fix it: both hold the same, so remove one of them.',
      ],
      ja: [
        '/n/a.conf の 1 行目にも、同じパスの location ^~ /a があります。^~ を付けても、別の location にはなりません。',
        '直し方：中身も同じなので、どちらか 1 つを消します。',
      ],
      code: ['/n/a.conf', 'location ^~ /a', '^~', 'location'],
    },
    {
      what: 'a server name too long for the hash',
      text: inHttp(`server { server_name ${LONG_NAME}; }\nserver { server_name b; }`),
      en: [
        `How long a name in server_name can be depends on server_names_hash_bucket_size. The longest one, ${LONG_NAME} (line 3), does not fit in the present 64.`,
        'How to fix it: add server_names_hash_bucket_size 128; inside http.',
      ],
      ja: [
        `server_name に書ける名前の長さは、server_names_hash_bucket_size の大きさで決まります。いちばん長い ${LONG_NAME}（3 行目）が、今の 64 に収まりません。`,
        '直し方：http の中に、server_names_hash_bucket_size 128; を足します。',
      ],
      code: ['64', LONG_NAME, 'server_name', 'server_names_hash_bucket_size', 'http', 'server_names_hash_bucket_size 128;'],
    },
    {
      what: 'a server name too long for the size written, in an included file',
      text: withInclude(
        inHttp('server_names_hash_bucket_size 32;\ninclude a.conf;\nserver { server_name b; }'),
        `server { server_name ${LONG_NAME}; }`,
      ),
      en: [
        `How long a name in server_name can be depends on server_names_hash_bucket_size. The longest one, ${LONG_NAME} (line 1 of /n/a.conf), does not fit in the present 64.`,
        'How to fix it: change server_names_hash_bucket_size 32; on line 3 to server_names_hash_bucket_size 128;.',
      ],
      ja: [
        `server_name に書ける名前の長さは、server_names_hash_bucket_size の大きさで決まります。いちばん長い ${LONG_NAME}（/n/a.conf の 1 行目）が、今の 64 に収まりません。`,
        '直し方：3 行目の server_names_hash_bucket_size 32; を server_names_hash_bucket_size 128; にします。',
      ],
      code: [
        '64',
        LONG_NAME,
        'server_name',
        'server_names_hash_bucket_size',
        '/n/a.conf',
        'server_names_hash_bucket_size 32;',
        'server_names_hash_bucket_size 128;',
      ],
    },
    {
      what: 'the unit of a size',
      text: inHttp('client_max_body_size 10MB;'),
      en: [
        'The unit of a size is k, m or g, written right after the number.',
        'How to fix it: change line 3 to client_max_body_size 10m;.',
      ],
      ja: ['サイズの単位は k、m、g で、数字に続けて書きます。', '直し方：3 行目を client_max_body_size 10m; にします。'],
      code: ['k', 'm', 'g', 'client_max_body_size 10m;'],
    },
    {
      what: 'the unit of a size that cannot be g',
      text: inHttp('client_body_buffer_size 1GB;'),
      en: [
        'The unit of a size in client_body_buffer_size is k or m, written right after the number.',
        'How to fix it: change line 3 to client_body_buffer_size 1024m;.',
      ],
      ja: [
        'client_body_buffer_size のサイズの単位は k か m で、数字に続けて書きます。',
        '直し方：3 行目を client_body_buffer_size 1024m; にします。',
      ],
      code: ['client_body_buffer_size', 'k', 'm', 'client_body_buffer_size 1024m;'],
    },
    {
      what: 'the unit of a time',
      text: inHttp('expires 30 days;'),
      en: [
        'The unit of a time is s (seconds), m (minutes), h (hours), d (days) and so on, written right after the number.',
        'How to fix it: change line 3 to expires 30d;.',
      ],
      ja: ['時間の単位は s（秒）、m（分）、h（時間）、d（日）などで、数字に続けて書きます。', '直し方：3 行目を expires 30d; にします。'],
      code: ['s', 'm', 'h', 'd', 'expires 30d;'],
    },
    {
      what: 'commas between values',
      text: inHttp('error_page 500, 502 /x;'),
      en: ['Values are separated by spaces, not by ,.', 'How to fix it: change line 3 to error_page 500 502 /x;.'],
      ja: ['値は、, ではなく空白で区切ります。', '直し方：3 行目を error_page 500 502 /x; にします。'],
      code: [',', 'error_page 500 502 /x;'],
    },
    {
      what: 'two addresses on one allow',
      text: inHttp('allow 1.1.1.1 2.2.2.2;'),
      en: ['One allow takes only one address.', 'How to fix it: split line 3 into allow 1.1.1.1; and allow 2.2.2.2;.'],
      ja: ['allow に書けるアドレスは 1 つです。', '直し方：3 行目を allow 1.1.1.1; と allow 2.2.2.2; に分けます。'],
      code: ['allow', 'allow 1.1.1.1;', 'allow 2.2.2.2;'],
    },
    {
      what: 'two paths on one include',
      text: inHttp('include a b;'),
      en: ['One include takes only one path.', 'How to fix it: split line 3 into include a; and include b;.'],
      ja: ['include に書けるパスは 1 つです。', '直し方：3 行目を include a; と include b; に分けます。'],
      code: ['include', 'include a;', 'include b;'],
    },
    {
      what: '= in set',
      text: inHttp('server { set a = b; }'),
      en: ['In set, no = goes before the value. A space is enough.', 'How to fix it: change line 3 to set $a b;.'],
      ja: ['set では、値の前に = を書かず、空白で区切ります。', '直し方：3 行目を set $a b; にします。'],
      code: ['set', '=', 'set $a b;'],
    },
    {
      what: 'a line break inside a value',
      text: inHttp('ssl_ciphers A:\nB;'),
      en: [
        'There is a line break inside the value, so it is read as two values.',
        'How to fix it: join lines 3 to 4 into one line, with no space between them.',
      ],
      ja: ['値の途中に改行があるので、2 つの値として読まれます。', '直し方：3 行目から 4 行目を、空白を入れずに 1 行につなげます。'],
      code: [],
    },
    {
      what: 'false for off',
      text: inHttp('proxy_redirect false;'),
      en: ['false is not a value of proxy_redirect.', 'How to fix it: change line 3 to proxy_redirect off;.'],
      ja: ['false は proxy_redirect の値ではありません。', '直し方：3 行目を proxy_redirect off; にします。'],
      code: ['false', 'proxy_redirect', 'proxy_redirect off;'],
    },
    {
      what: 'limit_req off',
      text: inHttp('server { limit_req off; }'),
      en: ['There is no off for limit_req.', 'How to fix it: remove line 3.'],
      ja: ['limit_req に off はありません。', '直し方：3 行目を消します。'],
      code: ['limit_req', 'off'],
    },
    {
      what: 'limit_req off in a location',
      text: inHttp('server { location / {\nlimit_req off;\n} }'),
      en: [
        'There is no off for limit_req.',
        'How to fix it: remove line 4. To stop the outer limit_req, write another limit_req in this location.',
      ],
      ja: [
        'limit_req に off はありません。',
        '直し方：4 行目を消します。外側の limit_req を止めるには、この location に別の limit_req を書きます。',
      ],
      code: ['limit_req', 'off', 'location'],
    },
    {
      what: 'three ports on one listen',
      text: inHttp('server { listen 80 443 8443 ssl; }'),
      en: ['One listen takes only one address.', 'How to fix it: split line 3 into listen 80;, listen 443 ssl; and listen 8443 ssl;.'],
      ja: [
        '1 つの listen に書けるアドレスは 1 つだけです。',
        '直し方：3 行目を listen 80;、listen 443 ssl; と listen 8443 ssl; に分けます。',
      ],
      code: ['listen', 'listen 80;', 'listen 443 ssl;', 'listen 8443 ssl;'],
    },
    {
      what: 'spdy',
      text: inHttp('server { listen 443 ssl spdy; }'),
      en: [
        'SPDY gave way to HTTP/2 in nginx 1.9.5.',
        'How to fix it: change line 3 to listen 443 ssl;. To use HTTP/2, add http2 on; inside the server.',
      ],
      ja: [
        'SPDY は nginx 1.9.5 で HTTP/2 に置き換わりました。',
        '直し方：3 行目を listen 443 ssl; にします。HTTP/2 を使うなら、server の中に http2 on; を足します。',
      ],
      code: ['listen 443 ssl;', 'http2 on;', 'server'],
    },
    {
      what: 'a parameter only NGINX Plus has',
      text: inHttp('upstream u { server a:80 slow_start=30s; }'),
      en: ['Only the commercial NGINX Plus has slow_start=30s.', 'How to fix it: take slow_start=30s out of line 3.'],
      ja: ['slow_start=30s は、商用版の NGINX Plus でだけ使えます。', '直し方：3 行目から slow_start=30s を消します。'],
      code: ['slow_start=30s'],
    },
    {
      what: 'spaces around =',
      text: inHttp('upstream u { server a:80 weight = 5; }'),
      en: ['There can be no space around the = of weight.', 'How to fix it: change line 3 to server a:80 weight=5;.'],
      ja: ['weight の = の前後に、空白は入れられません。', '直し方：3 行目を server a:80 weight=5; にします。'],
      code: ['=', 'weight', 'server a:80 weight=5;'],
    },
    {
      what: 'a number over 255',
      text: inHttp('server { deny 256.1.1.1; }'),
      en: [
        'deny takes only an IP address, a range such as 192.168.1.0/24, or all. 256.1.1.1 has a number over 255.',
        'How to fix it: change 256.1.1.1 to an IP address or a range.',
      ],
      ja: [
        'deny に書けるのは、IP アドレスか、その範囲（192.168.1.0/24 など）、all だけです。256.1.1.1 には、255 より大きい数があります。',
        '直し方：256.1.1.1 を IP アドレスか範囲に直します。',
      ],
      code: ['deny', '192.168.1.0/24', 'all', '256.1.1.1'],
    },
    {
      what: 'a misspelled parameter',
      text: inHttp('server { listen 80 defualt_server; }'),
      en: ['listen has no parameter defualt_server.', 'How to fix it: if you mean default_server, write that.'],
      ja: ['listen に defualt_server という書き方はありません。', '直し方：default_server の間違いなら、そう書き直します。'],
      code: ['listen', 'defualt_server', 'default_server'],
    },
    {
      what: 'a placeholder',
      text: inHttp('server { allow <ip>; }'),
      en: ['<ip> looks like a placeholder from an example.', 'How to fix it: put your own value there.'],
      ja: ['<ip> は、手本の書き換え忘れではありませんか。', '直し方：自分の環境の値に書き換えます。'],
      code: ['<ip>'],
    },
    {
      what: 'an address without http://',
      text: inHttp('server { location / { proxy_pass localhost:8000; } }'),
      en: [
        'The address of proxy_pass starts with http:// or https://.',
        'How to fix it: change line 3 to proxy_pass http://localhost:8000;.',
      ],
      ja: ['proxy_pass の宛先は、http:// か https:// で始めます。', '直し方：3 行目を proxy_pass http://localhost:8000; にします。'],
      code: ['proxy_pass', 'http://', 'https://', 'proxy_pass http://localhost:8000;'],
    },
    {
      what: 'a name without its upstream',
      text: inHttp('server { location / { fastcgi_pass php; } }'),
      en: [
        'There is no upstream named php. An address that is not one needs a port too.',
        'How to fix it: add upstream php { server 127.0.0.1:9000; } inside http, or change line 3 to fastcgi_pass 127.0.0.1:9000;.',
      ],
      ja: [
        'php という名前の upstream がありません。upstream でないなら、ポートも要ります。',
        '直し方：http の中に upstream php { server 127.0.0.1:9000; } を足すか、3 行目を fastcgi_pass 127.0.0.1:9000; にします。',
      ],
      code: ['upstream', 'php', 'upstream php { server 127.0.0.1:9000; }', 'http', 'fastcgi_pass 127.0.0.1:9000;'],
    },
    {
      what: 'a URL in an upstream',
      text: inHttp('upstream u { server http://a:80/x; }'),
      en: [
        'A server inside an upstream does not take http://.',
        'How to fix it: change line 3 to server a:80;. Write the path on proxy_pass.',
      ],
      ja: ['upstream の中の server には、http:// を付けません。', '直し方：3 行目を server a:80; にします。パスは proxy_pass に書きます。'],
      code: ['server', 'upstream', 'http://', 'server a:80;', 'proxy_pass'],
    },
    {
      what: 'a port that is not a number',
      text: inHttp('upstream u { server a:port; }'),
      en: ['port is not a port. It is a number from 1 to 65535.', 'How to fix it: correct the port on line 3.'],
      ja: ['port はポートとして読めません。書けるのは 1 から 65535 までの数字です。', '直し方：3 行目のポートを直します。'],
      code: ['port'],
    },
    {
      what: 'an upstream without a server',
      text: inHttp('upstream u {\n}'),
      en: ['upstream u on line 3 has no server.', 'How to fix it: add server 127.0.0.1:8080; inside it.'],
      ja: ['3 行目の upstream u に、server がありません。', '直し方：中に server 127.0.0.1:8080; を足します。'],
      code: ['upstream u', 'server', 'server 127.0.0.1:8080;'],
    },
    {
      what: 'a proxy_buffer_size without proxy_buffers',
      text: inHttp('server {\nproxy_buffer_size 128k;\n}'),
      en: ['With proxy_buffer_size at 128k, proxy_buffers must be larger too.', 'How to fix it: add proxy_buffers 4 128k; after line 4.'],
      ja: [
        'proxy_buffer_size を 128k にするなら、proxy_buffers も大きくする必要があります。',
        '直し方：4 行目の次に proxy_buffers 4 128k; を足します。',
      ],
      code: ['proxy_buffer_size', '128k', 'proxy_buffers', 'proxy_buffers 4 128k;'],
    },
    {
      what: 'a proxy_buffer_size in another file',
      text: withInclude(inHttp('server {\ninclude a.conf;\n}'), 'proxy_buffer_size 128k;'),
      en: [
        'With proxy_buffer_size at 128k, proxy_buffers must be larger too.',
        'How to fix it: add proxy_buffers 4 128k; after line 1 of /n/a.conf.',
      ],
      ja: [
        'proxy_buffer_size を 128k にするなら、proxy_buffers も大きくする必要があります。',
        '直し方：/n/a.conf の 1 行目の次に proxy_buffers 4 128k; を足します。',
      ],
      code: ['proxy_buffer_size', '128k', 'proxy_buffers', 'proxy_buffers 4 128k;', '/n/a.conf'],
    },
    {
      what: 'too few fastcgi_buffers',
      text: inHttp('server {\nfastcgi_buffers 2 8k;\n}'),
      en: ['The total size of fastcgi_buffers is too small.', 'How to fix it: change line 4 to fastcgi_buffers 4 8k;.'],
      ja: ['fastcgi_buffers の合計が足りません。', '直し方：4 行目を fastcgi_buffers 4 8k; にします。'],
      code: ['fastcgi_buffers', 'fastcgi_buffers 4 8k;'],
    },
    {
      what: 'a proxy_busy_buffers_size that is too large',
      text: inHttp('server {\nproxy_busy_buffers_size 64k;\n}'),
      en: [
        'proxy_busy_buffers_size must be at least as large as proxy_buffer_size and one of the proxy_buffers, and no larger than the total of proxy_buffers minus one buffer.',
        'How to fix it: change line 4 to proxy_busy_buffers_size 8k;.',
      ],
      ja: [
        'proxy_busy_buffers_size は、proxy_buffer_size と proxy_buffers の 1 つ分以上で、proxy_buffers の合計から 1 つ分を引いた値以下にします。',
        '直し方：4 行目を proxy_busy_buffers_size 8k; にします。',
      ],
      code: ['proxy_busy_buffers_size', 'proxy_buffer_size', 'proxy_buffers', 'proxy_busy_buffers_size 8k;'],
    },
    {
      what: 'two upstreams of one name',
      text: inHttp('upstream a {\nserver 1.1.1.1;\n}\nupstream a {\nserver 1.1.1.2;\n}'),
      en: ['upstream a is also on line 3.', 'How to fix it: remove one of them, or change its name.'],
      ja: ['upstream a は、3 行目にも書いてあります。', '直し方：どちらかを消すか、名前を変えます。'],
      code: ['upstream a'],
    },
    {
      what: 'two zones of one name, one in another file',
      text: withInclude(inHttp('include a.conf;\nlimit_conn_zone $uri zone=a:1m;'), 'limit_conn_zone $uri zone=a:1m;'),
      en: ['zone=a is also on line 1 of /n/a.conf.', 'How to fix it: remove one of them, or change its name.'],
      ja: ['zone=a は、/n/a.conf の 1 行目にも書いてあります。', '直し方：どちらかを消すか、名前を変えます。'],
      code: ['zone=a', '/n/a.conf'],
    },
    {
      what: 'a log_format named combined',
      text: inHttp('log_format combined $uri;'),
      en: ['nginx already has combined built in.', 'How to fix it: use another name.'],
      ja: ['combined は、nginx に初めからある名前です。', '直し方：別の名前にします。'],
      code: ['combined'],
    },
    {
      what: 'a location without {',
      text: inHttp('server {\nlocation /\nroot /x;\n}\n}'),
      en: ['There is no { after location /.', 'How to fix it: change line 4 to location / {.'],
      ja: ['location / の後に { がありません。', '直し方：4 行目を location / { にします。'],
      code: ['{', 'location /', 'location / {'],
    },
    {
      what: 'a location with ; and no block',
      text: inHttp('server {\nlocation /;\n}'),
      en: ['There is no { after location /.', 'How to fix it: change the last ; on line 4 to { }, and write the settings inside.'],
      ja: ['location / の後に { がありません。', '直し方：4 行目の最後の ; を { } に変え、中に設定を書きます。'],
      code: ['{', 'location /', ';', '{ }'],
    },
    {
      what: 'a protocol without its v',
      text: inHttp('ssl_protocols TLS1.2;'),
      en: ['ssl_protocols takes TLSv1.2 or TLSv1.3.', 'How to fix it: change line 3 to ssl_protocols TLSv1.2;.'],
      ja: ['ssl_protocols に書けるのは、TLSv1.2、TLSv1.3 です。', '直し方：3 行目を ssl_protocols TLSv1.2; にします。'],
      code: ['ssl_protocols', 'TLSv1.2', 'TLSv1.3', 'ssl_protocols TLSv1.2;'],
    },
    {
      what: 'a value that is not in the list',
      text: inHttp('server {\nsatisfy one;\n}'),
      en: ['satisfy takes all or any.'],
      ja: ['satisfy に書けるのは、all、any です。'],
      code: ['satisfy', 'all', 'any'],
    },
    {
      what: 'a log level that is not one',
      text: 'error_log /tmp/a warning;\nevents {}\nhttp {}\n',
      en: [
        'The level of error_log is debug, info, notice, warn, error, crit, alert or emerg.',
        'How to fix it: change line 1 to error_log /tmp/a warn;.',
      ],
      ja: [
        'error_log のレベルに書けるのは、debug、info、notice、warn、error、crit、alert、emerg です。',
        '直し方：1 行目を error_log /tmp/a warn; にします。',
      ],
      code: ['error_log', 'debug', 'info', 'notice', 'warn', 'error', 'crit', 'alert', 'emerg', 'error_log /tmp/a warn;'],
    },
    {
      what: 'a method that is not one',
      text: inHttp('server {\nlocation / {\nlimit_except GTE {\ndeny all;\n}\n}\n}'),
      en: ['limit_except takes GET, POST and the like.', 'How to fix it: change line 5 to limit_except GET {.'],
      ja: ['limit_except に書けるのは、GET、POST などです。', '直し方：5 行目を limit_except GET { にします。'],
      code: ['limit_except', 'GET', 'POST', 'limit_except GET {'],
    },
    {
      what: 'a port over 65535',
      text: inHttp('server {\nlisten 99999;\n}'),
      en: ['A port is a number from 1 to 65535.'],
      ja: ['ポートは 1 から 65535 までです。'],
      code: [],
    },
    {
      what: 'a number out of range',
      text: inHttp('gzip_comp_level 20;'),
      en: ['gzip_comp_level takes a number from 1 to 9.'],
      ja: ['gzip_comp_level に書けるのは、1 から 9 までです。'],
      code: ['gzip_comp_level'],
    },
    {
      what: 'an error_page for 200',
      text: inHttp('server {\nerror_page 200 /x;\n}'),
      en: ['error_page takes status codes from 300 to 599.'],
      ja: ['error_page に書けるのは、300 から 599 までの状態コードです。'],
      code: ['error_page'],
    },
    {
      what: 'a return with only a path',
      text: inHttp('server {\nreturn /b;\n}'),
      en: [
        'The first value of return is a status code, such as 301 or 404, or a URL that starts with http:// or https://.',
        'How to fix it: change line 4 to return 302 /b;.',
      ],
      ja: [
        'return の最初の値は、状態コード（301 や 404 など）か、http://・https:// で始まる URL です。',
        '直し方：4 行目を return 302 /b; にします。',
      ],
      code: ['return', '301', '404', 'http://', 'https://', 'return 302 /b;'],
    },
    {
      what: 'a rate per hour',
      text: inHttp('limit_req_zone $uri zone=a:1m rate=5r/h;'),
      en: ['The unit of rate is r/s (per second) or r/m (per minute).'],
      ja: ['rate の単位は、r/s（1 秒あたり）か r/m（1 分あたり）です。'],
      code: ['rate', 'r/s', 'r/m'],
    },
    {
      what: 'a zone that is too small',
      text: inHttp('limit_conn_zone $uri zone=a:1k;'),
      en: ['The shared memory is too small. 1m is enough.', 'How to fix it: change line 3 to limit_conn_zone $uri zone=a:1m;.'],
      ja: ['共有メモリの大きさが足りません。1m あれば足ります。', '直し方：3 行目を limit_conn_zone $uri zone=a:1m; にします。'],
      code: ['1m', 'limit_conn_zone $uri zone=a:1m;'],
    },
    {
      what: 'a session cache without a size',
      text: inHttp('ssl_session_cache shared:SSL;'),
      en: ['shared:SSL needs a size after it.', 'How to fix it: change line 3 to ssl_session_cache shared:SSL:10m;.'],
      ja: ['shared:SSL の後に、大きさを書きます。', '直し方：3 行目を ssl_session_cache shared:SSL:10m; にします。'],
      code: ['shared:SSL', 'ssl_session_cache shared:SSL:10m;'],
    },
    {
      what: 'a cache path without a keys_zone',
      text: inHttp('fastcgi_cache_path /tmp/a levels=1:2;'),
      en: [
        'fastcgi_cache_path needs keys_zone=name:size.',
        'How to fix it: add it, as in keys_zone=my_cache:10m, and use it with fastcgi_cache my_cache;.',
      ],
      ja: [
        'fastcgi_cache_path には keys_zone=名前:大きさ が要ります。',
        '直し方：keys_zone=my_cache:10m のように足し、fastcgi_cache my_cache; で使います。',
      ],
      code: ['fastcgi_cache_path', 'keys_zone=name:size', 'keys_zone=my_cache:10m', 'fastcgi_cache my_cache;'],
      codeJa: ['fastcgi_cache_path', 'keys_zone=名前:大きさ', 'keys_zone=my_cache:10m', 'fastcgi_cache my_cache;'],
    },
    {
      what: 'a zone before its key',
      text: inHttp('limit_req_zone zone=a:1m $uri rate=5r/s;'),
      en: [
        'In limit_req_zone, the key, such as $uri, comes first.',
        'How to fix it: change line 3 to limit_req_zone $uri zone=a:1m rate=5r/s;.',
      ],
      ja: [
        'limit_req_zone では、$uri のようなキーを最初に書きます。',
        '直し方：3 行目を limit_req_zone $uri zone=a:1m rate=5r/s; にします。',
      ],
      code: ['limit_req_zone', '$uri', 'limit_req_zone $uri zone=a:1m rate=5r/s;'],
    },
    {
      what: 'a value twice in a map',
      text: inHttp('map $uri $b {\na 1;\na 2;\n}'),
      en: ['a is also on line 4.', 'How to fix it: remove one of them.'],
      ja: ['a は、4 行目にも書いてあります。', '直し方：どちらかを消します。'],
      code: ['a'],
    },
    {
      what: 'a value twice on one line of a map',
      text: inHttp('map $uri $b { a 1; a 2; }'),
      en: ['a is on this line twice.', 'How to fix it: remove one of them.'],
      ja: ['a が、この行に 2 回書いてあります。', '直し方：どちらかを消します。'],
      code: ['a'],
    },
    {
      what: 'three values on a line of a map',
      text: inHttp('map $uri $b {\na b 2;\n}'),
      en: ['A line of map takes two things: a value and its result.', 'How to fix it: put " around a value that contains spaces.'],
      ja: ['map の 1 行に書けるのは、値と、それに対する結果の 2 つです。', '直し方：空白を含む値は " で囲みます。'],
      code: ['map', '"'],
    },
    {
      what: 'one value on a line of a map',
      text: inHttp('map $uri $b {\na;\n}'),
      en: ['A line of map takes two things: a value and its result.'],
      ja: ['map の 1 行に書けるのは、値と、それに対する結果の 2 つです。'],
      code: ['map'],
    },
    {
      what: 'a line of a map without its ;',
      text: inHttp('map $uri $b {\na 1\nb 2;\n}'),
      en: ['Line 4, a 1, has no ; at its end, so b on line 5 is read as a value of a.', 'How to fix it: make line 4 a 1;.'],
      ja: [
        '4 行目の a 1 の末尾に ; がありません。そのため、5 行目の b まで a の値として読まれています。',
        '直し方：4 行目を a 1; にします。',
      ],
      code: ['a 1', ';', 'b', 'a', 'a 1;'],
    },
    {
      what: 'a geo with a number over 255',
      text: inHttp('geo $b {\n1.2.3.400 1;\n}'),
      en: ['1.2.3.400 is not a valid IP address.', 'How to fix it: change 1.2.3.400 to an IP address or a range.'],
      ja: ['1.2.3.400 は、IP アドレスとして正しくありません。', '直し方：1.2.3.400 を IP アドレスか範囲に直します。'],
      code: ['1.2.3.400'],
    },
    {
      what: 'a load_module after events',
      text: 'events {}\nload_module a.so;\nhttp {}\n',
      en: ['load_module goes before events and http.', 'How to fix it: move line 2 above events { on line 1.'],
      ja: ['load_module は、events や http より前に書きます。', '直し方：2 行目を、1 行目の events { より前に移します。'],
      code: ['load_module', 'events', 'http', 'events {'],
    },
    {
      what: 'a load_module after a block of another file',
      text: withInclude('include a.conf;\nload_module a.so;', 'events {}'),
      en: ['load_module goes before events and http.', 'How to fix it: move line 2 above events { on line 1 of /n/a.conf.'],
      ja: ['load_module は、events や http より前に書きます。', '直し方：2 行目を、/n/a.conf の 1 行目の events { より前に移します。'],
      code: ['/n/a.conf', 'load_module', 'events', 'http', 'events {'],
    },
    {
      what: 'root and alias in one location',
      text: inHttp('server {\nlocation /a {\nroot /x;\nalias /y;\n}\n}'),
      en: ['One location cannot have both root and alias.', 'How to fix it: remove one of them, on line 5 or line 6.'],
      ja: ['同じ location に root と alias の両方は書けません。', '直し方：5 行目か 6 行目の、どちらかを消します。'],
      code: ['location', 'root', 'alias'],
    },
    {
      what: 'root and alias on one line',
      text: inHttp('server { location /a { root /x; alias /y; } }'),
      en: ['One location cannot have both root and alias.', 'How to fix it: remove one of the two.'],
      ja: ['同じ location に root と alias の両方は書けません。', '直し方：どちらか片方を消します。'],
      code: ['location', 'root', 'alias'],
    },
    {
      what: 'alias in a named location',
      text: inHttp('server { location @a { alias /y; } }'),
      en: ['A named location such as @a cannot have alias.', 'How to fix it: use root.'],
      ja: ['@a のような名前付きの location では、alias を使えません。', '直し方：root を使います。'],
      code: ['@a', 'location', 'alias', 'root'],
    },
    {
      what: 'a location in one with another path',
      text: inHttp('server {\nlocation /a {\nlocation /b {}\n}\n}'),
      en: [
        'Inside location /a, a location must start with /a or be a regular expression.',
        'How to fix it: move location /b on line 5 out of location /a.',
      ],
      ja: [
        'location /a の中に書ける location は、/a で始まるものか、正規表現のものだけです。',
        '直し方：5 行目の location /b を、location /a の外に出します。',
      ],
      code: ['location /a', '/a', 'location', 'location /b'],
    },
    {
      what: 'a location in a regex one',
      text: inHttp('server {\nlocation ~ ^/(a|b) {\nlocation / {}\n}\n}'),
      en: [
        'A location given by a regular expression cannot have location / inside it.',
        'How to fix it: move location / on line 5 out of location ~ ^/(a|b).',
      ],
      ja: ['正規表現の location の中に、location / は書けません。', '直し方：5 行目の location / を、location ~ ^/(a|b) の外に出します。'],
      code: ['location', 'location /', 'location ~ ^/(a|b)'],
    },
    {
      what: 'a location in an exact one',
      text: inHttp('server {\nlocation = /a {\nlocation /a/b {}\n}\n}'),
      en: ['location = /a cannot have another location inside it.', 'How to fix it: move location /a/b on line 5 out of location = /a.'],
      ja: ['location = /a の中に、ほかの location は書けません。', '直し方：5 行目の location /a/b を、location = /a の外に出します。'],
      code: ['location', 'location = /a', 'location /a/b'],
    },
    {
      what: 'a regex with a ( left open',
      text: inHttp('server { location ~ ^/(a {} }'),
      en: [
        'In the regular expression ^/(a, a ( has no closing ).',
        'How to fix it: add the missing ). If the ( was not meant to open anything, write \\(.',
      ],
      ja: ['正規表現 ^/(a の ( に、閉じる ) がありません。', '直し方：足りない ) を足します。書くつもりのなかった ( なら、\\( にします。'],
      code: ['^/(a', '(', ')', '\\('],
    },
    {
      what: 'a regex with a [ left open',
      text: inHttp('server { location ~ ^/[a {} }'),
      en: [
        'In the regular expression ^/[a, a [ has no closing ].',
        'How to fix it: add the missing ]. If the [ was not meant to open anything, write \\[.',
      ],
      ja: ['正規表現 ^/[a の [ に、閉じる ] がありません。', '直し方：足りない ] を足します。書くつもりのなかった [ なら、\\[ にします。'],
      code: ['^/[a', '[', ']', '\\['],
    },
    {
      what: 'a regex with one ) too many',
      text: inHttp('server {\nlocation ~ ^/a)$ {\n}\n}'),
      en: ['In the regular expression ^/a)$, a ) has no ( before it.', 'How to fix it: change line 4 to location ~ ^/a$ {.'],
      ja: ['正規表現 ^/a)$ の ) に、対になる ( がありません。', '直し方：4 行目を location ~ ^/a$ { にします。'],
      code: ['^/a)$', '(', ')', 'location ~ ^/a$ {'],
    },
    {
      what: 'a regex with a ) after a pair',
      text: inHttp('server { location ~ (a)) {} }'),
      en: [
        'In the regular expression (a)), a ) has no ( before it.',
        'How to fix it: add the missing (, or remove the extra ). If you mean the character ) itself, write \\).',
      ],
      ja: [
        '正規表現 (a)) の ) に、対になる ( がありません。',
        '直し方：足りない ( を足すか、余分な ) を消します。文字としての ) なら、\\) にします。',
      ],
      code: ['(a))', '(', ')', '\\)'],
    },
    {
      what: 'a wildcard as a regex',
      text: inHttp('server {\nlocation ~ *.mp4$ {\n}\n}'),
      en: ['In a regular expression, * needs something before it to repeat.', 'How to fix it: change line 4 to location ~ \\.mp4$ {.'],
      ja: ['正規表現では、* の前に、繰り返す文字が要ります。', '直し方：4 行目を location ~ \\.mp4$ { にします。'],
      code: ['*', 'location ~ \\.mp4$ {'],
    },
    {
      what: 'a regex with * and nothing before it',
      text: inHttp('server { location ~ *a {} }'),
      en: ['In a regular expression, * needs something before it to repeat.', 'How to fix it: where any characters may come, write .*.'],
      ja: ['正規表現では、* の前に、繰り返す文字が要ります。', '直し方：どんな文字でもよいところなら、.* にします。'],
      code: ['*', '.*'],
    },
    {
      what: 'a regex with + and nothing before it',
      text: inHttp('server { location ~ +a {} }'),
      en: [
        'In a regular expression, + needs something before it to repeat.',
        'How to fix it: if you mean the character + itself, write \\+.',
      ],
      ja: ['正規表現では、+ の前に、繰り返す文字が要ります。', '直し方：文字としての + なら、\\+ にします。'],
      code: ['+', '\\+'],
    },
    {
      what: 'two proxy_redirect off',
      text: inHttp('server {\nlocation / {\nproxy_pass http://127.0.0.1:81;\nproxy_redirect off;\nproxy_redirect off;\n}\n}'),
      en: [
        'proxy_redirect off cannot be in the same block as another proxy_redirect. It is also on line 6.',
        'How to fix it: remove the one you do not need, on line 6 or line 7.',
      ],
      ja: [
        'proxy_redirect off は、ほかの proxy_redirect と同じブロックに書けません。6 行目にも書いてあります。',
        '直し方：6 行目と 7 行目のうち、要らないほうを消します。',
      ],
      code: ['proxy_redirect off', 'proxy_redirect'],
    },
    {
      what: 'ssl on without a listen',
      text: inHttp('server {\nserver_name a.example;\nssl  on;\nlocation /a {}\n}'),
      en: ['ssl was removed in nginx 1.25.1.', 'How to fix it: remove ssl on; on line 5. Write listen 443 ssl; in this server instead.'],
      ja: [
        'ssl は nginx 1.25.1 でなくなりました。',
        '直し方：5 行目の ssl on; を消します。代わりに、この server に listen 443 ssl; と書きます。',
      ],
      code: ['ssl', 'ssl on;', 'server', 'listen 443 ssl;'],
    },
    {
      what: 'ssl on whose listen another server shares',
      text: withInclude(inHttp('server { include a.conf; ssl on; }\nserver { include a.conf; }'), 'listen 443;'),
      en: ['ssl was removed in nginx 1.25.1. Write ssl on listen instead.', 'How to fix it: remove ssl on; on line 3.'],
      ja: ['ssl は nginx 1.25.1 でなくなりました。代わりに、listen に ssl を付けます。', '直し方：3 行目の ssl on; を消します。'],
      code: ['ssl', 'listen', 'ssl on;'],
    },
  ])('explains what happened and how to fix it: $what', async ({ text, en, ja, code, codeJa = code }) => {
    for (const [L, said, codesOf] of [
      ['en', en, code],
      ['ja', ja, codeJa],
    ] as const) {
      render(null, root)
      await mount(L)
      await type(text)
      const shown = [...$('cres').children].slice(2)
      expect(shown.map((x) => x.textContent)).toEqual(said)
      expect(shown.every((x) => x.outerHTML.startsWith('<p class="wrap-anywhere">'))).toBe(true)
      const codes = new Set(shown.flatMap((x) => [...x.querySelectorAll('code')].map((c) => c.textContent)))
      expect([...codes].toSorted()).toEqual(codesOf.toSorted())
      expect([...$('cres').querySelectorAll('strong')].map((x) => x.textContent?.trim())).toEqual(
        said.length === 1 ? [] : [L === 'en' ? 'How to fix it:' : '直し方：'],
      )
    }
  })

  it.each([
    ['en', 'This is PHP code, not nginx configuration.'],
    ['ja', 'これは PHP のコードで、nginx の設定ではありません。'],
  ] as const)('gives no fix for PHP code (%s)', async (L, said) => {
    await mount(L)
    await type("<?php\n$a = 'b';\n")
    expect(paragraphs().slice(2)).toEqual([said])
    expect($('cres').querySelector('strong')).toBeNull()
  })

  it.each([
    ['en', 'c comes right after a closing quote. A space or ; must come there.'],
    ['ja', '閉じる引用符のすぐ後ろに、c があります。空白か ; が要ります。'],
  ] as const)('gives no fix for text after a closing quote that can be meant in two ways (%s)', async (L, said) => {
    await mount(L)
    await type('events {}\nhttp {\nadd_header A "b"c;\n}\n')
    expect(paragraphs().slice(2)).toEqual([said])
    expect($('cres').querySelector('strong')).toBeNull()
  })

  it.each([
    ['en', 'The unit of a time is s (seconds), m (minutes), h (hours), d (days) and so on, written right after the number.'],
    ['ja', '時間の単位は s（秒）、m（分）、h（時間）、d（日）などで、数字に続けて書きます。'],
  ] as const)('gives no fix for a time with M (%s)', async (L, said) => {
    await mount(L)
    await type('events {}\nhttp {\nproxy_read_timeout 5 M;\n}\n')
    expect(paragraphs().slice(2)).toEqual([said])
    expect($('cres').querySelector('strong')).toBeNull()
  })

  it.each([
    ['en', 'if cannot compare which number is larger.'],
    ['ja', 'if では、数の大小を比べられません。'],
  ] as const)('gives no fix for an if that compares numbers (%s)', async (L, said) => {
    await mount(L)
    await type('events {}\nhttp {\nserver {\nif ($uri > 3) { return 404; }\n}\n}\n')
    expect(paragraphs().slice(2)).toEqual([said])
    expect($('cres').querySelector('strong')).toBeNull()
  })

  it.each<{ what: string; text: string; en: string[]; ja: string[] }>([
    {
      what: 'no certificate, where a later server has one',
      text: inHttp('server {\nlisten 443 ssl;\n}\nserver {\nlisten 443 ssl;\nssl_certificate /c.pem;\nssl_certificate_key /k.pem;\n}'),
      en: [
        'listen 443 ssl; on line 4 uses TLS, but no certificate is given. The server on line 6 has one, but the first server on the same address needs one too.',
        'How to fix it: add ssl_certificate path/to/certificate; and ssl_certificate_key path/to/key; inside this server.',
      ],
      ja: [
        '4 行目の listen 443 ssl; で TLS を使うのに、証明書の指定がありません。6 行目の server には証明書がありますが、同じアドレスで先に書いた server にも要ります。',
        '直し方：この server の中に ssl_certificate 証明書のパス; と ssl_certificate_key 秘密鍵のパス; を足します。',
      ],
    },
    {
      what: 'no certificate in the server with default_server',
      text: inHttp(
        'server { listen 443 ssl; ssl_certificate /c.pem; ssl_certificate_key /k.pem; }\nserver { listen 443 ssl default_server; }',
      ),
      en: [
        'listen 443 ssl default_server; on line 4 uses TLS, but no certificate is given. The server on line 3 has one, but the server with default_server needs one too.',
        'How to fix it: add ssl_certificate path/to/certificate; and ssl_certificate_key path/to/key; inside this server.',
      ],
      ja: [
        '4 行目の listen 443 ssl default_server; で TLS を使うのに、証明書の指定がありません。3 行目の server には証明書がありますが、default_server の付いた server にも要ります。',
        '直し方：この server の中に ssl_certificate 証明書のパス; と ssl_certificate_key 秘密鍵のパス; を足します。',
      ],
    },
  ])('explains a missing certificate beside the files it did not check: $what', async ({ text, en, ja }) => {
    for (const [L, said] of [
      ['en', en],
      ['ja', ja],
    ] as const) {
      render(null, root)
      await mount(L)
      await type(text)
      expect(paragraphs().slice(2)).toEqual(said)
      expect(details()?.textContent).toContain('/c.pem')
    }
  })

  const http2Warning = 'the "listen ... http2" directive is deprecated, use the "http2" directive instead'
  const http2Cause = {
    en: 'Writing http2 in listen has been deprecated since nginx 1.25.1. It still works for now.',
    ja: 'listen に http2 を付ける書き方は、nginx 1.25.1 から古い書き方になりました。今はこのままでも動きます。',
  }
  const plainServers = (n: number) => Array.from({ length: n }, (_, i) => `server { listen 443; server_name s${i}; }`).join('\n')
  const lost = 'but no longer after this change. To keep HTTP/2 there, add http2 on; there too.'
  const lostJa =
    'も、同じポートなので今は HTTP/2 を使えますが、書き換えると使えなくなります。使い続けるなら、そこにも http2 on; を足します。'
  it.each<{ what: string; text: string; en: string[]; ja: string[] }>([
    {
      what: 'one listen',
      text: inHttp('server { listen 443 http2; }'),
      en: ['How to fix it: remove http2 from the listen on line 3, and add http2 on; to the same server.'],
      ja: ['直し方：3 行目の listen から http2 を消し、同じ server の中に http2 on; を足します。'],
    },
    {
      what: 'a listen over three lines',
      text: inHttp('server {\nlisten\n443\nhttp2;\n}'),
      en: ['How to fix it: remove http2 from the listen on line 6, and add http2 on; to the same server.'],
      ja: ['直し方：6 行目の listen から http2 を消し、同じ server の中に http2 on; を足します。'],
    },
    {
      what: 'one listen, with http2 on',
      text: inHttp('server { listen 443 http2; http2 on; }'),
      en: ['How to fix it: remove http2 from the listen on line 3.'],
      ja: ['直し方：3 行目の listen から http2 を消します。'],
    },
    {
      what: 'two listens of one server',
      text: inHttp('server {\nlisten 443 http2;\nlisten [::]:443 http2;\n}'),
      en: ['How to fix it: remove http2 from these listen directives, and add one http2 on; to the same server.'],
      ja: ['直し方：これらの listen から http2 を消し、同じ server の中に http2 on; を 1 つ足します。'],
    },
    {
      what: 'two servers',
      text: inHttp('server { listen 443 http2; }\nserver { listen 444 http2; }'),
      en: ['How to fix it: remove http2 from these listen directives, and add one http2 on; to each server.'],
      ja: ['直し方：これらの listen から http2 を消し、それぞれの server の中に http2 on; を 1 つずつ足します。'],
    },
    {
      what: 'two servers, one with http2 on',
      text: inHttp('server { listen 443 http2; http2 on; }\nserver { listen 444 http2; }'),
      en: ['How to fix it: remove http2 from these listen directives, and add http2 on; to each server that does not have it yet.'],
      ja: ['直し方：これらの listen から http2 を消し、http2 on; がまだない server には、http2 on; を足します。'],
    },
    {
      what: 'two servers, with http2 on in http',
      text: inHttp('http2 on;\nserver { listen 443 http2; }\nserver { listen 444 http2; }'),
      en: ['How to fix it: remove http2 from these listen directives.'],
      ja: ['直し方：これらの listen から http2 を消します。'],
    },
    {
      what: 'another server on the port',
      text: inHttp(`server { listen 443 http2; }\n${plainServers(1)}`),
      en: [
        'How to fix it: remove http2 from the listen on line 3, and add http2 on; to the same server.',
        `The server block on line 4 can also use HTTP/2 now, because it is on the same port, ${lost}`,
      ],
      ja: ['直し方：3 行目の listen から http2 を消し、同じ server の中に http2 on; を足します。', `4 行目の server ${lostJa}`],
    },
    {
      what: 'five other servers on the port',
      text: inHttp(`server { listen 443 http2; http2 on; }\n${plainServers(5)}`),
      en: [
        'How to fix it: remove http2 from the listen on line 3.',
        `The server blocks on line 4, line 5, line 6, line 7 and line 8 can also use HTTP/2 now, because they are on the same port, ${lost}`,
      ],
      ja: ['直し方：3 行目の listen から http2 を消します。', `4 行目、5 行目、6 行目、7 行目、8 行目の server ${lostJa}`],
    },
    {
      what: 'seven other servers on the port',
      text: inHttp(`server { listen 443 http2; http2 on; }\n${plainServers(7)}`),
      en: [
        'How to fix it: remove http2 from the listen on line 3.',
        `The server blocks on line 4, line 5, line 6, line 7, line 8, and 2 more, can also use HTTP/2 now, because they are on the same port, ${lost}`,
      ],
      ja: [
        '直し方：3 行目の listen から http2 を消します。',
        `4 行目、5 行目、6 行目、7 行目、8 行目の server と、ほか 2 つの server ${lostJa}`,
      ],
    },
    {
      what: 'another server on the port in another file',
      text: withInclude(inHttp('server { listen 443 http2; http2 on; }\ninclude a.conf;'), plainServers(1)),
      en: [
        'How to fix it: remove http2 from the listen on line 3.',
        `The server block on line 1 of /n/a.conf can also use HTTP/2 now, because it is on the same port, ${lost}`,
      ],
      ja: ['直し方：3 行目の listen から http2 を消します。', `/n/a.conf の 1 行目の server ${lostJa}`],
    },
  ])('explains http2 in listen once, under the last such warning: $what', async ({ text, en, ja }) => {
    for (const [L, said] of [
      ['en', en],
      ['ja', ja],
    ] as const) {
      render(null, root)
      await mount(L)
      await type(text)
      const items = [...$('cres').querySelectorAll('li')].filter((x) => x.textContent?.includes(http2Warning))
      const shown = items.map((x) => [...x.querySelectorAll('p')].map((p) => p.textContent))
      expect(shown).toEqual([...items.slice(1).map(() => []), [http2Cause[L], ...said]])
    }
  })

  it('explains http2 in listen before other messages, and in a refused configuration', async () => {
    await mount()
    await type(inHttp('server { listen 8443 http2; server_name a; }\nserver { listen 8443; server_name a; }\ntypes { a/b c; d/e c; }'))
    const withText = [...$('cres').querySelectorAll('li')].filter((x) => x.querySelector('p'))
    expect(withText).toHaveLength(2)
    expect(withText[0].textContent).toContain(http2Warning)
    expect(withText[1].textContent).toContain('conflicting server name "a" on 0.0.0.0:8443, ignored')
    expect(list('What nginx says').length).toBeGreaterThan(2)
    await type(`${inHttp('server { listen 8443 http2; }')}pid /a;\npid /a;\n`)
    expect(paragraphs()).toHaveLength(4)
    expect(list('What nginx says')).toEqual([
      `nginx.conf, line 3: ${http2Warning}${http2Cause.en}How to fix it: remove http2 from the listen on line 3, and add http2 on; to the same server.`,
    ])
  })

  const sameServers = (n: number, body: string) => Array.from({ length: n }, () => `server { ${body} }`).join('\n')
  const nameFix = {
    en: 'How to fix it: remove any server you do not need, or change its server_name to another name. If you need the settings of each, put them together in one server.',
    ja: '直し方：要らない server を消すか、server_name を別の名前に変えます。それぞれの設定が要るなら、1 つの server にまとめます。',
  }
  it.each<{ what: string; text: string; en: string[]; ja: string[] }>([
    {
      what: 'two servers',
      text: inHttp(sameServers(2, 'server_name a.test;')),
      en: [
        'The server blocks on line 3 and line 4 have the name a.test. On a port they share, only the first one, on line 3, is used for a.test.',
        nameFix.en,
      ],
      ja: [
        'a.test を、3 行目、4 行目の server に書いています。同じポートでは、a.test で使われるのは先にある 3 行目の server だけです。',
        nameFix.ja,
      ],
    },
    {
      what: 'two names on two ports of IPv4 and IPv6',
      text: inHttp(sameServers(2, 'listen 80; listen [::]:80; listen 443; listen [::]:443; server_name a.test b.test;')),
      en: [
        'The server blocks on line 3 and line 4 have the names a.test and b.test. On a port they share, only the first one, on line 3, is used for these names.',
        nameFix.en,
      ],
      ja: [
        'a.test、b.test を、3 行目、4 行目の server に書いています。同じポートでは、これらの名前で使われるのは先にある 3 行目の server だけです。',
        nameFix.ja,
      ],
    },
    {
      what: 'four names in seven servers',
      text: inHttp(sameServers(7, 'server_name a b c d;')),
      en: [
        'The server blocks on line 3, line 4, line 5, line 6, line 7, and 2 more, have the names a, b, c and others. On a port they share, only the first one, on line 3, is used for these names.',
        nameFix.en,
      ],
      ja: [
        'a、b、c などを、3 行目、4 行目、5 行目、6 行目、7 行目の server と、ほか 2 つの server に書いています。同じポートでは、これらの名前で使われるのは先にある 3 行目の server だけです。',
        nameFix.ja,
      ],
    },
    {
      what: 'servers in two files',
      text: withInclude(inHttp('include a.conf;\nserver { server_name a.test; }'), 'server { server_name a.test; }'),
      en: [
        'The server blocks on line 1 of /n/a.conf and line 4 of /n/nginx.conf have the name a.test. On a port they share, only the first one, on line 1 of /n/a.conf, is used for a.test.',
        nameFix.en,
      ],
      ja: [
        'a.test を、/n/a.conf の 1 行目、/n/nginx.conf の 4 行目の server に書いています。同じポートでは、a.test で使われるのは先にある /n/a.conf の 1 行目の server だけです。',
        nameFix.ja,
      ],
    },
    {
      what: 'three servers without server_name',
      text: inHttp(sameServers(3, 'listen 80;')),
      en: [
        'The server blocks on line 3, line 4 and line 5 are on the same port and have no server_name. As it is, nginx cannot choose between them by name.',
        'How to fix it: write a server_name in each, or remove any server you do not need.',
      ],
      ja: [
        '3 行目、4 行目、5 行目の server は、同じポートで、いずれも server_name がありません。このままでは、使う server を名前で選べません。',
        '直し方：それぞれに server_name を書くか、要らない server を消します。',
      ],
    },
    {
      what: 'server_name _',
      text: inHttp(sameServers(2, 'server_name _;')),
      en: [
        'The server blocks on line 3 and line 4 are on the same port and have only server_name _;. _ is not a real name, so nginx cannot choose between them by name.',
        'How to fix it: write a real name in each, or remove any server you do not need.',
      ],
      ja: [
        '3 行目、4 行目の server は、同じポートで、いずれも server_name _; です。_ は実際の名前ではないので、使う server を名前で選べません。',
        '直し方：それぞれに実際の名前を書くか、要らない server を消します。',
      ],
    },
  ])('explains servers with the same name once, under the last such warning: $what', async ({ text, en, ja }) => {
    for (const [L, said] of [
      ['en', en],
      ['ja', ja],
    ] as const) {
      render(null, root)
      await mount(L)
      await type(text)
      const items = [...$('cres').querySelectorAll('li')].filter((x) => x.textContent?.includes('conflicting server name'))
      const shown = items.map((x) => [...x.querySelectorAll('p')].map((p) => p.textContent))
      expect(shown).toEqual([...items.slice(1).map(() => []), said])
    }
  })

  const slashCause = {
    en: (name: string) => `server_name takes only host names. ${name} has a / in it, so it matches no request.`,
    ja: (name: string) => `server_name に書けるのは、ホスト名だけです。${name} には / が入っているので、どのリクエストにも合いません。`,
  }
  it.each<{ what: string; names: string[]; en: string[]; ja: string[]; code: string[] }>([
    {
      what: 'http and https of one host',
      names: ['http://a.com', 'https://a.com'],
      en: ['How to fix it: change http://a.com to a.com.', 'How to fix it: a.com is there already, so remove https://a.com.'],
      ja: ['直し方：http://a.com を a.com にします。', '直し方：a.com はもう書いてあるので、https://a.com を消します。'],
      code: ['server_name', 'http://a.com', '/', 'http://a.com', 'a.com'],
    },
    {
      what: 'one name twice',
      names: ['a.com/', 'a.com/'],
      en: ['How to fix it: change a.com/ to a.com.', 'How to fix it: a.com is there already, so remove a.com/.'],
      ja: ['直し方：a.com/ を a.com にします。', '直し方：a.com はもう書いてあるので、a.com/ を消します。'],
      code: ['server_name', 'a.com/', '/', 'a.com/', 'a.com'],
    },
    {
      what: 'a port and a path',
      names: ['http://a.com:81/x'],
      en: [
        'How to fix it: change http://a.com:81/x to a.com. Write the port 81 on listen. ' +
          'To treat only requests for /x apart, write location /x { } inside the server.',
      ],
      ja: [
        '直し方：http://a.com:81/x を a.com にします。ポートの 81 は listen に書きます。' +
          '/x へのリクエストだけを分けるなら、server の中に location /x { } を書きます。',
      ],
      code: ['server_name', 'http://a.com:81/x', '/', 'http://a.com:81/x', 'a.com', '81', 'listen', '/x', 'location /x { }', 'server'],
    },
    {
      what: 'a regex',
      names: ['~^.example.gr/en/*'],
      en: ['How to fix it: take out what comes from the / on, and write it as a location inside the server.'],
      ja: ['直し方：/ から後ろは消して、server の中の location に書きます。'],
      code: ['server_name', '~^.example.gr/en/*', '/', '/', 'location', 'server'],
    },
  ])('explains a / in server_name under each warning: $what', async ({ names, en, ja, code }) => {
    for (const [L, fixes] of [
      ['en', en],
      ['ja', ja],
    ] as const) {
      render(null, root)
      await mount(L)
      await type(inHttp(`server { server_name ${names.join(' ')}; }`))
      const items = [...$('cres').querySelectorAll('li')].filter((x) => x.textContent?.includes('has suspicious symbols'))
      const shown = items.map((x) => [...x.querySelectorAll('p')].map((p) => p.textContent))
      expect(shown).toEqual(names.map((name, i) => [slashCause[L](name), fixes[i]]))
      const codes = [...items[0].querySelectorAll('code')].map((x) => x.textContent)
      expect(codes.toSorted()).toEqual(code.toSorted())
    }
  })

  it.each<{ what: string; text: string; en: [string, string][]; ja: [string, string][]; code: string[] }>([
    {
      what: 'text/html and a type written twice',
      text: 'gzip_types text/css\ntext/html\nTEXT/CSS;',
      en: [
        [
          'gzip_types always has text/html in it. Leaving it there changes nothing.',
          'How to fix it: to stop the warning, remove text/html from line 4.',
        ],
        [
          'text/css is in gzip_types already. Leaving it there changes nothing.',
          'How to fix it: to stop the warning, remove TEXT/CSS from line 5.',
        ],
      ],
      ja: [
        [
          'text/html は、gzip_types にはじめから入っています。このままでも動きは変わりません。',
          '直し方：警告を消すには、4 行目の text/html を消します。',
        ],
        [
          'text/css は、gzip_types にもう書いてあります。このままでも動きは変わりません。',
          '直し方：警告を消すには、5 行目の TEXT/CSS を消します。',
        ],
      ],
      code: ['gzip_types', 'text/html', 'text/html'],
    },
    {
      what: 'nothing but text/html',
      text: 'gzip_types text/html;',
      en: [
        [
          'gzip_types always has text/html in it. Leaving it there changes nothing.',
          'How to fix it: to stop the warning, remove gzip_types text/html; from line 3.',
        ],
      ],
      ja: [
        [
          'text/html は、gzip_types にはじめから入っています。このままでも動きは変わりません。',
          '直し方：警告を消すには、3 行目の gzip_types text/html; を消します。',
        ],
      ],
      code: ['gzip_types', 'text/html', 'gzip_types text/html;'],
    },
  ])('explains a duplicate MIME type under each warning: $what', async ({ text, en, ja, code }) => {
    for (const [L, expected] of [
      ['en', en],
      ['ja', ja],
    ] as const) {
      render(null, root)
      await mount(L)
      await type(`events {}\nhttp {\n${text}\n}\n`)
      const items = [...$('cres').querySelectorAll('li')].filter((x) => x.textContent?.includes('duplicate MIME type'))
      expect(items.map((x) => [...x.querySelectorAll('p')].map((p) => p.textContent))).toEqual(expected)
      expect([...items[0].querySelectorAll('code')].map((x) => x.textContent).toSorted()).toEqual(code.toSorted())
    }
  })

  const sslServer = (port: number) => `server {\nlisten ${port};\nssl on;\nssl_certificate a;\nssl_certificate_key b;\n}`
  const sslServers = (n: number) => Array.from({ length: n }, (_, i) => sslServer(8441 + i)).join('\n')
  const sslCause = {
    en: {
      error: 'ssl was removed in nginx 1.25.1.',
      warning: 'ssl is the old way to write this, and an error from nginx 1.25.1.',
      more: ' Write ssl on listen instead.',
    },
    ja: {
      error: 'ssl は nginx 1.25.1 でなくなりました。',
      warning: 'ssl は古い書き方で、nginx 1.25.1 からはエラーになります。',
      more: '代わりに、listen に ssl を付けます。',
    },
  }
  it.each<{ what: string; text: string; en: string; ja: string; warned?: { en: string; ja: string }; isChanged?: boolean }>([
    {
      what: 'one server',
      text: inHttp(sslServers(1)),
      en: 'How to fix it: remove ssl on; on line 5. Change line 4 to listen 8441 ssl;.',
      ja: '直し方：5 行目の ssl on; を消します。4 行目を listen 8441 ssl; にします。',
    },
    {
      what: 'two servers',
      text: inHttp(sslServers(2)),
      en: 'How to fix it: remove ssl on; on line 5 and line 11. Change line 4 to listen 8441 ssl; and line 10 to listen 8442 ssl;.',
      ja: '直し方：5 行目、11 行目の ssl on; を消します。4 行目を listen 8441 ssl; に、10 行目を listen 8442 ssl; にします。',
    },
    {
      what: 'seven servers',
      text: inHttp(sslServers(7)),
      en:
        'How to fix it: remove ssl on; on line 5, line 11, line 17, line 23, line 29, and 2 more. ' +
        'Change line 4 to listen 8441 ssl;, line 10 to listen 8442 ssl;, line 16 to listen 8443 ssl;, line 22 to listen 8444 ssl;, ' +
        'line 28 to listen 8445 ssl;, and 2 more in the same way.',
      ja:
        '直し方：5 行目、11 行目、17 行目、23 行目、29 行目、ほか 2 件の ssl on; を消します。' +
        '4 行目を listen 8441 ssl; に、10 行目を listen 8442 ssl; に、16 行目を listen 8443 ssl; に、22 行目を listen 8444 ssl; に、' +
        '28 行目を listen 8445 ssl; にします。ほか 2 件の listen にも、同じように ssl を付けます。',
    },
    {
      what: 'on and off',
      text: inHttp(`${sslServers(1)}\nserver { listen 80; ssl off; }`),
      en: 'How to fix it: remove ssl on; and ssl off; on line 5 and line 9. Change line 4 to listen 8441 ssl;.',
      ja: '直し方：5 行目、9 行目の ssl on;、ssl off; を消します。4 行目を listen 8441 ssl; にします。',
    },
    {
      what: 'on and off on one line',
      text: inHttp('server { listen 80; ssl off; } server { listen 443 ssl; ssl on; ssl_certificate a; ssl_certificate_key b; }'),
      en: 'How to fix it: remove ssl off; and ssl on; on line 3.',
      ja: '直し方：3 行目の ssl off;、ssl on; を消します。',
      isChanged: false,
    },
    {
      what: 'off',
      text: inHttp('server { listen 80; ssl off; }'),
      en: 'How to fix it: remove ssl off; on line 3.',
      ja: '直し方：3 行目の ssl off; を消します。',
      isChanged: false,
    },
    {
      what: 'an included file',
      text: withInclude(inHttp('ssl on;\nssl_certificate a;\nssl_certificate_key b;\ninclude a.conf;'), 'server { listen 443; }'),
      en: 'How to fix it: remove ssl on; on line 3. Change line 1 of /n/a.conf to listen 443 ssl;.',
      ja: '直し方：3 行目の ssl on; を消します。/n/a.conf の 1 行目を listen 443 ssl; にします。',
      warned: {
        en: 'How to fix it: remove ssl on; on line 3 of /n/nginx.conf. Change line 1 of /n/a.conf to listen 443 ssl;.',
        ja: '直し方：/n/nginx.conf の 3 行目の ssl on; を消します。/n/a.conf の 1 行目を listen 443 ssl; にします。',
      },
    },
  ])(
    'explains ssl on, as an error and once under the last such warning: $what',
    async ({ text, en, ja, warned = { en, ja }, isChanged = true }) => {
      for (const [L, fix] of [
        ['en', en],
        ['ja', ja],
      ] as const) {
        const causeOf = (kind: 'error' | 'warning') => sslCause[L][kind] + (isChanged ? sslCause[L].more : '')
        render(null, root)
        await mount(L)
        await type(text)
        expect([...$('cres').children].slice(2).map((x) => x.textContent)).toEqual([causeOf('error'), fix])
        await choose('1.24')
        const items = [...$('cres').querySelectorAll('li')].filter((x) => x.textContent?.includes('the "ssl" directive is deprecated'))
        const shown = items.map((x) => [...x.querySelectorAll('p')].map((p) => p.textContent))
        expect(shown).toEqual([...items.slice(1).map(() => []), [causeOf('warning'), warned[L]]])
        const codes = [...items[items.length - 1].querySelectorAll('code')].map((x) => x.textContent)
        expect(codes).toContain(text.includes('ssl on;') ? 'ssl on;' : 'ssl off;')
      }
    },
  )

  it('explains only the samples with a mistake it knows, in any state', async () => {
    const explained: string[] = []
    const longer: string[] = []
    for (const [name, text] of [...folderSamples().map((x) => [x, dumpOf(x)]), ...pasteSamples().map((x) => [x, pasteFile(x)])]) {
      await mount()
      await type(text)
      if ($('cres').querySelector('strong')) explained.push(name)
      if (paragraphs().length > 2) longer.push(name)
    }
    expect(longer).toEqual([
      '03-unclosed-block',
      '04-ssl-on-old-style',
      '05-listen-ssl-without-certificate',
      '13-directive-in-wrong-place',
      'd-nginx-T-with-error.txt',
    ])
    expect(explained).toEqual([
      '03-unclosed-block',
      '04-ssl-on-old-style',
      '05-listen-ssl-without-certificate',
      '06-easy-to-get-wrong',
      '07-duplicate-server-name',
      '11-http2-on-listen',
      ...longer.slice(3),
    ])
  })

  it('gives only the line of an error in text that is one file (paste/e), and goes on answering after it', async () => {
    await mount()
    await type(pasteFile('e-nested-too-deep.conf'))
    expect(paragraphs()).toEqual([
      'This page cannot judge this configuration.',
      'nginx.conf, line 35: Blocks are nested deeper than this page can read: 32 levels.',
    ])
    await type(pasteFile('a-fragment-server-only.conf'))
    expect(paragraphs()[0]).toBe('nginx 1.30 would refuse this configuration.')
  })

  it('shows no text that names twinx, for any sample at 1.24, 1.25 and 1.30', async () => {
    const all = [...folderSamples().map(dumpOf), ...pasteSamples().map(pasteFile)]
    await mount()
    for (const v of ['1.24', '1.25', '1.30']) {
      await choose(v)
      for (const text of all) {
        await type(text)
        expect($('cres').textContent).not.toMatch(/twinx/i)
      }
    }
    expect(ask).toHaveBeenCalledTimes(3 * all.filter((x) => x.trim() !== '').length)
    for (const L of ['en', 'ja'] as const) expect(JSON.stringify(strings[L].cc)).not.toMatch(/twinx/i)
  })

  it('shows only the answer to the latest input when the replies come out of order', async () => {
    const held: { q: Check; ok: (a: Answers['check']) => void }[] = []
    ask.mockImplementation((q) => new Promise((ok) => held.push({ q, ok })))
    await mount()
    await type(dumpOf('03-unclosed-block'))
    expect(paragraphs()).toEqual([t.cc.checking])
    await type(dumpOf('01-ok'))
    expect(held).toHaveLength(2)
    held[1].ok(checkByEngine(held[1].q))
    await tick()
    expect(paragraphs()).toEqual(['nginx 1.30 would accept this configuration.'])
    held[0].ok(checkByEngine(held[0].q))
    await tick()
    expect(paragraphs()).toEqual(['nginx 1.30 would accept this configuration.'])
    expect(list('Users and groups')).toEqual([user])
  })

  it('shows nothing when the box is emptied while an answer is pending', async () => {
    let answer = () => {}
    ask.mockImplementationOnce((q) => new Promise((ok) => (answer = () => ok(checkByEngine(q)))))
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
    expect(summary()).toBe('ほかに確かめていないこと（1 件）')
    expect(details()?.querySelector('p')?.textContent).toBe(
      'root で nginx -t を動かすとき、マシンにこのユーザーやグループがないと、エラーで止まります。',
    )
    expect(list('ユーザーとグループ')).toEqual(['/etc/nginx/nginx.conf の 1 行目：ユーザー nginx、グループ nginx'])
    await type(dumpOf('03-unclosed-block'))
    expect(paragraphs()).toEqual([
      'nginx 1.30 では、この設定を受け付けません。',
      '/etc/nginx/conf.d/site.conf の 8 行目：unexpected end of file, expecting "}"',
      '} が 1 つ足りません。最後まで閉じていないのは、1 行目の server { です。',
      '直し方：足りない } を足します。途中のブロックの閉じ忘れでも、このエラーになります。1 行目より後のブロックも確かめてください。',
    ])
    await type(dumpOf('02-typo'))
    expect(paragraphs()).toEqual(['nginx 1.30 では、この設定を受け付けません。'])
    expect(list('この nginx にない directive')).toEqual([
      '/etc/nginx/conf.d/site.conf の 5 行目：proxy_pas という directive はありません。proxy_pass の書き間違いではありませんか。',
    ])
    await type(dumpOf('08-lua-and-third-party'))
    expect(paragraphs()).toEqual(['モジュールを足していない nginx 1.30 では、この設定を受け付けません。'])
    expect(list('この nginx にない directive')).toEqual([
      '/etc/nginx/conf.d/site.conf の 5 行目：content_by_lua_block を使うには、nginx に Lua モジュール（lua-nginx-module）が要ります。',
      '/etc/nginx/conf.d/site.conf の 8 行目：js_content を使うには、nginx に njs モジュールが要ります。',
    ])
    await type(dumpOf('10-regex-not-readable'))
    expect(paragraphs()).toEqual([
      'このページでは判定できません。',
      '/etc/nginx/conf.d/site.conf の 4 行目：ブラウザでのチェックでは判定できません：^/(a)?(?(1)b|c)$',
    ])
    await type(dumpOf('09-cannot-judge-in-browser'))
    expect(paragraphs()).toEqual(['モジュールを足していない nginx 1.30 では、この設定を受け付けません。'])
    expect(list('この nginx にない directive')).toEqual([
      '/etc/nginx/conf.d/site.conf の 5 行目：image_filter を使うには、nginx に image_filter モジュールが要ります。',
      '/etc/nginx/conf.d/site.conf の 8 行目：xslt_stylesheet を使うには、nginx に xslt モジュールが要ります。',
    ])
    await type(nginxConf12)
    expect(list('読んでいない include')).toContain(
      'nginx.conf の 12 行目：/etc/nginx/sites-enabled/* に合うファイルは貼られていません。マシンにこれに合うファイルがあるなら、それも入っている nginx -T の出力を貼ってください。',
    )
    await type(dumpOf('06-easy-to-get-wrong'))
    expect(headings()).toEqual(['このサイトからの助言', 'ユーザーとグループ'])
    expect(heading('このサイトからの助言')?.nextElementSibling?.tagName).toBe('UL')
    await type(dumpOf('07-duplicate-server-name'))
    expect(list('nginx が出すメッセージ')).toEqual([
      'conflicting server name "example.com" on 0.0.0.0:80, ignored' +
        'example.com を、/etc/nginx/conf.d/site.conf の 1 行目、/etc/nginx/conf.d/site.conf の 6 行目の server に書いています。' +
        '同じポートでは、example.com で使われるのは先にある /etc/nginx/conf.d/site.conf の 1 行目の server だけです。' +
        '直し方：要らない server を消すか、server_name を別の名前に変えます。それぞれの設定が要るなら、1 つの server にまとめます。',
    ])
    await choose('1.25')
    await type(dumpOf('11-http2-on-listen'))
    expect(list('nginx が出すメッセージ')).toEqual([
      '/etc/nginx/conf.d/site.conf の 2 行目：the "listen ... http2" directive is deprecated, use the "http2" directive instead' +
        'listen に http2 を付ける書き方は、nginx 1.25.1 から古い書き方になりました。今はこのままでも動きます。' +
        '直し方：2 行目の listen から http2 を消し、同じ server の中に http2 on; を足します。',
    ])
    expect(list('directive が指すファイル')).toHaveLength(2)
    await type(pasteFile('e-nested-too-deep.conf'))
    expect(paragraphs()).toEqual([
      'このページでは判定できません。',
      'nginx.conf の 35 行目：ブロックの入れ子が深すぎて、このページでは読めません。32 段までです。',
    ])
    await type(pasteFile('a-fragment-server-only.conf'))
    expect(paragraphs()).toEqual([
      'nginx 1.25 では、この設定を受け付けません。',
      'nginx.conf の 1 行目："server" directive is not allowed here',
    ])
    await type(pasteFile('b-fragment-location-only.conf'))
    expect(paragraphs()).toEqual([
      'nginx 1.25 では、この設定を受け付けません。',
      'nginx.conf の 1 行目："location" directive is not allowed here',
    ])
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
