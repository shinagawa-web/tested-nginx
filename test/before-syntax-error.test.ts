import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'

const main = 'nginx.conf'
const http = 'events {}\nhttp {\ninclude mime.types;\n'
const server = `${http}server {\n`
const REST = 'location /rest {\nroot /b;\n}\n'
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const bytes = (text: string) => new TextEncoder().encode(text)

const BREAKS = [
  { how: 'a missing "}"', broken: (text: string) => text.replace(/\}\n$/, '') },
  { how: 'one "}" too many', broken: (text: string) => `${text}}\n` },
  { how: 'a missing ";" before a "}"', broken: (text: string) => text.replace('root /b;', 'root /b') },
  { how: 'an unclosed quote', broken: (text: string) => text.replace('root /b;', 'root "/b;') },
  { how: 'a missing "{"', broken: (text: string) => text.replace('/rest {', '/rest') },
]

const EARLIER = [
  {
    text: `${server}location / {\ntry_files $uri;\n}\n${REST}}\n}\n`,
    line: 6,
    message: 'invalid number of arguments in "try_files" directive',
  },
  { text: `${server}location / {\nproxy_pass 127.0.0.1;\n}\n${REST}}\n}\n`, line: 6, message: 'invalid URL prefix' },
  {
    text: `${http}upstream a {\nlocation / {\n}\n}\nserver {\n${REST}}\n}\n`,
    line: 5,
    message: '"location" directive is not allowed here',
  },
  { text: `${http}location / {\n}\nserver {\n${REST}}\n}\n`, line: 4, message: '"location" directive is not allowed here' },
  { text: `${server}...;\n${REST}}\n}\n`, line: 5, message: 'unknown directive "..."' },
  { text: `${server}server_name ****.com;\n${REST}}\n}\n`, line: 5, message: 'server name "****.com" is invalid' },
  { text: `${server}gzip maybe;\n${REST}}\n}\n`, line: 5, message: 'invalid value "maybe" in "gzip" directive, it must be "on" or "off"' },
  { text: `${server}root /a;\nroot /c;\n${REST}}\n}\n`, line: 6, message: '"root" directive is duplicate' },
  { text: `${server}location /a {\n}\nlocation /a {\n}\n${REST}}\n}\n`, line: 7, message: 'duplicate location "/a"' },
  { text: `server {\n${REST}}\n`, line: 1, message: '"server" directive is not allowed here' },
]

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each(EARLIER.flatMap((one) => BREAKS.map((b) => ({ ...one, ...b }))))(
    'gives $message on line $line and not $how further down',
    ({ text, line, message, broken }) => {
      expect(broken(text)).not.toBe(text)
      const right = answerOf(text, nginx)
      expect(right.error).toEqual({ file: main, line, message })
      for (const given of [broken(text), { [main]: bytes(broken(text)) }]) {
        const { error, explanation, warnings } = answerOf(given, nginx)
        expect({ error, explanation, warnings }).toEqual({ error: right.error, explanation: right.explanation, warnings: right.warnings })
      }
    },
  )

  it.each(BREAKS)('leaves $how as it is when nothing before it is wrong', ({ broken }) => {
    const answer = answerOf(broken(`${server}gzip on;\n${REST}}\n}\n`), nginx)
    expect(answer.error?.message).toMatch(/^unexpected |has no opening "\{"$/)
    expect(answer.explanation).toBeDefined()
  })

  it.each([
    { what: 'an upstream with no server', body: 'upstream a {\n}\n' },
    { what: 'a certificate that is missing', body: 'server {\nlisten 443 ssl;\n}\n' },
    { what: 'an unknown variable', body: 'log_format a $nope;\n' },
    { what: 'an unknown log format', body: 'access_log /a nope;\n' },
    { what: 'an unknown zone', body: 'limit_req zone=nope;\n' },
    { what: 'a server name used twice', body: 'server {\nserver_name a;\n}\nserver {\nserver_name a;\n}\n' },
    { what: 'listen options given twice', body: 'server {\nlisten 80 default_server;\n}\nserver {\nlisten 80 default_server;\n}\n' },
    { what: 'a directive that may be of a module', body: 'foo_bar on;\n' },
    { what: 'a misspelled directive', body: 'gzipp on;\n' },
  ])('keeps the syntax error after $what', ({ body }) => {
    const answer = answerOf(`${http}${body}server {\n${REST}}\n`, nginx)
    expect(answer.error?.message).toBe('unexpected end of file, expecting "}"')
    expect(answer.explanation?.kind).toBe('missing-brace')
  })

  it('does not take an error that stands after the syntax error', () => {
    for (const text of [`${server}root /a\n}\ngzip maybe;\n}\n`, `${server}}\n}\n}\nuser a b c;\n`])
      expect(answerOf(text, nginx).error?.message).toBe('unexpected "}"')
  })

  it('gives a missing "{" before a "}" too many', () => {
    const answer = answerOf(`${server}location /rest\nroot /b;\n}\n}\n}\n`, nginx)
    expect(answer).toMatchObject({
      error: { file: main, line: 6, message: 'directive "location" has no opening "{"' },
      explanation: { kind: 'open-brace' },
    })
  })

  it('follows the order of the includes', () => {
    const include = 'include a.conf;\n'
    const wrong = 'gzip maybe;\n'
    const end = 'unexpected end of file, expecting ";" or "}"'
    const inMain = (before: string, after = '') => `${server}${before}${include}${after}}\n}\n`
    expect(answerOf({ [main]: inMain(wrong), 'a.conf': 'root /a' }, nginx).error).toMatchObject({ file: main, line: 5 })
    expect(answerOf({ [main]: inMain('', wrong), 'a.conf': 'root /a' }, nginx).error).toMatchObject({ file: 'a.conf', message: end })
    expect(answerOf({ [main]: inMain('', 'root /a\n'), 'a.conf': `\n${wrong}` }, nginx).error).toMatchObject({ file: 'a.conf', line: 2 })
    expect(answerOf({ [main]: inMain(''), 'a.conf': `\n\n${wrong}root /a` }, nginx).error).toMatchObject({ file: 'a.conf', line: 3 })
  })
})

it('gives a directive that this version of nginx no longer has', () => {
  const text = `${server}ssl on;\n${REST}}\n`
  expect(answerOf(text, '1.30')).toMatchObject({
    error: { file: main, line: 5, message: 'unknown directive "ssl"' },
    explanation: { kind: 'ssl-on' },
  })
  expect(answerOf(text, '1.18').error?.message).toBe('unexpected end of file, expecting "}"')
})
