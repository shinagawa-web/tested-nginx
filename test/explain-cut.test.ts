import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'

const main = 'nginx.conf'
const events = 'events {}\n'
const inHttp = (body: string) => `${events}http {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })

const BREAKS = [
  { how: 'a missing "}"', broken: (text: string) => text.replace(/\}\n$/, '') },
  { how: 'one "}" too many', broken: (text: string) => `${text}}\n` },
  { how: 'an unclosed quote', broken: (text: string) => text.replace('root /b;', 'root "/b;') },
  { how: 'a missing ";"', broken: (text: string) => text.replace('root /b;', 'root /b') },
]
const [MISSING, EXTRA, QUOTE, SEMICOLON] = BREAKS

const REST = 'location /rest {\nroot /b;\n}'
const IMMEDIATE = [
  { what: 'location in http', text: inHttp(`location / {\n}\nserver {\n${REST}\n}`), kind: 'wrong-place' },
  { what: 'stream in http', text: inHttp(`stream {\n}\nserver {\n${REST}\n}`), kind: 'wrong-place' },
  { what: 'an unknown log format', text: inServer(`access_log /a main;\naccess_log /b main;\n${REST}`), kind: 'undefined-name' },
  { what: 'a path in a regex location', text: inServer(`location ~ a {\nproxy_pass http://a/b/;\n}\n${REST}`), kind: 'proxy-pass-uri' },
  { what: 'rewrite with one value', text: inServer(`rewrite ^/a;\n${REST}`), kind: 'value-count' },
  { what: 'proxy_pass without http://', text: inServer(`location / {\nproxy_pass localhost:80;\n}\n${REST}`), kind: 'address' },
  { what: 'an empty upstream', text: inHttp(`upstream a {\n}\nupstream b {\n}\nserver {\n${REST}\n}`), kind: 'address' },
]
const IN_IF = [
  { what: 'try_files in an if', text: inServer(`location / {\nif ($uri) {\ntry_files $uri =404;\n}\n}\n${REST}`), kind: 'wrong-place' },
  { what: 'add_header in an if', text: inServer(`if ($uri) {\nadd_header a b;\n}\n${REST}`), kind: 'wrong-place' },
]
const AT_THE_END = [
  { what: 'fastcgi_pass without upstream', text: inServer(`location / {\nfastcgi_pass php;\n}\n${REST}`), kind: 'address' },
  { what: 'an unknown cache zone', text: inServer(`location / {\nproxy_cache one;\n}\n${REST}`), kind: 'undefined-name' },
  { what: 'a server without a certificate', text: inServer(`listen 443 ssl;\n${REST}`), kind: 'no-certificate' },
]
const brokenBy = <T extends object>(cases: T[], breaks: typeof BREAKS) => cases.flatMap((one) => breaks.map((b) => ({ ...one, ...b })))

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each([...brokenBy([...IMMEDIATE, ...IN_IF], BREAKS), ...brokenBy(AT_THE_END, [EXTRA])])(
    'explains $what followed by $how as if the rest were right',
    ({ text, kind, broken }) => {
      expect(broken(text)).not.toBe(text)
      const right = answerOf(text, nginx)
      const answer = answerOf(broken(text), nginx)
      expect(right.explanation?.kind).toBe(kind)
      expect(answer.error).toEqual(right.error)
      expect(answer.explanation).toEqual(right.explanation)
    },
  )

  it.each([
    { what: 'try_files', text: inServer('location / {\nif ($uri) {\ntry_files $uri =404;\n}\n}\nroot /b;') },
    { what: 'add_header', text: inServer('if ($uri) {\nadd_header a b;\n}\nroot /b;') },
  ])('keeps saying that the if is not closed when a "}" more before $what would do', ({ text }) => {
    expect(answerOf(MISSING.broken(text), nginx).explanation?.kind).toBe('unclosed-block')
  })

  it.each(BREAKS)('explains an error after a Lua block and before $how', ({ broken }) => {
    const text = inServer(`location /lua {\ncontent_by_lua_block { x = "}" }\n}\nrewrite ^/a;\n${REST}`)
    const right = answerOf(text, nginx)
    const answer = answerOf(broken(text), nginx)
    expect(right.explanation?.kind).toBe('value-count')
    expect(answer.error).toEqual(right.error)
    expect(answer.explanation).toEqual(right.explanation)
  })

  it.each(brokenBy(AT_THE_END, [MISSING, QUOTE, SEMICOLON]))('explains $how, where nginx stops, and not $what', ({ text, broken }) => {
    const answer = answerOf(broken(text), nginx)
    expect(answer.error?.message).toMatch(/^unexpected /)
    expect(['missing-brace', 'syntax', 'missing-semicolon']).toContain(answer.explanation?.kind)
  })

  it.each([
    { what: 'a log_format', text: `${events}http {\naccess_log /a main;\nlog_format main a;\nserver {\nroot "/b;\n}\n}\n` },
    { what: 'a misspelled log_format', text: `${events}http {\naccess_log /a main;\nlog_fromat main a;\nserver {\nroot "/b;\n}\n}\n` },
    { what: 'an upstream', text: `${inServer('location / {\nfastcgi_pass php;\n}\n}')}upstream php {\nserver a:1;\n}\n}\n` },
    { what: 'an upstream with a similar name', text: `${inServer('location / {\nfastcgi_pass php;\n}\n}')}upstream php1 {\n}\n}\n` },
    {
      what: 'the upstream of a proxy_pass without http://',
      text: `${inServer('location / {\nproxy_pass web:80;\n}')}upstream web {\nserver "a;\n}\n`,
    },
    {
      what: 'a cache zone',
      text: `${inServer('location / {\nproxy_cache one;\n}\n}')}proxy_cache_path /p keys_zone=one:1m;\n}\n`,
    },
    { what: 'a certificate', text: `${inServer('listen 443 ssl;\n}')}ssl_certificate a;\nssl_certificate_key b;\n}\n` },
    {
      what: 'a rewrite with break',
      text: `${events}http {\nserver {\nlocation ~ a {\nproxy_pass http://a/b/;\nrewrite ^ /c break;\nroot "/b;\n}\n}\n}\n`,
    },
  ])('says nothing when $what stands in the part that is not read', ({ text }) => {
    const answer = answerOf(text, nginx)
    expect(answer.error?.line).not.toBeNull()
    expect(answer).not.toHaveProperty('explanation')
  })

  it('says nothing when a file included further down has the log_format', () => {
    const text = `${events}http {\naccess_log /a main;\ninclude log.conf;\nserver {\nroot "/b;\n}\n}\n`
    expect(answerOf({ [main]: text, 'log.conf': 'log_format main a;\n' }, nginx)).not.toHaveProperty('explanation')
    expect(answerOf({ [main]: text, 'log.conf': 'log_format other a;\n' }, nginx).explanation).toMatchObject({ name: 'main', later: null })
  })

  it.each([
    { what: 'closes http too early', text: `${events}http {\nserver {\n}\n}\nlocation / {\n}\n}\n` },
    { what: 'closes server too early', text: `${events}http {\nserver {\nlocation /a {\n}\n}\nlocation / {\n}\n}\n}\n` },
    { what: 'closes http too early, with a quote', text: `${events}http {\nserver {\n}\n}\nlocation / {\nroot "/b;\n}\n}\n` },
    { what: 'is missing before it, with a quote', text: `${events}http {\nserver {\nlocation / {\nserver {\nroot "/b;\n}\n}\n}\n` },
  ])('does not say where a block goes when a "}" $what', ({ text }) => {
    const answer = answerOf(text, nginx)
    expect(answer.error?.message).toMatch(/directive is not allowed here$/)
    expect(answer).not.toHaveProperty('explanation')
  })

  it('explains an error in an included file that is broken further down', () => {
    const files = (rest: string) => ({ [main]: inHttp('include a.conf;'), 'a.conf': `server {\nrewrite ^/a;\n${rest}\n}\n` })
    const right = answerOf(files('root /b;'), nginx)
    expect(right.explanation).toMatchObject({ kind: 'value-count' })
    for (const rest of ['root "/b;', 'root /b', 'root /b;\n}']) {
      const { error, explanation } = answerOf(files(rest), nginx)
      expect({ error, explanation }).toEqual({ error: right.error, explanation: right.explanation })
    }
  })

  it('explains an error before the include of a broken file', () => {
    const files = { [main]: inServer('rewrite ^/a;\ninclude a.conf;'), 'a.conf': 'root "/b;\n' }
    expect(answerOf(files, nginx).explanation).toMatchObject({ kind: 'value-count', directive: 'rewrite' })
  })

  it('says nothing about an included file when the file that includes it is broken', () => {
    const files = { [main]: EXTRA.broken(inHttp('include a.conf;')), 'a.conf': 'server {\nrewrite ^/a;\n}\n' }
    const answer = answerOf(files, nginx)
    expect(answer.error).toMatchObject({ file: 'a.conf', line: 2 })
    expect(answer).not.toHaveProperty('explanation')
  })

  it.each([
    { what: 'a comment with braces and a quote', before: `# { " ' }` },
    { what: 'quotes with braces', before: `add_header a "} {{";\nadd_header b '}';` },
    { what: 'a regex with braces', before: 'location ~ "a{2}" {\n}' },
    { what: 'other statements on its line', before: 'root /a; index a; location /c { root /d; }', sep: ' ' },
    { what: 'a file given as bytes', before: '# あ {', bytes: true },
  ])('finds the place to cut after $what', ({ before, sep = '\n', bytes }) => {
    const given = (text: string) => ({ [main]: bytes ? Array.from(new TextEncoder().encode(text)) : text })
    const text = inServer(`${before}${sep}rewrite ^/a; gzip on;\n${REST}`)
    const right = answerOf(given(text), nginx)
    expect(right.explanation).toMatchObject({ kind: 'value-count', directive: 'rewrite' })
    for (const { broken } of BREAKS) expect(answerOf(given(broken(text)), nginx).explanation).toEqual(right.explanation)
  })

  it.each(['user a;\nserver {\n}\n', 'server {\nuser a;\n}\n'])('explains a wrong place in text that also lacks a "}": %j', (body) => {
    expect(answerOf(`${events}http {\n${body}`, nginx).explanation).toMatchObject({
      kind: 'wrong-place',
      directive: 'user',
      outsideToo: true,
    })
  })
})

it('says nothing about spdy when http2 stands in the part that is not read', () => {
  const text = (rest: string) => `${events}http {\nserver {\nlisten 443 ssl spdy;\n${rest}\nroot "/b;\n}\n}\n`
  expect(answerOf(text('gzip on;'), '1.30').explanation).toMatchObject({ cause: 'spdy', addHttp2: true })
  expect(answerOf(text('http2 on;'), '1.30')).not.toHaveProperty('explanation')
})
