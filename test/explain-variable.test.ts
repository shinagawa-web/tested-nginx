import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { Explanation } from '../src/explain'
import { NGINX_VARIABLES } from '../src/nginx-variables'

const main = 'nginx.conf'
const events = 'events {}\n'
const inHttp = (body: string) => `${events}http {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const unknown = (name: string) => ({ file: null, line: null, message: `unknown "${name}" variable` })

type Unknown = Extract<Explanation, { kind: 'unknown-variable' }>
const used = (written: string, directive: string, line: number, cause: Unknown['cause'], more: Partial<Unknown> = {}): Unknown => ({
  kind: 'unknown-variable',
  written,
  directive,
  line,
  file: null,
  cause,
  suggestion: null,
  ...more,
})
const similar = (written: string, directive: string, line: number, suggestion: string) =>
  used(written, directive, line, 'similar', { suggestion })
const upgradeMap = "map $http_upgrade $connection_upgrade { default upgrade; '' close; }"

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ what: string; given: string; name: string; explanation: Unknown }>([
    {
      what: 'an environment variable in braces',
      given: inServer('location / {\nproxy_pass http://${UPSTREAM};\n}'),
      name: 'upstream',
      explanation: used('${UPSTREAM}', 'proxy_pass', 5, 'environment'),
    },
    {
      what: 'an environment variable with the name of a header',
      given: inServer('return 200 $USER_AGENT;'),
      name: 'user_agent',
      explanation: used('$USER_AGENT', 'return', 4, 'environment'),
    },
    {
      what: 'an environment variable in root',
      given: inServer('root $RAILS_ROOT/public;'),
      name: 'rails_root',
      explanation: used('$RAILS_ROOT', 'root', 4, 'environment'),
    },
    {
      what: 'an environment variable with the name of a variable of stream',
      given: inServer('return 301 ${PROTOCOL}://a;'),
      name: 'protocol',
      explanation: used('${PROTOCOL}', 'return', 4, 'environment'),
    },
    {
      what: 'one upper case letter',
      given: inServer('return 200 $A1;'),
      name: 'a1',
      explanation: used('$A1', 'return', 4, 'undefined'),
    },
    {
      what: 'a name defined nowhere, in if',
      given: inServer('if ($bad_bot) {\nreturn 403;\n}'),
      name: 'bad_bot',
      explanation: used('$bad_bot', 'if', 4, 'undefined'),
    },
    {
      what: 'in set',
      given: inServer('set $a $nowhere;'),
      name: 'nowhere',
      explanation: used('$nowhere', 'set', 4, 'undefined'),
    },
    {
      what: 'in log_format',
      given: inHttp("log_format a '$status '\n  '$nowhere';"),
      name: 'nowhere',
      explanation: used('$nowhere', 'log_format', 3, 'undefined'),
    },
    {
      what: 'in the head of a map',
      given: inHttp('map $nowhere $a {\ndefault 1;\n}'),
      name: 'nowhere',
      explanation: used('$nowhere', 'map', 3, 'undefined'),
    },
    {
      what: 'a domain after "$"',
      given: inServer('return 301 https://$example.com$request_uri;'),
      name: 'example',
      explanation: used('$example', 'return', 4, 'undefined'),
    },
    {
      what: 'the first of two uses',
      given: inServer('root /$nowhere;\nreturn 200 $nowhere;'),
      name: 'nowhere',
      explanation: used('$nowhere', 'root', 4, 'undefined'),
    },
    {
      what: 'not where nginx reads no variable',
      given: inServer('server_name $HOST_NAME;\nlocation /$HOST_NAME {\nrewrite ^/$HOST_NAME /a;\n}\nreturn 200 $HOST_NAME;'),
      name: 'host_name',
      explanation: used('$HOST_NAME', 'return', 8, 'environment'),
    },
    {
      what: 'only the one in the error, of two',
      given: inServer('return 200 $nowhere$ELSEWHERE;'),
      name: 'nowhere',
      explanation: used('$nowhere', 'return', 4, 'undefined'),
    },
    {
      what: 'a "-" for "_"',
      given: inServer('location / {\nproxy_set_header X-Real-IP $remote-addr;\n}'),
      name: 'remote',
      explanation: similar('$remote-addr', 'proxy_set_header', 5, '$remote_addr'),
    },
    {
      what: 'a "-" for "_" before another "-"',
      given: inServer('return 200 $server-name-a;'),
      name: 'server',
      explanation: similar('$server-name', 'return', 4, '$server_name'),
    },
    {
      what: 'a "-" for "_" in the name of a header',
      given: inServer('return 200 $user-agent;'),
      name: 'user',
      explanation: similar('$user-agent', 'return', 4, '$http_user_agent'),
    },
    {
      what: 'a header without http_',
      given: inServer('if ($user_agent ~ bot) {\nreturn 403;\n}'),
      name: 'user_agent',
      explanation: similar('$user_agent', 'if', 4, '$http_user_agent'),
    },
    {
      what: 'a letter too many, in try_files',
      given: inServer('try_files $urii =404;'),
      name: 'urii',
      explanation: similar('$urii', 'try_files', 4, '$uri'),
    },
    {
      what: 'two letters swapped in a long name, in braces',
      given: inServer('return 200 ${reqeust_uri}a;'),
      name: 'reqeust_uri',
      explanation: similar('${reqeust_uri}', 'return', 4, '${request_uri}'),
    },
    {
      what: 'a name like one of set',
      given: inServer('set $Backend a;\nreturn 200 $backends;'),
      name: 'backends',
      explanation: similar('$backends', 'return', 5, '$Backend'),
    },
    {
      what: 'a name like one of a map',
      given: inHttp('map $uri $is_mobile {\ndefault 1;\n}\nserver {\nreturn 200 $is_mobil;\n}'),
      name: 'is_mobil',
      explanation: similar('$is_mobil', 'return', 7, '$is_mobile'),
    },
    {
      what: 'a name like one of a regular expression',
      given: inServer('server_name ~^(?<subdomain>.+)$;\nreturn 200 $subdomian;'),
      name: 'subdomian',
      explanation: similar('$subdomian', 'return', 5, '$subdomain'),
    },
    {
      what: 'a name like two others',
      given: inServer('set $color1 a;\nset $color2 a;\nreturn 200 $color3;'),
      name: 'color3',
      explanation: used('$color3', 'return', 6, 'undefined'),
    },
    {
      what: 'a name like one that stream does not have',
      given: `${events}stream {\nserver {\nlisten 1;\nreturn $request_urii;\n}\n}\n`,
      name: 'request_urii',
      explanation: used('$request_urii', 'return', 5, 'undefined'),
    },
    {
      what: 'the map for WebSocket',
      given: inServer('location / {\nproxy_set_header Connection $connection_upgrade;\n}'),
      name: 'connection_upgrade',
      explanation: used('$connection_upgrade', 'proxy_set_header', 5, 'upgrade'),
    },
  ])('explains an unknown variable: $what', ({ given, name, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual(unknown(name))
    expect(answer.explanation).toEqual(explanation)
  })

  it.each([
    { what: 'only in the values of a map', given: inHttp('map $uri $a {\ndefault $nowhere;\n}') },
    { what: 'a variable of stream in http', given: inServer('return 200 $session_time;') },
    { what: 'a variable of http in stream', given: `${events}stream {\nserver {\nlisten 1;\nreturn $request_uri;\n}\n}\n` },
    { what: 'a variable of a module', given: inServer('return 200 $geoip2_country;') },
    { what: 'defined in http, used in stream', given: `${inHttp('geo $a1 {\n}')}stream {\nmap $a1 $b {\na b;\n}\n}\n` },
    { what: 'defined by a directive that nginx does not have', given: inServer('set_random $nowhere 1 2;\nreturn 200 $nowhere;') },
    { what: 'defined in a block that nginx does not have', given: inHttp('geoip2 /a {\n$nowhere country;\n}\nlog_format a $nowhere;') },
  ])('explains nothing: $what', ({ given }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error?.message).toMatch(/^unknown "\w+" variable$/)
    expect(answer).not.toHaveProperty('explanation')
  })

  it('leaves a variable defined after a missing ";" to the explanation of that', () => {
    const answer = answerOf(inServer('server_name a\nset $nowhere 1;\nreturn 200 $nowhere;'), nginx)
    expect(answer.explanation).toMatchObject({ kind: 'missing-semicolon', line: 4, next: { name: 'set' } })
  })

  it.each(['server {\nreturn 200 $nowhere;\n}\n', 'return 200 $nowhere;\n'])('explains nothing in a part of a configuration', (given) => {
    const answer = answerOf(given, nginx)
    expect(answer.error?.message).toMatch(/ directive is not allowed here$/)
    expect(answer).not.toHaveProperty('explanation')
  })

  it('takes an upper case name that set defines', () => {
    const answer = answerOf(inServer('set $MAGE_ROOT /a;\nroot $MAGE_ROOT/pub;'), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('explanation')
  })

  it('names the file when it is not the main one', () => {
    const files = { [main]: inHttp('include a.conf;'), 'a.conf': 'server {\nroot ${APP_ROOT};\n}\n' }
    expect(answerOf(files, nginx).explanation).toEqual(used('${APP_ROOT}', 'root', 2, 'environment', { file: 'a.conf' }))
    const { 'a.conf': included, ...rest } = files
    expect(included).toBeDefined()
    expect(answerOf({ ...rest, [main]: inHttp('include a.conf;\nlog_format a $nowhere;') }, nginx).explanation).toEqual(
      used('$nowhere', 'log_format', 4, 'undefined'),
    )
  })

  it('reads bytes', () => {
    const bytes = (text: string) => ({ [main]: [...new TextEncoder().encode(text)] })
    expect(answerOf(bytes(inServer('# あ\nreturn 200 "あ$remote-addr";')), nginx).explanation).toEqual(
      similar('$remote-addr', 'return', 5, '$remote_addr'),
    )
  })

  it('gives a map that nginx accepts', () => {
    const server = 'server {\nlocation / {\nproxy_set_header Connection $connection_upgrade;\n}\n}'
    expect(answerOf(inHttp(`${upgradeMap}\n${server}`), nginx).error).toBeNull()
  })
})

it('explains no variable that a newer nginx has', () => {
  for (const name of ['http3', 'ssl_sigalgs', 'proxy_protocol_tlv_0xea']) {
    const answer = answerOf(inServer(`return 200 $${name};`), '1.18')
    expect(answer.error).toEqual(unknown(name))
    expect(answer).not.toHaveProperty('explanation')
  }
})

it('knows only variables that nginx has', () => {
  expect(NGINX_VARIABLES.size).toBe(121)
  for (const name of NGINX_VARIABLES) expect(answerOf(inServer(`return 200 "$${name}";`)).error).toBeNull()
})
