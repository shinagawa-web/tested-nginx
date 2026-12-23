import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { DuplicateNameExplanation } from '../src/explain-duplicate-name'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const taken = (written: string, name: string, line: number | null, file: string | null = null): DuplicateNameExplanation => ({
  kind: 'duplicate-name',
  written,
  name,
  earlier: line === null ? null : { line, file },
})

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ what: string; given: string | Files; message: string; explanation: DuplicateNameExplanation }>([
    {
      what: 'upstream',
      given: inHttp('upstream a {\nserver 1.1.1.1;\n}\nupstream a {\nserver 1.1.1.2;\n}'),
      message: 'duplicate upstream "a"',
      explanation: taken('upstream a', 'a', 3),
    },
    {
      what: 'upstream in stream',
      given: 'events {}\nstream {\nupstream a {\nserver 1.1.1.1:1;\n}\nupstream a {\nserver 1.1.1.2:1;\n}\n}\n',
      message: 'duplicate upstream "a"',
      explanation: taken('upstream a', 'a', 3),
    },
    {
      what: 'log_format',
      given: inHttp('log_format a x;\nlog_format b x;\nlog_format a y;'),
      message: 'duplicate "log_format" name "a"',
      explanation: taken('log_format a', 'a', 3),
    },
    {
      what: 'log_format over several lines',
      given: inHttp("log_format a 'x'\n'y';\nlog_format a 'x'\n'z';"),
      message: 'duplicate "log_format" name "a"',
      explanation: taken('log_format a', 'a', 3),
    },
    {
      what: 'the log_format of nginx',
      given: inHttp('log_format combined x;'),
      message: 'duplicate "log_format" name "combined"',
      explanation: taken('log_format combined', 'combined', null),
    },
    {
      what: 'cache zones',
      given: inHttp('proxy_cache_path /a keys_zone=a:1m;\nproxy_cache_path /b keys_zone=a:1m;'),
      message: 'duplicate zone "a"',
      explanation: taken('keys_zone=a', 'a', 3),
    },
    {
      what: 'limit_req zones',
      given: inHttp('limit_req_zone $uri zone=a:1m rate=1r/s;\nlimit_req_zone $uri zone=a:1m rate=2r/s;'),
      message: 'limit_req_zone "a" is already bound to key "$uri"',
      explanation: taken('zone=a', 'a', 3),
    },
    {
      what: 'limit_conn zones',
      given: inHttp('limit_conn_zone $uri zone=a:1m;\nlimit_conn_zone $uri zone=a:1m;'),
      message: 'limit_conn_zone "a" is already bound to key "$uri"',
      explanation: taken('zone=a', 'a', 3),
    },
    {
      what: 'zones of two directives',
      given: inHttp('limit_conn_zone $uri zone=a:1m;\nlimit_req_zone $uri zone=a:1m rate=1r/s;'),
      message: 'the shared memory zone "a" is already declared for a different use',
      explanation: taken('zone=a', 'a', 3),
    },
    {
      what: 'an included file',
      given: { [main]: inHttp('include a.conf;\nupstream a {\nserver 1.1.1.1;\n}'), 'a.conf': '\nupstream a {\nserver 1.1.1.2;\n}\n' },
      message: 'duplicate upstream "a"',
      explanation: taken('upstream a', 'a', 2, 'a.conf'),
    },
    {
      what: 'bytes',
      given: { [main]: [...new TextEncoder().encode(inHttp('# あ\nlog_format あ x;\nlog_format あ y;'))] },
      message: 'duplicate "log_format" name "あ"',
      explanation: taken('log_format あ', 'あ', 4),
    },
  ])('says where a name stands already: $what', ({ given, message, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error?.message).toBe(message)
    expect(answer.explanation).toEqual(explanation)
  })

  it('says nothing about the same line read twice', () => {
    const { error, explanation } = answerOf({ [main]: inHttp('include a.conf;\ninclude a.conf;'), 'a.conf': 'log_format a x;' }, nginx)
    expect([error?.message, explanation]).toEqual(['duplicate "log_format" name "a"', undefined])
  })

  it('says nothing about one name in http and in stream', () => {
    const { error, explanation } = answerOf(
      'events {}\nhttp {\nupstream a {\nserver 1.1.1.1;\n}\n}\nstream {\nupstream a {\nserver 1.1.1.1:1;\n}\nlog_format combined x;\n}\n',
      nginx,
    )
    expect([error, explanation]).toEqual([null, undefined])
  })
})
