import { type Files, type Message, parse } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import { explainTls, type TlsExplanation } from '../src/explain-tls'

const main = 'nginx.conf'
const FIXED = 'ssl_protocols TLSv1.2 TLSv1.3;'
const CERTIFICATE = 'ssl_certificate a.pem; ssl_certificate_key a.key;'

const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (...lines: string[]) => `events {}\nhttp {\n${lines.join('\n')}\n}\n`
const server = (...lines: string[]) => ['server {', ...lines, '}'].join('\n')
const secure = (...lines: string[]) => server(`listen 443 ssl; ${CERTIFICATE}`, ...lines)

const old = (line: number, protocols: string, fixed: string | null = FIXED, file = main): TlsExplanation => ({
  kind: 'tls',
  file,
  line,
  protocols,
  fixed,
})

const reported: [text: string, found: TlsExplanation[]][] = [
  [inHttp(secure('ssl_protocols TLSv1;')), [old(5, 'TLSv1')]],
  [inHttp(secure('ssl_protocols TLSv1 TLSv1.1;')), [old(5, 'TLSv1 TLSv1.1')]],
  [inHttp(secure('ssl_protocols SSLv3 TLSv1;')), [old(5, 'SSLv3 TLSv1')]],
  [inHttp(secure('ssl_protocols "TLSv1" \'TLSv1.1\'; # あ')), [old(5, 'TLSv1 TLSv1.1', `${FIXED} # あ`)]],
  [inHttp(secure('ssl_protocols tlsv1;')), [old(5, 'tlsv1')]],
  [inHttp(secure('ssl_protocols TLSv1', 'TLSv1.1;')), [old(5, 'TLSv1 TLSv1.1', null)]],
  [inHttp(secure('ssl_protocols SSLv3;', 'ssl_protocols TLSv1;')), [old(6, 'SSLv3 TLSv1')]],
  [inHttp('ssl_protocols TLSv1;', secure()), [old(3, 'TLSv1')]],
  [inHttp('ssl_protocols TLSv1;', secure('ssl_protocols TLSv1.1;')), [old(6, 'TLSv1.1')]],
  [inHttp('ssl_protocols TLSv1;', 'include conf.d/*.conf;'), [old(3, 'TLSv1')]],
  [inHttp(server('ssl_protocols TLSv1;', 'include tls.conf;')), [old(4, 'TLSv1')]],
]

const quiet = [
  inHttp(secure('ssl_protocols TLSv1.2;')),
  inHttp(secure('ssl_protocols TLSv1.3;')),
  inHttp(secure('ssl_protocols tlsv1.2;')),
  inHttp(secure('ssl_protocols TLSv1 TLSv1.1 TLSv1.2;')),
  inHttp(secure('ssl_protocols TLSv1;', 'ssl_protocols TLSv1.2;')),
  inHttp(secure()),
  inHttp('ssl_protocols TLSv1;', secure('ssl_protocols TLSv1.2;')),
  inHttp('ssl_protocols TLSv1;', server('listen 80;')),
  inHttp('ssl_protocols TLSv1;', 'include mime.types;', server('listen 80;')),
  inHttp(server('listen 80;', 'ssl_protocols TLSv1;')),
  inHttp('ssl_protocols TLSv1;', secure('include tls.conf;')),
  inHttp('ssl_protocols TLSv1;', secure('include /etc/letsencrypt/options-ssl-nginx.conf;')),
  inHttp(secure('ssl_protocols TLSv1;', 'include /etc/letsencrypt/options-ssl-nginx.conf;')),
  `events {}\nstream { ${secure('ssl_protocols TLSv1;', 'proxy_pass 127.0.0.1:81;')} }`,
]

describe.each(['1.18', '1.30'])('ssl_protocols that no browser of today takes, on nginx %s', (nginx) => {
  it.each(reported)('is reported: %s', (text, found) => {
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.tls).toEqual(found)
      expect(checkView(answer).tls).toEqual(found)
    }
  })

  it.each(quiet)('is left alone: %s', (text) => {
    const answer = answerOf(text, nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('tls')
  })

  it('is reported once in a file that two servers include', () => {
    const files = {
      [main]: inHttp(secure('include a.conf;'), secure('server_name b;', 'include a.conf;')),
      'a.conf': 'ssl_protocols TLSv1;\n',
    }
    expect(answerOf(files, nginx).tls).toEqual([old(1, 'TLSv1', FIXED, 'a.conf')])
  })

  it('is reported next to an unrelated error', () => {
    const answer = answerOf(inHttp('gzip maybe;', secure('ssl_protocols TLSv1;')), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.tls).toEqual([old(6, 'TLSv1')])
  })
})

describe('ssl_protocols that no browser of today takes', () => {
  it('counts in a server that is not the default one from nginx 1.29 on', () => {
    const text = inHttp(secure('ssl_protocols TLSv1.2;'), secure('server_name b;', 'ssl_protocols TLSv1;'))
    expect(answerOf(text, '1.28')).not.toHaveProperty('tls')
    expect(answerOf(text, '1.29').tls).toEqual([old(10, 'TLSv1')])
    const marked = inHttp(secure('ssl_protocols TLSv1.2;'), server(`listen 443 ssl default_server; ${CERTIFICATE}`, 'ssl_protocols TLSv1;'))
    expect(answerOf(marked, '1.28').tls).toEqual([old(9, 'TLSv1')])
  })

  it('is reported in a server with "ssl on"', () => {
    const text = inHttp(server(`listen 443; ssl on; ${CERTIFICATE}`, 'ssl_protocols TLSv1;'))
    expect(answerOf(text, '1.18').tls).toEqual([old(5, 'TLSv1')])
  })

  it('becomes TLSv1.2 alone where TLSv1.3 is refused, and nothing where both are', () => {
    const files = { [main]: inHttp(secure('ssl_protocols TLSv1;')) }
    const refused: Message = { message: 'invalid value', file: main, line: 5 }
    const refuses = (word: string) => (next: Files) => (String(next[main]).includes(word) ? refused : null)
    const treeIn = (next: Files) => {
      const parsed = parse(next, main, '1.18')
      return 'directives' in parsed ? parsed.directives : null
    }
    const found = (word: string) => explainTls(files, { error: null, notes: [] }, '1.18', refuses(word), treeIn)
    expect(found('TLSv1.3')).toEqual([old(5, 'TLSv1', 'ssl_protocols TLSv1.2;')])
    expect(found('TLSv1.2')).toEqual([old(5, 'TLSv1', null)])
  })
})
