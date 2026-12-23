import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import { type ChoiceExplanation, CHOICES } from '../src/explain-choice'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inLocation = (body: string) => inHttp(`server {\nlocation / {\n${body}\n}\n}`)
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const placed = (directive: string, values: string) => {
  if (directive === 'error_log') return inLocation(`error_log /tmp/a ${values};`)
  if (directive === 'limit_except') return inLocation(`limit_except ${values} { deny all; }`)
  if (directive === 'ssl_verify_client') return inHttp(`ssl_client_certificate a.pem;\n${directive} ${values};`)
  return directive === 'ssl_protocols' ? inHttp(`${directive} ${values};`) : inLocation(`${directive} ${values};`)
}
const choice = (directive: string, line: number, fixed: string | null, file = main): ChoiceExplanation => {
  const { all, shown = all, of = 'value' } = CHOICES.get(directive) ?? { all: ['on', 'off'] }
  return { kind: 'choice', directive, line, file, choices: shown, of, fixed }
}

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each([...CHOICES].flatMap(([directive, { all }]) => all.map((value) => [directive, value])))('takes %s %s', (directive, value) => {
    const message = answerOf(placed(directive, value), nginx).error?.message ?? ''
    expect(message).not.toMatch(/^invalid /)
  })

  it.each([...CHOICES.keys()])('refuses another value of %s', (directive) => {
    const { error, explanation } = answerOf(placed(directive, 'other'), nginx)
    expect(error?.message).toMatch(/^invalid (?:value|log level|method) "other"$/)
    expect(explanation).toMatchObject({ kind: 'choice', directive, fixed: null })
  })

  it.each([
    ['ssl_protocols TLS1.2;', 'ssl_protocols TLSv1.2;'],
    ['ssl_protocols "TLS1.2";', 'ssl_protocols TLSv1.2;'],
    ['ssl_protocols tls1.2 TLS1.3;', 'ssl_protocols TLSv1.2 TLSv1.3;'],
    ['ssl_protocols TLSv1.2 TLS1.2;', 'ssl_protocols TLSv1.2;'],
    ['ssl_protocols TLSv1_2;', 'ssl_protocols TLSv1.2;'],
    ['ssl_protocols TLS1.1;', null],
    ['ssl_protocols TLSv1.4;', null],
    ['error_log /tmp/a warning;', 'error_log /tmp/a warn;'],
    ['error_log "/tmp/a b" err;', 'error_log "/tmp/a b" error;'],
    ['error_log /tmp/a verbose;', null],
    ['satisfy one;', null],
    ['satisfy anyy;', 'satisfy any;'],
    ['proxy_next_upstream http_505;', null],
    ['proxy_next_upstream http_405;', null],
    ['proxy_next_upstream error timeot;', 'proxy_next_upstream error timeout;'],
    ['proxy_next_upstream http502;', 'proxy_next_upstream http_502;'],
    ['fastcgi_next_upstream http_502;', null],
    ['limit_req_log_level warning;', 'limit_req_log_level warn;'],
    ['ssl_verify_client optional_no_cert;', null],
    ['log_not_found onn;', 'log_not_found on;'],
    ['gzip offf;', 'gzip off;'],
  ])('explains %s', (body, fixed) => {
    const { error, explanation } = answerOf(inHttp(`server {\n${body}\n}`), nginx)
    expect(error).toMatchObject({ file: main, line: 4 })
    expect(explanation).toEqual(choice(body.split(' ')[0], 4, fixed))
  })

  it.each([
    ['GTE', 'GET'],
    ['get', 'GET'],
    ['GET POTS', 'GET POST'],
    ['CONNECT', null],
  ])('explains limit_except %s', (methods, fixed) => {
    const { explanation } = answerOf(inLocation(`limit_except ${methods} {\ndeny all;\n}`), nginx)
    expect(explanation).toEqual(choice('limit_except', 5, fixed && `limit_except ${fixed} {`))
  })

  it.each([
    ['ssl_protocols TLSv1.2, TLSv1.3;', 'comma'],
    ['ssl_verify_client yes;', 'not-value'],
    ['log_not_found no;', 'not-value'],
  ])('leaves %s to the explanation there is', (body, cause) => {
    expect(answerOf(inHttp(body), nginx).explanation).toMatchObject({ kind: 'value', cause })
  })

  it('leaves a switch with an unknown value to the message of nginx', () => {
    const { error, explanation } = answerOf(inHttp('log_not_found maybe;'), nginx)
    expect(error?.message).toBe('invalid value "maybe" in "log_not_found" directive, it must be "on" or "off"')
    expect(explanation).toBeUndefined()
  })

  it.each(['ssl_protocols tlsv1.2 "TLSv1.3";', 'error_log /tmp/a warn;', 'satisfy ANY;'])('says nothing about %s', (body) => {
    const { error, explanation } = answerOf(inHttp(body), nginx)
    expect([error, explanation]).toEqual([null, undefined])
  })

  it.each<{ what: string; given: Files; explanation: ChoiceExplanation }>([
    {
      what: 'an included file',
      given: { [main]: inHttp('include a.conf;'), 'a.conf': '\nssl_protocols TLS1.2;' },
      explanation: choice('ssl_protocols', 2, 'ssl_protocols TLSv1.2;', 'a.conf'),
    },
    {
      what: 'bytes',
      given: { [main]: [...new TextEncoder().encode(inHttp('# あ\nerror_log /tmp/あ warning;'))] },
      explanation: choice('error_log', 4, 'error_log /tmp/あ warn;'),
    },
    {
      what: 'two on one line',
      given: { [main]: inHttp('gzip on; satisfy anyy;') },
      explanation: choice('satisfy', 3, 'satisfy any;'),
    },
  ])('finds the value in $what', ({ given, explanation }) => {
    expect(answerOf(given, nginx).explanation).toEqual(explanation)
  })
})
