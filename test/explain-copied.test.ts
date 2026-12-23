import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { CopiedExplanation } from '../src/explain-copied'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)
const whole = inServer('root /x;').trimEnd()
const numbered = (text: string, first: number, sign = '') =>
  text
    .split('\n')
    .map((own, i) => `${first + i}${sign} ${own}`)
    .join('\n')

type Said = Omit<CopiedExplanation, 'kind' | 'file'>
const said = (cause: Said['cause'], line: number, value: string, more: Partial<Said> = {}): Said => ({
  cause,
  line,
  value,
  last: null,
  fixed: null,
  ...more,
})
const line = (cause: Said['cause'], at: number, value: string) => said(cause, at, value)

const cases: { what: string; text: string; name: string; expected: Said }[] = [
  { what: 'numbers on all lines', text: numbered(whole, 1), name: '1', expected: said('numbers', 1, '', { last: 6 }) },
  {
    what: 'numbers with ":"',
    text: inHttp(numbered('server {\nroot /x;\n}', 37, ':')),
    name: '37:',
    expected: said('numbers', 3, ':', { last: 5 }),
  },
  { what: 'numbers of grep', text: inServer('8:root /x;\n9:index y;'), name: '8:root', expected: said('numbers', 4, ':', { last: 5 }) },
  { what: 'numbers with "|"', text: inServer('8 | root /x;\n9 | index y;'), name: '8', expected: said('numbers', 4, '|', { last: 5 }) },
  {
    what: 'indented numbers',
    text: inServer(' 59  root /x;\n\n\t60\tindex y;'),
    name: '59',
    expected: said('numbers', 4, '', { last: 6 }),
  },
  { what: 'numbers above the text', text: inServer('1\n2\n3\nroot /x;'), name: '1', expected: said('numbers', 4, '', { last: 6 }) },
  {
    what: 'numbers around a map',
    text: inHttp(numbered('map $uri $a {\n1 2;\n3 4;\n}', 5)),
    name: '5',
    expected: said('numbers', 3, '', { last: 6 }),
  },
  { what: 'fences', text: `\`\`\`nginx\n${whole}\n\`\`\`\n`, name: '```nginx', expected: said('fence', 1, '```', { last: 8 }) },
  { what: 'a fence with no end', text: inServer('```\nroot /x;'), name: '```', expected: line('fence', 4, '```') },
  { what: 'a backtick', text: inServer('`root /x;'), name: '`root', expected: line('backtick', 4, '`') },
  { what: 'two backticks on a line', text: inServer('`root /x;`'), name: '`root', expected: line('backtick', 4, '`') },
  {
    what: 'backticks around a block',
    text: inHttp('`server {\nadd_header A "b` ";\n}`'),
    name: '`server',
    expected: said('backtick', 3, '`', { last: 5 }),
  },
  ...[
    ['$ cat a.conf', '$'],
    ['> cat a.conf', '>'],
    ['[root@web ~]# cat a.conf', '[root@web'],
    ['root@web:/etc/nginx$ cat a.conf', 'root@web:/etc/nginx$'],
    ['user@host:~$ cat a.conf', 'user@host:~$'],
  ].map(([own, name]) => ({ what: own, text: `${own}\n${whole}`, name, expected: line('terminal', 1, own) })),
  ...['/etc/nginx/sites-available/default', '/etc/nginx/conf.d/proxy.conf:', 'proxy.conf:', 'conf.d/a.conf'].map((own) => ({
    what: own,
    text: inHttp(`${own}\nserver {\n}`),
    name: own,
    expected: line('file-name', 3, own),
  })),
  ...['-', '+', '*', '>', '$'].map((sign) => ({
    what: `"${sign}" before a directive`,
    text: inServer(`  ${sign} location /a {\n}`),
    name: sign,
    expected: said('mark', 4, sign, { fixed: 'location /a {' }),
  })),
  { what: 'the old line of a diff', text: inServer('- root /x;\n+ root /y;'), name: '-', expected: line('mark', 4, '-') },
  { what: 'a glued "+"', text: inServer('+root /x;'), name: '+root', expected: said('mark', 4, '+', { fixed: 'root /x;' }) },
  {
    what: 'a line of a log',
    text: `2024/10/05 12:00:00 [error] 1#1: x\n${whole}`,
    name: '2024/10/05',
    expected: line('log', 1, '2024/10/05 12:00:00 [error] 1#1: x'),
  },
  { what: 'the tag of PHP', text: `<?php\n${whole}`, name: '<?php', expected: line('php-tag', 1, '<?php') },
  { what: 'PHP', text: "<?php\n$a = 'b';\nfunction x() {\n}\n", name: '<?php', expected: line('php', 1, '<?php') },
]

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  const explained = (given: string | Files) => answerOf(given, nginx).explanation

  it.each(cases)('explains $what', ({ text, name, expected }) => {
    const answer = answerOf(text, nginx)
    expect(answer.error?.message).toBe(`unknown directive "${name}"`)
    expect(answer.explanation).toEqual({ kind: 'copied', file: main, ...expected })
    expect(answer).not.toHaveProperty('silentSemicolons')
  })

  it.each(cases)('explains $what with tabs, CRLF, bytes and in an included file', ({ text, expected }) => {
    const all = { kind: 'copied', file: main, ...expected }
    expect(explained(text.replace(/^/gm, '\t'))).toEqual(all)
    expect(explained(text.replaceAll('\n', '\r\n'))).toEqual(all)
    expect(explained({ [main]: new TextEncoder().encode(`${text}\n# あ\n`) })).toEqual(all)
    const included = explained({ [main]: 'include a.conf;\n', 'a.conf': text })
    expect(included).toEqual({ ...all, file: 'a.conf' })
  })

  it.each([
    { what: 'numbers', body: '4 root /x;\n5 index y;', cause: 'numbers' },
    { what: 'a fence', body: '```\nroot /x;', cause: 'fence' },
    { what: 'a prompt', body: '$ cat a\nroot /x;', cause: 'terminal' },
    { what: 'a mark', body: '- root /x;', cause: 'mark' },
  ])('explains $what before an error of another kind', ({ body, cause }) => {
    expect(explained(inServer(`${body}\nlisten 80 b;`))).toMatchObject({ kind: 'copied', cause, line: 4 })
    expect(explained(inServer(`${body}\nroot "/b;`))).toMatchObject({ kind: 'copied', cause, line: 4 })
  })

  it.each([
    { cause: 'php', text: '<?php\necho "a", 1;\n' },
    { cause: 'log', text: `2024/10/05 12:00:00 [error] 1#1: x, request: "GET /", host: "a"\n${whole}` },
  ])('explains $cause that nginx cannot read', ({ cause, text }) => {
    expect(explained(text)).toMatchObject({ kind: 'copied', cause, line: 1 })
  })

  it.each([
    ['```', 'fence'],
    ['root@web:/etc/nginx$ ', 'terminal'],
    ['[root@web ~]# ', 'terminal'],
    ['$', 'terminal'],
    ['2024/10/05 12:00:00 [error] 1#1: x', 'log'],
  ])('explains %j after the last line', (own, cause) => {
    expect(explained(`${whole}\n${own}\n`)).toMatchObject({ kind: 'copied', cause, line: 7 })
  })

  it.each([
    { what: 'one number', text: inHttp('1 server {\n}') },
    { what: 'numbers that do not follow each other', text: inServer('1 root /x;\n3 index y;') },
    { what: 'an unknown directive', text: inServer('foo_bar /x;') },
    { what: 'an unknown directive after "-"', text: inServer('- foo_bar /x;') },
    { what: 'a path that names no configuration', text: inServer('../x\nroot /b;') },
  ])('says nothing about $what', ({ text }) => {
    expect(explained(text)).toBeUndefined()
  })

  it.each([
    { what: 'a map', text: inHttp('map $uri $a {\n1 2;\n2 3;\n- 4;\n}') },
    { what: 'a geo', text: inHttp('geo $a {\n1.1.1.1 2;\n}') },
    { what: 'split_clients', text: inHttp('split_clients $uri $a {\n1% 2;\n* 3;\n}') },
    { what: 'quotes', text: inHttp("log_format a '\n1 b\n2 c\n```\n> cat\n';") },
    { what: 'Lua', text: inServer('content_by_lua_block {\n- root\n}') },
  ])('takes $what as it is', ({ text }) => {
    expect(answerOf(text, nginx).error).toBeNull()
  })

  it('leaves out of the run and of the pair what stands in quotes or in a map', () => {
    expect(explained(inHttp('1 gzip on;\n2 gzip_vary on;\nmap $uri $a {\n3 4;\n}'))).toMatchObject({ line: 3, last: 4 })
    expect(explained(inHttp("```\nlog_format a '\n```\n';\n```"))).toMatchObject({ line: 3, last: 7 })
  })

  it.each(['$ foo x;\nroot "/x;', '[root@web ~]# x\nroot /x;', '5 root /x;\n6 index y;'])(
    'keeps explaining the quote that is not closed before %j',
    (body) => {
      expect(explained(inServer(`add_header A "b;\n${body}`))).toMatchObject({ kind: 'syntax', cause: 'open-quote', line: 4 })
    },
  )
})
