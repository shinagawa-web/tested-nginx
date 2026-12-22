// What the config check page (#207) shows for an answer of the engine's check(): the state of the verdict and the
// place of every note (src/check-view.ts), for real answers of the engine through src/engine-node.ts.
import { type CheckAnswer, type Message, directives, parse } from '@shinagawa-web/twinx-engine'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { type CheckView, checkView, type Note, type NoteData, type State, type Unjudged } from '../src/check-view'
import { type Checked, checked } from '../src/checked'
import { dropTerminalLines, splitFiles } from '../src/config'
import { filesOf } from '../src/config-check'
import { check, checkByEngine } from '../src/engine-node'

type Files = Record<string, string>
type Where = 'stock' | 'unread' | 'missing' | 'possible' | 'features' | 'users' | 'hosts' | 'files' | 'cpu' | 'dropped' | 'other'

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

const run = (files: Files, nginx = '1.30', main = Object.keys(files)[0]) => {
  const answer = checked({ check, parse, directives }, files, main, nginx)
  return { answer, view: checkView(answer) }
}

// Every note of a view with its place.
const placed = (v: CheckView): [Where, Note][] => [
  ...(['stock', 'unread', 'missing', 'possible', 'features'] as const).flatMap((w) => v.why[w].map((n): [Where, Note] => [w, n])),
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

// One case per note template of check() at v0.15.0 that can appear on the page (#3, glob() failed, cannot), with
// the numbers of the list made for #207. The inputs are those of that list; #46 and up are of v0.15.0.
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
    n: '13 (a quote in the name)',
    files: { 'nginx.conf': S('more"headers 1;') },
    where: 'stock',
    note: note('nginx.conf', 5, 'unknown directive "more"headers", perhaps from a third-party module', {
      kind: 'third-party',
      name: 'more"headers',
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
    n: '13 (njs)',
    files: { 'nginx.conf': S('location / {\njs_content a.b;\n}') },
    where: 'stock',
    note: note('nginx.conf', 6, 'unknown directive "js_content", perhaps from a third-party module', { kind: 'njs', name: 'js_content' }),
  },
  {
    n: '12 (njs)',
    files: { 'nginx.conf': 'events { }\nstream {\nserver {\nlisten 9000;\njs_preread a.b;\nproxy_pass 127.0.0.1:1;\n}\n}\n' },
    where: 'stock',
    note: note('nginx.conf', 5, 'unknown directive "js_preread"; did you mean "ssl_preread"?', { kind: 'njs', name: 'js_preread' }),
  },
  {
    n: '15',
    files: { 'nginx.conf': S('location / {\nimage_filter resize 10 10;\n}') },
    where: 'stock',
    note: note('nginx.conf', 6, '"image_filter" directive is not supported by twinx: it needs libgd', {
      kind: 'needs-module',
      name: 'image_filter',
      module: 'image_filter',
    }),
  },
  {
    n: '15 (xslt)',
    files: { 'nginx.conf': S('location / {\nxslt_stylesheet a.xslt;\n}') },
    where: 'stock',
    note: note('nginx.conf', 6, '"xslt_stylesheet" directive is not supported by twinx: it needs libxslt', {
      kind: 'needs-module',
      name: 'xslt_stylesheet',
      module: 'xslt',
    }),
  },
  {
    n: '15 (no module)',
    files: { 'nginx.conf': `ssl_engine x;\n${H('')}` },
    where: 'features',
    note: note('nginx.conf', 1, '"ssl_engine" directive is not supported by twinx: it needs an OpenSSL ENGINE', {
      kind: 'needs-library',
      name: 'ssl_engine',
      needs: 'an OpenSSL ENGINE',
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
    where: 'dropped',
    note: note('nginx.conf', 3, `"json_set" is accepted by nginx; twinx's server does not run it`, { kind: 'not-run', name: 'json_set' }),
  },
  {
    n: '17 (ssl on)',
    files: { 'nginx.conf': TLS('ssl on;') },
    nginx: '1.24',
    where: 'dropped',
    note: note('nginx.conf', 7, `"ssl on" is accepted by nginx; twinx's server does not run it`, { kind: 'not-run', name: 'ssl on' }),
  },
  {
    n: '18',
    files: { 'nginx.conf': S('tunnel_pass;\ntunnel_read_timeout 5s;') },
    nginx: '1.31',
    where: 'dropped',
    note: note('nginx.conf', 5, `"tunnel_pass" is accepted by nginx; twinx's server does not open tunnels for CONNECT requests`, {
      kind: 'tunnel-pass',
    }),
  },
  {
    n: '19',
    files: { 'nginx.conf': S('tunnel_pass;\ntunnel_read_timeout 5s;') },
    nginx: '1.31',
    where: 'dropped',
    note: note('nginx.conf', 6, `"tunnel_read_timeout" is accepted by nginx; twinx's server does not use it`, {
      kind: 'not-used',
      name: 'tunnel_read_timeout',
    }),
  },
  {
    n: '20',
    files: { 'nginx.conf': 'stream {\nserver {\nlisten 9000;\nproxy_pass 127.0.0.1:1;\nproxy_ssl_alpn h2;\n}\n}\n' },
    nginx: '1.31',
    where: 'dropped',
    note: note('nginx.conf', 5, `"proxy_ssl_alpn" is accepted by nginx; twinx's server does not send it`, { kind: 'alpn-not-sent' }),
  },
  {
    n: '21 (after a directive nginx does not have)',
    files: { 'nginx.conf': H("perl_set $a 'sub {}';") },
    where: 'dropped',
    note: note('nginx.conf', 3, 'the value of $a ("perl_set") is not known', {
      kind: 'variable-unknown',
      variable: 'a',
      directive: 'perl_set',
    }),
  },
  {
    n: '21 (after Lua)',
    files: { 'nginx.conf': S("set_by_lua $x 'return 1';") },
    where: 'dropped',
    note: note('nginx.conf', 5, 'the value of $x ("set_by_lua") is not known', {
      kind: 'variable-unknown',
      variable: 'x',
      directive: 'set_by_lua',
    }),
  },
  {
    n: '21 (after a feature nginx accepts)',
    files: { 'nginx.conf': H('json_set $a $request_body name;') },
    nginx: '1.31',
    where: 'dropped',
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
      kind: 'tls-list',
      directive: 'ssl_ciphers',
      list: '@SECLEVEL=0:ECDHE',
    }),
  },
  {
    n: '22 (on two lines)',
    files: { 'nginx.conf': TLS('ssl_protocols TLSv1.2;\nssl_ciphers "AES128-SHA:\nAES256-SHA";') },
    where: 'features',
    note: note('nginx.conf', 8, '"ssl_ciphers" value "AES128-SHA:\nAES256-SHA" is not implemented by twinx', {
      kind: 'tls-list',
      directive: 'ssl_ciphers',
      list: 'AES128-SHA:\nAES256-SHA',
    }),
  },
  {
    n: '22 (to a server)',
    files: { 'nginx.conf': S('location / {\nproxy_pass https://127.0.0.1:1;\nproxy_ssl_ciphers AES128-SHA;\n}') },
    where: 'features',
    note: note('nginx.conf', 7, '"proxy_ssl_ciphers" value "AES128-SHA" is not implemented by twinx', {
      kind: 'tls-list',
      directive: 'proxy_ssl_ciphers',
      list: 'AES128-SHA',
    }),
  },
  {
    n: '22 (ssl_ecdh_curve)',
    files: { 'nginx.conf': TLS('ssl_ecdh_curve X448;') },
    where: 'features',
    note: note('nginx.conf', 7, '"ssl_ecdh_curve" value "X448" is not implemented by twinx', {
      kind: 'tls-list',
      directive: 'ssl_ecdh_curve',
      list: 'X448',
    }),
  },
  {
    n: '23',
    files: { 'nginx.conf': TLS('ssl_protocols TLSv1.2;\nssl_ciphers DHE-RSA-AES128-GCM-SHA256;') },
    where: 'features',
    note: note('nginx.conf', 8, '"ssl_ciphers" allowing only DHE cipher suites is not implemented by twinx', {
      kind: 'ciphers-dhe',
      directive: 'ssl_ciphers',
    }),
  },
  {
    n: '23 (to a server)',
    files: { 'nginx.conf': S('location / {\ngrpc_pass grpcs://127.0.0.1:1;\ngrpc_ssl_ciphers DHE-RSA-AES128-GCM-SHA256;\n}') },
    where: 'features',
    note: note('nginx.conf', 7, '"grpc_ssl_ciphers" allowing only DHE cipher suites is not implemented by twinx', {
      kind: 'ciphers-dhe',
      directive: 'grpc_ssl_ciphers',
    }),
  },
  {
    n: '24',
    files: { 'nginx.conf': TLS('ssl_early_data on;\nssl_session_ticket_key t.key;') },
    where: 'dropped',
    note: note('nginx.conf', 8, '"ssl_session_ticket_key" with "ssl_early_data on" is not implemented by twinx', {
      kind: 'ticket-key-early-data',
    }),
  },
  {
    n: '25',
    files: { 'nginx.conf': TLS('ssl_buffer_size 0;') },
    where: 'dropped',
    note: note('nginx.conf', 7, '"ssl_buffer_size" 0 is not implemented by twinx', { kind: 'buffer-size-0' }),
  },
  {
    n: '26',
    files: { 'nginx.conf': S('set $proxy_host x;') },
    where: 'dropped',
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
    where: 'dropped',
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
    files: { 'nginx.conf': H('include missing.conf;\nserver {\nlisten 443 ssl;\n}') },
    where: 'missing',
    note: note('nginx.conf', 4, 'no "ssl_certificate" is defined for the "listen ... ssl" directive', {
      kind: 'no-certificate',
      for: 'listen ... ssl',
    }),
  },
  {
    n: '31',
    files: { 'nginx.conf': H('include missing.conf;\nserver {\nlisten 443 quic;\n}') },
    where: 'missing',
    note: note('nginx.conf', 4, 'no "ssl_certificate" is defined for the "listen ... quic" directive', {
      kind: 'no-certificate',
      for: 'listen ... quic',
    }),
  },
  {
    n: '32',
    files: {
      'nginx.conf': H(
        'include missing.conf;\nserver {\nlisten 443 quic;\nssl_certificate a.crt;\nssl_certificate_key a.key;\nssl_protocols TLSv1.2;\n}',
      ),
    },
    where: 'missing',
    note: note('nginx.conf', 4, '"ssl_protocols" must enable TLSv1.3 for the "listen ... quic" directive', { kind: 'quic-tls13' }),
  },
  {
    n: '33',
    files: { 'nginx.conf': H('include missing.conf;\nserver {\nlisten 443 ssl;\nssl_certificate a.crt;\n}') },
    where: 'missing',
    note: note('nginx.conf', 6, 'no "ssl_certificate_key" is defined for certificate "a.crt"', {
      kind: 'no-key',
      certificate: 'a.crt',
      for: null,
    }),
  },
  {
    n: '34',
    files: { 'nginx.conf': H('include missing.conf;\nserver {\nlisten 443;\nssl on;\n}') },
    nginx: '1.24',
    where: 'missing',
    note: note('nginx.conf', 6, 'no "ssl_certificate" is defined for the "ssl" directive', { kind: 'no-certificate', for: 'ssl' }),
  },
  {
    n: '35',
    files: { 'nginx.conf': H('include missing.conf;\nserver {\nlisten 443;\nssl on;\nssl_certificate a.crt;\n}') },
    nginx: '1.24',
    where: 'missing',
    note: note('nginx.conf', 6, 'no "ssl_certificate_key" is defined for the "ssl" directive', {
      kind: 'no-key',
      certificate: null,
      for: 'ssl',
    }),
  },
  {
    n: '36',
    files: {
      'nginx.conf': H(
        'include missing.conf;\nserver {\nlisten 443;\nssl on;\nssl_certificate a.crt;\nssl_certificate b.crt;\nssl_certificate_key a.key;\n}',
      ),
    },
    nginx: '1.24',
    where: 'missing',
    note: note('nginx.conf', 6, 'no "ssl_certificate_key" is defined for certificate "b.crt" and the "ssl" directive', {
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
    n: '39 (no key)',
    files: {
      'nginx.conf':
        'mail {\nauth_http 127.0.0.1:1;\ninclude missing.conf;\nserver {\nlisten 143;\nprotocol imap;\nstarttls on;\nssl_certificate a.crt;\n}\n}\n',
    },
    where: 'missing',
    note: note('nginx.conf', 7, 'no "ssl_certificate_key" is defined for the "starttls" directive', {
      kind: 'no-key',
      certificate: null,
      for: 'starttls',
    }),
  },
  {
    n: '40a',
    files: { 'nginx.conf': H('include missing.conf;\nserver {\nlisten 80;\naccess_log a.log main;\n}') },
    where: 'missing',
    note: note('nginx.conf', 6, 'unknown log format "main", read as "combined"', {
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
    note: note('nginx.conf', 5, 'no servers are inside upstream', { kind: 'upstream-empty' }),
  },
  {
    n: '42',
    files: { 'nginx.conf': H('upstream u {\nserver 127.0.0.1:1 backup;\ninclude missing.conf;\n}') },
    where: 'missing',
    note: note('nginx.conf', 3, 'no servers in upstream "u"', { kind: 'upstream-backup-only', upstream: 'u' }),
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
    n: '45',
    files: { 'nginx.conf': 'stream {\nserver {\nlisten 9000;\nproxy_pass "a b:9001";\n}\n}\n' },
    where: 'possible',
    note: note('nginx.conf', 4, 'host not found in upstream "a b"', { kind: 'upstream-host-not-found', host: 'a b' }),
  },
  ...[
    { n: '46', directive: 'ssl_conf_command', body: '', command: 'Groups X448' },
    { n: '46 (a file)', directive: 'ssl_conf_command', body: '', command: 'ChainCAFile', value: ' chain.pem' },
    { n: '46 (to a server)', directive: 'proxy_ssl_conf_command', body: 'proxy_pass https://127.0.0.1:1;', command: 'Options -Bugs' },
  ].map(({ n, directive, body, command, value = '' }) => ({
    n,
    files: { 'nginx.conf': TLS(`location / {\n${body}\n}\n${directive} ${command}${value};`) },
    where: 'features' as const,
    note: note('nginx.conf', 10, `"${command}" in "${directive}" is not implemented by twinx`, { kind: 'command', command, directive }),
  })),
  {
    n: '47',
    files: { 'nginx.conf': H('resolver unix:/tmp/dns;') },
    where: 'dropped',
    note: note('nginx.conf', 3, `resolver "unix:/tmp/dns" is accepted by nginx; twinx's server does not run it`, {
      kind: 'not-run',
      name: 'resolver unix:/tmp/dns',
    }),
  },
  {
    n: '48',
    files: { 'nginx.conf': H('modern_browser msie;') },
    where: 'missing',
    note: note('nginx.conf', 3, 'nginx refuses "modern_browser" with one parameter other than "unlisted" and prints no message', {
      kind: 'browser-version',
    }),
  },
]

describe('every note template', () => {
  it('has a case for each of the 48 templates', () => {
    expect(new Set(templates.map((t) => t.n.split(' ')[0])).size).toBe(48)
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
const whyOf = (v: CheckView) => ({ state: v.state, error: v.why.error, unjudged: v.why.unjudged })
const at = (file: string | null, line: number | null, message: string): Message => ({ message, file, line })

describe('the five states', () => {
  it('1, refused: an error of nginx', () => {
    const { view } = run({ 'nginx.conf': H('server {\nlisten 443 ssl;\n}') })
    expect(whyOf(view)).toEqual({
      state: 'refused',
      error: at('nginx.conf', 3, 'no "ssl_certificate" is defined for the "listen ... ssl" directive'),
      unjudged: null,
    })
  })

  it.each([
    { text: 'server {\nlisten 443 ssl;\n}\n', line: 1, name: 'server' },
    { text: '# a location\nlocation / {\n}\n', line: 2, name: 'location' },
    // The regex is one the engine cannot read, but nginx stops at the location before it reads the regex.
    { text: 'location ~ ^/(a)?(?(1)b|c)$ {\n}\n', line: 1, name: 'location' },
    { text: 'foo_bar 1;\nroot /x;\nlocation / { }\n', line: 2, name: 'root' },
  ])('1, refused: a fragment, at its first directive that cannot be there ($name, line $line)', ({ text, line, name }) => {
    const { view } = run({ 'site.conf': text })
    expect(whyOf(view)).toEqual({
      state: 'refused',
      error: at('site.conf', line, `"${name}" directive is not allowed here`),
      unjudged: null,
    })
    expect(view.why.missing).toEqual([])
  })

  it('1, refused: no events block', () => {
    const { answer, view } = run({ 'nginx.conf': 'user nginx;\n' })
    expect(whyOf(view)).toEqual({ state: 'refused', error: at(null, null, 'no "events" section in configuration'), unjudged: null })
    expect(view.folded.users).toHaveLength(1)
    once(answer, view)
  })

  it('1, refused: a setting missing from the text, though it may be in a file that was not given', () => {
    const { view } = run({ 'nginx.conf': H('include missing.conf;\nserver {\nlisten 443 ssl;\n}') })
    expect(view.state).toBe('refused')
    expect(view.why.error).toBeNull()
    expect(view.why.missing.map((n) => n.kind)).toEqual(['no-certificate'])
  })

  // The engine gives no error for it, as nginx prints none.
  it('1, refused: modern_browser with no version, also beside a directive that needs a module', () => {
    const { answer, view } = run({ 'nginx.conf': H('modern_browser msie;') })
    expect(answer.refused).toBe(true)
    expect(whyOf(view)).toEqual({ state: 'refused', error: null, unjudged: null })
    expect(view.why.missing.map((n) => [n.kind, n.line])).toEqual([['browser-version', 3]])
    const both = run({ 'nginx.conf': H('js_engine qjs;\nmodern_browser msie;') }).view
    expect(whyOf(both)).toEqual({ state: 'refused', error: null, unjudged: null })
    expect([both.why.stock.map((n) => n.kind), both.why.missing.map((n) => n.kind)]).toEqual([['njs'], ['browser-version']])
    for (const ok of ['modern_browser unlisted;', 'modern_browser msie 5.5;'])
      expect(run({ 'nginx.conf': H(ok) }).view.state).toBe('accepted')
  })

  it('1, refused: other notes keep their groups', () => {
    const { answer, view } = run({ 'nginx.conf': S('access_log a.log m1;\naccess_log b.log m2;') })
    expect(view.state).toBe('refused')
    expect(view.why.error).toEqual(at('nginx.conf', 5, 'unknown log format "m1"'))
    expect(view.why.missing.map((n) => n.message)).toEqual(['unknown log format "m2", read as "combined"'])
    once(answer, view)
  })

  it.each([
    { files: { 'nginx.conf': S('location / {\nperl x;\n}') }, kind: 'not-built' },
    { files: { 'nginx.conf': S("more_set_headers 'X: y';") }, kind: 'third-party' },
    { files: { 'nginx.conf': S('location / {\ncontent_by_lua_block { ngx.say(1) }\n}') }, kind: 'lua' },
    { files: { 'nginx.conf': S('location / {\njs_content a.b;\n}') }, kind: 'njs' },
    { files: { 'nginx.conf': H('js_engine qjs;') }, kind: 'njs' },
    { files: { 'nginx.conf': S('location / {\nimage_filter resize 10 10;\n}') }, kind: 'needs-module' },
    { files: { 'nginx.conf': S('location / {\nxslt_stylesheet a.xslt;\n}') }, kind: 'needs-module' },
  ])('2, refused by nginx with no modules added: $kind', ({ files, kind }) => {
    const { view } = run(files)
    expect(whyOf(view)).toEqual({ state: 'stock', error: null, unjudged: null })
    expect(view.why.stock.map((n) => n.kind)).toEqual([kind])
  })

  // The engine's refused is false for these.
  it.each([
    ...['image_filter_buffer 1m', 'image_filter_webp_quality 80'].map((line) => ({ line, module: 'image_filter' })),
    ...['xslt_param a b', 'xslt_types a/b', 'xml_entities a.dtd'].map((line) => ({ line, module: 'xslt' })),
  ])('2, refused by nginx with no modules added: $line needs the $module module', ({ line, module }) => {
    const { answer, view } = run({ 'nginx.conf': H(`${line};`) })
    expect(answer.refused).toBe(false)
    expect(whyOf(view)).toEqual({ state: 'stock', error: null, unjudged: null })
    expect(view.why.stock).toEqual([{ ...answer.notes[0], kind: 'needs-module', name: line.split(' ')[0], module }])
    once(answer, view)
  })

  it('2, refused by nginx with no modules added: image_filter, and a feature not judged', () => {
    const { answer, view } = run({
      'nginx.conf': H('charset_map koi8-r utf-8 { C0 D18E; }\nserver {\nlocation / {\nimage_filter resize 10 10;\n}\n}'),
    })
    expect(whyOf(view)).toEqual({ state: 'stock', error: null, unjudged: null })
    expect(view.why.stock.map((n) => n.kind)).toEqual(['needs-module'])
    expect(view.why.features.map((n) => n.kind)).toEqual(['charset-map-utf8'])
    once(answer, view)
  })

  it('1, refused: the error leads over image_filter', () => {
    const { view } = run({ 'nginx.conf': S('location / {\nimage_filter resize 10 10;\n}\nroot;') })
    expect(whyOf(view)).toEqual({
      state: 'refused',
      error: at('nginx.conf', 8, 'invalid number of arguments in "root" directive'),
      unjudged: null,
    })
    expect(view.why.stock.map((n) => n.kind)).toEqual(['needs-module'])
  })

  // No module adds these, so the state is that of any other refused configuration.
  it.each([
    { files: { 'nginx.conf': H('secure_link_expires on;') }, kinds: ['removed'] },
    { files: { 'nginx.conf': H('open_file_cache_retest 1s;') }, kinds: ['removed'] },
    { files: { 'nginx.conf': S('lsiten 80;') }, kinds: ['misspelled'] },
    { files: { 'nginx.conf': S("lsiten 80;\nset_by_lua $x 'return 1';") }, kinds: ['misspelled', 'lua'] },
    { files: { 'nginx.conf': H('js_engine qjs;\nsecure_link_expires on;') }, kinds: ['njs', 'removed'] },
    {
      files: { 'nginx.conf': S('lsiten 80;\nlocation / {\nimage_filter resize 10 10;\n}') },
      kinds: ['misspelled', 'needs-module'],
    },
  ])('1, refused: a misspelled or removed directive ($kinds)', ({ files, kinds }) => {
    const { answer, view } = run(files)
    expect(whyOf(view)).toEqual({ state: 'refused', error: null, unjudged: null })
    expect(view.why.stock.map((n) => n.kind)).toEqual(kinds)
    once(answer, view)
  })

  it('1, refused: the error leads over a misspelled directive', () => {
    const { view } = run({ 'nginx.conf': S('lsiten 80;\nroot;') })
    expect(whyOf(view)).toEqual({
      state: 'refused',
      error: at('nginx.conf', 6, 'invalid number of arguments in "root" directive'),
      unjudged: null,
    })
    expect(view.why.stock.map((n) => n.kind)).toEqual(['misspelled'])
  })

  it('1, refused: a directive that needs a module, and a setting missing from the text', () => {
    const { answer, view } = run({ 'nginx.conf': H('include missing.conf;\nserver {\nlisten 443 ssl;\njs_content a.b;\n}') })
    expect(whyOf(view)).toEqual({ state: 'refused', error: null, unjudged: null })
    expect(view.why.stock.map((n) => n.kind)).toEqual(['njs'])
    expect(view.why.missing.map((n) => n.kind)).toEqual(['no-certificate'])
    once(answer, view)
  })

  it('2, refused by nginx with no modules added: an unknown directive, and nothing else', () => {
    const { view } = run({ 'nginx.conf': 'foo_bar 1;\n' })
    expect(whyOf(view)).toEqual({ state: 'stock', error: null, unjudged: null })
    expect(view.why.stock).toEqual([
      note('nginx.conf', 1, 'unknown directive "foo_bar", perhaps from a third-party module', { kind: 'third-party', name: 'foo_bar' }),
    ])
  })

  it.each([
    {
      what: 'a regex the engine cannot read',
      files: { 'nginx.conf': S('location ~ ^/(a)?(?(1)b|c)$ {\n}') },
      error: at(
        'nginx.conf',
        5,
        'pcre2_compile() failed: a conditional group is not supported by twinx in "^/(a)?(?(1)b|c)$" at "(1)b|c)$"',
      ),
      unjudged: { kind: 'regex', what: 'a conditional group', regex: '^/(a)?(?(1)b|c)$', rest: '(1)b|c)$' },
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
      what: 'a command of ssl_conf_command',
      files: { 'nginx.conf': TLS('ssl_conf_command CipherString AES128-SHA;') },
      error: at(null, null, '"CipherString AES128-SHA" in "ssl_conf_command" is not implemented by twinx'),
      unjudged: { kind: 'command', command: 'CipherString AES128-SHA', directive: 'ssl_conf_command' },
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
  ] as { what: string; files: Files; main?: string; error: Message; unjudged: Unjudged }[])(
    '3, not judged here: $what',
    ({ files, main, error, unjudged }) => {
      expect(whyOf(run(files, '1.30', main).view)).toEqual({ state: 'unjudged', error, unjudged })
    },
  )

  it('3, not judged here: the main file not given, an unknown version, files that are not an object', () => {
    expect(checkView(checkByEngine({ files: { 'a.conf': 'x;' }, main: 'nginx.conf', nginx: '1.30' })).why.unjudged).toEqual({
      kind: 'not-given',
      path: 'nginx.conf',
    })
    expect(checkView(checkByEngine({ files: { 'nginx.conf': '' }, main: 'nginx.conf', nginx: '1.99' })).why.unjudged).toEqual({
      kind: 'version',
      version: '1.99',
    })
    expect(checkView(checkByEngine({ files: 'x' as unknown as Files, main: 'nginx.conf', nginx: '1.30' })).why.unjudged).toEqual({
      kind: 'files',
    })
    const many = checkView({
      ...checkByEngine({ files: { 'nginx.conf': '' }, main: 'nginx.conf', nginx: '1.30' }),
      error: at(null, null, 'open() "a.conf" failed (24: Too many open files)'),
    })
    expect([many.state, many.why.unjudged]).toEqual(['unjudged', { kind: 'too-many-files', path: 'a.conf' }])
  })

  it.each([
    { what: 'an include not read', files: { 'nginx.conf': H('include missing.conf;') }, group: 'unread' },
    {
      what: 'a feature not judged',
      files: { 'nginx.conf': H('charset_map koi8-r utf-8 { C0 D18E; }') },
      group: 'features',
    },
  ] as { what: string; files: Files; group: 'unread' | 'possible' | 'features' }[])(
    '4, accepted, but partly not checked: $what',
    ({ files, group }) => {
      const { view } = run(files)
      expect(whyOf(view)).toEqual({ state: 'partial', error: null, unjudged: null })
      for (const g of ['unread', 'possible', 'features'] as const) expect(view.why[g].length > 0).toBe(g === group)
    },
  )

  it('5, accepted: with only the user note, in the folded list', () => {
    const { answer, view } = run({ 'nginx.conf': `user nginx;\n${H('server {\nlisten 80;\n}')}` })
    expect(whyOf(view)).toEqual({ state: 'accepted', error: null, unjudged: null })
    expect(view.folded.users).toEqual([answer.notes[0]].map((n) => ({ ...n, kind: 'user', user: 'nginx', group: 'nginx' })))
  })

  // Every note of these is a feature nginx is known to accept, or the follow-up of one: nothing to show.
  it.each([
    { what: 'json_set', nginx: '1.31', conf: H('json_set $a $request_body name;\njson_set $b $request_body id;'), dropped: 4 },
    { what: 'tunnel_pass', nginx: '1.31', conf: S('tunnel_pass;\ntunnel_read_timeout 5s;'), dropped: 2 },
    {
      what: 'proxy_ssl_alpn',
      nginx: '1.31',
      conf: 'events { }\nstream {\nserver {\nlisten 9000;\nproxy_pass 127.0.0.1:1;\nproxy_ssl_alpn h2;\n}\n}\n',
      dropped: 1,
    },
  ])('5, accepted: with only notes that nginx accepts it ($what)', ({ nginx, conf, dropped }) => {
    const { answer, view } = run({ 'nginx.conf': conf }, nginx)
    expect(whyOf(view)).toEqual({ state: 'accepted', error: null, unjudged: null })
    expect(view.dropped).toHaveLength(dropped)
    expect(answer.notes).toHaveLength(dropped)
    once(answer, view)
  })

  // The engine cannot check these, and nginx always accepts them.
  it.each([
    { what: 'ssl_buffer_size 0', conf: TLS('ssl_buffer_size 0;'), kind: 'buffer-size-0' },
    { what: 'set $proxy_host', conf: S('set $proxy_host x;'), kind: 'set-variable' },
    { what: 'set $proxy_port', conf: S('set $proxy_port 1;'), kind: 'set-variable' },
    {
      what: 'ssl_session_ticket_key with ssl_early_data on',
      conf: TLS('ssl_early_data on;\nssl_session_ticket_key t.key;'),
      kind: 'ticket-key-early-data',
    },
    { what: '$upstream_cache_etag in http', conf: H('log_format m $upstream_cache_etag;'), kind: 'variable-not-provided' },
    {
      what: '$ssl_curve in stream',
      conf: 'events { }\nstream {\nserver {\nlisten 9000;\nreturn $ssl_curve;\n}\n}\n',
      kind: 'variable-not-provided',
    },
  ])('5, accepted: with only a setting nginx always accepts ($what)', ({ conf, kind }) => {
    const { answer, view } = run({ 'nginx.conf': conf })
    expect(whyOf(view)).toEqual({ state: 'accepted', error: null, unjudged: null })
    expect(view.why.features).toEqual([])
    expect(view.dropped.map((n) => n.kind)).toEqual([kind])
    once(answer, view)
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
    const answer = checkByEngine({ files, main, nginx: '1.30' })
    const view = checkView(answer, true)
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
    const text = checkView(answer)
    expect(text.state).toBe('partial')
    expect(text.why.unread).toEqual(view.dropped)
    expect(text.dropped).toEqual([])
  })

  it('still shows an include of a named file that the output does not have', () => {
    const files = { '/etc/nginx/nginx.conf': H('include missing.conf;') }
    const answer = checkByEngine({ files, main: '/etc/nginx/nginx.conf', nginx: '1.30' })
    const view = checkView(answer, true)
    expect(view.state).toBe('partial')
    expect(view.why.unread.map((n) => n.kind)).toEqual(['include-not-given'])
    expect(view.dropped).toEqual([])
  })
})

describe('a note that matches no template', () => {
  const answer = (notes: Message[], a: Partial<Checked> = {}): Checked => ({
    loaded: [],
    geoip: [],
    variables: [],
    error: null,
    notes,
    warnings: [],
    ignored: [],
    conflicts: [],
    advice: [],
    start: [],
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

  it('a follow-up is left out only after a note that is left out', () => {
    const notes = [
      at('nginx.conf', 2, `"json_set" is accepted by nginx; twinx's server does not run it`),
      at('nginx.conf', 2, 'the value of $a ("json_set") is not known'),
      at('nginx.conf', 3, '"x_set" directive is not implemented by twinx'),
      at('nginx.conf', 3, 'the value of $b ("x_set") is not known'),
    ]
    const v = checkView(answer(notes))
    expect(v.state).toBe('partial')
    expect(v.dropped.map((n) => n.line)).toEqual([2, 2])
    expect(v.why.features.map((n) => n.kind)).toEqual(['not-implemented', 'variable-unknown'])
  })

  it('every follow-up in a row is left out after a directive nginx does not have', () => {
    const notes = [
      at('nginx.conf', 2, 'unknown directive "x_set", perhaps from a third-party module'),
      at('nginx.conf', 2, 'the value of $a ("x_set") is not known'),
      at('nginx.conf', 2, 'the value of $b ("x_set") is not known'),
      at('nginx.conf', 3, 'something new'),
      at('nginx.conf', 3, 'the value of $c ("y_set") is not known'),
    ]
    const v = checkView(answer(notes, { refused: true }))
    expect(v.state).toBe('stock')
    expect(v.why.stock.map((n) => n.kind)).toEqual(['third-party'])
    expect(v.dropped.map((n) => n.message)).toEqual([notes[1].message, notes[2].message])
    expect(v.other.map((n) => n.line)).toEqual([3, 3])
  })

  it('an error that matches no template is an error of nginx', () => {
    const v = checkView(answer([], { error: at('nginx.conf', 1, 'something nginx says'), refused: true }))
    expect([v.state, v.why.unjudged]).toEqual(['refused', null])
  })
})

describe('the modules that load_module loads', () => {
  const answer = (message: string, loaded: string[], a: Partial<Checked> = {}): Checked => ({
    error: null,
    notes: [{ message, file: 'nginx.conf', line: 1 }],
    warnings: [],
    ignored: [],
    conflicts: [],
    advice: [],
    start: [],
    refused: true,
    wrapped: false,
    loaded,
    geoip: [],
    variables: [],
    ...a,
  })
  const LUA = '"lua_shared_dict" is Lua (lua-nginx-module), which twinx does not run'
  const NJS = 'unknown directive "js_content", perhaps from a third-party module'
  const PERL = 'unknown directive "perl"'
  const IMAGE = '"image_filter" directive is not supported by twinx: it needs libgd'
  const XSLT = '"xslt_stylesheet" directive is not supported by twinx: it needs libxslt'

  it.each([
    ['ngx_http_lua_module.so', LUA],
    ['ngx_stream_lua_module.so', LUA],
    ['ngx_http_js_module.so', NJS],
    ['ngx_stream_js_module.so', NJS],
    ['ngx_http_perl_module.so', PERL],
    ['ngx_http_image_filter_module.so', IMAGE],
    ['ngx_http_xslt_filter_module.so', XSLT],
  ])('%s is known by the end of its path', (file, message) => {
    // As the engine answers: it does not refuse for image_filter and xslt.
    const refused = message !== IMAGE && message !== XSLT
    for (const path of [file, `modules/${file}`, `/usr/lib/nginx/modules/${file}`]) {
      const v = checkView(answer(message, [path], { refused }))
      expect([v.state, v.why.stock.length, v.why.features.length]).toEqual(['partial', 0, 1])
    }
    for (const path of [`${file}.old`, `my_${file}`, `${file}/x.so`]) {
      const v = checkView(answer(message, [path], { refused }))
      expect([v.state, v.why.stock.length, v.why.features.length]).toEqual(['stock', 1, 0])
    }
  })

  it.each(['ngx_http_geoip_module.so', 'ngx_stream_geoip_module.so'])('%s leaves nothing to show for geoip', (file) => {
    const geoip = [{ name: 'geoip_proxy', file: 'nginx.conf', line: 3 }]
    const v = checkView(answer('', [`modules/${file}`], { notes: [], refused: false, geoip }))
    expect([v.state, v.why.stock, v.why.features]).toEqual(['accepted', [], []])
    expect(checkView(answer('', [], { notes: [], refused: false, geoip })).state).toBe('stock')
  })

  it('stays with stock when the engine refuses for a reason no note gives', () => {
    expect(checkView(answer('', [], { notes: [] })).state).toBe('stock')
    // The engine does not refuse for image_filter, so its loaded module does not explain it.
    expect(checkView(answer(IMAGE, ['ngx_http_image_filter_module.so'])).state).toBe('stock')
  })

  const FOO = 'unknown directive "foo_bar", perhaps from a third-party module'

  it('leaves an unknown directive to nginx -t when a module this site does not know is loaded', () => {
    for (const loaded of [['modules/ngx_http_foo_module.so'], ['ngx_http_js_module.so', '/opt/foo.so']]) {
      const v = checkView(answer(FOO, loaded))
      expect([v.state, v.why.stock, v.why.features.map((n) => n.kind)]).toEqual(['partial', [], ['third-party']])
    }
  })

  it('asks for the module of an unknown directive when every loaded module is known', () => {
    const known = ['ngx_http_js_module.so', 'ngx_stream_module.so', 'ngx_mail_module.so', 'ndk_http_module.so']
    const v = checkView(answer(FOO, known))
    expect([v.state, v.why.stock.map((n) => n.kind), v.why.features]).toEqual(['stock', ['third-party'], []])
  })

  it.each([
    ['unknown directive "kqueue_events"', 'stock'],
    [NJS, 'stock'],
    [LUA, 'stock'],
    ['unknown directive "proxy_pas"; did you mean "proxy_pass"?', 'refused'],
  ])('changes nothing for %s when a module this site does not know is loaded', (message, state) => {
    const v = checkView(answer(message, ['ngx_http_foo_module.so']))
    expect([v.state, v.why.stock.length, v.why.features]).toEqual([state, 1, []])
  })
})

describe('the variables that a loaded module defines', () => {
  const view = (file: string, inside: string) => run({ 'nginx.conf': `load_module ${file};\nevents {}\nhttp {\n${inside}\n}\n` }).view

  it('leaves one of a module this site does not know to nginx -t', () => {
    const v = view('ngx_http_vts_module.so', 'log_format m $vts_x;\nmap $vts_y $d { a b; }')
    expect(v.why).toMatchObject({
      error: null,
      stock: [],
      features: [
        { kind: 'variable-not-provided', variable: 'vts_y', file: null, line: null },
        { kind: 'variable-not-provided', variable: 'vts_x', file: 'nginx.conf', line: 4 },
      ],
    })
    expect(v.state).toBe('partial')
  })

  it('leaves it to nginx -t beside a variable nginx has, which is left out', () => {
    const v = view('ngx_http_foo_module.so', 'log_format m "$foo_x $upstream_cache_etag";')
    expect(v.why.features).toEqual([{ kind: 'variable-not-provided', variable: 'foo_x', message: '', file: 'nginx.conf', line: 4 }])
    expect(v.dropped).toMatchObject([{ kind: 'variable-not-provided', variable: 'upstream_cache_etag' }])
    expect(v.state).toBe('partial')
  })

  it('adds nothing for one of a module this site knows', () => {
    const geoip2 = view('ngx_http_geoip2_module.so', 'geoip2 /a { $c country; }\nlog_format m $c;')
    expect([geoip2.state, geoip2.why.features.map((n) => n.kind)]).toEqual(['partial', ['needs-module']])
    const brotli = view('ngx_http_brotli_filter_module.so', 'log_format m $brotli_ratio;')
    expect([brotli.state, brotli.why.features]).toEqual(['accepted', []])
  })
})

describe('the modules known by the names of their directives', () => {
  const FILTER = 'ngx_http_brotli_filter_module.so'
  const STATIC = 'ngx_http_brotli_static_module.so'
  const SUBS = 'ngx_http_subs_filter_module.so'
  const load = (files: string[]) => files.map((f) => `load_module modules/${f};\n`).join('')
  const directives = [
    ...['brotli on', 'brotli_buffers 16 8k', 'brotli_types a/b', 'brotli_comp_level 5', 'brotli_window 1k', 'brotli_min_length 20'].map(
      (line) => ({ line, module: 'brotli', files: [FILTER], other: STATIC, where: 'dropped' }),
    ),
    { line: 'brotli_static on', module: 'brotli', files: [STATIC], other: FILTER, where: 'dropped' },
    ...['subs_filter a b', 'subs_filter_bypass 1', 'subs_filter_types a/b', 'subs_line_buffer_size 1k', 'subs_buffers 4 8k'].map(
      (line) => ({
        line,
        module: 'subs_filter',
        files: [SUBS],
        other: FILTER,
        where: 'features',
      }),
    ),
    ...['geoip2 /a.mmdb {\n}', 'geoip2_proxy 10.0.0.0/8', 'geoip2_proxy_recursive on'].map((line) => ({
      line,
      module: 'geoip2',
      files: ['ngx_http_geoip2_module.so', 'ngx_stream_geoip2_module.so'],
      other: 'ngx_http_geoip_module.so',
      where: 'features',
    })),
  ]

  it.each(directives)('$line is of $module', ({ line, module, files, other, where }) => {
    const conf = H(line.endsWith('}') ? line : `${line};`)
    const kinds = (v: CheckView) =>
      placed(v)
        .filter(([, n]) => n.kind !== 'file-not-given')
        .map(([w, n]) => [w, n.kind, 'name' in n && n.name, 'module' in n && n.module])
    const name = line.split(' ')[0]
    for (const loaded of [[], [other]]) {
      const { answer, view } = run({ 'nginx.conf': load(loaded) + conf })
      expect(whyOf(view)).toEqual({ state: 'stock', error: null, unjudged: null })
      expect(kinds(view)).toEqual([['stock', 'needs-module', name, module]])
      once(answer, view)
    }
    for (const file of files) {
      const { answer, view } = run({ 'nginx.conf': load([file]) + conf })
      expect(whyOf(view)).toEqual({ state: where === 'dropped' ? 'accepted' : 'partial', error: null, unjudged: null })
      expect(kinds(view)).toEqual([[where, 'needs-module', name, module]])
      once(answer, view)
    }
  })

  it.each([
    { what: 'a misspelled directive', body: 'brotli on;\nserver {\nlsiten 80;\n}', state: 'refused', kinds: ['misspelled'] },
    { what: 'an unknown directive', body: 'brotli on;\nfoo_bar 1;', state: 'stock', kinds: ['third-party'] },
    { what: 'image_filter', body: 'brotli on;\nimage_filter_buffer 1m;', state: 'stock', kinds: ['needs-module'] },
  ])('a loaded brotli module does not explain $what', ({ body, state, kinds }) => {
    const { view } = run({ 'nginx.conf': load([FILTER, STATIC, SUBS]) + H(body) })
    expect(view.state).toBe(state)
    expect(view.why.stock.map((n) => n.kind)).toEqual(kinds)
    expect(view.why.features).toEqual([])
  })

  it('a refusal no note explains still counts next to a loaded image_filter', () => {
    const { answer } = run({ 'nginx.conf': load(['ngx_http_image_filter_module.so', FILTER]) + H('image_filter_buffer 1m;\nbrotli on;') })
    expect(checkView(answer).state).toBe('partial')
    const withoutBrotli = { ...answer, notes: answer.notes.filter((n) => !n.message.includes('"brotli"')) }
    expect(checkView(withoutBrotli).state).toBe('stock')
  })
})

describe('the directives of njs', () => {
  // nginx.org, ngx_http_js_module and ngx_stream_js_module.
  const names = `js_access js_body_filter js_content js_context_reuse js_engine js_fetch_buffer_size js_fetch_ciphers
    js_fetch_conf_command js_fetch_keepalive js_fetch_keepalive_requests js_fetch_keepalive_time
    js_fetch_keepalive_timeout js_fetch_max_response_buffer_size js_fetch_protocols js_fetch_proxy js_fetch_timeout
    js_fetch_trusted_certificate js_fetch_verify js_fetch_verify_depth js_filter js_header_filter js_import js_include
    js_load_http_native_module js_load_stream_native_module js_path js_periodic js_preload_object js_preread js_set
    js_shared_dict_zone js_var`.split(/\s+/)

  it.each(names)('%s is of njs, whatever the engine says of it', (name) => {
    const { view } = run({ 'nginx.conf': H(`${name} $a b;`) })
    expect(whyOf(view)).toEqual({ state: 'stock', error: null, unjudged: null })
    expect(view.why.stock.map((n) => [n.kind, 'name' in n && n.name])).toEqual([['njs', name]])
  })

  it('another js_ name keeps what the engine says', () => {
    expect(run({ 'nginx.conf': H('js_foo 1;') }).view.why.stock.map((n) => n.kind)).toEqual(['third-party'])
  })
})

describe('the samples', () => {
  it.each([
    ['01-ok', '1.30', 'accepted'],
    ['02-typo', '1.30', 'refused'],
    ['03-unclosed-block', '1.30', 'refused'],
    ['04-ssl-on-old-style', '1.24', 'accepted'],
    ['04-ssl-on-old-style', '1.25', 'refused'],
    ['04-ssl-on-old-style', '1.30', 'refused'],
    ['05-listen-ssl-without-certificate', '1.30', 'refused'],
    ['06-easy-to-get-wrong', '1.30', 'accepted'],
    ['07-duplicate-server-name', '1.30', 'accepted'],
    ['08-lua-and-third-party', '1.30', 'stock'],
    ['09-cannot-judge-in-browser', '1.30', 'stock'],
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
    ['a-fragment-server-only.conf', 'refused'],
    ['b-fragment-location-only.conf', 'refused'],
    ['c-nginx-T-output.txt', 'accepted'],
    ['d-nginx-T-with-error.txt', 'refused'],
    ['e-nested-too-deep.conf', 'unjudged'],
    // The page does not ask about an empty text (filesOf in src/config-check.ts).
    ['f-empty.conf', 'refused'],
  ] as [string, State][])('paste/%s: %s', (sample, state) => {
    const files = pasted(sample)
    const { answer, view } = run(files)
    expect(view.state).toBe(state)
    expect(view.other).toEqual([])
    once(answer, view)
  })

  it('has a case for every sample', () => {
    expect(readdirSync(root).filter((n) => n !== 'paste' && n !== 'README.md')).toHaveLength(13)
    expect(readdirSync(join(root, 'paste'))).toHaveLength(6)
  })
})
