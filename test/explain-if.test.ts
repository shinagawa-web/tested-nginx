import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)

const DO = ' { return 404; }'
type Case = [condition: string, message: string, cause: string, value: string, fixed: string | null, how?: string]

const conditions: Case[] = [
  ['if($uri = /a)', 'unknown directive "if($uri"', 'no-space', 'if(', 'if ($uri = /a)'],
  ['if($uri)', 'unknown directive "if($uri)"', 'no-space', 'if(', 'if ($uri)'],
  ['if($uri == /a)', 'unknown directive "if($uri"', 'no-space', 'if(', 'if ($uri = /a)'],
  ['if($uri ~ ^/a{2}$)', 'unknown directive "if($uri"', 'no-space', 'if(', null],
  ['if ($uri == /a)', 'unexpected "==" in condition', 'double-equals', '==', 'if ($uri = /a)'],
  ['if ($uri === /a)', 'unexpected "===" in condition', 'double-equals', '===', 'if ($uri = /a)'],
  ['if ($uri == "")', 'unexpected "==" in condition', 'double-equals', '==', 'if ($uri = "")'],
  ['if ($uri==/a)', 'unknown "uri==/a" variable', 'double-equals', '==', 'if ($uri = /a)'],
  ['if ($uri > /a)', 'unexpected ">" in condition', 'comparison', '>', null],
  ['if ($uri < 3)', 'unexpected "<" in condition', 'comparison', '<', null],
  ['if ($uri >= 3)', 'unexpected ">=" in condition', 'comparison', '>=', null],
  ['if ($uri <= 3)', 'unexpected "<=" in condition', 'comparison', '<=', null],
  ['if ($uri = /a && $host = b)', 'invalid condition "$uri"', 'and-or', '&&', null, 'map'],
  ['if ($uri = /a and $host = b)', 'invalid condition "$uri"', 'and-or', 'and', null, 'map'],
  ['if ($uri = /a) && ($host = b)', 'invalid condition "$uri"', 'and-or', '&&', null, 'map'],
  ['if ($uri = /a || $host = b)', 'invalid condition "$uri"', 'and-or', '||', null, 'map'],
  ['if ($uri && $host)', 'unexpected "&&" in condition', 'and-or', '&&', null, 'map'],
  ['if (-f $uri && $host)', 'invalid condition "-f"', 'and-or', '&&', null],
  ['if ($host = a.com || $host = b.com)', 'invalid condition "$host"', 'and-or', '||', 'if ($host ~ ^(a\\.com|b\\.com)$)'],
  ['if ($host = a or $host = "b" or $host = c)', 'invalid condition "$host"', 'and-or', 'or', 'if ($host ~ ^(a|b|c)$)'],
  ['if ($uri = /a b)', 'invalid condition "$uri"', 'spaces', '/a b', 'if ($uri = "/a b")'],
  ['if ($uri ~ (a b"x|c))', 'invalid condition "$uri"', 'spaces', '(a b"x|c)', `if ($uri ~ '(a b"x|c)')`],
  ['if (!$uri)', 'invalid condition "!$uri"', 'not', '$uri', 'if ($uri = "")', 'zero'],
  ['if (!$uri = /a)', 'invalid condition "!$uri"', 'not', '$uri', 'if ($uri != /a)'],
  ['if (!$uri ~ a)', 'invalid condition "!$uri"', 'not', '$uri', 'if ($uri !~ a)'],
  ['if (uri = /a)', 'invalid condition "uri"', 'no-dollar', 'uri', 'if ($uri = /a)'],
  ['if ("$uri" = "/a")', 'invalid condition ""$uri""', 'quoted-variable', '$uri', 'if ($uri = "/a")'],
  ['if ("$uri" = "/a && b")', 'invalid condition ""$uri""', 'quoted-variable', '$uri', 'if ($uri = "/a && b")'],
  ['if (($uri = /a))', 'invalid condition "($uri"', 'extra-paren', '(($uri = /a))', 'if ($uri = /a)'],
  ['if $uri', 'invalid condition "$uri"', 'no-paren', '$uri', 'if ($uri)'],
  ['if $uri ~ ^/(a|b)', 'invalid condition "$uri"', 'no-paren', '$uri ~ ^/(a|b)', 'if ($uri ~ ^/(a|b))'],
  ['if ($uri = /a', 'invalid condition "/a"', 'no-paren', '($uri = /a', 'if ($uri = /a)'],
  ['if ($uri=/a)', 'unknown "uri=/a" variable', 'operator-space', '=', 'if ($uri = /a)'],
  ['if ($uri!=/a)', 'unknown "uri!=/a" variable', 'operator-space', '!=', 'if ($uri != /a)'],
  ['if ($uri~/a)', 'unknown "uri~/a" variable', 'operator-space', '~', 'if ($uri ~ /a)'],
  ['if ($uri= /a)', 'invalid condition "$uri="', 'operator-space', '=', 'if ($uri = /a)'],
  ['if ($uri =/a)', 'invalid condition "$uri"', 'operator-space', '=', 'if ($uri = /a)'],
]

const IF = `if ($uri = /a)${DO}`
const statements: Case[] = [
  ...conditions.map(([written, message, cause, value, fixed, how]): Case => [
    written + DO,
    message,
    cause,
    value,
    fixed && fixed + DO,
    how,
  ]),
  [`${IF} else { return 403; }`, 'unknown directive "else"', 'else', 'else', null, 'after'],
  ['if ($uri = /a) { rewrite ^ /b permanent; } else { return 403; }', 'unknown directive "else"', 'else', 'else', null, 'after'],
  ['if ($uri = /a) { rewrite ^/a /b redirect; } else { return 403; }', 'unknown directive "else"', 'else', 'else', null, 'opposite'],
  ['if ($uri = /a) { set $a 1; } else { set $a 2; }', 'unknown directive "else"', 'else', 'else', null, 'opposite'],
  [`${IF} elseif ($uri = /b) { return 403; }`, 'unknown directive "elseif"', 'else', 'elseif', null, 'opposite'],
  [`${IF} else if ($uri = /b) { return 403; }`, 'unknown directive "else"', 'else', 'else if', null, 'opposite'],
  ['if ($uri = /a) return 404;', 'directive "if" has no opening "{"', 'no-block', 'return 404', IF],
]

const said = ([, , cause, value, fixed, how]: Case, line: number, file = main) => ({
  kind: 'if',
  cause,
  line,
  file,
  value,
  fixed,
  ...(how && { how }),
})

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each(statements)('explains %s', (...one) => {
    const [body, message] = one
    const { error, explanation, refused, notes } = answerOf(inServer(body), nginx)
    expect(error?.message).toBe(message)
    expect(refused).toBe(true)
    expect(notes).toEqual([])
    expect(explanation).toEqual(said(one, 4))
    const bytes = new TextEncoder().encode(inServer(`# \u65e5\u672c\n${body}`))
    expect(answerOf({ [main]: bytes }, nginx).explanation).toEqual(said(one, 5))
  })

  it.each(statements)('explains %s in an included file', (...one) => {
    const files = { [main]: inHttp('include a.conf;'), 'a.conf': `\nserver {\n${one[0]}\n}\n` }
    expect(answerOf(files, nginx).explanation).toEqual(said(one, 3, 'a.conf'))
  })

  it.each(statements)('explains %s in a location', (...one) => {
    expect(answerOf(inServer(`location / {\n${one[0]}\n}`), nginx).explanation).toEqual(said(one, 5))
  })

  it.each(statements.flatMap(([body, , , , fixed]) => (fixed === null ? [] : [[body, fixed]])))('takes %s once it is %s', (_, fixed) => {
    expect(answerOf(inServer(fixed), nginx)).toMatchObject({ error: null, refused: false })
  })

  it.each([
    'if ($uri = /a){ return 404; }',
    'if ( $uri = /a ) { return 404; }',
    'if ($uri != "") { return 404; }',
    'if ($uri = "") { return 404; }',
    'if ($uri ~ ^/(a|b)) { return 404; }',
    'if (!-f $uri) { return 404; }',
    'if ($uri = "/a b") { return 404; }',
    'if ($http_x=a) { return 404; }',
    '# if($uri = /a) { } else { }',
    'add_header A "if($uri = /a) { } else { }";',
    'content_by_lua_block { if(x == 1) then y() else z() end }',
  ])('accepts %s', (body) => {
    const { error, explanation } = answerOf(inServer(`location / {\n${body}\n}`), nginx)
    expect(error).toBeNull()
    expect(explanation).toBeUndefined()
  })

  it('takes "else" in a map for a value', () => {
    expect(answerOf(inHttp('map $uri $a { else 1; }'), nginx).error).toBeNull()
  })

  it.each([
    'if ($uri ! ~ a) { return 404; }',
    'if (foo = /a) { return 404; }',
    'if ($uri = /a;) { return 404; }',
    'if ($uri = "a" b) { return 404; }',
  ])('says nothing about %s', (body) => {
    const { error, explanation } = answerOf(inServer(body), nginx)
    expect(error).not.toBeNull()
    expect(explanation).toBeUndefined()
  })

  it('leaves the missing ";" before an if alone', () => {
    expect(answerOf(inServer(`root /x\n${IF}`), nginx).explanation).toMatchObject({ kind: 'missing-semicolon', line: 4, fixed: 'root /x;' })
  })

  it('leaves a regular expression with braces alone', () => {
    expect(answerOf(inServer('if ($uri ~ ^/a{2}$) { return 404; }'), nginx).explanation).toMatchObject({
      kind: 'syntax',
      cause: 'regex-brace',
    })
  })

  it.each([
    ['if (uri = /a) { return 404; }\nif ($uri == /b) { return 403; }', 4, 'no-dollar', IF],
    [`${IF}\nif ("$uri" == /a b) { return 403; }`, 5, 'quoted-variable', 'if ($uri = "/a b") { return 403; }'],
    ['if($uri = /a) { return 404; }\nif ($uri = /b) { return 403; } else { }', 4, 'no-space', IF],
  ])('explains the first of the mistakes in %j', (body, line, cause, fixed) => {
    expect(answerOf(inServer(body), nginx).explanation).toMatchObject({ kind: 'if', line, cause, fixed })
  })

  it('keeps an error that comes before "if("', () => {
    expect(answerOf(inServer(`listen 80 foo;\nif($uri)${DO}`), nginx).error).toMatchObject({ line: 4, message: 'invalid parameter "foo"' })
  })

  it.each([
    ['if ($uri = /a) return 404; }', 'if ($uri = /a) { return 404; }', inHttp('server {\nif ($uri = /a) return 404; }\n}')],
    ['the end of a location', 'location / { if ($uri = /a) { return 404; } }', inServer('location / { if ($uri = /a) return 404; }')],
  ])('writes the braces that fit at %s', (_, fixed, text) => {
    expect(answerOf(text, nginx).explanation).toMatchObject({ kind: 'if', cause: 'no-block', fixed })
  })

  it('gives a line only when the if is on one line', () => {
    expect(answerOf(inServer('if ($uri = /a)\nreturn 404;'), nginx).explanation).toMatchObject({ cause: 'no-block', line: 4, fixed: null })
    expect(answerOf(inServer('if($uri = /a)\n{\nreturn 404;\n}'), nginx).explanation).toMatchObject({ line: 4, fixed: 'if ($uri = /a)' })
  })

  it('gives no fix for "else" without an if before it', () => {
    expect(answerOf(inServer('location /b { } else { }'), nginx).explanation).toEqual(said(['', '', 'else', 'else', null], 4))
  })
})
