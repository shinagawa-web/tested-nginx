import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { CertificateExplanation } from '../src/explain-certificate'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })

const PAIR = 'ssl_certificate /c.pem; ssl_certificate_key /k.pem;'
const NO_CERTIFICATE = 'no "ssl_certificate" is defined for the "listen ... ssl" directive'
const NO_KEY = 'no "ssl_certificate_key" is defined for certificate "/c.pem"'

type None = Exclude<CertificateExplanation, { missing: 'key' }>
const none = (line: number, written: string, more: Partial<None> = {}): None => ({
  kind: 'no-certificate',
  missing: 'both',
  listen: { line, file: null, written },
  other: null,
  byDefault: false,
  canDropSsl: false,
  ...more,
})
const noKey = (line: number, file: string | null = null, written = 'ssl_certificate /c.pem;'): CertificateExplanation => ({
  kind: 'no-certificate',
  missing: 'key',
  certificate: { line, file, written },
})

describe.each(['1.18', '1.24', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ what: string; given: string | Files; line: number; file?: string; explanation: None }>([
    {
      what: 'no certificate',
      given: inHttp('server {\nlisten 443  ssl;\n}'),
      line: 3,
      explanation: none(4, 'listen 443 ssl;'),
    },
    {
      what: 'a key only',
      given: inHttp('server {\nlisten 443 ssl;\nssl_certificate_key /k.pem;\n}'),
      line: 3,
      explanation: none(4, 'listen 443 ssl;', { missing: 'certificate' }),
    },
    {
      what: 'a key only, in http',
      given: inHttp('ssl_certificate_key /k.pem;\nserver {\nlisten 443 ssl;\n}'),
      line: 4,
      explanation: none(5, 'listen 443 ssl;', { missing: 'certificate' }),
    },
    {
      what: 'the first server on the address',
      given: inHttp(`server {\nlisten 443 ssl;\n}\nserver { listen 8443 ssl; ${PAIR} }\nserver { listen *:443 ssl; ${PAIR} }`),
      line: 3,
      explanation: none(4, 'listen 443 ssl;', { other: { line: 7, file: null } }),
    },
    {
      what: 'the server with default_server',
      given: inHttp(`server { listen 443 ssl; ${PAIR} }\nserver { listen 443 ssl default_server; }`),
      line: 4,
      explanation: none(4, 'listen 443 ssl default_server;', { other: { line: 3, file: null }, byDefault: true }),
    },
    {
      what: 'a certificate on another address only',
      given: inHttp(`server { listen 127.0.0.1:443 ssl; ${PAIR} }\nserver { listen 443 ssl; }`),
      line: 4,
      explanation: none(4, 'listen 443 ssl;'),
    },
    {
      what: 'a listen for which another server is the default, before the failing one',
      given: inHttp(`server { listen 443 ssl; ${PAIR} }\nserver {\nlisten 443 ssl;\nlisten 8443 ssl;\n}`),
      line: 4,
      explanation: none(6, 'listen 8443 ssl;'),
    },
    {
      what: 'port 80',
      given: inHttp('server {\nlisten 80 ssl;\n}'),
      line: 3,
      explanation: none(4, 'listen 80 ssl;', { canDropSsl: true }),
    },
    {
      what: 'port 80 beside 443',
      given: inHttp('server {\nlisten 80 ssl;\nlisten 443 ssl;\n}'),
      line: 3,
      explanation: none(4, 'listen 80 ssl;'),
    },
    {
      what: 'port 80 with ssl in another server too',
      given: inHttp(`server {\nlisten 80 ssl;\n}\nserver { listen 80 ssl; ${PAIR} }`),
      line: 3,
      explanation: none(4, 'listen 80 ssl;', { other: { line: 6, file: null } }),
    },
    {
      what: 'a listen in an included file',
      given: { [main]: inHttp('server {\ninclude a.conf;\n}'), 'a.conf': '\nlisten 443 ssl;\n' },
      line: 3,
      explanation: none(2, 'listen 443 ssl;', { listen: { line: 2, file: 'a.conf', written: 'listen 443 ssl;' } }),
    },
    {
      what: 'a server in an included file, and the other in the main one',
      given: { [main]: inHttp(`include a.conf;\nserver { listen 443 ssl; ${PAIR} }`), 'a.conf': 'server {\nlisten 443 ssl;\n}\n' },
      line: 1,
      file: 'a.conf',
      explanation: none(2, 'listen 443 ssl;', { other: { line: 4, file: main } }),
    },
    {
      what: 'everything on one line',
      given: `events {} http { server { listen 443 ssl; } server { listen 443 ssl; ${PAIR} } }`,
      line: 1,
      explanation: none(1, 'listen 443 ssl;', { other: { line: 1, file: null } }),
    },
    {
      what: 'a misspelled directive in another server',
      given: inHttp('server { listen 443 ssl; }\nserver { listen 443 ssl; ssl_certficate /c.pem; }'),
      line: 3,
      explanation: none(3, 'listen 443 ssl;'),
    },
  ])('explains $what', ({ given, line, file = main, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual({ message: NO_CERTIFICATE, file, line })
    expect(answer.explanation).toEqual(explanation)
  })

  it.each<{ what: string; given: string | Files; explanation: CertificateExplanation }>([
    {
      what: 'in the server',
      given: inHttp('server {\nlisten 443 ssl;\nssl_certificate "/c.pem";\n}'),
      explanation: noKey(5, null, 'ssl_certificate "/c.pem";'),
    },
    { what: 'in http', given: inHttp('ssl_certificate /c.pem;\nserver { listen 443 ssl; }'), explanation: noKey(3) },
    {
      what: 'in the second server with the same certificate',
      given: inHttp(`server { listen 443 ssl; ${PAIR} }\nserver {\nlisten 443 ssl;\nssl_certificate /c.pem;\n}`),
      explanation: noKey(6),
    },
    {
      what: 'the second of two certificates',
      given: inHttp('server {\nlisten 443 ssl;\nssl_certificate /d.pem;\nssl_certificate_key /k.pem;\nssl_certificate /c.pem;\n}'),
      explanation: noKey(7),
    },
    {
      what: 'in an included file',
      given: { [main]: inHttp('include a.conf;'), 'a.conf': 'server {\nlisten 443 ssl;\nssl_certificate /c.pem;\n}\n' },
      explanation: noKey(3, 'a.conf'),
    },
  ])('explains a certificate without a key: $what', ({ given, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual({ message: NO_KEY, file: null, line: null })
    expect(answer.explanation).toEqual(explanation)
  })

  it.each([
    ['a misspelled ssl_certificate', 'listen 443 ssl; ssl_certficate /c.pem; ssl_certificate_key /k.pem;', NO_CERTIFICATE],
    ['a misspelled ssl_certificate_key', 'listen 443 ssl; ssl_certificate /c.pem; ssl_certificate_kye /k.pem;', NO_KEY],
    ['two certificates without a key', 'listen 443 ssl; ssl_certificate /d.pem; ssl_certificate /c.pem;', NO_KEY],
  ])('explains nothing: %s', (_, body, message) => {
    const answer = answerOf(inHttp(`server { ${body} }`), nginx)
    expect(answer.error?.message).toBe(message)
    expect(answer).not.toHaveProperty('explanation')
  })

  it('leaves a certificate after a missing ";" to the explanation of that', () => {
    const answer = answerOf(inHttp('server {\nlisten 443 ssl;\nserver_name a\nssl_certificate /c.pem;\n}'), nginx)
    expect(answer.explanation).toMatchObject({ kind: 'missing-semicolon', line: 5, next: { name: 'ssl_certificate' } })
  })

  it('explains nothing where only another server has ssl on the listen', () => {
    const answer = answerOf(inHttp(`server { listen 443; }\nserver { listen 443 ssl; ${PAIR} }`), nginx)
    expect(answer.error).toEqual({ message: NO_CERTIFICATE, file: main, line: 3 })
    expect(answer).not.toHaveProperty('explanation')
  })

  it('takes a server without a certificate that is not the default', () => {
    expect(answerOf(inHttp(`server { listen 443 ssl; ${PAIR} }\nserver { listen 443 ssl; }`), nginx).error).toBeNull()
  })

  it('says something else of a server without http', () => {
    const answer = answerOf('server {\nlisten 443 ssl;\n}\n', nginx)
    expect(answer.error?.message).toBe('"server" directive is not allowed here')
    expect(answer.explanation?.kind).not.toBe('no-certificate')
  })
})

it('explains quic, apart from tcp', () => {
  const answer = answerOf(inHttp(`server { listen 443 ssl; ${PAIR} }\nserver {\nlisten 443 ssl;\nlisten 443 quic;\n}`), '1.30')
  expect(answer.error).toEqual({ message: NO_CERTIFICATE.replace('ssl"', 'quic"'), file: main, line: 4 })
  expect(answer.explanation).toEqual(none(6, 'listen 443 quic;'))
})

it.each(['1.24', '1.30'])('takes ssl_reject_handshake without a certificate at nginx %s', (nginx) => {
  expect(answerOf(inHttp('server { listen 443 ssl; ssl_reject_handshake on; }'), nginx).error).toBeNull()
})
