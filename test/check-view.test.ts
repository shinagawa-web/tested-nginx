// What the config check page (#207) shows for an answer of the engine's check(): the state of the verdict and the
// place of every note (src/check-view.ts), for real answers of the engine through src/engine-node.ts.
import type { CheckAnswer, Message } from '@shinagawa-web/twinx-engine'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { type CheckView, checkView, type Note, type NoteData, type State, type Unjudged } from '../src/check-view'
import { dropTerminalLines, splitFiles } from '../src/config'
import { filesOf } from '../src/config-check'
import { check, parse } from '../src/engine-node'

type Files = Record<string, string>
type Where =
  | 'stock'
  | 'unread'
  | 'missing'
  | 'possible'
  | 'features'
  | 'fragment'
  | 'users'
  | 'hosts'
  | 'files'
  | 'cpu'
  | 'dropped'
  | 'other'

const H = (body: string) => `events { }\nhttp {\n${body}\n}\n`
const S = (body: string) => H(`server {\nlisten 80;\n${body}\n}`)
const TLS = (body: string) => H(`server {\nlisten 443 ssl;\nssl_certificate a.crt;\nssl_certificate_key a.key;\n${body}\n}`)

// The samples of test/fixtures/config-check (see its README.md), as test/config-check-samples.test.ts reads them.
const root = fileURLToPath(new URL('fixtures/config-check', import.meta.url))
const folder = (sample: string): Files => {
  const base = join(root, sample, 'nginx')
  return Object.fromEntries(
    readdirSync(base, { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => join(d.parentPath, d.name))
      .map((path) => [`/etc/nginx/${relative(base, path)}`, readFileSync(path, 'utf8')]),
  )
}
const pasted = (sample: string): Files => {
  const text = readFileSync(join(root, 'paste', sample), 'utf8')
  const files = sample.includes('nginx-T') ? splitFiles(dropTerminalLines(text)) : [{ path: 'nginx.conf', text }]
  return Object.fromEntries(files.map((f) => [f.path, f.text]))
}

const topLevel = (files: Files, main: string) => {
  const p = parse(files, main)
  return 'directives' in p ? p.directives.map((d) => d.name) : []
}
const run = (files: Files, nginx = '1.30', main = Object.keys(files)[0]) => {
  const answer = check(files, main, nginx)
  return { answer, view: checkView(answer, topLevel(files, main)) }
}

// Every note of a view with its place.
const placed = (v: CheckView): [Where, Note][] => [
  ...(['stock', 'unread', 'missing', 'possible', 'features'] as const).flatMap((w) => v.why[w].map((n): [Where, Note] => [w, n])),
  ...(v.why.fragment?.note ? [['fragment', v.why.fragment.note] as [Where, Note]] : []),
  ...(['users', 'hosts', 'files', 'cpu'] as const).flatMap((w) => v.folded[w].map((n): [Where, Note] => [w, n])),
  ...v.dropped.map((n): [Where, Note] => ['dropped', n]),
  ...v.other.map((n): [Where, Note] => ['other', n]),
]
// Each note of the answer is in exactly one place.
const once = (answer: CheckAnswer, v: CheckView) =>
  expect(
    placed(v)
      .map(([, n]) => JSON.stringify([n.message, n.file, n.line]))
      .sort(),
  ).toEqual(answer.notes.map((n) => JSON.stringify([n.message, n.file, n.line])).sort())

const note = (file: string, line: number, message: string, data: NoteData): Note => ({ message, file, line, ...data })

// One case per note template of check() at v0.14.0 that can appear on the page (#3, glob() failed, cannot), with
// the numbers of the list made for #207. The inputs are those of that list.
const templates: { n: string; files: Files; nginx?: string; where: Where; note: Note }[] = [
  {
    n: '1',
    files: { 'nginx.conf': H('include missing.conf;') },
    where: 'unread',
    note: note('nginx.conf', 3, 'include "missing.conf" not read: file "missing.conf" was not given', {
      kind: 'include-not-given',
      path: 'missing.conf',
    }),
  },
  {
    n: '2',
    files: { 'nginx.conf': H('include conf.d/*.conf;') },
    where: 'unread',
    note: note('nginx.conf', 3, 'include "conf.d/*.conf" not read: no matching file was given', {
      kind: 'include-no-match',
      pattern: 'conf.d/*.conf',
    }),
  },
  {
    n: '4',
    files: { 'nginx.conf': H('server {\nlisten 443 ssl;\nssl_certificate a.crt;\nssl_certificate_key a.key;\n}') },
    where: 'files',
    note: note('nginx.conf', 5, 'not checked: file "a.crt" in "ssl_certificate" was not given', {
      kind: 'file-not-given',
      path: 'a.crt',
      directive: 'ssl_certificate',
    }),
  },
  {
    n: '5',
    files: {
      'nginx.conf': H('server {\nlisten 443 ssl;\nssl_certificate a.crt;\nssl_certificate_key a.key;\nssl_trusted_certificate t.crt;\n}'),
      't.crt': '-----BEGIN CERTIFICATE-----\nMAMCAQE=\n-----END CERTIFICATE-----\n',
    },
    where: 'files',
    note: note('nginx.conf', 7, 'ssl_trusted_certificate "t.crt" not loaded', {
      kind: 'not-loaded',
      directive: 'ssl_trusted_certificate',
      path: 't.crt',
    }),
  },
  {
    n: '6',
    files: { 'nginx.conf': S('set_real_ip_from lb.example;') },
    where: 'hosts',
    note: note('nginx.conf', 5, 'not checked: host "lb.example" in "set_real_ip_from" cannot be looked up here', {
      kind: 'host-not-looked-up',
      host: 'lb.example',
      directive: 'set_real_ip_from',
    }),
  },
  {
    n: '7',
    files: { 'nginx.conf': H('resolver dns.example;') },
    where: 'hosts',
    note: note('nginx.conf', 3, 'host "dns.example" not resolved', { kind: 'host-not-resolved', host: 'dns.example' }),
  },
  {
    n: '8',
    files: { 'nginx.conf': `user nginx;\n${H('')}` },
    where: 'users',
    note: note('nginx.conf', 1, 'not checked: user "nginx" and group "nginx" cannot be looked up here', {
      kind: 'user',
      user: 'nginx',
      group: 'nginx',
    }),
  },
  {
    n: '9',
    files: { 'nginx.conf': `worker_processes auto;\nworker_cpu_affinity 01 10;\n${H('')}` },
    where: 'cpu',
    note: note('nginx.conf', 2, 'not checked: the number of "worker_cpu_affinity" masks, the number of CPUs is not known here', {
      kind: 'cpu-affinity',
    }),
  },
  {
    n: '10',
    files: { 'nginx.conf': S('location / {\nperl x;\n}') },
    where: 'stock',
    note: note('nginx.conf', 6, 'unknown directive "perl"', { kind: 'not-built', name: 'perl' }),
  },
  {
    n: '11 (removed, replaced)',
    files: { 'nginx.conf': H('limit_zone a $b 1m;') },
    where: 'stock',
    note: note('nginx.conf', 3, 'unknown directive "limit_zone"; it was removed in nginx 1.7.6, "limit_conn_zone" replaces it', {
      kind: 'removed',
      name: 'limit_zone',
      change: 'removed',
      version: '1.7.6',
      replacement: 'limit_conn_zone',
    }),
  },
  {
    n: '11 (removed)',
    files: { 'nginx.conf': H('secure_link_expires on;') },
    where: 'stock',
    note: note('nginx.conf', 3, 'unknown directive "secure_link_expires"; it was removed in nginx 0.8.51', {
      kind: 'removed',
      name: 'secure_link_expires',
      change: 'removed',
      version: '0.8.51',
      replacement: null,
    }),
  },
  {
    n: '11 (renamed)',
    files: { 'nginx.conf': H('open_file_cache_retest 1s;') },
    where: 'stock',
    note: note('nginx.conf', 3, 'unknown directive "open_file_cache_retest"; it was renamed to "open_file_cache_valid" in nginx 0.6.23', {
      kind: 'removed',
      name: 'open_file_cache_retest',
      change: 'renamed',
      version: '0.6.23',
      replacement: 'open_file_cache_valid',
    }),
  },
  {
    n: '11 (SPDY)',
    files: { 'nginx.conf': H('spdy_foo 1;') },
    where: 'stock',
    note: note('nginx.conf', 3, 'unknown directive "spdy_foo"; SPDY was removed in nginx 1.9.5, "http2 on" replaces it', {
      kind: 'removed',
      name: 'spdy_foo',
      change: 'removed',
      version: '1.9.5',
      replacement: 'http2 on',
    }),
  },
  {
    n: '12',
    files: { 'nginx.conf': S('lsiten 80;') },
    where: 'stock',
    note: note('nginx.conf', 5, 'unknown directive "lsiten"; did you mean "listen"?', {
      kind: 'misspelled',
      name: 'lsiten',
      suggestion: 'listen',
    }),
  },
  {
    n: '13',
    files: { 'nginx.conf': S("more_set_headers 'X: y';") },
    where: 'stock',
    note: note('nginx.conf', 5, 'unknown directive "more_set_headers", perhaps from a third-party module', {
      kind: 'third-party',
      name: 'more_set_headers',
    }),
  },
  {
    n: '14',
    files: { 'nginx.conf': S('location / {\ncontent_by_lua_block { ngx.say(1) }\n}') },
    where: 'stock',
    note: note('nginx.conf', 6, '"content_by_lua_block" is Lua (lua-nginx-module), which twinx does not run', {
      kind: 'lua',
      name: 'content_by_lua_block',
    }),
  },
  {
    n: '15',
    files: { 'nginx.conf': S('location / {\nimage_filter resize 10 10;\n}') },
    where: 'features',
    note: note('nginx.conf', 6, '"image_filter" directive is not supported by twinx: it needs libgd', {
      kind: 'needs-library',
      name: 'image_filter',
      needs: 'libgd',
    }),
  },
  {
    n: '16',
    files: { 'nginx.conf': S('location / {\nproxy_pass http://127.0.0.1:1;\nproxy_socket_rcvbuf 64k;\n}') },
    nginx: '1.31',
    where: 'features',
    note: note('nginx.conf', 7, '"proxy_socket_rcvbuf" directive is not implemented by twinx', {
      kind: 'not-implemented',
      name: 'proxy_socket_rcvbuf',
    }),
  },
  {
    n: '17',
    files: { 'nginx.conf': H('json_set $a $request_body name;') },
    nginx: '1.31',
    where: 'features',
    note: note('nginx.conf', 3, `"json_set" is accepted by nginx; twinx's server does not run it`, { kind: 'not-run', name: 'json_set' }),
  },
  {
    n: '17 (ssl on)',
    files: { 'nginx.conf': TLS('ssl on;') },
    nginx: '1.24',
    where: 'features',
    note: note('nginx.conf', 7, `"ssl on" is accepted by nginx; twinx's server does not run it`, { kind: 'not-run', name: 'ssl on' }),
  },
  {
    n: '18',
    files: { 'nginx.conf': S('tunnel_pass;\ntunnel_read_timeout 5s;') },
    nginx: '1.31',
    where: 'features',
    note: note('nginx.conf', 5, `"tunnel_pass" is accepted by nginx; twinx's server does not open tunnels for CONNECT requests`, {
      kind: 'tunnel-pass',
    }),
  },
  {
    n: '19',
    files: { 'nginx.conf': S('tunnel_pass;\ntunnel_read_timeout 5s;') },
    nginx: '1.31',
    where: 'features',
    note: note('nginx.conf', 6, `"tunnel_read_timeout" is accepted by nginx; twinx's server does not use it`, {
      kind: 'not-used',
      name: 'tunnel_read_timeout',
    }),
  },
  {
    n: '20',
    files: { 'nginx.conf': 'stream {\nserver {\nlisten 9000;\nproxy_pass 127.0.0.1:1;\nproxy_ssl_alpn h2;\n}\n}\n' },
    nginx: '1.31',
    where: 'features',
    note: note('nginx.conf', 5, `"proxy_ssl_alpn" is accepted by nginx; twinx's server does not send it`, { kind: 'alpn-not-sent' }),
  },
  {
    n: '21 (after a directive not in stock nginx)',
    files: { 'nginx.conf': H("perl_set $a 'sub {}';") },
    where: 'stock',
    note: note('nginx.conf', 3, 'the value of $a ("perl_set") is not known', {
      kind: 'variable-unknown',
      variable: 'a',
      directive: 'perl_set',
    }),
  },
  {
    n: '21 (after Lua)',
    files: { 'nginx.conf': S("set_by_lua $x 'return 1';") },
    where: 'stock',
    note: note('nginx.conf', 5, 'the value of $x ("set_by_lua") is not known', {
      kind: 'variable-unknown',
      variable: 'x',
      directive: 'set_by_lua',
    }),
  },
  {
    n: '21 (after a feature not judged)',
    files: { 'nginx.conf': H('json_set $a $request_body name;') },
    nginx: '1.31',
    where: 'features',
    note: note('nginx.conf', 3, 'the value of $a ("json_set") is not known', {
      kind: 'variable-unknown',
      variable: 'a',
      directive: 'json_set',
    }),
  },
  {
    n: '22',
    files: { 'nginx.conf': TLS('ssl_protocols TLSv1.2;\nssl_ciphers @SECLEVEL=0:ECDHE;') },
    where: 'features',
    note: note('nginx.conf', 8, '"ssl_ciphers" value "@SECLEVEL=0:ECDHE" is not implemented by twinx', {
      kind: 'ciphers-value',
      list: '@SECLEVEL=0:ECDHE',
    }),
  },
  {
    n: '23',
    files: { 'nginx.conf': TLS('ssl_protocols TLSv1.2;\nssl_ciphers DHE-RSA-AES128-GCM-SHA256;') },
    where: 'features',
    note: note('nginx.conf', 8, '"ssl_ciphers" allowing only DHE cipher suites is not implemented by twinx', { kind: 'ciphers-dhe' }),
  },
  {
    n: '24',
    files: { 'nginx.conf': TLS('ssl_early_data on;\nssl_session_ticket_key t.key;') },
    where: 'features',
    note: note('nginx.conf', 8, '"ssl_session_ticket_key" with "ssl_early_data on" is not implemented by twinx', {
      kind: 'ticket-key-early-data',
    }),
  },
  {
    n: '25',
    files: { 'nginx.conf': TLS('ssl_buffer_size 0;') },
    where: 'features',
    note: note('nginx.conf', 7, '"ssl_buffer_size" 0 is not implemented by twinx', { kind: 'buffer-size-0' }),
  },
  {
    n: '26',
    files: { 'nginx.conf': S('set $proxy_host x;') },
    where: 'features',
    note: note('nginx.conf', 5, '"set" of the "$proxy_host" variable is not implemented by twinx', {
      kind: 'set-variable',
      variable: 'proxy_host',
    }),
  },
  {
    n: '27',
    files: { 'nginx.conf': H('charset_map koi8-r utf-8 { }') },
    nginx: '1.29',
    where: 'features',
    note: note('nginx.conf', 3, '"charset_map" to "utf-8" is not implemented by twinx', { kind: 'charset-map-utf8' }),
  },
  {
    n: '28',
    files: { 'nginx.conf': 'stream {\nserver {\nlisten 9000;\nreturn $ssl_curve;\n}\n}\n' },
    where: 'features',
    note: note('nginx.conf', 4, 'the value of $ssl_curve is not known: twinx does not provide it', {
      kind: 'variable-not-provided',
      variable: 'ssl_curve',
    }),
  },
  {
    n: '29',
    files: { 'nginx.conf': H('include missing.conf;\nserver {\nlisten 80;\nlocation ~ \\.php$ {\nfastcgi_pass 127.0.0.1:9000;\n}\n}') },
    where: 'unread',
    note: note('nginx.conf', 7, 'whether "fastcgi_param SCRIPT_FILENAME" applies to "fastcgi_pass" is not known: an include was not read', {
      kind: 'fastcgi-script-filename',
    }),
  },
  {
    n: '30',
    files: { 'site.conf': 'server {\nlisten 443 ssl;\n}\n' },
    where: 'missing',
    note: note('site.conf', 1, 'no "ssl_certificate" is defined for the "listen ... ssl" directive', {
      kind: 'no-certificate',
      for: 'listen ... ssl',
    }),
  },
  {
    n: '31',
    files: { 'site.conf': 'server {\nlisten 443 quic;\n}\n' },
    where: 'missing',
    note: note('site.conf', 1, 'no "ssl_certificate" is defined for the "listen ... quic" directive', {
      kind: 'no-certificate',
      for: 'listen ... quic',
    }),
  },
  {
    n: '32',
    files: { 'site.conf': 'server {\nlisten 443 quic;\nssl_certificate a.crt;\nssl_certificate_key a.key;\nssl_protocols TLSv1.2;\n}\n' },
    where: 'missing',
    note: note('site.conf', 1, '"ssl_protocols" must enable TLSv1.3 for the "listen ... quic" directive', { kind: 'quic-tls13' }),
  },
  {
    n: '33',
    files: { 'site.conf': 'server {\nlisten 443 ssl;\nssl_certificate a.crt;\n}\n' },
    where: 'missing',
    note: note('site.conf', 3, 'no "ssl_certificate_key" is defined for certificate "a.crt"', {
      kind: 'no-key',
      certificate: 'a.crt',
      for: null,
    }),
  },
  {
    n: '34',
    files: { 'site.conf': 'server {\nlisten 443;\nssl on;\n}\n' },
    nginx: '1.24',
    where: 'missing',
    note: note('site.conf', 3, 'no "ssl_certificate" is defined for the "ssl" directive', { kind: 'no-certificate', for: 'ssl' }),
  },
  {
    n: '35',
    files: { 'site.conf': 'server {\nlisten 443;\nssl on;\nssl_certificate a.crt;\n}\n' },
    nginx: '1.24',
    where: 'missing',
    note: note('site.conf', 3, 'no "ssl_certificate_key" is defined for the "ssl" directive', {
      kind: 'no-key',
      certificate: null,
      for: 'ssl',
    }),
  },
  {
    n: '36',
    files: {
      'site.conf': 'server {\nlisten 443;\nssl on;\nssl_certificate a.crt;\nssl_certificate b.crt;\nssl_certificate_key a.key;\n}\n',
    },
    nginx: '1.24',
    where: 'missing',
    note: note('site.conf', 3, 'no "ssl_certificate_key" is defined for certificate "b.crt" and the "ssl" directive', {
      kind: 'no-key',
      certificate: 'b.crt',
      for: 'ssl',
    }),
  },
  {
    n: '37',
    files: { 'nginx.conf': 'stream {\ninclude missing.conf;\nserver {\nlisten 443 ssl;\nreturn a;\nssl_certificate a.crt;\n}\n}\n' },
    nginx: '1.24',
    where: 'missing',
    note: note('nginx.conf', 4, 'no "ssl_certificate_key" is defined for the "listen ... ssl" directive', {
      kind: 'no-key',
      certificate: null,
      for: 'listen ... ssl',
    }),
  },
  {
    n: '38',
    files: {
      'nginx.conf':
        'stream {\ninclude missing.conf;\nserver {\nlisten 443 ssl;\nreturn a;\nssl_certificate a.crt;\nssl_certificate b.crt;\nssl_certificate_key a.key;\n}\n}\n',
    },
    nginx: '1.24',
    where: 'missing',
    note: note('nginx.conf', 4, 'no "ssl_certificate_key" is defined for certificate "b.crt" and the "listen ... ssl" directive', {
      kind: 'no-key',
      certificate: 'b.crt',
      for: 'listen ... ssl',
    }),
  },
  {
    n: '39',
    files: {
      'nginx.conf': 'mail {\nauth_http 127.0.0.1:1;\ninclude missing.conf;\nserver {\nlisten 143;\nprotocol imap;\nstarttls on;\n}\n}\n',
    },
    where: 'missing',
    note: note('nginx.conf', 7, 'no "ssl_certificate" is defined for the "starttls" directive', {
      kind: 'no-certificate',
      for: 'starttls',
    }),
  },
  {
    n: '40a',
    files: { 'site.conf': 'server {\nlisten 80;\naccess_log a.log main;\n}\n' },
    where: 'missing',
    note: note('site.conf', 3, 'unknown log format "main", read as "combined"', {
      kind: 'unknown-log-format',
      name: 'main',
      combined: true,
    }),
  },
  {
    n: '40b',
    files: { 'nginx.conf': 'stream {\ninclude missing.conf;\nserver {\nlisten 9000;\nreturn a;\naccess_log a.log main;\n}\n}\n' },
    where: 'missing',
    note: note('nginx.conf', 6, 'unknown log format "main"', { kind: 'unknown-log-format', name: 'main', combined: false }),
  },
  {
    n: '41',
    files: { 'nginx.conf': H('upstream u {\ninclude missing.conf;\n}') },
    where: 'missing',
    note: note('nginx.conf', 3, 'no servers are inside upstream', { kind: 'upstream-empty' }),
  },
  {
    n: '42',
    files: { 'site.conf': 'upstream u {\nserver 127.0.0.1:1 backup;\ninclude missing.conf;\n}\n' },
    where: 'missing',
    note: note('site.conf', 1, 'no servers in upstream "u"', { kind: 'upstream-backup-only', upstream: 'u' }),
  },
  {
    n: '43',
    files: { 'nginx.conf': 'stream {\ninclude missing.conf;\nserver {\nlisten 9000;\nproxy_pass backend;\n}\n}\n' },
    where: 'missing',
    note: note('nginx.conf', 5, 'no port in upstream "backend"', { kind: 'upstream-no-port', upstream: 'backend' }),
  },
  {
    n: '44',
    files: { 'nginx.conf': H('include missing.conf;\nserver {\nlisten 80;\nproxy_cache z;\n}') },
    where: 'missing',
    note: note('nginx.conf', 6, '"proxy_cache" zone "z" is unknown', { kind: 'cache-zone', directive: 'proxy_cache', zone: 'z' }),
  },
  {
    n: '45a',
    files: { 'nginx.conf': 'stream {\nserver {\nlisten 9000;\nproxy_pass "a b:9001";\n}\n}\n' },
    where: 'possible',
    note: note('nginx.conf', 4, 'host not found in upstream "a b"', { kind: 'upstream-host-not-found', host: 'a b' }),
  },
  {
    n: '45b',
    files: { 'nginx.conf': 'stream {\nserver {\nlisten 9000;\nproxy_pass UNIX:/tmp/s;\n}\n}\n' },
    where: 'possible',
    note: note('nginx.conf', 4, 'invalid port in upstream "UNIX:/tmp/s"', { kind: 'upstream-invalid-port', upstream: 'UNIX:/tmp/s' }),
  },
  {
    n: '46 (http)',
    files: { 'site.conf': 'server {\nlisten 80;\n}\nproxy_timeout 1s;\n' },
    where: 'fragment',
    note: note('site.conf', 1, 'read as the inside of "http": the file has no http, events, stream or mail block', {
      kind: 'read-as',
      block: 'http',
    }),
  },
  {
    n: '46 (server)',
    files: { 'site.conf': 'location / {\nlisten 80;\n}\n' },
    where: 'fragment',
    note: note('site.conf', 1, 'read as the inside of "server": the file has no http, events, stream or mail block', {
      kind: 'read-as',
      block: 'server',
    }),
  },
]

describe('every note template', () => {
  it('has a case for each of the 47 templates', () => {
    expect(new Set(templates.map((t) => t.n.split(' ')[0])).size).toBe(47)
  })

  it.each(templates)('#$n goes to $where', ({ files, nginx, where, note }) => {
    const { answer, view } = run(files, nginx)
    expect(placed(view)).toContainEqual([where, note])
    expect(view.other).toEqual([])
    once(answer, view)
  })
})

describe('notes in the folded list', () => {
  it('leaves out "… not loaded" for a file that was not given, and keeps it for a file that was given', () => {
    const conf = H('server {\nlisten 443 ssl;\nssl_certificate a.crt;\nssl_certificate_key a.key;\nssl_trusted_certificate t.crt;\n}')
    const { answer, view } = run({ 'nginx.conf': conf })
    const notLoaded = note('nginx.conf', 7, 'ssl_trusted_certificate "t.crt" not loaded', {
      kind: 'not-loaded',
      directive: 'ssl_trusted_certificate',
      path: 't.crt',
    })
    expect(view.dropped).toEqual([notLoaded])
    expect(view.folded.files.map((n) => [n.kind, 'path' in n ? n.path : null, n.line])).toEqual([
      ['file-not-given', 'a.crt', 5],
      ['file-not-given', 'a.key', 6],
      ['file-not-given', 't.crt', 7],
    ])
    once(answer, view)
    const given = run({ 'nginx.conf': conf, 't.crt': '-----BEGIN CERTIFICATE-----\nMAMCAQE=\n-----END CERTIFICATE-----\n' }).view
    expect(given.dropped).toEqual([])
    expect(given.folded.files).toContainEqual(notLoaded)
  })
})

// The parts under the verdict that are not the notes' groups.
const whyOf = (v: CheckView) => ({ state: v.state, error: v.why.error, unjudged: v.why.unjudged, fragment: v.why.fragment })
const at = (file: string | null, line: number | null, message: string): Message => ({ message, file, line })

describe('the five states', () => {
  it('1, refused: an error of nginx', () => {
    const { view } = run({ 'nginx.conf': H('server {\nlisten 443 ssl;\n}') })
    expect(whyOf(view)).toEqual({
      state: 'refused',
      error: { ...at('nginx.conf', 3, 'no "ssl_certificate" is defined for the "listen ... ssl" directive'), readAs: null },
      unjudged: null,
      fragment: null,
    })
  })

  it.each([
    { files: { 'site.conf': 'proxy_cache_path /x keys_zone=z:1m;\nlocation / { }\n' }, block: 'http', line: 2, name: 'location' },
    { files: { 'site.conf': 'location / {\nlisten 80;\n}\n' }, block: 'server', line: 2, name: 'listen' },
  ] as const)('1, refused: a fragment read as the inside of $block', ({ files, block, line, name }) => {
    const { view } = run(files)
    const readAs = note('site.conf', 1, `read as the inside of "${block}": the file has no http, events, stream or mail block`, {
      kind: 'read-as',
      block,
    })
    expect(whyOf(view)).toEqual({
      state: 'refused',
      error: { ...at('site.conf', line, `"${name}" directive is not allowed here`), readAs: block },
      unjudged: null,
      fragment: { read: block, note: readAs },
    })
  })

  it.each([
    { what: 'a fragment', files: { 'site.conf': 'server {\nlisten 443 ssl;\n}\n' } },
    { what: 'an include not read', files: { 'nginx.conf': H('include missing.conf;\nserver {\nlisten 443 ssl;\n}') } },
  ])('1, refused: a setting missing from the text, though it may be in a file that was not given ($what)', ({ files }) => {
    const { view } = run(files as unknown as Files)
    expect(view.state).toBe('refused')
    expect(view.why.error).toBeNull()
    expect(view.why.missing.map((n) => n.kind)).toEqual(['no-certificate'])
  })

  it('1, refused: other notes keep their groups', () => {
    const { answer, view } = run({ 'nginx.conf': S('access_log a.log m1;\naccess_log b.log m2;') })
    expect(view.state).toBe('refused')
    expect(view.why.error).toEqual({ ...at('nginx.conf', 5, 'unknown log format "m1"'), readAs: null })
    expect(view.why.missing.map((n) => n.message)).toEqual(['unknown log format "m2", read as "combined"'])
    once(answer, view)
  })

  it.each([
    { files: { 'nginx.conf': S('location / {\nperl x;\n}') }, kind: 'not-built' },
    { files: { 'nginx.conf': H('secure_link_expires on;') }, kind: 'removed' },
    { files: { 'nginx.conf': S('lsiten 80;') }, kind: 'misspelled' },
    { files: { 'nginx.conf': S("more_set_headers 'X: y';") }, kind: 'third-party' },
    { files: { 'nginx.conf': S('location / {\ncontent_by_lua_block { ngx.say(1) }\n}') }, kind: 'lua' },
  ])('2, refused by stock nginx: $kind', ({ files, kind }) => {
    const { view } = run(files)
    expect(whyOf(view)).toEqual({ state: 'stock', error: null, unjudged: null, fragment: null })
    expect(view.why.stock.map((n) => n.kind)).toEqual([kind])
  })

  it('2, refused by stock nginx: a fragment read as the inside of server', () => {
    const { view } = run({ 'nginx.conf': 'foo_bar 1;\nroot /x;\nlocation / { }\n' })
    expect(whyOf(view)).toEqual({ state: 'stock', error: null, unjudged: null, fragment: { read: 'server', note: null } })
    expect(view.why.stock).toEqual([
      note('nginx.conf', 1, 'unknown directive "foo_bar", perhaps from a third-party module', { kind: 'third-party', name: 'foo_bar' }),
    ])
  })

  it.each([
    {
      what: 'a regex the engine cannot read',
      files: { 'nginx.conf': 'location ~ ^/(a)?(?(1)b|c)$ {\n}\n' },
      error: at(
        'nginx.conf',
        1,
        'pcre2_compile() failed: a conditional group is not supported by twinx in "^/(a)?(?(1)b|c)$" at "(1)b|c)$"',
      ),
      unjudged: { kind: 'regex', what: 'a conditional group', regex: '^/(a)?(?(1)b|c)$', rest: '(1)b|c)$' },
      // The fragment has a top-level location, but the error came first.
      fragment: { read: null, note: null },
    },
    {
      what: 'a regex the engine cannot read (sample 10)',
      files: folder('10-regex-not-readable'),
      main: '/etc/nginx/nginx.conf',
      error: at(
        '/etc/nginx/conf.d/site.conf',
        4,
        'pcre2_compile() failed: a conditional group is not supported by twinx in "^/(a)?(?(1)b|c)$" at "(1)b|c)$"',
      ),
      unjudged: { kind: 'regex', what: 'a conditional group', regex: '^/(a)?(?(1)b|c)$', rest: '(1)b|c)$' },
    },
    {
      what: 'blocks nested too deeply (paste/e)',
      files: pasted('e-nested-too-deep.conf'),
      error: at('nginx.conf', 35, 'blocks are nested too deeply to be read here'),
      unjudged: { kind: 'too-deep' },
    },
    {
      what: 'a file command of ssl_conf_command',
      files: { 'nginx.conf': TLS('ssl_conf_command ChainCAFile chain.pem;') },
      error: at(null, null, '"ChainCAFile" in "ssl_conf_command" is not implemented by twinx'),
      unjudged: { kind: 'command', command: 'ChainCAFile', directive: 'ssl_conf_command' },
    },
    {
      what: 'a text too large',
      files: { 'nginx.conf': '#'.repeat(5 << 20) },
      error: at(null, null, 'the configuration with "nginx.conf" is too large to be read here'),
      unjudged: { kind: 'too-large', path: 'nginx.conf' },
    },
    {
      what: 'an include too large',
      files: { 'nginx.conf': 'events{}\nhttp{\ninclude big.conf;\n}\n', 'big.conf': '#'.repeat(5 << 20) },
      error: at('nginx.conf', 3, 'the configuration with "big.conf" is too large to be read here'),
      unjudged: { kind: 'too-large', path: 'big.conf' },
    },
  ] as { what: string; files: Files; main?: string; error: Message; unjudged: Unjudged; fragment?: CheckView['why']['fragment'] }[])(
    '3, not judged here: $what',
    ({ files, main, error, unjudged, fragment = null }) => {
      expect(whyOf(run(files, '1.30', main).view)).toEqual({ state: 'unjudged', error: { ...error, readAs: null }, unjudged, fragment })
    },
  )

  it.each([
    { text: 'proxy_cache_path;\nlocation / { }\n', read: null },
    { text: 'root;\nlocation / { }\n', read: null },
    { text: 'root;\n', read: 'http' },
  ] as const)('1, refused: a fragment with an error that came before its reading showed: $text', ({ text, read }) => {
    const { view } = run({ 'nginx.conf': text })
    expect([view.state, view.why.fragment]).toEqual(['refused', { read, note: null }])
  })

  it('3, not judged here: the main file not given, an unknown version, files that are not an object', () => {
    expect(checkView(check({ 'a.conf': 'x;' }, 'nginx.conf', '1.30')).why.unjudged).toEqual({ kind: 'not-given', path: 'nginx.conf' })
    expect(checkView(check({ 'nginx.conf': '' }, 'nginx.conf', '1.99')).why.unjudged).toEqual({ kind: 'version', version: '1.99' })
    expect(checkView(check('x' as unknown as Files, 'nginx.conf', '1.30')).why.unjudged).toEqual({ kind: 'files' })
    const many = checkView({
      ...check({ 'nginx.conf': '' }, 'nginx.conf', '1.30'),
      error: at(null, null, 'open() "a.conf" failed (24: Too many open files)'),
    })
    expect([many.state, many.why.unjudged]).toEqual(['unjudged', { kind: 'too-many-files', path: 'a.conf' }])
  })

  it.each([
    { what: 'an include not read', files: { 'nginx.conf': H('include missing.conf;') }, group: 'unread', fragment: null },
    {
      what: 'a feature not judged',
      files: { 'nginx.conf': S('location / {\nimage_filter resize 10 10;\n}') },
      group: 'features',
      fragment: null,
    },
    {
      what: 'a fragment, and nothing else',
      files: { 'site.conf': 'server {\nlisten 80;\n}\n' },
      group: null,
      fragment: { read: 'http', note: null },
    },
  ] as { what: string; files: Files; group: 'unread' | 'possible' | 'features' | null; fragment: CheckView['why']['fragment'] }[])(
    '4, accepted, but partly not checked: $what',
    ({ files, group, fragment }) => {
      const { view } = run(files)
      expect(whyOf(view)).toEqual({ state: 'partial', error: null, unjudged: null, fragment })
      for (const g of ['unread', 'possible', 'features'] as const) expect(view.why[g].length > 0).toBe(g === group)
    },
  )

  it('5, accepted: with only the user note, in the folded list', () => {
    const { answer, view } = run({ 'nginx.conf': `user nginx;\n${H('server {\nlisten 80;\n}')}` })
    expect(whyOf(view)).toEqual({ state: 'accepted', error: null, unjudged: null, fragment: null })
    expect(view.folded.users).toEqual([answer.notes[0]].map((n) => ({ ...n, kind: 'user', user: 'nginx', group: 'nginx' })))
  })

  it('keeps what nginx says and the advice as they are', () => {
    const { answer, view } = run({ 'nginx.conf': TLS('ssl on;') }, '1.24')
    expect(view.nginx).toEqual({ warnings: answer.warnings, conflicts: answer.conflicts, ignored: answer.ignored })
    expect(view.nginx.warnings).toEqual([
      at('nginx.conf', 7, 'the "ssl" directive is deprecated, use the "listen ... ssl" directive instead'),
    ])
    const fastcgi = run({ 'nginx.conf': S('location / {\nfastcgi_pass 127.0.0.1:9000;\n}') })
    expect(fastcgi.view.advice).toEqual(fastcgi.answer.advice)
    expect(fastcgi.view.advice).toHaveLength(1)
  })
})

// nginx -T prints every file there is, so for its output an include that matches no file matches none on the
// machine either, and nginx accepts that (decided 2026-12-21).
describe('nginx -T output', () => {
  it('is told by filesOf from a "# configuration file" line', () => {
    const paste = (name: string) => readFileSync(join(root, 'paste', name), 'utf8')
    expect(filesOf(paste('c-nginx-T-output.txt'))?.dump).toBe(true)
    expect(filesOf(paste('d-nginx-T-with-error.txt'))?.dump).toBe(true)
    expect(filesOf('# configuration file /etc/nginx/nginx.conf:\nevents {}\n')).toEqual({
      files: { '/etc/nginx/nginx.conf': 'events {}\n' },
      main: '/etc/nginx/nginx.conf',
      dump: true,
    })
    expect(filesOf(paste('a-fragment-server-only.conf'))?.dump).toBe(false)
    expect(filesOf('events {}\n# a comment\n')).toEqual({
      files: { 'nginx.conf': 'events {}\n# a comment\n' },
      main: 'nginx.conf',
      dump: false,
    })
  })

  it('leaves out an include that matches no file, so the check is accepted (12)', () => {
    const files = folder('12-include-not-given')
    const main = '/etc/nginx/nginx.conf'
    const answer = check(files, main, '1.30')
    const view = checkView(answer, topLevel(files, main), true)
    expect(view.state).toBe('accepted')
    expect(view.why.unread).toEqual([])
    expect(view.dropped).toEqual([
      note(main, 12, 'include "/etc/nginx/sites-enabled/*" not read: no matching file was given', {
        kind: 'include-no-match',
        pattern: '/etc/nginx/sites-enabled/*',
      }),
    ])
    once(answer, view)
    // Any other text: as before, not checked.
    const text = checkView(answer, topLevel(files, main))
    expect(text.state).toBe('partial')
    expect(text.why.unread).toEqual(view.dropped)
    expect(text.dropped).toEqual([])
  })

  it('still shows an include of a named file that the output does not have', () => {
    const files = { '/etc/nginx/nginx.conf': H('include missing.conf;') }
    const answer = check(files, '/etc/nginx/nginx.conf', '1.30')
    const view = checkView(answer, ['events', 'http'], true)
    expect(view.state).toBe('partial')
    expect(view.why.unread.map((n) => n.kind)).toEqual(['include-not-given'])
    expect(view.dropped).toEqual([])
  })
})

describe('a note that matches no template', () => {
  const answer = (notes: Message[], a: Partial<CheckAnswer> = {}): CheckAnswer => ({
    error: null,
    notes,
    warnings: [],
    ignored: [],
    conflicts: [],
    advice: [],
    refused: false,
    wrapped: false,
    ...a,
  })

  it('goes to the catch-all, and the check is accepted only partly', () => {
    const notes = [
      at('nginx.conf', 2, 'something the engine says from a later version'),
      at('nginx.conf', 3, 'the value of $a ("x") is not known'),
      at('nginx.conf', 4, 'unknown directive "x"; it went away'),
      at('nginx.conf', 1, 'not checked: user "nginx" and group "nginx" cannot be looked up here'),
    ]
    const v = checkView(answer(notes))
    expect(v.state).toBe('partial')
    expect(v.other).toEqual([
      { ...notes[0], kind: 'unknown' },
      { ...notes[1], kind: 'variable-unknown', variable: 'a', directive: 'x' },
      { ...notes[2], kind: 'unknown' },
    ])
    expect(v.folded.users).toHaveLength(1)
    once(answer(notes), v)
  })

  it('a follow-up joins the note before it, even one from the catch-all', () => {
    const notes = [at('nginx.conf', 2, 'something new'), at('nginx.conf', 2, 'the value of $a ("x") is not known')]
    expect(checkView(answer(notes)).other.map((n) => n.kind)).toEqual(['unknown', 'variable-unknown'])
  })

  it('an error that matches no template is an error of nginx', () => {
    const v = checkView(answer([], { error: at('nginx.conf', 1, 'something nginx says'), refused: true }))
    expect([v.state, v.why.unjudged]).toEqual(['refused', null])
  })
})

describe('the samples', () => {
  it.each([
    ['01-ok', '1.30', 'accepted'],
    ['02-typo', '1.30', 'stock'],
    ['03-unclosed-block', '1.30', 'refused'],
    ['04-ssl-on-old-style', '1.24', 'partial'],
    ['04-ssl-on-old-style', '1.25', 'refused'],
    ['04-ssl-on-old-style', '1.30', 'refused'],
    ['05-listen-ssl-without-certificate', '1.30', 'refused'],
    ['06-easy-to-get-wrong', '1.30', 'accepted'],
    ['07-duplicate-server-name', '1.30', 'accepted'],
    ['08-lua-and-third-party', '1.30', 'stock'],
    ['09-cannot-judge-in-browser', '1.30', 'partial'],
    ['10-regex-not-readable', '1.30', 'unjudged'],
    ['11-http2-on-listen', '1.24', 'accepted'],
    ['11-http2-on-listen', '1.25', 'accepted'],
    ['11-http2-on-listen', '1.30', 'accepted'],
    ['12-include-not-given', '1.30', 'partial'],
    ['13-directive-in-wrong-place', '1.30', 'refused'],
  ] as [string, string, State][])('%s at %s: %s', (sample, nginx, state) => {
    const { answer, view } = run(folder(sample), nginx, '/etc/nginx/nginx.conf')
    expect(view.state).toBe(state)
    expect(view.other).toEqual([])
    once(answer, view)
  })

  it.each([
    ['a-fragment-server-only.conf', 'partial', 'http'],
    ['b-fragment-location-only.conf', 'partial', 'server'],
    ['c-nginx-T-output.txt', 'accepted', null],
    ['d-nginx-T-with-error.txt', 'refused', null],
    ['e-nested-too-deep.conf', 'unjudged', null],
    ['f-empty.conf', 'partial', 'http'],
  ] as [string, State, string | null][])('paste/%s: %s', (sample, state, read) => {
    const files = pasted(sample)
    const { answer, view } = run(files)
    expect([view.state, view.why.fragment?.read ?? null]).toEqual([state, read])
    expect(view.other).toEqual([])
    once(answer, view)
  })

  it('has a case for every sample', () => {
    expect(readdirSync(root).filter((n) => n !== 'paste' && n !== 'README.md')).toHaveLength(13)
    expect(readdirSync(join(root, 'paste'))).toHaveLength(6)
  })
})
