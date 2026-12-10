import { describe, expect, it } from 'vitest'
import { readConfig } from '../src/config'
import { changes } from '../src/data'
import { parse } from '../src/engine-node'
import { matches, mayBeElsewhere } from '../src/match'

type Cases = { match: Record<string, string>; not: Record<string, string> }

const read = (conf: string) => {
  const { directives, errors } = readConfig(conf, parse)
  expect(errors).toEqual([])
  return directives
}

const pass = 'location / { proxy_pass http://b; }'
const http2Outside: Cases = {
  match: {
    'http2 on in http, servers not pasted': `http { http2 on; include conf.d/*.conf; }`,
    'a lone http2 on': 'http2 on;',
    'http2 off in the only pasted server, others not pasted':
      'http { http2 on; server { listen 443 ssl; http2 off; } include conf.d/*.conf; }',
    'a server that inherits it': `http { http2 on; server { listen 80; ${pass} } }`,
  },
  not: {
    'a lone http2 off': 'http2 off;',
    'http2 off in http, servers not pasted': 'http { http2 off; include conf.d/*.conf; }',
    'http2 off in every server': 'http { http2 on; server { listen 443 ssl; http2 off; } }',
  },
}
const verify: Cases = {
  match: {
    'one server': 'server { listen 443 ssl; ssl_verify_client on; }',
    optional: 'server { listen 443 ssl; ssl_verify_client optional; }',
    optional_no_ca: 'http { ssl_verify_client optional_no_ca; server { listen 443 ssl; } }',
    'on in http, off in one server': 'http { ssl_verify_client on; server { listen 443 ssl; ssl_verify_client off; } }',
    'a lone directive': 'ssl_verify_client on;',
  },
  not: {
    'only off': 'server { listen 443 ssl; ssl_verify_client off; }',
    'only off, in http and server': 'http { ssl_verify_client off; server { listen 443 ssl; ssl_verify_client off; } }',
  },
}
const starttls: Cases = {
  match: {
    'starttls on': 'mail { server { listen 143; starttls on; } }',
    'starttls only, in mail': 'mail { starttls only; server { listen 143; } }',
  },
  not: {
    'starttls off': 'mail { server { listen 143; starttls off; } }',
    'starttls off in the server': 'mail { starttls on; server { listen 143; starttls off; } }',
  },
}
const join = (...all: Cases[]): Cases => ({
  match: Object.assign({}, ...all.map((c) => c.match)),
  not: Object.assign({}, ...all.map((c) => c.not)),
})

const http2Changes = changes.filter((c) => c.condition.type === 'http2').map((c) => c.id)

const cases: Record<string, Cases> = {
  ...Object.fromEntries(http2Changes.map((id) => [id, http2Outside])),
  'http2-invalid-preface': join(http2Outside, {
    match: {
      'http2 without ssl': 'server { listen 80 http2; }',
      'a lone listen': 'listen 80 http2;',
      'a plain address next to a TLS one': 'http { server { listen 443 ssl http2; listen 81 http2; } }',
      'http2 on with a plain listen': 'server { listen 80; listen 443 ssl; http2 on; }',
      'http2 on and no listen': 'server { http2 on; include listen.conf; }',
      'ssl on only in a server that is not the default':
        'http { server { listen 443 http2 default_server; } server { listen 443; ssl on; } }',
    },
    not: {
      'http2 with ssl': 'server { listen 443 ssl http2; }',
      'http2 on with ssl': 'http { server { listen 80; } server { listen 443 ssl; http2 on; } }',
      'ssl on another listen of the address': 'http { server { listen 443 http2; } server { listen *:443 ssl; } }',
      'ssl on': 'server { listen 443 http2; ssl on; }',
      'ssl on in http': 'http { ssl on; server { listen 443 http2; } }',
      'QUIC next to TLS': 'server { listen 443 quic; listen 443 ssl; http2 on; }',
    },
  }),
  'http2-proxy-protocol-invalid-header': {
    match: {
      'on one listen': 'http { server { listen 80 http2 proxy_protocol; } }',
      'on two listens of the address': 'http { server { listen 80 http2; } server { listen 80 proxy_protocol; } }',
      'http2 on in http': 'http { http2 on; server { listen 80 proxy_protocol; } }',
      'a server whose neighbours are not pasted': 'server { listen 80 proxy_protocol; }',
      'other servers not pasted': 'http { server { listen 80 proxy_protocol; } include conf.d/*.conf; }',
    },
    not: {
      'no http2 in a whole config': 'http { include mime.types; server { listen 80 proxy_protocol; } }',
      'http2 on another address': 'http { server { listen 80 proxy_protocol; listen 81 http2; } }',
      TLS: 'server { listen 443 ssl http2 proxy_protocol; }',
      'in stream': 'stream { server { listen 1 proxy_protocol; proxy_pass b:1; } }',
      'a stream server without stream': 'server { listen 1 proxy_protocol; proxy_pass b:1; }',
      'in mail': 'http { server { listen 80; } } mail { server { listen 143 proxy_protocol; } }',
    },
  },
  'proxy-protocol-v2-many-tlvs': {
    match: {
      'on one listen': 'http { server { listen 443 ssl proxy_protocol; } }',
      'on two listens of the address': 'http { server { listen 443 ssl; } server { listen 443 proxy_protocol; } }',
      'ssl on': 'http { server { listen 443 proxy_protocol; ssl on; } }',
      'a server whose neighbours are not pasted': 'server { listen 443 proxy_protocol; }',
      'part of the server not pasted': 'http { server { listen 443 proxy_protocol; include ssl.conf; } }',
      'in stream without ssl': 'stream { server { listen 1 proxy_protocol; proxy_pass b:1; } }',
      'in mail without ssl': 'http { server { listen 80; } } mail { server { listen 143 proxy_protocol; } }',
    },
    not: {
      'no TLS in a whole config': 'http { include mime.types; server { listen 80 proxy_protocol; } }',
      'TLS on another address': 'http { server { listen 80 proxy_protocol; listen 443 ssl; } }',
    },
  },
  'http2-body-no-content-length-disk': {
    match: {
      'http2 on a listen': 'http { server { listen 80 http2; return 200 $request_body; } }',
      'servers not pasted': 'http { log_format a $request_body; include conf.d/*.conf; }',
      'a server whose neighbours are not pasted': 'server { listen 443 ssl; location / { return 200 $request_body; } }',
    },
    not: {
      'no http2 in a whole config': 'http { include mime.types; server { listen 80; return 200 $request_body; } }',
      'modules outside http not pasted': 'include modules-enabled/*.conf; http { server { listen 80; return 200 $request_body; } }',
    },
  },
  'http2-upgrade-header': join(http2Outside, {
    match: {
      proxy_pass: `http { server { listen 443 ssl http2; ${pass} } }`,
      fastcgi_pass: 'http { server { listen 443 ssl http2; location / { fastcgi_pass b:1; } } }',
      'proxy_pass in if': 'http { server { listen 443 ssl http2; location / { if ($a) { proxy_pass http://b; } } } }',
      'part of a location not pasted': 'http { server { listen 443 ssl http2; location / { include proxy.conf; } } }',
      'part of the server not pasted': 'http { server { listen 443 ssl http2; include a.conf; } }',
      'a server whose neighbours are not pasted': 'server { listen 443 ssl http2; root /a; }',
    },
    not: {
      'only files in a whole config': 'http { include mime.types; server { listen 443 ssl http2; root /a; } }',
      'proxy_pass only in stream': 'http { server { listen 443 ssl http2; root /a; } } stream { server { listen 1; proxy_pass b:1; } }',
    },
  }),
  'ssl-protocols-non-default-server': {
    match: {
      'different protocols on one address':
        'http { server { listen 443 ssl; ssl_protocols TLSv1.2; } server { listen *:443 ssl; ssl_protocols TLSv1.3; } }',
      'set in one server only': 'http { server { listen 443 ssl; } server { listen 443 ssl; ssl_protocols TLSv1.3; } }',
      'http and one server differ':
        'http { ssl_protocols TLSv1.2 TLSv1.3; server { listen 443 ssl; } server { listen 443 ssl; ssl_protocols TLSv1.3; } }',
      'a server whose neighbours are not pasted': 'server { listen 443 ssl; ssl_protocols TLSv1.3; }',
      'other servers not pasted': 'http { ssl_protocols TLSv1.3; include conf.d/*.conf; }',
      'part of a server not pasted':
        'http { ssl_protocols TLSv1.3; server { listen 443 ssl; } server { listen 443 ssl; include tls.conf; } }',
      'in an included file that has an include that was not pasted':
        '# configuration file nginx.conf:\nhttp { include a.conf; server { listen 443 ssl; } }\n# configuration file a.conf:\nssl_protocols TLSv1.3; include b.conf;',
      'a lone directive': 'ssl_protocols TLSv1.3;',
    },
    not: {
      'one server': 'http { include mime.types; server { listen 443 ssl; ssl_protocols TLSv1.3; } }',
      'set in http only': 'http { ssl_protocols TLSv1.3; server { listen 443 ssl; } server { listen 443 ssl; } }',
      'the same protocols in another order':
        'http { server { listen 443 ssl; ssl_protocols TLSv1.2 TLSv1.3; } server { listen 443 ssl; ssl_protocols TLSv1.3 TLSv1.2; } }',
      'different addresses': 'http { server { listen 443 ssl; ssl_protocols TLSv1.2; } server { listen 444 ssl; ssl_protocols TLSv1.3; } }',
      'every include pasted':
        '# configuration file nginx.conf:\nhttp { include a.conf; server { listen 443 ssl; } }\n# configuration file a.conf:\nssl_protocols TLSv1.3;',
      'in mail': 'mail { ssl_protocols TLSv1.3; server { listen 993 ssl; } server { listen 995 ssl; ssl_protocols TLSv1.2; } }',
    },
  },
  'ssl-alpn-no-common-protocol': join(starttls, {
    match: {
      'in http': 'http { server { listen 443 ssl; } }',
      'in mail': 'mail { server { listen 993 ssl; } }',
      'ssl on': 'server { listen 443; ssl on; }',
      'ssl on in http, servers not pasted': 'http { ssl on; include conf.d/*.conf; }',
      'a lone listen': 'listen 443 ssl;',
    },
    not: {
      'in stream': 'stream { server { listen 1 ssl; proxy_pass b:1; } }',
      'a stream server without stream': 'server { listen 1 ssl; proxy_pass b:1; }',
      'ssl off': 'http { ssl on; server { listen 80; ssl off; } }',
    },
  }),
  'ssl-protocols-default': join(starttls, {
    match: {
      'ssl on': 'server { listen 443; ssl on; }',
      'ssl on in http': 'http { ssl on; server { listen 443; } }',
    },
    not: {
      'ssl on with ssl_protocols': 'server { listen 443; ssl on; ssl_protocols TLSv1.2; }',
      'ssl off': 'http { ssl on; server { listen 80; ssl off; } }',
      'starttls with ssl_protocols in mail': 'mail { ssl_protocols TLSv1.2; server { listen 143; starttls on; } }',
    },
  }),
  'ssl-protocols-tlsv1-disabled': join(starttls, {
    match: {},
    not: { 'ssl on, which is gone before this change': 'server { listen 443; ssl on; }' },
  }),
  'listen-options-redefined': {
    match: {
      'socket option first': 'server { listen 443 backlog=511; } server { listen 443 ssl; }',
      'socket option last': 'server { listen 443 ssl; } server { listen 443 backlog=511; }',
      'the third listen repeats what the second added':
        'server { listen 443 ssl; } server { listen 443 ssl http2; } server { listen 443 ssl http2; }',
      'one option added and one removed': 'server { listen 443 ssl; } server { listen 443 http2; }',
      'the third listen goes back': 'server { listen 443 ssl http2; } server { listen 443 ssl; } server { listen 443 ssl http2; }',
      'a socket option after a change':
        'server { listen 443 ssl; } server { listen 443 ssl http2; } server { listen 443 ssl http2 reuseport; }',
    },
    not: {
      'one option added': 'server { listen 443 ssl; } server { listen 443 ssl http2; }',
      'one option added, then back': 'server { listen 443 ssl; } server { listen 443 ssl http2; } server { listen 443 ssl; }',
      'one option removed': 'server { listen 443 ssl http2; } server { listen 443 ssl; } server { listen 443 ssl; }',
      'the listen with the socket option adds it': 'server { listen 443; } server { listen 443 ssl reuseport; }',
      'QUIC is another port': 'server { listen 443 ssl; listen 443 quic reuseport; }',
      'in stream': 'stream { server { listen 1 reuseport; proxy_pass a:1; } server { listen 1 ssl; proxy_pass a:1; } }',
    },
  },
  'tls12-session-other-server-name': verify,
  'tls13-session-other-server-name-rejected': verify,
  'tls13-session-other-server-name-full-handshake': verify,
  'ssl-ocsp': {
    match: {
      'in http': 'http { ssl_ocsp on; }',
      'a server alone': 'server { listen 443 ssl; ssl_ocsp on; }',
      'in http and stream': 'http { ssl_ocsp on; } stream { ssl_ocsp on; }',
    },
    not: { 'only in stream': 'stream { server { listen 1 ssl; ssl_ocsp on; } }' },
  },
}

describe.each(Object.entries(cases))('%s', (id, { match, not }) => {
  const change = changes.find((c) => c.id === id)!
  it.each(Object.entries(match))('matches: %s', (_, conf) => expect(matches(change.condition, read(conf))).toBe(true))
  it.each(Object.entries(not))('does not match: %s', (_, conf) => expect(matches(change.condition, read(conf))).toBe(false))
})

describe('mayBeElsewhere', () => {
  it.each(['server { listen 80; }', 'listen 80;', 'http { include a.conf; }', 'http { server { include a.conf; } }'])('%s', (conf) =>
    expect(mayBeElsewhere(read(conf))).toBe(true),
  )
  it.each([
    'http { server { listen 80; } }',
    'include a.conf; http { include /etc/nginx/mime.types; server { listen 80; } }',
    'http { server { location / { include fastcgi_params; } } }',
  ])('not: %s', (conf) => expect(mayBeElsewhere(read(conf))).toBe(false))
})
