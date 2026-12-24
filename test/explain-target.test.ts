import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import type { TargetExplanation } from '../src/explain-target'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)

const PASS = 'proxy_pass http://$arg_u;'
const OPEN = `location /a { ${PASS} }`

const open = (more: Partial<TargetExplanation> = {}): TargetExplanation => ({
  kind: 'target',
  file: main,
  line: 4,
  variable: '$arg_u',
  ...more,
})

const values: [value: string, variable: string][] = [
  ['http://$arg_u', '$arg_u'],
  ['http://$arg_u/', '$arg_u'],
  ['http://$arg_u/a/$uri', '$arg_u'],
  ['http://$arg_u?a=1', '$arg_u'],
  ['http://$arg_u$request_uri', '$arg_u'],
  ['https://$arg_u', '$arg_u'],
  ['HTTP://$arg_u', '$arg_u'],
  ['$scheme://$arg_u', '$arg_u'],
  ['${scheme}://$arg_u', '$arg_u'],
  ['$http_x_scheme://$arg_u', '$arg_u'],
  ['$arg_u', '$arg_u'],
  ['$arg_u/a', '$arg_u'],
  ['http://${arg_u}', '${arg_u}'],
  ['http://$ARG_U', '$ARG_U'],
  ['http://$http_x_target', '$http_x_target'],
  ['http://$http_host', '$http_host'],
  ['http://$cookie_u', '$cookie_u'],
  ['http://$args', '$args'],
  ['http://$query_string', '$query_string'],
  ['http://$host', '$host'],
  ['http://${host}:81', '${host}'],
  ['http://$arg_u.internal.example/', '$arg_u'],
  ['http://127.0.0.1:$arg_u/', '$arg_u'],
  ['http://127.0.0.1$arg_u', '$arg_u'],
  ['http://$server_name.$cookie_u:$arg_u/$arg_v', '$cookie_u'],
  ['"http://$arg_u"', '$arg_u'],
  ["'http://$arg_u/'", '$arg_u'],
]

const found: [body: string, more?: Partial<TargetExplanation>][] = [
  ...values.map(([value, variable]): [string, Partial<TargetExplanation>] => [`location /a { proxy_pass ${value}; }`, { variable }]),
  [`location /a {\n${PASS}\n}`, { line: 5 }],
  [`location /a {\nlocation /a/b {\n${PASS}\n}\n}`, { line: 6 }],
  [`location /a {\nif ($request_method = GET) {\n${PASS}\n}\n}`, { line: 6 }],
  [`location /a {\nlocation /a/b {\nif ($request_method = GET) {\n${PASS}\n}\n}\n}`, { line: 7 }],
  [`location ~ ^/a { ${PASS} }`],
  [`location /a { if ($arg_user) { return 403; } ${PASS} }`],
  [`location /a { auth_basic off; ${PASS} }`],
  [`location /a { auth_request off; ${PASS} }`],
  [`location /a { allow all; ${PASS} }`],
  [`location /a { include proxy_params; ${PASS} }`],
  [`${OPEN} location /b { internal; deny all; }`],
  [`${OPEN} location /b { if ($arg_u) { return 403; } }`],
  [`${OPEN} location /b { include b.conf; }`],
  [`server_name a.example; ${OPEN}`],
  ['server_name _; location /a { proxy_pass http://$host; }', { variable: '$host' }],
  ['server_name ""; location /a { proxy_pass http://$host; }', { variable: '$host' }],
  ['server_name _ ""; location /a { proxy_pass http://$host; }', { variable: '$host' }],
]

const quiet = [
  ...[
    'http://127.0.0.1',
    'http://127.0.0.1/$arg_u',
    'http://127.0.0.1/?a=$arg_u',
    'http://127.0.0.1?$args',
    'http://127.0.0.1$request_uri',
    'http://127.0.0.1$uri$is_args$args',
    'http://127.0.0.1${uri}${is_args}${args}',
    'http://127.0.0.1$is_args$args',
    '$scheme://127.0.0.1/$arg_u',
    '$scheme://127.0.0.1',
    'http://$server_addr:81',
    'http://$argument',
  ].map((value) => `set $argument 127.0.0.1; location /a { proxy_pass ${value}; }`),
  ...['internal;', 'deny all;', 'deny 192.0.2.1;', 'auth_basic "a";', 'auth_request /auth;'].flatMap((own) => [
    `location /a { ${own} ${PASS} }`,
    ...(own === 'internal;' ? [] : [`${own} ${OPEN}`]),
    `location /a { ${own} location /a/b { ${PASS} } }`,
    `location /a { ${own} if ($request_method = GET) { ${PASS} } }`,
  ]),
  ...[
    'if ($arg_u = a) { return 403; }',
    'if ($ARG_U) { return 403; }',
    'if ($a ~ a) { return 403; } if ($arg_u !~ ^a$) { return 403; }',
  ].flatMap((own) => [
    `set $a 1; location /a { ${own} ${PASS} }`,
    `set $a 1; ${own} ${OPEN}`,
    `set $a 1; location /a { ${own} location /a/b { ${PASS} } }`,
  ]),
  'location /a { if ($arg_u) { return 403; } proxy_pass http://${arg_u}; }',
  `location /a { if ($arg_u = 127.0.0.1) { ${PASS} } }`,
  `location /a { valid_referers a.example; ${PASS} }`,
  `location /a { secure_link $arg_s; secure_link_md5 a; ${PASS} }`,
  ...['include a.conf;', 'include a/*.conf;'].flatMap((include) => [
    `location /a { ${include} ${PASS} }`,
    `location /a { ${include} location /a/b { ${PASS} } }`,
    `${include} ${OPEN}`,
  ]),
  ...['a.example', '_ a.example', '.example', '~^a'].map((name) => `server_name ${name}; location /a { proxy_pass http://$host; }`),
  'set $t $arg_u; location /a { proxy_pass http://$t; }',
  'set $http_backend 127.0.0.1; location /a { proxy_pass http://$http_backend; }',
  'location ~ ^/(?<arg_u>a|b)/ { proxy_pass http://$arg_u; }',
]

describe.each(['1.18', '1.30'])('a server that the request chooses, on nginx %s', (nginx) => {
  it.each(found)('is reported: %s', (body, more) => {
    const text = inServer(body)
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.targets).toEqual([open(more)])
      expect(checkView(answer).targets).toEqual(answer.targets)
    }
  })

  it.each(quiet)('is left alone: %s', (body) => {
    const answer = answerOf(inServer(body), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('targets')
    expect(checkView(answer).targets).toEqual([])
  })

  it.each(['deny all;', 'auth_basic "a";', 'auth_request /auth;'])('is left alone with %s in http', (own) => {
    const answer = answerOf(inHttp(`${own}\nserver {\n${OPEN}\n}`), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('targets')
  })

  it('is gone with the map of the advice', () => {
    const map = 'map $arg_u $backend { app1 10.0.0.1:8080; }'
    const answer = answerOf(inHttp(`${map}\nserver {\nlocation /a { proxy_pass http://$backend; }\n}`), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('targets')
  })

  it('is left alone when a map makes a variable with such a name', () => {
    const map = 'map $arg_u $http_backend { default 127.0.0.1; }'
    const answer = answerOf(inHttp(`${map}\nserver {\nlocation /a { proxy_pass http://$http_backend; }\n}`), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('targets')
  })

  it('is looked for in each server on its own', () => {
    const servers = `server { listen 81; deny all;\n${OPEN}\n}\nserver { listen 82;\n${OPEN}\n}`
    const answer = answerOf(inHttp(servers), nginx)
    expect(answer.error).toBeNull()
    expect(answer.targets).toEqual([open({ line: 7 })])
  })

  it('is reported for each line, and once for a line', () => {
    const b = 'location /b { proxy_pass http://$cookie_u; }'
    expect(answerOf(inServer(`${OPEN}\n${b}`), nginx).targets).toEqual([open(), open({ line: 5, variable: '$cookie_u' })])
    expect(answerOf(inServer(`${OPEN} ${b}`), nginx).targets).toEqual([open()])
  })

  it.each(['', 'deny all;'])('is reported once for a file that two servers include, the first with "%s"', (own) => {
    const files = {
      [main]: inHttp(`server { listen 81; ${own} include a.conf; }\nserver { listen 82; include a.conf; }`),
      'a.conf': `\n${OPEN}\n`,
    }
    const answer = answerOf(files, nginx)
    expect(answer.error).toBeNull()
    expect(answer.targets).toEqual([open({ file: 'a.conf', line: 2 })])
  })

  it('is reported next to an unrelated error, but not at the place of one', () => {
    const answer = answerOf(inServer(`${OPEN}\ngzip maybe;`), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.targets).toEqual([open()])
    expect(answerOf(inServer(`gzip maybe; ${OPEN}`), nginx)).not.toHaveProperty('targets')
  })
})
