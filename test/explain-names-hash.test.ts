import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { Explanation } from '../src/explain'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const servers = (...names: string[]) => names.map((name) => `server { server_name ${name}; }`).join('\n')
const long = (length: number) => 'a'.repeat(length)
const said = (given: string | Files, nginx: string) => {
  const { error, explanation } = checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
  return { error, explanation }
}

type NamesHash = Extract<Explanation, { kind: 'names-hash' }>
const tooLong = (name: string, line: number, bytes = 128, more: Partial<NamesHash> = {}): NamesHash => ({
  kind: 'names-hash',
  name,
  at: { line, file: null },
  size: 64,
  fix: { directive: `server_names_hash_bucket_size ${bytes};`, existing: null },
  ...more,
})
const changing = (from: string, line: number, bytes = 128, file: string | null = null): Pick<NamesHash, 'fix'> => ({
  fix: { directive: `server_names_hash_bucket_size ${bytes};`, existing: { line, file, from: `server_names_hash_bucket_size ${from};` } },
})
const messageOf = (size: number) => `could not build server_names_hash, you should increase server_names_hash_bucket_size: ${size}`

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ what: string; given: string | Files; explanation: NamesHash }>([
    { what: 'a name of 47 characters', given: inHttp(servers(long(47), 'b')), explanation: tooLong(long(47), 3) },
    { what: 'a name that needs 256', given: inHttp(servers(long(47), long(111))), explanation: tooLong(long(111), 4, 256) },
    ...['32', '64', '"64"'].map((size) => ({
      what: `${size} written in http`,
      given: inHttp(`server_names_hash_bucket_size ${size};\n${servers(long(47), 'b')}`),
      explanation: tooLong(long(47), 4, 128, changing(size, 3)),
    })),
    {
      what: '100 written in http',
      given: inHttp(`server_names_hash_bucket_size 100;\n${servers(long(120), 'b')}`),
      explanation: tooLong(long(120), 4, 256, { size: 128, ...changing('100', 3, 256) }),
    },
    {
      what: 'the longest name and the size in included files',
      given: {
        [main]: inHttp(`include size.conf;\ninclude a.conf;\n${servers(long(47))}`),
        'size.conf': '\nserver_names_hash_bucket_size 64;',
        'a.conf': `\n${servers(long(50))}`,
      },
      explanation: tooLong(long(50), 2, 128, { at: { line: 2, file: 'a.conf' }, ...changing('64', 2, 128, 'size.conf') }),
    },
    {
      what: 'http in an included file',
      given: { [main]: 'events {}\ninclude http.conf;\n', 'http.conf': `http {\n${servers(long(47), 'b')}\n}\n` },
      explanation: tooLong(long(47), 2, 128, { at: { line: 2, file: 'http.conf' } }),
    },
    { what: 'a wildcard name', given: inHttp(servers(`*.${long(60)}`, 'b')), explanation: tooLong(`*.${long(60)}`, 3) },
    {
      what: 'the longest of several on one directive',
      given: inHttp(servers(`b ${long(47)} "${long(49)}" ~^${long(80)}$ ${long(48)}`, 'c')),
      explanation: tooLong(long(49), 3),
    },
    {
      what: 'a file given as bytes',
      given: { [main]: [...new TextEncoder().encode(inHttp(`# あ\n${servers('あ'.repeat(16), long(47))}`))] },
      explanation: tooLong('あ'.repeat(16), 4),
    },
    { what: 'everything on one line', given: inHttp(servers(long(47), 'b')).replaceAll('\n', ' '), explanation: tooLong(long(47), 1) },
  ])('explains $what', ({ given, explanation }) => {
    expect(said(given, nginx)).toEqual({ error: { message: messageOf(explanation.size), file: null, line: null }, explanation })
  })

  it.each([
    { what: 'a name of 46 characters', given: inHttp(servers(long(46), 'b')) },
    { what: 'one server only', given: inHttp(servers(long(47))) },
  ])('takes $what', ({ given }) => {
    expect(said(given, nginx)).toEqual({ error: null, explanation: undefined })
  })

  it.each([
    {
      what: 'the longest name is alone on its port',
      given: inHttp(`server { listen 81; server_name ${long(60)}; }\n${servers(long(47), 'b')}`),
    },
    { what: 'the longest name has short parts', given: inHttp(servers(`*.${'aaaa.'.repeat(20)}b`, long(47))) },
  ])('explains nothing: $what', ({ given }) => {
    expect(said(given, nginx)).toEqual({ error: { message: messageOf(64), file: null, line: null }, explanation: undefined })
  })
})
