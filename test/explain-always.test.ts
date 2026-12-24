import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import type { AlwaysExplanation } from '../src/explain-always'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)

const FRAME = 'add_header X-Frame-Options DENY;'
const SNIFF = 'add_header X-Content-Type-Options nosniff;'
const FRAME_ALWAYS = 'add_header X-Frame-Options DENY always;'

const any = (more: Partial<AlwaysExplanation> = {}): AlwaysExplanation => ({
  kind: 'always',
  file: main,
  line: 4,
  headers: ['X-Frame-Options'],
  ...more,
})

const BOTH = ['X-Frame-Options', 'X-Content-Type-Options']

const found: [body: string, more?: Partial<AlwaysExplanation>][] = [
  [FRAME],
  [SNIFF, { headers: ['X-Content-Type-Options'] }],
  [`add_header Content-Security-Policy "default-src 'self'; img-src *";`, { headers: ['Content-Security-Policy'] }],
  ['add_header Strict-Transport-Security "max-age=31536000; includeSubDomains";', { headers: ['Strict-Transport-Security'] }],
  ['add_header Referrer-Policy no-referrer;', { headers: ['Referrer-Policy'] }],
  ['add_header Permissions-Policy "camera=()";', { headers: ['Permissions-Policy'] }],
  ['add_header x-frame-options DENY;', { headers: ['x-frame-options'] }],
  ['add_header X-FRAME-OPTIONS DENY;', { headers: ['X-FRAME-OPTIONS'] }],
  ['add_header "X-Frame-Options" "DENY";'],
  ["add_header 'X-Frame-Options' 'DENY';"],
  ['add_header X-Frame-Options $arg_u;'],
  ['add_header X-Frame-Options "always";'],
  [`location /a { ${FRAME} }`],
  [`location /a {\nlocation /a/b {\n${FRAME}\n}\n}`, { line: 6 }],
  [`location ~ ^/a {\n${FRAME}\n}`, { line: 5 }],
  [`location /a {\nif ($arg_u) {\n${FRAME}\n}\n}`, { line: 6 }],
  [`${FRAME}\n${SNIFF}`, { headers: BOTH }],
  [`${SNIFF}\n${FRAME}`, { headers: [...BOTH].reverse() }],
  [`${FRAME} ${SNIFF}`, { headers: BOTH }],
  [`${FRAME}\nlocation /a { }\n${SNIFF}`, { headers: BOTH }],
  [`${FRAME}\nadd_header X-Frame-Options SAMEORIGIN;`],
  [`${FRAME}\nadd_header X-Content-Type-Options nosniff always;`],
  [`${FRAME_ALWAYS}\n${SNIFF}`, { line: 5, headers: ['X-Content-Type-Options'] }],
  [`add_header X-Frame-Options "";\n${SNIFF}`, { line: 5, headers: ['X-Content-Type-Options'] }],
  [`add_header Vary Origin;\n${FRAME}`, { line: 5 }],
  [`${FRAME_ALWAYS}\nlocation /a { ${FRAME} }`, { line: 5 }],
  [`include a.conf; ${FRAME}`],
  [`include a/*.conf; location /a { include b.conf; ${FRAME} }`],
]

const quiet = [
  FRAME_ALWAYS,
  'add_header X-Frame-Options DENY "always";',
  'add_header x-frame-options DENY always;',
  `${FRAME_ALWAYS} add_header X-Content-Type-Options nosniff always;`,
  `location /a { ${FRAME_ALWAYS} if ($arg_u) { ${FRAME_ALWAYS} } }`,
  'add_header X-Frame-Options "";',
  "add_header X-Frame-Options '';",
  'add_header X-Frame-Options "" always;',
  'add_header Vary Origin;',
  'add_header Cache-Control no-store;',
  'add_header X-XSS-Protection 0;',
  'add_header X-Frame-Options-A DENY;',
  'add_trailer X-Frame-Options DENY;',
  'proxy_set_header X-Frame-Options DENY;',
  'include a.conf;',
]

describe.each(['1.18', '1.30'])('a header that error responses do not get, on nginx %s', (nginx) => {
  it.each(found)('is reported: %s', (body, more) => {
    const text = inServer(body)
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.always).toEqual([any(more)])
      expect(checkView(answer).always).toEqual(answer.always)
    }
  })

  it.each(quiet)('is left alone: %s', (body) => {
    const answer = answerOf(inServer(body), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('always')
    expect(checkView(answer).always).toEqual([])
  })

  it('is reported in http', () => {
    const answer = answerOf(inHttp(`${FRAME}\n${SNIFF}\nserver { }`), nginx)
    expect(answer.error).toBeNull()
    expect(answer.always).toEqual([any({ line: 3, headers: BOTH })])
  })

  it('is reported for each block', () => {
    const answer = answerOf(inServer(`${FRAME}\nlocation /a {\n${FRAME}\n${SNIFF}\nif ($arg_u) {\n${SNIFF}\n}\n}`), nginx)
    expect(answer.error).toBeNull()
    expect(answer.always).toEqual([any(), any({ line: 6, headers: BOTH }), any({ line: 9, headers: ['X-Content-Type-Options'] })])
  })

  it('is reported for each block of one line', () => {
    const answer = answerOf(inServer(`location /a { ${FRAME} } location /b { ${SNIFF} }`), nginx)
    expect(answer.error).toBeNull()
    expect(answer.always).toEqual([any(), any({ headers: ['X-Content-Type-Options'] })])
  })

  it('is reported for each file that the lines of a block come from', () => {
    const files = {
      [main]: inServer(`include a.conf;\n${FRAME}\nadd_header Referrer-Policy no-referrer;`),
      'a.conf': `\n${SNIFF}\n${FRAME}\n`,
    }
    const answer = answerOf(files, nginx)
    expect(answer.error).toBeNull()
    expect(answer.always).toEqual([
      any({ line: 5, headers: ['X-Frame-Options', 'Referrer-Policy'] }),
      any({ file: 'a.conf', line: 2, headers: [...BOTH].reverse() }),
    ])
  })

  it.each([
    'server { listen 81; include a.conf; }\nserver { listen 82; include a.conf; }',
    'server { include a.conf; location /a { include a.conf; } }',
    'server { include a.conf; include a.conf; }',
  ])('is reported once for a file included twice: %s', (body) => {
    const answer = answerOf({ [main]: inHttp(body), 'a.conf': `\n${FRAME}\n${SNIFF}\n` }, nginx)
    expect(answer.error).toBeNull()
    expect(answer.always).toEqual([any({ file: 'a.conf', line: 2, headers: BOTH })])
  })

  it('is reported next to an unrelated error, but not at the place of one', () => {
    const answer = answerOf(inServer(`${FRAME}\ngzip maybe;`), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.always).toEqual([any()])
    expect(answerOf(inServer(`gzip maybe; ${FRAME}`), nginx)).not.toHaveProperty('always')
    expect(answerOf(inServer(`gzip maybe; ${FRAME}\n${SNIFF}`), nginx).always).toEqual([
      any({ line: 5, headers: ['X-Content-Type-Options'] }),
    ])
  })

  it('is left alone in an if of a server, where nginx takes no add_header', () => {
    const answer = answerOf(inServer(`gzip maybe;\nif ($arg_u) {\n${FRAME}\n}`), nginx)
    expect(answer.error).not.toBeNull()
    expect(answer).not.toHaveProperty('always')
  })
})
