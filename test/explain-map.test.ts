import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inMap = (body: string) => inHttp(`map $uri $b {\n${body}\n}`)
const inGeo = (body: string) => inHttp(`geo $b {\n${body}\n}`)
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const twice = (value: string, line: number | null, file: string | null = null) => ({
  kind: 'map',
  cause: 'twice',
  value,
  earlier: line === null ? null : { line, file },
})
const missing = (line: number, text: string, directive: string, next: string) => ({
  kind: 'missing-semicolon',
  line,
  text,
  fixed: `${text};`,
  directive,
  next: { name: next, line: line + 1 },
})

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each([
    { given: inHttp('map $uri $b { a 1; a 2; }'), message: 'conflicting parameter "a"', explanation: twice('a', null) },
    { given: inMap('a 1;\nb 2;\na 3;'), message: 'conflicting parameter "a"', explanation: twice('a', 4) },
    { given: inMap('"A" 1;\na 2;'), message: 'conflicting parameter "a"', explanation: twice('a', 4) },
    { given: inMap('\\a 1;\na 2;'), message: 'conflicting parameter "a"', explanation: twice('a', 4) },
    { given: inMap('"" 1;\n"" 2;'), message: 'conflicting parameter ""', explanation: twice('""', 4) },
    { given: inMap('default 1;\ndefault 2;'), message: 'duplicate default map parameter', explanation: twice('default', 4) },
    {
      given: inHttp('map $uri $b {\na 1;\n}\nmap $uri $c {\na 1;\na 2;\n}'),
      message: 'conflicting parameter "a"',
      explanation: twice('a', 7),
    },
  ])('finds the value written twice in $given', ({ given, message, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error?.message).toBe(message)
    expect(answer.explanation).toEqual(explanation)
  })

  it.each([
    { given: inMap('a b 2;'), directive: 'map', quote: true },
    { given: inMap('a 1; b c 2;'), directive: 'map', quote: true },
    { given: inMap('a;'), directive: 'map', quote: false },
    { given: inMap('a\n1 x;'), directive: 'map', quote: true },
    { given: inGeo('1.2.3.4 a b;'), directive: 'geo', quote: true },
  ])('counts the values of $given', ({ given, directive, quote }) => {
    const { error, explanation } = answerOf(given, nginx)
    expect(error?.message).toBe(`invalid number of the ${directive} parameters`)
    expect(explanation).toEqual({ kind: 'map', cause: 'count', directive, quote })
  })

  it.each([
    { given: inMap('a 1\nb 2;'), explanation: missing(4, 'a 1', 'a', 'b') },
    { given: inMap('default 1\na 2\nb 3;'), explanation: missing(4, 'default 1', 'default', 'a') },
    { given: inMap('hostnames\na 1;'), explanation: missing(4, 'hostnames', 'hostnames', 'a') },
    { given: inMap('"a b" 1\nb 2;'), explanation: missing(4, '"a b" 1', 'a b', 'b') },
    { given: inGeo('1.2.3.4 1\n1.2.3.5 2;'), explanation: missing(4, '1.2.3.4 1', '1.2.3.4', '1.2.3.5') },
  ])('finds the missing ; in $given', ({ given, explanation }) => {
    const { error, explanation: own } = answerOf(given, nginx)
    expect(error?.message).toMatch(/^invalid number of the (?:map|geo) parameters$/)
    expect(own).toEqual(explanation)
  })

  it.each(['1.2.3.400', '1.2.3.4/40', '"localhost"'])('explains the network %s', (network) => {
    const value = network.replaceAll('"', '')
    const { error, explanation } = answerOf(inGeo(`${network} 1;`), nginx)
    expect(error?.message).toBe(`invalid network "${value}"`)
    expect(explanation).toEqual({ kind: 'map', cause: 'network', value })
  })

  it.each([
    inMap('hostnames;\n.a.example 1;\na.example 2;'),
    inMap('default 1;\n"a b" 2;\n~a 3;\n~a 4;'),
    inMap('a\n1;'),
    inGeo('default 1;\n1.2.3.0/24 2;\n::1 3;'),
  ])('says nothing about %s', (given) => {
    const { error, explanation } = answerOf(given, nginx)
    expect([error, explanation]).toEqual([null, undefined])
  })

  it.each<{ what: string; given: Files; explanation: object }>([
    {
      what: 'a value that an included file has too',
      given: { [main]: inMap('include a.map;\na 2;'), 'a.map': '\na 1;' },
      explanation: twice('a', 2, 'a.map'),
    },
    {
      what: 'a missing ; in an included file',
      given: { [main]: inMap('include a.map;'), 'a.map': 'a 1\nb 2;' },
      explanation: missing(1, 'a 1', 'a', 'b'),
    },
    {
      what: 'too many values in an included file',
      given: { [main]: inMap('include a.map;'), 'a.map': 'a b 2;' },
      explanation: { kind: 'map', cause: 'count', directive: 'map', quote: true },
    },
    {
      what: 'a missing ; in bytes',
      given: { [main]: [...new TextEncoder().encode(inMap('あ い\nb 2;'))] },
      explanation: missing(4, 'あ い', 'あ', 'b'),
    },
    {
      what: 'a value twice in bytes',
      given: { [main]: [...new TextEncoder().encode(inMap('あ 1;\nあ 2;'))] },
      explanation: twice('あ', 4),
    },
  ])('finds $what', ({ given, explanation }) => {
    expect(answerOf(given, nginx).explanation).toEqual(explanation)
  })
})
