import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import type { OriginExplanation } from '../src/explain-origin'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)

const ORIGIN = 'add_header Access-Control-Allow-Origin $http_origin;'
const CREDENTIALS = 'add_header Access-Control-Allow-Credentials true;'
const BOTH = `${ORIGIN} ${CREDENTIALS}`
const OPEN = `location /a { ${BOTH} }`

const any = (more: Partial<OriginExplanation> = {}): OriginExplanation => ({
  kind: 'origin',
  file: main,
  line: 4,
  variable: '$http_origin',
  ...more,
})

const withOrigin = (value: string) => `add_header Access-Control-Allow-Origin ${value}; ${CREDENTIALS}`
const withCredentials = (value: string) => `${ORIGIN} add_header Access-Control-Allow-Credentials ${value};`

const found: [body: string, more?: Partial<OriginExplanation>][] = [
  [BOTH],
  [`${CREDENTIALS} ${ORIGIN}`],
  [`${CREDENTIALS}\n${ORIGIN}`, { line: 5 }],
  [OPEN],
  [`location /a {\n${BOTH}\n}`, { line: 5 }],
  [`location /a {\nlocation /a/b {\n${BOTH}\n}\n}`, { line: 6 }],
  [`location ~ ^/a { ${BOTH} }`],
  [`location /a {\nif ($request_method = OPTIONS) {\n${BOTH}\n}\n}`, { line: 6 }],
  [`location /a { if ( $request_method = OPTIONS ) { ${BOTH} } }`],
  [`location /a { if ($REQUEST_METHOD = OPTIONS) { ${BOTH} } }`],
  [`location /a { if ($request_method) { ${BOTH} } }`],
  [`location /a { if ($request_method ~ ^(?:GET|POST)$) { ${BOTH} } }`],
  [withOrigin('$http_origin always')],
  [withOrigin('"$http_origin"')],
  [withOrigin("'$http_origin'")],
  [withOrigin('$HTTP_ORIGIN'), { variable: '$HTTP_ORIGIN' }],
  [withOrigin('${http_origin}'), { variable: '${http_origin}' }],
  [withOrigin('"${http_origin}" always'), { variable: '${http_origin}' }],
  [withCredentials('true always')],
  [withCredentials('"true"')],
  [withCredentials("'true'")],
  ['add_header access-control-allow-origin $http_origin; add_header ACCESS-CONTROL-ALLOW-CREDENTIALS true;'],
  ['add_header "Access-Control-Allow-Origin" $http_origin; add_header "Access-Control-Allow-Credentials" true;'],
  [`${BOTH} add_header Vary Origin; add_header Access-Control-Allow-Methods GET;`],
  [`include proxy_params; ${BOTH}`],
  [`location /a { include proxy_params; ${BOTH} }`],
  [`${OPEN} location /b { include b.conf; }`],
  [`${OPEN} location /b { if ($arg_u) { return 403; } }`],
  [`set $a $http_origin_a; ${OPEN}`],
]

const quiet = [
  ORIGIN,
  CREDENTIALS,
  ...['*', 'https://app.example.com', '$allowed', '"$http_origin "', 'https://$http_origin', '$http_origin_a', '$scheme://$host', '""'].map(
    (value) => `set $allowed https://app.example.com; ${withOrigin(value)}`,
  ),
  ...['false', 'True', 'TRUE', '"true "', '""', '$arg_u'].map(withCredentials),
  `${ORIGIN} location /a { ${CREDENTIALS} }`,
  `${CREDENTIALS} location /a { ${ORIGIN} }`,
  `location /a { ${ORIGIN} } location /b { ${CREDENTIALS} }`,
  `location /a { ${ORIGIN} if ($request_method = OPTIONS) { ${CREDENTIALS} } }`,
  ...[
    'if ($http_origin = https://app.example.com) { return 403; }',
    'if ($HTTP_ORIGIN !~ example) { return 403; }',
    'set $a $http_origin;',
    'set $a "a${http_origin}";',
    'valid_referers app.example.com;',
  ].flatMap((check) => [
    `${check} ${BOTH}`,
    `${check} ${OPEN}`,
    `location /a { ${check} ${BOTH} }`,
    `${OPEN} location /b { location /b/c { ${check} } }`,
  ]),
  `${OPEN} location /b { if ($arg_u) { set $a $http_origin; } }`,
  ...[
    '$http_origin ~ example',
    '$cors',
    '$cors = 1',
    '$arg_u',
    '$request_method = $arg_u',
    '$request_method_a = GET',
    '-f $request_filename',
  ].map((condition) => `set $cors 1; set $request_method_a 1; location /a { if (${condition}) { ${BOTH} } }`),
  ...['include a.conf;', 'include a/*.conf;'].flatMap((include) => [
    `${include} ${BOTH}`,
    `${include} ${OPEN}`,
    `location /a { ${include} ${BOTH} }`,
    `location /a { ${include} location /a/b { ${BOTH} } }`,
    `location /a { ${include} if ($request_method = OPTIONS) { ${BOTH} } }`,
    `location /a { if ($request_method = OPTIONS) { ${include} ${BOTH} } }`,
  ]),
]

const MAP = 'map $http_origin $allowed_origin { https://app.example.com $http_origin; }'

describe.each(['1.18', '1.30'])('a header that allows every site, on nginx %s', (nginx) => {
  it.each(found)('is reported: %s', (body, more) => {
    const text = inServer(body)
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.origins).toEqual([any(more)])
      expect(checkView(answer).origins).toEqual(answer.origins)
    }
  })

  it.each(quiet)('is left alone: %s', (body) => {
    const answer = answerOf(inServer(body), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('origins')
    expect(checkView(answer).origins).toEqual([])
  })

  it.each([BOTH, `include mime.types; ${BOTH}`, `${BOTH} server { include a.conf; }`])('is reported in http: %s', (body) => {
    const answer = answerOf(inHttp(body), nginx)
    expect(answer.error).toBeNull()
    expect(answer.origins).toEqual([any({ line: 3 })])
  })

  it.each([
    `include a.conf; ${BOTH}`,
    `${MAP} ${BOTH}`,
    `${BOTH} server { if ($http_origin = a) { return 403; } }`,
    `${ORIGIN} server { ${CREDENTIALS} }`,
  ])('is left alone in http: %s', (body) => {
    const answer = answerOf(inHttp(body), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('origins')
  })

  it.each([MAP, 'map $HTTP_ORIGIN $a { default 1; }', 'map "$host ${http_origin}" $a { default 1; }'])(
    'is left alone in a server next to %s',
    (map) => {
      const answer = answerOf(inHttp(`${map}\nserver {\n${OPEN}\n}`), nginx)
      expect(answer.error).toBeNull()
      expect(answer).not.toHaveProperty('origins')
    },
  )

  it.each(['map $host $a { default 1; }', 'include conf.d/*.conf;'])('is reported in a server next to %s', (other) => {
    const answer = answerOf(inHttp(`${other}\nserver {\n${OPEN}\n}`), nginx)
    expect(answer.error).toBeNull()
    expect(answer.origins).toEqual([any({ line: 5 })])
  })

  it('is gone with the map of the advice', () => {
    const answer = answerOf(inHttp(`${MAP}\nserver {\n${withOrigin('$allowed_origin')}\n}`), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('origins')
  })

  it('is looked for in each server on its own', () => {
    const check = 'if ($http_origin = a) { return 403; }'
    const servers = `server { listen 81; ${check}\n${OPEN}\n}\nserver { listen 82;\n${OPEN}\n}`
    const answer = answerOf(inHttp(servers), nginx)
    expect(answer.error).toBeNull()
    expect(answer.origins).toEqual([any({ line: 7 })])
  })

  it('is reported for each line, and once for a line', () => {
    const b = `location /b { ${withOrigin('${http_origin}')} }`
    expect(answerOf(inServer(`${OPEN}\n${b}`), nginx).origins).toEqual([any(), any({ line: 5, variable: '${http_origin}' })])
    expect(answerOf(inServer(`${OPEN} ${b}`), nginx).origins).toEqual([any()])
  })

  it.each(['', 'valid_referers a.example;'])('is reported once for a file that two servers include, the first with "%s"', (own) => {
    const files = {
      [main]: inHttp(`server { listen 81; ${own} include a.conf; }\nserver { listen 82; include a.conf; }`),
      'a.conf': `\n${BOTH}\n`,
    }
    const answer = answerOf(files, nginx)
    expect(answer.error).toBeNull()
    expect(answer.origins).toEqual([any({ file: 'a.conf', line: 2 })])
  })

  it('is reported next to an unrelated error, but not at the place of one', () => {
    const answer = answerOf(inServer(`${OPEN}\ngzip maybe;`), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.origins).toEqual([any()])
    expect(answerOf(inServer(`gzip maybe; ${OPEN}`), nginx)).not.toHaveProperty('origins')
  })
})
