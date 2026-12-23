import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { MimeExplanation } from '../src/explain-mime'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })

type More = Partial<Pick<MimeExplanation, 'directive' | 'remove' | 'at' | 'line' | 'file'>>
const mime = (type: string, always: boolean, more: More = {}): MimeExplanation => ({
  kind: 'mime-type',
  type,
  directive: 'gzip_types',
  always,
  remove: type,
  at: 3,
  message: `duplicate MIME type "${type}"`,
  file: main,
  line: 3,
  ...more,
})
const html = (more?: More) => mime('text/html', true, more)
const css = (more?: More) => mime('text/css', false, more)
const without = ({ remove, at }: MimeExplanation, text: string): string =>
  text
    .split('\n')
    .map((line, i) =>
      i + 1 === at ? line.slice(0, line.lastIndexOf(remove)) + line.slice(line.lastIndexOf(remove) + remove.length) : line,
    )
    .join('\n')

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ what: string; given: string; found: MimeExplanation[] }>([
    ...['gzip_types', 'sub_filter_types', 'ssi_types', 'charset_types', 'addition_types'].map((directive) => ({
      what: directive,
      given: `${directive} text/css text/html;`,
      found: [html({ directive })],
    })),
    { what: 'over several lines', given: 'gzip_types\ntext/css\ntext/html\ntext/xml;', found: [html({ at: 5, line: 6 })] },
    { what: 'twice on one line', given: 'gzip_types text/css text/css;', found: [css()] },
    { what: 'in two directives', given: 'gzip_types text/css;\ngzip_types text/xml text/css;', found: [css({ at: 4, line: 4 })] },
    { what: 'in other case', given: 'gzip_types text/css TEXT/CSS;', found: [css({ remove: 'TEXT/CSS' })] },
    { what: 'quoted', given: 'gzip_types text/css "text/html";', found: [html({ remove: '"text/html"' })] },
    { what: 'after a comment', given: 'gzip_types text/css # text/html\ntext/html;', found: [html({ at: 4, line: 4 })] },
    { what: 'before *', given: 'gzip_types text/html * text/html;\ngzip_types text/css text/css;', found: [html()] },
    { what: 'text/html alone', given: 'gzip_types text/html;', found: [html({ remove: 'gzip_types text/html;' })] },
    {
      what: 'text/html alone on a line of its own',
      given: 'gzip_types\ntext/html;',
      found: [html({ remove: 'gzip_types text/html;', line: 4 })],
    },
    {
      what: 'text/html alone beside another directive',
      given: 'gzip_types text/html;\ngzip_types text/css;',
      found: [html({ remove: 'gzip_types text/html;' })],
    },
    {
      what: 'a directive with nothing new',
      given: 'gzip_types text/css text/xml;\ngzip_types text/css;',
      found: [css({ remove: 'gzip_types text/css;', at: 4, line: 4 })],
    },
    {
      what: 'text/html in server, over types of http',
      given: 'gzip_types text/css;\nserver {\ngzip_types text/xml text/html;\n}',
      found: [html({ at: 5, line: 5 })],
    },
  ])('is explained: $what', ({ given, found }) => {
    const { error, warnings, lineExplanations } = answerOf(inHttp(given), nginx)
    expect(error).toBeNull()
    expect(lineExplanations).toEqual(found)
    expect(warnings).toEqual(found.map(({ message, file, line }) => ({ message, file, line })))
  })

  it.each([
    'gzip_types text/css text/html;',
    'gzip_types\ntext/css\ntext/html\ntext/xml;',
    'gzip_types text/css TEXT/CSS;',
    'gzip_types text/html;\ngzip_types text/css;',
    'gzip_types text/css;\ngzip_types text/css;',
  ])('has a fix that stops the warning: %s', (given) => {
    const text = inHttp(given)
    const [explanation] = answerOf(text, nginx).lineExplanations ?? []
    const { error, warnings } = answerOf(without(explanation as MimeExplanation, text), nginx)
    expect([error, warnings]).toEqual([null, []])
  })

  it('pairs warnings on one line by order', () => {
    const { lineExplanations } = answerOf(inHttp('gzip_types text/css text/html TEXT/html text/html;'), nginx)
    expect(lineExplanations).toEqual([html(), mime('text/html', false, { remove: 'TEXT/html' }), mime('text/html', false)])
  })

  it('names each directive on one line', () => {
    const { lineExplanations } = answerOf(inHttp('gzip_types a/b text/html; ssi_types a/b text/html;'), nginx)
    expect(lineExplanations).toEqual([html(), html({ directive: 'ssi_types' })])
  })

  it('gives no warning for one type in http and server', () => {
    const { warnings, lineExplanations } = answerOf(inHttp('gzip_types text/css;\nserver { gzip_types text/css; }'), nginx)
    expect([warnings, lineExplanations]).toEqual([[], undefined])
  })

  it('names the line of an included file', () => {
    const files = { [main]: inHttp('gzip_types text/css;\ninclude a.conf;'), 'a.conf': '\ngzip_types text/xml\ntext/css;' }
    expect(answerOf(files, nginx).lineExplanations).toEqual([css({ file: 'a.conf', at: 3, line: 3 })])
  })

  it('reads a file given as bytes', () => {
    const files = { [main]: [...new TextEncoder().encode(inHttp('# あ\ngzip_types text/css\ntext/html;'))] }
    expect(answerOf(files, nginx).lineExplanations).toEqual([html({ at: 5, line: 5 })])
  })

  it.each<{ what: string; given: string | Files }>([
    {
      what: 'the word is the only one for another server',
      given: {
        [main]: inHttp('server { gzip_types text/css; include a.conf; }\nserver { include a.conf; listen 81; }'),
        'a.conf': 'gzip_types text/css;',
      },
    },
    { what: 'one file is included twice', given: { [main]: inHttp('include a.conf;\ninclude a.conf;'), 'a.conf': 'gzip_types text/css;' } },
    { what: 'without it, server takes the types of http', given: inHttp('gzip_types text/css;\nserver { gzip_types text/html; }') },
    { what: 'a ; is missing before it', given: inHttp('gzip_types text/css\nssi_types text/html;') },
    { what: 'brotli_types', given: `load_module modules/ngx_http_brotli_filter_module.so;\n${inHttp('brotli_types text/html;')}` },
  ])('is not explained: $what', ({ given }) => {
    const { warnings, lineExplanations } = answerOf(given, nginx)
    expect(warnings.map((m) => m.message)).toEqual([expect.stringMatching(/^duplicate MIME type "text\/(?:css|html)"$/)])
    expect(lineExplanations).toBeUndefined()
  })

  it('stays beside other warnings', () => {
    const server = 'server { server_name http://a.com a.test; }'
    const answer = answerOf(inHttp(`types { a/b c; d/e c; }\n${server}\n${server}\ngzip_types text/css text/html;`), nginx)
    expect(answer.warnings).toHaveLength(4)
    expect(answer.lineExplanations).toMatchObject([
      { kind: 'server-name-slash', line: 4 },
      { kind: 'server-name-slash', line: 5 },
      html({ at: 6, line: 6 }),
    ])
    expect(answer.conflictExplanations).toHaveLength(1)
  })
})
