import { directives, type Files, type Message, parse } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { check, checkByEngine } from '../src/engine-node'
import { checked } from '../src/checked'
import type { AdviceExplanation } from '../src/explain-advice'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: inHttp(given) } : given, main, nginx })
const at = (name: string, line: number, file: string | null = null) => ({ name, line, file })
const group = (line: number, dropped: AdviceExplanation['dropped'], more: Partial<AdviceExplanation> = {}): AdviceExplanation => ({
  kind: 'dropped',
  directive: 'add_header',
  block: 'location',
  dropped,
  fix: 'merge',
  file: main,
  line,
  ...more,
})

const KINDS = ['add_header', 'add_trailer', 'proxy_set_header', 'grpc_set_header', 'fastcgi_param', 'scgi_param', 'uwsgi_param']

describe('which settings from outside have no effect', () => {
  it.each<{ what: string; body: string; groups: AdviceExplanation[] }>([
    {
      what: 'a location in a server',
      body: 'server {\nadd_header A 1;\nlocation / {\nadd_header B 1;\n}\n}',
      groups: [group(6, [at('A', 4)])],
    },
    {
      what: 'an if in a location',
      body: 'server {\nlocation / {\nadd_header A 1;\nif ($uri) {\nadd_header B 1;\n}\n}\n}',
      groups: [group(7, [at('A', 5)], { block: 'if' })],
    },
    {
      what: 'two settings in one group',
      body: 'server {\nadd_header A 1;\nadd_header "A b" 1;\nlocation / {\nadd_header B 1;\n}\n}',
      groups: [group(7, [at('A', 4), at('A b', 5)])],
    },
    {
      what: 'a group at each of two levels',
      body: 'add_header A 1;\nserver {\nadd_header B 1;\nlocation / {\nadd_header C 1;\n}\n}',
      groups: [group(5, [at('A', 3)], { block: 'server', fix: 'repeat' }), group(7, [at('B', 5)])],
    },
    {
      what: 'a name with quotes, spaces and a colon',
      body: 'server {\nadd_header "x\\" of y:3" 1;\nlocation / { add_header B 1; }\n}',
      groups: [group(5, [at('x" of y:3', 4)])],
    },
  ])('$what', ({ body, groups }) => {
    expect(answerOf(body).adviceExplanations).toEqual(groups)
    expect(answerOf(body, '1.18').adviceExplanations).toEqual(groups.map((g) => ({ ...g, fix: 'repeat' })))
  })

  it('gives two settings from two levels as one group', () => {
    const body =
      'add_header A 1;\nserver {\nadd_header B 1;\nadd_header_inherit merge;\nlocation / {\nadd_header C 1;\nadd_header_inherit on;\n}\n}'
    expect(answerOf(body).adviceExplanations).toEqual([group(8, [at('A', 3), at('B', 5)], { fix: 'repeat' })])
  })

  it.each(KINDS)('%s', (directive) => {
    const body = `server {\n${directive} A 1;\nlocation / {\n${directive} B 1;\n}\n}`
    const fix = directive.startsWith('add_') ? 'merge' : 'repeat'
    expect(answerOf(body).adviceExplanations).toEqual([group(6, [at('A', 4)], { directive, fix })])
    expect(answerOf(body, '1.18').adviceExplanations).toEqual([group(6, [at('A', 4)], { directive, fix: 'repeat' })])
  })
})

describe('when merge would do more than the fix says', () => {
  it.each([
    { what: 'the same name outside', body: 'server {\nadd_header A 1;\nadd_header X 1;\nlocation / {\nadd_header x 2;\n}\n}', line: 7 },
    {
      what: 'a block inside with a setting of its own, which takes over merge',
      body: 'add_header A 1;\nserver {\nadd_header B 1;\nlocation / {\nadd_header C 1;\n}\n}',
      line: 5,
    },
  ])('$what', ({ body, line }) => {
    expect(answerOf(body).adviceExplanations?.find((e) => e.line === line)?.fix).toBe('repeat')
  })
})

describe('with included files', () => {
  const file = 'conf.d/a b:1.conf'

  it('names the file of a setting in another file', () => {
    const text = inHttp(`include "${file}";\nserver {\nadd_header B 1;\n}`)
    expect(answerOf({ [main]: text, [file]: 'add_header A 1;' }).adviceExplanations).toEqual([
      group(5, [at('A', 1, file)], { block: 'server' }),
    ])
  })

  it('gives a file used in two locations once', () => {
    const text = inHttp(`server {\nadd_header A 1;\nlocation /a { include "${file}"; }\nlocation /b { include "${file}"; }\n}`)
    const answer = answerOf({ [main]: text, [file]: 'add_header B 1;' })
    const groups = [group(1, [at('A', 4, main)], { file })]
    expect(answer.advice).toHaveLength(2)
    expect(answer.adviceExplanations).toEqual(groups)
    expect(checkView(answer).advice).toEqual(groups)
  })

  it('leaves the advice as it is when the file is used in a server and in a location', () => {
    const text = inHttp(`add_header A 1;\nserver { include "${file}"; }\nserver {\nadd_header C 1;\nlocation / { include "${file}"; }\n}`)
    const answer = answerOf({ [main]: text, [file]: 'add_header B 1;' })
    expect(answer.advice.filter((m) => m.file === file)).toHaveLength(2)
    expect(answer.adviceExplanations?.some((e) => e.file === file)).toBe(false)
    expect(checkView(answer).advice.filter((m) => 'message' in m)).toEqual(answer.advice.filter((m) => m.file === file))
  })
})

it('leaves other advice as it is, in the same order', () => {
  const body =
    'server {\nadd_header A 1;\nadd_header B 1;\nlocation /app {\nproxy_pass http://127.0.0.1:8080/;\n}\nlocation /b {\nadd_header C 1;\n}\nlocation /c {\nadd_header D 1;\n}\n}'
  const answer = answerOf(body)
  const other = answer.advice.filter((m) => !m.message.includes('is dropped by'))
  expect(other.length).toBeGreaterThan(0)
  const expected = answer.advice.flatMap((m, i): (Message | AdviceExplanation)[] => {
    if (other.includes(m)) return [m]
    const isFirst = answer.advice.findIndex((x) => x.line === m.line && !other.includes(x)) === i
    return isFirst ? [group(m.line ?? 0, [at('A', 4), at('B', 5)])] : []
  })
  expect(expected).toHaveLength(other.length + 2)
  expect(checkView(answer).advice).toEqual(expected)
})

it.each([
  {
    what: 'the directives cannot be read',
    engine: {
      check,
      parse,
      directives: () => {
        throw new Error('no')
      },
    },
  },
  {
    what: 'the tree cannot be read',
    engine: {
      check,
      parse: () => {
        throw new Error('no')
      },
      directives,
    },
  },
])('leaves the advice as it is when $what', ({ engine }) => {
  const files = { [main]: inHttp('server {\nadd_header A 1;\nlocation / { add_header B 1; }\n}') }
  const answer = checked(engine, files, main, '1.30')
  expect(answer).not.toHaveProperty('adviceExplanations')
  expect(answer.advice).toHaveLength(1)
  expect(checkView(answer).advice).toEqual(answer.advice)
})
