import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { BuffersExplanation } from '../src/explain-buffers'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inLocation = (body: string) => inHttp(`server {\nlocation / {\n${body}\n}\n}`)
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const TOO_LARGE = (module: string) => `"${module}_busy_buffers_size" must be less than the size of all "${module}_buffers" minus one buffer`
const TOO_SMALL =
  '"proxy_busy_buffers_size" must be equal to or greater than the maximum of the value of "proxy_buffer_size" and one of the "proxy_buffers"'
const TOO_FEW = 'there must be at least 2 "proxy_buffers"'
const found = (
  cause: BuffersExplanation['cause'],
  size: string,
  fix: BuffersExplanation['fix'],
  line: number,
  fixed: string,
  file: string | null = null,
): BuffersExplanation => ({ kind: 'buffers', cause, module: 'proxy', size, at: { line, file }, fix, fixed })

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ body: string; message?: string; explanation: BuffersExplanation }>([
    { body: 'proxy_buffer_size 16k;', explanation: found('size', '16k', 'add', 5, 'proxy_buffers 4 16k;') },
    { body: 'proxy_buffer_size 32k;', explanation: found('size', '32k', 'add', 5, 'proxy_buffers 4 32k;') },
    { body: 'proxy_buffer_size 128K;', explanation: found('size', '128K', 'add', 5, 'proxy_buffers 4 128K;') },
    { body: 'proxy_buffer_size 131072;', explanation: found('size', '131072', 'add', 5, 'proxy_buffers 4 131072;') },
    {
      body: 'proxy_buffer_size 128k;\nproxy_buffers 8 16k;',
      explanation: found('size', '128k', 'change', 6, 'proxy_buffers 8 128k;'),
    },
    {
      body: 'proxy_buffer_size 128k; proxy_buffers 8 16k; # large',
      explanation: found('size', '128k', 'change', 5, 'proxy_buffer_size 128k; proxy_buffers 8 128k; # large'),
    },
    {
      body: 'proxy_buffers 2 16k; # few\nproxy_buffer_size 128k;',
      explanation: found('size', '128k', 'change', 5, 'proxy_buffers 4 128k;'),
    },
    {
      body: 'proxy_buffer_size 128k;\nproxy_busy_buffers_size 256k;',
      explanation: found('size', '128k', 'add', 5, 'proxy_buffers 4 128k;'),
    },
    {
      body: 'proxy_buffer_size 128k;\nproxy_busy_buffers_size 512k;',
      explanation: found('size', '128k', 'add', 5, 'proxy_buffers 8 128k;'),
    },
    {
      body: 'proxy_buffers 4 4k;\nproxy_busy_buffers_size 64k;',
      explanation: found('busy', '4k', 'change', 6, 'proxy_busy_buffers_size 8k;'),
    },
    {
      body: 'proxy_buffer_size 8k;\nproxy_busy_buffers_size 64k;',
      explanation: found('busy', '8k', 'change', 6, 'proxy_busy_buffers_size 16k;'),
    },
    { body: 'proxy_buffers 2 8k;', explanation: found('total', '4k', 'change', 5, 'proxy_buffers 4 8k;') },
    {
      body: 'proxy_buffers 8 16k;\nproxy_busy_buffers_size 8k;',
      message: TOO_SMALL,
      explanation: found('busy', '4k', 'change', 6, 'proxy_busy_buffers_size 32k;'),
    },
    {
      body: 'proxy_buffer_size 128k;\nproxy_buffers 3 64k;\nproxy_busy_buffers_size 64k;',
      message: TOO_SMALL,
      explanation: found('busy', '128k', 'change', 7, 'proxy_busy_buffers_size 128k;'),
    },
    { body: 'proxy_buffers 1 8k;', message: TOO_FEW, explanation: found('total', '4k', 'change', 5, 'proxy_buffers 4 8k;') },
    {
      body: 'proxy_buffer_size 128k;\nproxy_buffers 1 8k;',
      message: TOO_FEW,
      explanation: found('size', '128k', 'change', 6, 'proxy_buffers 4 128k;'),
    },
  ])('explains buffers that do not fit together: $body', ({ body, message = TOO_LARGE('proxy'), explanation }) => {
    const { error, explanation: own } = answerOf(inLocation(body), nginx)
    expect(error).toEqual({ message, file: main, line: 7 + body.split('\n').length })
    expect(own).toEqual(explanation)
  })

  it.each([
    'proxy_buffer_size 8k;',
    'proxy_buffer_size 128k; proxy_buffers 4 128k;',
    'proxy_buffer_size 128k; proxy_buffers 4 256k;',
    'proxy_buffer_size 128k; proxy_buffers 4 256k; proxy_busy_buffers_size 256k;',
    'proxy_buffer_size 128k; proxy_buffers 8 128k; proxy_busy_buffers_size 128k;',
  ])('says nothing about buffers that nginx takes: %s', (body) => {
    const { error, explanation } = answerOf(inLocation(body), nginx)
    expect([error, explanation]).toEqual([null, undefined])
  })

  it.each(['fastcgi', 'uwsgi', 'scgi'])('explains those of %s', (module) => {
    const { error, explanation } = answerOf(inLocation(`${module}_buffer_size 128k;`), nginx)
    expect(error?.message).toBe(TOO_LARGE(module))
    expect(explanation).toEqual({ ...found('size', '128k', 'add', 5, `${module}_buffers 4 128k;`), module })
  })

  it.each<{ what: string; given: string | Files; explanation: BuffersExplanation }>([
    {
      what: 'http',
      given: inHttp('proxy_buffer_size 128k;\nserver {\nlocation / {\n}\n}'),
      explanation: found('size', '128k', 'add', 3, 'proxy_buffers 4 128k;'),
    },
    {
      what: 'server',
      given: inHttp('server {\nproxy_buffer_size 128k;\nlocation / {\n}\n}'),
      explanation: found('size', '128k', 'add', 4, 'proxy_buffers 4 128k;'),
    },
    {
      what: 'http and location',
      given: inHttp('proxy_buffers 8 16k;\nserver {\nlocation / {\nproxy_buffer_size 128k;\n}\n}'),
      explanation: found('size', '128k', 'change', 3, 'proxy_buffers 8 128k;'),
    },
    {
      what: 'a location in a location',
      given: inHttp('server {\nlocation / {\nproxy_buffers 4 8k;\nlocation /a {\nproxy_busy_buffers_size 64k;\n}\n}\n}'),
      explanation: found('busy', '4k', 'change', 7, 'proxy_busy_buffers_size 16k;'),
    },
    {
      what: 'the first of two locations',
      given: inHttp('server {\nlocation /a {\nproxy_buffer_size 64k;\n}\nlocation /b {\nproxy_buffer_size 128k;\n}\n}'),
      explanation: found('size', '64k', 'add', 5, 'proxy_buffers 4 64k;'),
    },
    {
      what: 'the second of two locations',
      given: inHttp('server {\nlocation /a {\nproxy_buffers 4 8k;\n}\nlocation /b {\nproxy_buffer_size 128k;\n}\n}'),
      explanation: found('size', '128k', 'add', 8, 'proxy_buffers 4 128k;'),
    },
    {
      what: 'a block on one line',
      given: 'events {}\nhttp { server { proxy_buffer_size 128k; } }',
      explanation: found('size', '128k', 'change', 2, 'http { server { proxy_buffer_size 128k; proxy_buffers 4 128k; } }'),
    },
    {
      what: 'an included file',
      given: { [main]: inLocation('include a.conf;'), 'a.conf': '\nproxy_buffer_size 128k;\n' },
      explanation: found('size', '128k', 'add', 2, 'proxy_buffers 4 128k;', 'a.conf'),
    },
    {
      what: 'an included file and this one',
      given: { [main]: inLocation('include a.conf;\nproxy_buffers 8 16k;'), 'a.conf': 'proxy_buffer_size 128k;' },
      explanation: found('size', '128k', 'change', 6, 'proxy_buffers 8 128k;'),
    },
    {
      what: 'bytes',
      given: { [main]: [...new TextEncoder().encode(inLocation('proxy_buffer_size 128k; proxy_buffers 8 16k; # あ'))] },
      explanation: found('size', '128k', 'change', 5, 'proxy_buffer_size 128k; proxy_buffers 8 128k; # あ'),
    },
  ])('finds the sizes that count: $what', ({ given, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toMatchObject({ message: TOO_LARGE('proxy'), file: main })
    expect(answer.explanation).toEqual(explanation)
  })

  it('says nothing when no single change is enough', () => {
    const body = 'proxy_buffer_size 128k;\nproxy_buffers 8 16k;\nproxy_busy_buffers_size 64k;'
    const { error, explanation } = answerOf(inLocation(body), nginx)
    expect([error?.message, explanation]).toEqual([TOO_SMALL, undefined])
  })
})
