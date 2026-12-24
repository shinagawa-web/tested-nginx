import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import type { RealIpExplanation } from '../src/explain-real-ip'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`

const FROM = 'set_real_ip_from 0.0.0.0/0;'
const NARROW = 'set_real_ip_from 10.0.0.5;'
const HEADER = 'real_ip_header X-Forwarded-For;'
const ACCESS = 'allow 192.0.2.1; deny all;'
const BOTH = `${FROM} ${ACCESS}`

const any = (more: Partial<RealIpExplanation> = {}): RealIpExplanation => ({
  kind: 'realIp',
  file: main,
  line: 3,
  value: '0.0.0.0/0',
  ...more,
})

const inServer = (body: string) => `server { ${body} }`

const found: [body: string, more?: Partial<RealIpExplanation>][] = [
  [`${BOTH} server { }`],
  [`${FROM} server { ${ACCESS} }`],
  [`${FROM} server { location /a { ${ACCESS} } }`],
  [`${ACCESS} server { ${FROM} }`],
  [`${ACCESS} server { location /a { ${FROM} } }`],
  [inServer(BOTH)],
  [inServer(`${ACCESS} ${FROM}`)],
  [inServer(`${FROM} location /a { ${ACCESS} }`)],
  [inServer(`${ACCESS} location /a { ${FROM} }`)],
  [inServer(`location /a { ${BOTH} }`)],
  [inServer(`location ~ ^/a { ${BOTH} }`)],
  [inServer(`location /a { ${FROM} location /a/b { ${ACCESS} } }`)],
  [inServer(`location /a { location /a/b { ${BOTH} } }`)],
  [`server {\nlocation /a {\n${ACCESS}\n${FROM}\n}\n}`, { line: 6 }],
  [inServer(`${HEADER} ${BOTH}`)],
  [`${HEADER} ${inServer(BOTH)}`],
  [inServer(`real_ip_header X-Real-IP; ${BOTH}`)],
  [inServer(`real_ip_header proxy_protocol; location /a { ${HEADER} ${BOTH} }`)],
  [inServer(`real_ip_recursive on; ${BOTH}`)],
  [inServer(`set_real_ip_from ::/0; ${ACCESS}`), { value: '::/0' }],
  [inServer(`set_real_ip_from 2001:db8::/0; ${ACCESS}`), { value: '2001:db8::/0' }],
  [inServer(`set_real_ip_from 10.0.0.0/0; ${ACCESS}`), { value: '10.0.0.0/0' }],
  [inServer(`set_real_ip_from "0.0.0.0/0"; ${ACCESS}`)],
  [inServer(`set_real_ip_from '0.0.0.0/0'; ${ACCESS}`)],
  [inServer(`${NARROW}\n${FROM}\nset_real_ip_from 10.0.1.0/24; ${ACCESS}`), { line: 4 }],
  [inServer(`${FROM} deny 192.0.2.1;`)],
  [inServer(`${FROM} deny 192.0.2.0/24; allow all;`)],
  [inServer(`${FROM} allow 2001:db8::1; deny all;`)],
  [inServer(`${FROM} allow unix:; allow 192.0.2.1; deny all;`)],
  [inServer(`${BOTH} location /a { ${NARROW} }`)],
  [inServer(`${BOTH} location /a { allow all; }`)],
  [inServer(`${BOTH} location /a { internal; }`)],
  [inServer(`include proxy_params; ${BOTH}`)],
  [`include mime.types; ${BOTH} server { }`],
  [`include conf.d/*.conf; ${inServer(BOTH)}`],
  [`include conf.d/*.conf; ${inServer(`${FROM} location /a { ${ACCESS} }`)}`],
  [inServer(`${BOTH} location /a { include a.conf; }`)],
  [`${BOTH} server { include a.conf; }`],
  [`${inServer(BOTH)} server { listen 81; include a.conf; }`],
]

const quiet = [
  inServer(FROM),
  inServer(ACCESS),
  `${FROM} server { }`,
  `${BOTH}`,
  ...['allow all;', 'deny all;', 'allow unix:;', 'allow unix:; deny all;'].map((access) => inServer(`${FROM} ${access}`)),
  ...['10.0.0.5', '10.0.0.0/8', '0.0.0.0/1', '10.0.0.0/10', '2001:db8::/32', '::/1', 'unix:'].map((value) =>
    inServer(`set_real_ip_from ${value}; ${ACCESS}`),
  ),
  inServer(`real_ip_header proxy_protocol; ${BOTH}`),
  `real_ip_header proxy_protocol; ${inServer(BOTH)}`,
  inServer(`${HEADER} location /a { real_ip_header proxy_protocol; ${BOTH} }`),
  inServer(`location /a { internal; ${BOTH} }`),
  inServer(`${FROM} location /a { internal; ${ACCESS} }`),
  inServer(`${ACCESS} location /a { internal; ${FROM} }`),
  inServer(`location /a { internal; location /a/b { ${BOTH} } }`),
  inServer(`location /a { ${FROM} } location /b { ${ACCESS} }`),
  `${inServer(FROM)} server { listen 81; ${ACCESS} }`,
  inServer(`${FROM} location /a { ${NARROW} ${ACCESS} }`),
  inServer(`${FROM} location /a { ${NARROW} location /a/b { ${ACCESS} } }`),
  `${FROM} server { ${NARROW} ${ACCESS} }`,
  `${FROM} server { ${NARROW} location /a { ${ACCESS} } }`,
  inServer(`${ACCESS} location /a { allow all; ${FROM} }`),
  inServer(`${ACCESS} location /a { deny all; location /a/b { ${FROM} } }`),
  `${ACCESS} server { allow all; ${FROM} }`,
  ...['include a.conf;', 'include a/*.conf;'].flatMap((include) => [
    `${include} ${BOTH} server { }`,
    `${include} ${FROM} server { ${ACCESS} }`,
    `${include} ${ACCESS} server { ${FROM} }`,
    inServer(`${include} ${BOTH}`),
    inServer(`${include} ${FROM} location /a { ${ACCESS} }`),
    inServer(`${include} ${ACCESS} location /a { ${FROM} }`),
    inServer(`${include} location /a { ${BOTH} }`),
    inServer(`${FROM} location /a { ${include} ${ACCESS} }`),
    inServer(`${ACCESS} location /a { ${include} ${FROM} }`),
    inServer(`${FROM} location /a { ${include} location /a/b { ${ACCESS} } }`),
    `${FROM} server { ${include} location /a { ${ACCESS} } }`,
  ]),
]

describe.each(['1.18', '1.30'])('an address that any client can write, on nginx %s', (nginx) => {
  it.each(found)('is reported: %s', (body, more) => {
    const text = inHttp(body)
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.realIps).toEqual([any(more)])
      expect(checkView(answer).realIps).toEqual(answer.realIps)
    }
  })

  it.each(quiet)('is left alone: %s', (body) => {
    const answer = answerOf(inHttp(body), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('realIps')
    expect(checkView(answer).realIps).toEqual([])
  })

  it('is gone with the address of the advice', () => {
    expect(answerOf(inHttp(inServer(`${HEADER} ${BOTH}`)), nginx).realIps).toEqual([any()])
    const answer = answerOf(inHttp(inServer(`${HEADER} ${NARROW} ${ACCESS}`)), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('realIps')
  })

  it('is looked for in each server on its own', () => {
    const servers = `server { listen 81;\n${NARROW} ${ACCESS}\n}\nserver { listen 82;\n${BOTH}\n}`
    const answer = answerOf(inHttp(servers), nginx)
    expect(answer.error).toBeNull()
    expect(answer.realIps).toEqual([any({ line: 7 })])
  })

  it('is reported for each line, and once for a line', () => {
    const six = 'set_real_ip_from ::/0;'
    expect(answerOf(inHttp(inServer(`${FROM}\n${six} ${ACCESS}`)), nginx).realIps).toEqual([any(), any({ line: 4, value: '::/0' })])
    expect(answerOf(inHttp(inServer(`${FROM} ${six} ${ACCESS}`)), nginx).realIps).toEqual([any()])
    const servers = `${FROM}\nserver { listen 81; ${ACCESS} }\nserver { listen 82; ${ACCESS} }`
    expect(answerOf(inHttp(servers), nginx).realIps).toEqual([any()])
  })

  it.each([ACCESS, ''])('is reported once for a file that two servers include, the first with "%s"', (own) => {
    const files = {
      [main]: inHttp(`server { listen 81; ${own} include a.conf; }\nserver { listen 82; ${ACCESS} include a.conf; }`),
      'a.conf': `\n${FROM}\n`,
    }
    const answer = answerOf(files, nginx)
    expect(answer.error).toBeNull()
    expect(answer.realIps).toEqual([any({ file: 'a.conf', line: 2 })])
  })

  it('is reported next to an unrelated error, but not at the place of one', () => {
    const answer = answerOf(inHttp(inServer(`${BOTH}\ngzip maybe;`)), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.realIps).toEqual([any()])
    expect(answerOf(inHttp(inServer(`gzip maybe; ${BOTH}`)), nginx)).not.toHaveProperty('realIps')
  })
})
