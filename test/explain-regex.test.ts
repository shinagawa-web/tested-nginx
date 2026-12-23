import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { RegexErrorExplanation } from '../src/explain-regex'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })

type Cause = RegexErrorExplanation['cause']
const SIGNS = { 'no-close': '(', 'no-bracket': '[', 'no-open': ')', repeat: '*' }
const wrong = (cause: Cause, regex: string, fixed: string | null = null, more: Partial<RegexErrorExplanation> = {}) => ({
  kind: 'regex-error',
  cause,
  regex,
  sign: SIGNS[cause],
  line: 4,
  file: main,
  fixed,
  ...more,
})

const MESSAGES: Record<string, Record<Cause, string>> = {
  '1.18': {
    'no-close': 'pcre_compile() failed: missing )',
    'no-bracket': 'pcre_compile() failed: missing terminating ] for character class',
    'no-open': 'pcre_compile() failed: unmatched parentheses',
    repeat: 'pcre_compile() failed: nothing to repeat',
  },
  '1.30': {
    'no-close': 'pcre2_compile() failed: missing closing parenthesis',
    'no-bracket': 'pcre2_compile() failed: missing terminating ] for character class',
    'no-open': 'pcre2_compile() failed: unmatched closing parenthesis',
    repeat: 'pcre2_compile() failed: quantifier does not follow a repeatable item',
  },
}

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ what: string; given: string | Files; explanation: ReturnType<typeof wrong> }>([
    { what: '( in location', given: inServer('location ~ ^/(a {\n}'), explanation: wrong('no-close', '^/(a') },
    { what: '( in rewrite', given: inServer('rewrite ^/((a) /b;'), explanation: wrong('no-close', '^/((a)') },
    { what: '( in if', given: inServer('if ($uri ~ ^/(a|b) {\nreturn 404;\n}'), explanation: wrong('no-close', '^/(a|b') },
    { what: '( in server_name', given: inServer('server_name ~^(a;'), explanation: wrong('no-close', '^(a') },
    { what: '[', given: inServer('location ~ ^/[a-z {\n}'), explanation: wrong('no-bracket', '^/[a-z') },
    {
      what: 'one ) too many',
      given: inServer('location ~ \\.php)$ {\n}'),
      explanation: wrong('no-open', '\\.php)$', 'location ~ \\.php$ {'),
    },
    {
      what: 'one ) too many in if',
      given: inServer('if ($uri ~ ^/a)) {\nreturn 404;\n}'),
      explanation: wrong('no-open', '^/a)', 'if ($uri ~ ^/a) {'),
    },
    { what: 'a ) after a pair', given: inServer('location ~ ^/(a))$ {\n}'), explanation: wrong('no-open', '^/(a))$') },
    { what: 'a ) after a choice', given: inServer('location ~ a|b)$ {\n}'), explanation: wrong('no-open', 'a|b)$') },
    { what: 'a wildcard', given: inServer('location ~* *.mp4$ {\n}'), explanation: wrong('repeat', '*.mp4$', 'location ~* \\.mp4$ {') },
    {
      what: 'a wildcard in quotes, before a group',
      given: inServer('location ~ "*.(a|b)$" { root /x; }'),
      explanation: wrong('repeat', '*.(a|b)$', 'location ~ "\\.(a|b)$" { root /x; }'),
    },
    {
      what: 'a wildcard in if',
      given: inServer('if ($uri ~ *.php) { return 404; }'),
      explanation: wrong('repeat', '*.php', 'if ($uri ~ \\.php) { return 404; }'),
    },
    { what: 'a wildcard in map', given: inHttp('map $uri $x {\n~**.jpg 1;\n}'), explanation: wrong('repeat', '*.jpg', '~*\\.jpg 1;') },
    {
      what: 'a wildcard on a line of its own',
      given: inServer('location\n~\n*.mp4$ {\n}'),
      explanation: wrong('repeat', '*.mp4$', '\\.mp4$ {', { line: 6 }),
    },
    { what: '* before a letter', given: inServer('location ~ *a {\n}'), explanation: wrong('repeat', '*a') },
    { what: '*.*', given: inServer('location ~ *.* {\n}'), explanation: wrong('repeat', '*.*') },
    { what: '* in a group', given: inServer('location ~ (*.mp4) {\n}'), explanation: wrong('repeat', '(*.mp4)') },
    { what: '+', given: inServer('location ~ +a {\n}'), explanation: wrong('repeat', '+a', null, { sign: '+' }) },
    {
      what: 'an included file given as bytes',
      given: {
        [main]: inServer('include a.conf;'),
        'a.conf': [...new TextEncoder().encode('# あ\nlocation ~ *.あ|*.い {}\nlocation ~ b {}')],
      },
      explanation: wrong('repeat', '*.あ|*.い', null, { file: 'a.conf', line: 2 }),
    },
    {
      what: 'a wildcard before letters that are not ASCII, as bytes',
      given: { [main]: [...new TextEncoder().encode(inServer('location ~ *.a(あ)$ {\n}'))] },
      explanation: wrong('repeat', '*.a(あ)$', 'location ~ \\.a(あ)$ {'),
    },
  ])('explains a regex that cannot be read: $what', ({ given, explanation }) => {
    const { error, explanation: found } = answerOf(given, nginx)
    expect(error?.message.startsWith(`${MESSAGES[nginx][explanation.cause]} in "${explanation.regex}"`)).toBe(true)
    expect(found).toEqual(explanation)
  })

  it.each([
    { what: 'a space in a group', body: 'rewrite ^/(a b) /c;', cause: 'no-close' as const },
    { what: 'a space in a character class', body: 'rewrite ^/[a b] /c;', cause: 'no-bracket' as const },
  ])('does not say that a sign is missing when it is after a space: $what', ({ body, cause }) => {
    const { error, explanation } = answerOf(inServer(body), nginx)
    expect(error?.message.startsWith(MESSAGES[nginx][cause])).toBe(true)
    expect(explanation).toBeUndefined()
  })

  it('says nothing about other errors in a regex', () => {
    const { error, explanation } = answerOf(inServer('location ~ [z-a] {\n}'), nginx)
    expect(error?.message).toContain('range out of order in character class')
    expect(explanation).toBeUndefined()
  })

  it.each(['\\.mp4$', '.*\\.mp4$', '^/(a|b)$', '^/a\\)$', '[)]'])('says nothing about %s', (regex) => {
    const { error, explanation } = answerOf(inServer(`location ~ ${regex} {\n}`), nginx)
    expect([error, explanation]).toEqual([null, undefined])
  })

  it('keeps the explanation of a regex that needs quotes', () => {
    expect(answerOf(inServer('location ~ ^/a{2}$ {\n}'), nginx).explanation).toMatchObject({ kind: 'syntax', cause: 'regex-brace' })
  })
})
