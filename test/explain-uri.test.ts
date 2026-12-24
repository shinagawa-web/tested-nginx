import { directives, type Files, parse } from '@shinagawa-web/twinx-engine'
import { describe, expect, it, vi } from 'vitest'
import { checkView } from '../src/check-view'
import { checked } from '../src/checked'
import { check, checkByEngine } from '../src/engine-node'
import type { UriExplanation } from '../src/explain-uri'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)

const broken = (line: number, fixed: string | null, more: Partial<UriExplanation> = {}): UriExplanation => ({
  kind: 'uri',
  file: main,
  line,
  directive: 'return',
  variable: '$uri',
  fixed,
  ...more,
})

const directiveIn = (body: string) => /\b(rewrite|error_page)\s[^;]*\$\{?(?:document_)?uri\b/i.exec(body)?.[1] ?? 'return'

const fixes: [body: string, fixed: string, variable?: string][] = [
  ...[301, 302, 303, 307, 308].map((code): [string, string] => [
    `return ${code} https://$host$uri;`,
    `return ${code} https://$host$request_uri;`,
  ]),
  ['return 301 $uri;', 'return 301 $request_uri;'],
  ['return https://$host$uri;', 'return https://$host$request_uri;'],
  ['return http://a.example$uri;', 'return http://a.example$request_uri;'],
  ['return $scheme://a.example$uri;', 'return $scheme://a.example$request_uri;'],
  ['return 301 https://$host$document_uri;', 'return 301 https://$host$request_uri;', '$document_uri'],
  ['return 301 https://$host${uri};', 'return 301 https://$host$request_uri;', '${uri}'],
  ['return 301 https://$host${document_uri};', 'return 301 https://$host$request_uri;', '${document_uri}'],
  ['return 301 https://$host$URI;', 'return 301 https://$host$request_uri;', '$URI'],
  ['return 301 https://$host$uri$is_args$args;', 'return 301 https://$host$request_uri;'],
  ['return 301 https://$host$uri?$args;', 'return 301 https://$host$request_uri;'],
  ['return 301 https://$host$uri$is_args$query_string;', 'return 301 https://$host$request_uri;'],
  ['return 301 https://$host$uri?$query_string;', 'return 301 https://$host$request_uri;'],
  ['return 301 "https://$host$uri";', 'return 301 "https://$host$request_uri";'],
  ["return 301 'https://$host$uri?$args'; # あ", "return 301 'https://$host$request_uri'; # あ"],
  ['return 301 https://a.example/あ$uri;', 'return 301 https://a.example/あ$request_uri;'],
  ['location / { return 301 https://$host$uri; }', 'location / { return 301 https://$host$request_uri; }'],
  ['location /a { location /a/b { return 301 $uri; } }', 'location /a { location /a/b { return 301 $request_uri; } }'],
  ['location @a { return 301 $uri; }', 'location @a { return 301 $request_uri; }'],
  ['location ~ /wp-admin$ { return 301 $uri; }', 'location ~ /wp-admin$ { return 301 $request_uri; }'],
  ['location ~* ^/foo { return 301 $uri; }', 'location ~* ^/foo { return 301 $request_uri; }'],
  ['location ~ ^/a|b$ { return 301 $uri; }', 'location ~ ^/a|b$ { return 301 $request_uri; }'],
  ['location ~ ^/a\\$ { return 301 $uri; }', 'location ~ ^/a\\$ { return 301 $request_uri; }'],
  ['location ~ ^/[^/]+$ { return 301 $uri; }', 'location ~ ^/[^/]+$ { return 301 $request_uri; }'],
  ['location ~ ^/a\\s$ { return 301 $uri; }', 'location ~ ^/a\\s$ { return 301 $request_uri; }'],
  ['location ~ ^/[\\W]$ { return 301 $uri; }', 'location ~ ^/[\\W]$ { return 301 $request_uri; }'],
  ['location ~ ^/\\D$ { return 301 $uri; }', 'location ~ ^/\\D$ { return 301 $request_uri; }'],
  ['location ~ ^/\\x0a$ { return 301 $uri; }', 'location ~ ^/\\x0a$ { return 301 $request_uri; }'],
  ['location ~ ^/[[:space:]]$ { return 301 $uri; }', 'location ~ ^/[[:space:]]$ { return 301 $request_uri; }'],
  ['location ~ ^(?s)/.*$ { return 301 $uri; }', 'location ~ ^(?s)/.*$ { return 301 $request_uri; }'],
  ['if ($uri ~ ^/a) { return 301 $uri; }', 'if ($uri ~ ^/a) { return 301 $request_uri; }'],
  ['if ($uri !~ ^/a$) { return 301 $uri; }', 'if ($uri !~ ^/a$) { return 301 $request_uri; }'],
  ['if ($uri != /a) { return 301 $uri; }', 'if ($uri != /a) { return 301 $request_uri; }'],
  ['if ($request_uri ~ ^/a$) { return 301 $uri; }', 'if ($request_uri ~ ^/a$) { return 301 $request_uri; }'],
  ['if ($host = a.example) { return 301 $uri; }', 'if ($host = a.example) { return 301 $request_uri; }'],
  ['if (!-f $request_filename) { return 301 $uri; }', 'if (!-f $request_filename) { return 301 $request_uri; }'],
  ['rewrite ^/a$ https://b.example/ permanent; return 301 $uri;', 'rewrite ^/a$ https://b.example/ permanent; return 301 $request_uri;'],
  ['rewrite /wp-admin$ $scheme://$host$uri/ permanent;', 'rewrite ^(.*/wp-admin)$ $scheme://$host$1/ permanent;'],
  ['rewrite ^ https://$host$uri permanent;', 'rewrite ^(.*)$ https://$host$1 permanent;'],
  ['rewrite ^ https://$host$uri? redirect;', 'rewrite ^(.*)$ https://$host$1? redirect;'],
  ['rewrite ^/foo https://$host$uri;', 'rewrite ^(/foo.*)$ https://$host$1;'],
  ['rewrite ^/foo http://a.example$uri last;', 'rewrite ^(/foo.*)$ http://a.example$1 last;'],
  ['rewrite ^/.* https://$host$uri permanent;', 'rewrite ^(/.*)$ https://$host$1 permanent;'],
  ['rewrite foo $uri redirect;', 'rewrite ^(.*foo.*)$ $1 redirect;'],
  ['rewrite /foo\\$ $uri/ redirect;', 'rewrite ^(.*/foo\\$.*)$ $1/ redirect;'],
  ['rewrite ^/foo ${uri}/ permanent;', 'rewrite ^(/foo.*)$ $1/ permanent;', '${uri}'],
  ['rewrite "^/a{2}"  \'https://$host$document_uri\' permanent;', 'rewrite "^(/a{2}.*)$"  \'https://$host$1\' permanent;', '$document_uri'],
  ['rewrite ^/あ https://$host$uri permanent;', 'rewrite ^(/あ.*)$ https://$host$1 permanent;'],
  ['if ($host = a.example) { rewrite ^ $uri/ permanent; }', 'if ($host = a.example) { rewrite ^(.*)$ $1/ permanent; }'],
  ['error_page 404 https://$host$uri;', 'error_page 404 https://$host$request_uri;'],
  ['error_page 403 404 500 https://$host$uri;', 'error_page 403 404 500 https://$host$request_uri;'],
  ['error_page 404 = https://$host$uri;', 'error_page 404 = https://$host$request_uri;'],
  ['error_page 404 =301 https://$host$uri;', 'error_page 404 =301 https://$host$request_uri;'],
  ['error_page 404 http://a.example$uri;', 'error_page 404 http://a.example$request_uri;'],
  ['error_page 404 $scheme://$host$uri;', 'error_page 404 $scheme://$host$request_uri;'],
  ['error_page 404 "https://$host$uri";', 'error_page 404 "https://$host$request_uri";'],
  ["error_page 404 'https://$host$uri?$args'; # あ", "error_page 404 'https://$host$request_uri'; # あ"],
  ['error_page 404 https://$host${uri};', 'error_page 404 https://$host$request_uri;', '${uri}'],
  ['error_page 404 https://$host$document_uri;', 'error_page 404 https://$host$request_uri;', '$document_uri'],
  ['location / { error_page 404 https://$host$uri; }', 'location / { error_page 404 https://$host$request_uri; }'],
  [
    'location / { if ($arg_a) { error_page 404 =301 https://$host$uri; } }',
    'location / { if ($arg_a) { error_page 404 =301 https://$host$request_uri; } }',
  ],
]

const unfixed: [body: string, variable?: string][] = [
  ['return 301 https://$host$uri/;'],
  ['return 301 https://$host$uri?a=b;'],
  ['return 301 https://$host$uri$uri;'],
  ['return 301\nhttps://$host$uri;'],
  ['return 301 $uri; rewrite ^/a$ /b last;'],
  ['return 301 $uri; location /a { if ($arg_a) { rewrite ^ /b; } }'],
  ['return 301 $uri; include a.conf;'],
  ['return 301 $uri; return 301 $uri;'],
  ['rewrite ^/(foo) https://$host$uri permanent;'],
  ['rewrite /a|/b https://$host$uri permanent;'],
  ['rewrite ^/[^/]+$ https://$host$uri permanent;'],
  ['rewrite ^/\\s https://$host$uri permanent;'],
  ['rewrite ^ https://$host$uri$uri permanent;'],
  ['rewrite ^ https://$host${uri}2 permanent;', '${uri}'],
  ['rewrite ^\nhttps://$host$uri permanent;'],
  ['error_page 404 https://$host$uri/;'],
  ['error_page 404\nhttps://$host$uri;'],
  ['error_page 404 https://$host$uri; rewrite ^/a$ /b last;'],
]

const quiet = [
  'return 200 "$uri";',
  'return 404 $uri;',
  'return 304 $uri;',
  'return 301 https://$host$request_uri;',
  'set $uri_x a; return 301 https://$host$uri_x;',
  'set $uri_x a; return 301 https://$host${uri_x};',
  'rewrite ^/a $uri/b last;',
  'rewrite ^/a $uri/b break;',
  'rewrite ^/a $uri/b;',
  'rewrite ^/(.*)$ https://$host$uri permanent;',
  'rewrite ^/a https://$host$request_uri? permanent;',
  'location = /x { return 301 $uri/; }',
  'location =/x { return 301 $uri/; }',
  'location = /x { if ($arg_a) { return 301 $uri/; } }',
  'location ~ ^/foo$ { return 301 $uri/; }',
  'location ~* ^/(a|b).*$ { return 301 $uri/; }',
  'location ~^/foo$ { rewrite ^ $uri/ permanent; }',
  'location ~ "^/a{2}$" { return 301 $uri/; }',
  'location ~ ^/[^/\\n]+$ { return 301 $uri/; }',
  'location ~ ^/[^\\s/]+$ { return 301 $uri/; }',
  'location ~ (?i)^/foo$ { return 301 $uri/; }',
  'location ~ ^/[a|(]\\w\\d\\S\\.x$ { return 301 $uri/; }',
  'location ~ ^/a { location ~ ^/a/b$ { return 301 $uri/; } }',
  'if ($uri = /x) { return 301 $uri/; }',
  'if ( $document_uri = /x ) { return 301 $uri/; }',
  'if ($uri ~ ^/foo$) { return 301 $uri/; }',
  'if ($uri ~* "^/a b$") { return 301 $uri/; }',
  'if ($document_uri ~ ^/foo$) { return 301 $uri/; }',
  'error_page 404 /errors$uri;',
  'error_page 404 = $uri;',
  'error_page 404 @name; location @name { return 404; }',
  'error_page 404 https://$host/a;',
  'error_page 404 https://$host$request_uri;',
  'location = /a { error_page 404 https://$host$uri; }',
  'location ~ ^/a$ { error_page 404 https://$host$uri; }',
  'location / { if ($uri = /a) { error_page 404 https://$host$uri; } }',
  ...['-f', '-d', '-e', '-x'].map((test) => `if (${test} $request_filename) { return 301 $uri/; }`),
]

describe.each(['1.18', '1.30'])('a decoded path in a redirect, on nginx %s', (nginx) => {
  it.each(fixes)('is reported with a fix: %s', (body, fixed, variable = '$uri') => {
    const text = inServer(body)
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.uris).toEqual([broken(4, fixed, { directive: directiveIn(body), variable })])
      expect(checkView(answer).uris).toEqual(answer.uris)
    }
    const after = answerOf(inServer(fixed), nginx)
    expect(after.error).toBeNull()
    expect(after).not.toHaveProperty('uris')
  })

  it.each(unfixed)('is reported without a fix: %s', (body, variable = '$uri') => {
    const answer = answerOf(inServer(body), nginx)
    expect(answer.error).toBeNull()
    expect(answer.uris).toEqual([broken(4, null, { directive: directiveIn(body), variable })])
  })

  it.each(quiet)('is left alone: %s', (body) => {
    const answer = answerOf(inServer(body), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('uris')
    expect(checkView(answer).uris).toEqual([])
  })

  it('is left alone in an error_page in http', () => {
    const answer = answerOf(inHttp('error_page 404 https://$host$uri;\nserver { listen 81; }'), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('uris')
  })

  it('is reported with the whole line of a configuration on one line', () => {
    const text = 'events {} http { server { return 301 https://$host$uri; } }'
    expect(answerOf(text, nginx).uris).toEqual([broken(1, text.replace('$uri', '$request_uri'))])
  })

  it('looks for a rewrite only in the same server', () => {
    const text = inHttp('server { listen 81; return 301 $uri; }\nserver { listen 82; rewrite ^/a$ /b last; }')
    expect(answerOf(text, nginx).uris).toEqual([broken(3, 'server { listen 81; return 301 $request_uri; }')])
  })

  it('is reported once in a file that two servers include', () => {
    const files = (body = '') => ({
      [main]: inHttp(`server { listen 81; include a.conf; }\nserver { listen 82; include a.conf; ${body} }`),
      'a.conf': 'location /a {\nreturn 301 $uri;\n}\nrewrite ^/b $uri/ permanent;\n',
    })
    const rewritten = broken(4, 'rewrite ^(/b.*)$ $1/ permanent;', { file: 'a.conf', directive: 'rewrite' })
    expect(answerOf(files(), nginx).uris).toEqual([broken(2, 'return 301 $request_uri;', { file: 'a.conf' }), rewritten])
    expect(answerOf(files('rewrite ^/c$ /d last;'), nginx).uris).toEqual([broken(2, null, { file: 'a.conf' }), rewritten])
  })

  it('is reported in an included file unless every place that includes it is safe', () => {
    const files = (path: string) => ({
      [main]: inServer(`location = /a { include a.conf; }\nlocation ${path} { include a.conf; }`),
      'a.conf': 'return 301 $uri;\n',
    })
    expect(answerOf(files('/b'), nginx).uris).toEqual([broken(1, 'return 301 $request_uri;', { file: 'a.conf' })])
    expect(answerOf(files('= /b'), nginx)).not.toHaveProperty('uris')
  })

  it('is reported next to an unrelated error, but not at the place of one', () => {
    const answer = answerOf(inServer('gzip maybe;\nreturn 301 $uri;'), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.uris).toEqual([broken(5, 'return 301 $request_uri;')])
    expect(answerOf(inServer('gzip maybe; return 301 $uri;'), nginx)).not.toHaveProperty('uris')
  })
})

const PROXY = 'proxy_pass http://127.0.0.1:81;'
const inProxy = (header: string) => `location / { ${header} ${PROXY} }`
const header = (line: number, fixed: string | null, more: Partial<UriExplanation> = {}) =>
  broken(line, fixed, { directive: 'add_header', ...more })

const headerFixes: [body: string, fixed: string, variable?: string][] = [
  ...[
    ['add_header X-P $uri;', 'add_header X-P $request_uri;'],
    ['add_header X-P $uri always;', 'add_header X-P $request_uri always;'],
    ['add_header X-P "$uri" always;', 'add_header X-P "$request_uri" always;'],
    ["add_header X-P 'a $uri b';", "add_header X-P 'a $request_uri b';"],
    ['add_header X-P $uri$uri;', 'add_header X-P $request_uri$request_uri;'],
    ['add_header X-P $uri$is_args$args;', 'add_header X-P $request_uri;'],
    ['add_header X-P $uri?$args;', 'add_header X-P $request_uri;'],
    ['add_header X-P $uri$is_args$query_string;', 'add_header X-P $request_uri;'],
    ['add_header X-P "$uri?$query_string b";', 'add_header X-P "$request_uri b";'],
    ['add_header Link "<https://$host$uri>; rel=canonical";', 'add_header Link "<https://$host$request_uri>; rel=canonical";'],
    ['add_header X-P /あ$uri;', 'add_header X-P /あ$request_uri;'],
  ].map(([given, fixed]): [string, string] => [inProxy(given), inProxy(fixed)]),
  ...['$document_uri', '${uri}', '${document_uri}', '$URI'].map((variable): [string, string, string] => [
    inProxy(`add_header X-P ${variable};`),
    inProxy('add_header X-P $request_uri;'),
    variable,
  ]),
  ...[
    ...['fastcgi', 'uwsgi', 'scgi', 'grpc'].map((name) => `location / { add_header X-P $uri; ${name}_pass 127.0.0.1:81; }`),
    ...[200, 201, 204, 206, 301, 302, 303, 304, 307, 308].map((code) => `location / { add_header X-P $uri; return ${code} /a; }`),
    'location / { set $memcached_key a; add_header X-P $uri; memcached_pass 127.0.0.1:81; }',
    'location / { add_header X-P $uri; return https://a.example/; }',
    'location / { add_header X-P $uri always; return 404; }',
    'location / { add_header X-P $uri; try_files $uri /a.html; return 200 ok; }',
    'location / { add_header X-P $uri always; root /a; }',
    'location / { add_header X-P $uri always; try_files $uri =404; }',
    'location / { try_files $uri @a; } location @a { add_header X-P $uri; proxy_pass http://127.0.0.1:81; }',
    'location ~ ^/a { add_header X-P $uri; proxy_pass http://127.0.0.1:81; }',
    'location /a { location /a/b { add_header X-P $uri; proxy_pass http://127.0.0.1:81; } }',
    'location / { if ($arg_a) { add_header X-P $uri; } proxy_pass http://127.0.0.1:81; }',
    'location / { if ($arg_a) { add_header X-P $uri; return 204; } }',
    'add_header X-P $uri; location / { proxy_pass http://127.0.0.1:81; }',
    'add_header X-P $uri; location /a { location /a/b { proxy_pass http://127.0.0.1:81; } }',
    'add_header X-P $uri; return 200 ok;',
    'add_header X-P $uri; return 200 ok; location / { root /a; }',
    'add_header X-P $uri always;',
    'add_header X-P $uri; location = /a { proxy_pass http://127.0.0.1:81; } location / { proxy_pass http://127.0.0.1:81; }',
  ].map((body): [string, string] => [body, body.replace('X-P $uri', 'X-P $request_uri')]),
]

const headerUnfixed: [body: string, variable?: string][] = [
  ['rewrite ^/a$ /b last; location / { add_header X-P $uri; proxy_pass http://127.0.0.1:81; }'],
  ['location / { add_header X-P $uri; proxy_pass http://127.0.0.1:81; } location /b { rewrite ^ /c break; }'],
  ['location / { add_header X-P $uri; proxy_pass http://127.0.0.1:81; } location /b { include a.conf; }'],
  [inProxy('add_header X-P ${uri}b;'), '${uri}'],
  [inProxy('add_header X-P $uri; add_header X-P $uri;')],
  [inProxy('add_header X-P "$uri\nb";')],
]

const headerQuiet = [
  inProxy('add_header X-P $request_uri;'),
  inProxy('add_header X-P $host;'),
  inProxy('set $uri_x a; add_header X-P $uri_x;'),
  'location = /a { add_header X-P $uri; proxy_pass http://127.0.0.1:81; }',
  'location ~ ^/a$ { add_header X-P $uri; proxy_pass http://127.0.0.1:81; }',
  'location / { if ($uri = /a) { add_header X-P $uri; } proxy_pass http://127.0.0.1:81; }',
  'location / { if (-f $request_filename) { add_header X-P $uri; } proxy_pass http://127.0.0.1:81; }',
  'location / { if ($arg_a) { add_header X-P $uri; return 403; } proxy_pass http://127.0.0.1:81; }',
  'location / { add_header X-P $uri; root /a; }',
  'location / { add_header X-P $uri; return 404; }',
  'location / { add_header X-P $uri always; return 444; }',
  'location / { add_header X-P $uri; try_files $uri /a.html; }',
  'location / { add_header X-P $uri always; try_files $uri /a.html; }',
  'location / { add_header X-P $uri; try_files $uri =404; }',
  'location / { add_header X-P $uri always; try_files $uri @a; } location @a { add_header X-Q a; proxy_pass http://127.0.0.1:81; }',
  'location / { add_header X-P $uri; rewrite ^/a /b break; proxy_pass http://127.0.0.1:81; }',
  'location / { add_header X-P $uri; include a.conf; proxy_pass http://127.0.0.1:81; }',
  'include a.conf; location / { add_header X-P $uri; proxy_pass http://127.0.0.1:81; }',
  'return 301 /a; location / { add_header X-P $uri; proxy_pass http://127.0.0.1:81; }',
  'add_header X-P $uri;',
  'add_header X-P $uri always; location / { add_header X-Q a; proxy_pass http://127.0.0.1:81; }',
  'add_header X-P $uri; location / { root /a; }',
  'add_header X-P $uri; location = /a { proxy_pass http://127.0.0.1:81; } location / { root /a; }',
]

describe.each(['1.18', '1.30'])('a decoded path in an added header, on nginx %s', (nginx) => {
  it.each(headerFixes)('is reported with a fix: %s', (body, fixed, variable = '$uri') => {
    const text = inServer(body)
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.uris).toEqual([header(4, fixed, { variable })])
    }
    const after = answerOf(inServer(fixed), nginx)
    expect(after.error).toBeNull()
    expect(after).not.toHaveProperty('uris')
  })

  it.each(headerUnfixed)('is reported without a fix: %s', (body, variable = '$uri') => {
    const answer = answerOf(inServer(body), nginx)
    expect(answer.error).toBeNull()
    expect(answer.uris).toEqual([header(4, null, { variable })])
  })

  it.each(headerQuiet)('is left alone: %s', (body) => {
    const answer = answerOf(inServer(body), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('uris')
  })

  it('is reported in http when a server lets it through', () => {
    const files = (own: string) => inHttp(`add_header X-P $uri;\nserver {\n${own}\nlocation / { ${PROXY} }\n}`)
    expect(answerOf(files(''), nginx).uris).toEqual([header(3, 'add_header X-P $request_uri;')])
    expect(answerOf(files('rewrite ^/a$ /b last;'), nginx).uris).toEqual([header(3, null)])
    expect(answerOf(files('add_header X-Q a;'), nginx)).not.toHaveProperty('uris')
  })

  it('is reported once in a file that two servers include', () => {
    const files = (body = '') => ({
      [main]: inHttp(`server { listen 81; include a.conf; }\nserver { listen 82; include a.conf; ${body} }`),
      'a.conf': `add_header X-P $uri;\nlocation / { ${PROXY} }\n`,
    })
    expect(answerOf(files(), nginx).uris).toEqual([header(1, 'add_header X-P $request_uri;', { file: 'a.conf' })])
    expect(answerOf(files('rewrite ^/c$ /d last;'), nginx).uris).toEqual([header(1, null, { file: 'a.conf' })])
  })

  it('is reported in line order with a redirect', () => {
    const text = inServer('location /a {\nadd_header X-P $uri;\nreturn 301 $uri;\n}\nlocation /b {\nreturn 301 $uri;\n}')
    expect(answerOf(text, nginx).uris).toEqual([
      header(5, 'add_header X-P $request_uri;'),
      broken(6, 'return 301 $request_uri;'),
      broken(9, 'return 301 $request_uri;'),
    ])
  })
})

it('takes an added header as not inherited where add_header_inherit is used', () => {
  const files = (place: string) => inServer(`add_header_inherit merge;\n${place}`)
  const outside = files(`add_header X-P $uri;\nlocation / { ${PROXY} }`)
  const inside = files(inProxy('add_header X-P $uri;'))
  expect(answerOf(outside).error).toBeNull()
  expect(answerOf(outside)).not.toHaveProperty('uris')
  expect(answerOf(inside).uris).toEqual([header(5, inProxy('add_header X-P $request_uri;'))])
})

it('gives no fix past the checks it takes', () => {
  const spy = vi.fn<typeof check>(check)
  const text = inServer(Array.from({ length: 30 }, (_, i) => `location /b${i} {\nreturn 301 $uri;\n}`).join('\n'))
  const { uris = [] } = checked({ check: spy, parse, directives }, { [main]: text }, main, '1.30')
  expect(uris.map(({ fixed }) => fixed !== null)).toEqual(Array.from({ length: 30 }, (_, i) => i < 20))
  expect(spy).toHaveBeenCalledTimes(21)
})
