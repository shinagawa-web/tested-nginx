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

const directiveIn = (body: string) => (/\brewrite\s[^;]*\$\{?(?:document_)?uri\b/i.test(body) ? 'rewrite' : 'return')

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

it('gives no fix past the checks it takes', () => {
  const spy = vi.fn<typeof check>(check)
  const text = inServer(Array.from({ length: 30 }, (_, i) => `location /b${i} {\nreturn 301 $uri;\n}`).join('\n'))
  const { uris = [] } = checked({ check: spy, parse, directives }, { [main]: text }, main, '1.30')
  expect(uris.map(({ fixed }) => fixed !== null)).toEqual(Array.from({ length: 30 }, (_, i) => i < 20))
  expect(spy).toHaveBeenCalledTimes(21)
})
