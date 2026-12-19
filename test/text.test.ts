import { describe, expect, it } from 'vitest'
import { type Change, type Condition, type ConnResult, type Part, changes, findChange } from '../src/data'
import { makeText } from '../src/text'

const en = makeText('en')
const ja = makeText('ja')
// condText reads only the condition, so any change can carry the condition under test.
const withCondition = (condition: Condition): Change => ({ ...changes[0], condition })
const change = (id: string) => findChange(id) ?? expect.unreachable(`no change ${id}`)
const noops = [...Array.from({ length: 10 }, () => 'NOOP'), 'QUIT']

// One list of cases per type, so that a type without a case fails the type check.
type ByType<T extends { type: string }> = { [K in T['type']]: [Extract<T, { type: K }>, string][] }
const flat = <T extends { type: string }>(x: ByType<T>) => Object.values<[T, string][]>(x).flat()

describe('condText', () => {
  const cases: ByType<Condition> = {
    tlsServer: [[{ type: 'tlsServer' }, '`listen` has the `ssl` parameter']],
    param: [
      [{ type: 'param', directive: 'listen', parameter: 'http2' }, '`listen` has the `http2` parameter'],
      [{ type: 'param', directive: 'listen', parameter: 'quic', block: 'server' }, '`listen` has the `quic` parameter inside `server`'],
    ],
    var: [
      [{ type: 'var', prefix: '$http_', orDirective: 'proxy_set_header' }, 'uses a `$http_` variable or `proxy_set_header`'],
      [{ type: 'var', name: '$request_body' }, 'uses the `$request_body` variable'],
    ],
    absent: [[{ type: 'absent', directive: 'ssl_protocols', with: 'ssl' }, 'uses `ssl` and does not set `ssl_protocols`']],
    unset: [[{ type: 'unset', directive: 'ssl_protocols' }, 'does not set `ssl_protocols`']],
    protocolRedefined: [
      [
        { type: 'protocolRedefined' },
        'Configuration where one `listen` on a port has socket parameters (such as `backlog=` or `reuseport`) and another `listen` on the same port has `ssl`, `http2` or `proxy_protocol` that the first lacks',
      ],
    ],
    predicateLocation: [
      [{ type: 'predicateLocation', nested: true }, 'uses a `location` with a variable (`location $variable`) inside a `location`'],
    ],
    uses: [
      [{ type: 'uses', directive: 'proxy_pass' }, 'uses `proxy_pass`'],
      [{ type: 'uses', directives: ['a', 'b', 'c'] }, 'uses `a`, `b` or `c`'],
    ],
    usesWith: [[{ type: 'usesWith', directive: 'proxy_http_version', args: '1.1' }, 'uses `proxy_http_version 1.1`']],
    errorPageToBackend: [[{ type: 'errorPageToBackend', code: '404' }, 'uses `error_page 404`']],
    usesVar: [[{ type: 'usesVar', directive: 'proxy_pass' }, 'uses a variable in `proxy_pass`']],
    fileLacks: [
      [{ type: 'fileLacks', directive: 'ssl_dhparam', content: 'parameters' }, '`ssl_dhparam` pointing at a file with no parameters'],
    ],
    fileHas: [[{ type: 'fileHas', directive: 'ssl_dhparam', content: 'parameters' }, '`ssl_dhparam` pointing at a file with parameters']],
    proxyPassUri: [
      [{ type: 'proxyPassUri' }, 'uses `proxy_pass` with a path after the address (such as `proxy_pass http://127.0.0.1:8081/b/;`)'],
    ],
    includeWildcard: [[{ type: 'includeWildcard', directive: 'http' }, 'uses `include` with a wildcard inside `http`']],
    longParamName: [
      [{ type: 'longParamName', directive: 'fastcgi_param' }, 'has a `fastcgi_param` whose parameter name is 128 bytes or longer'],
    ],
    inBlock: [[{ type: 'inBlock', directive: 'listen', block: 'stream' }, 'uses `listen` inside `stream`']],
    ipv6Brackets: [
      [
        { type: 'ipv6Brackets', directive: 'listen' },
        'uses `listen` with an IPv6 address in square brackets and no port (such as `[::1]`)',
      ],
    ],
    usesWithout: [[{ type: 'usesWithout', directives: ['a', 'b'], without: 'c' }, 'uses `a` and `b` without `c`']],
    streamNoHandler: [[{ type: 'streamNoHandler' }, 'a `server` in `stream` with no `proxy_pass`, `return` or `pass`']],
    longLocation: [[{ type: 'longLocation' }, 'uses a `location` with a path longer than 255 bytes (not a regex)']],
    rewriteCaptures: [[{ type: 'rewriteCaptures' }, 'uses `rewrite` with two or more captures (such as `$1$2`) in the replacement']],
    rewriteEscapes: [[{ type: 'rewriteEscapes' }, 'uses `rewrite`']],
    sharesSum100: [[{ type: 'sharesSum100' }, 'uses `split_clients`']],
    mapRegex: [[{ type: 'mapRegex' }, 'uses a `map` with a regular expression (`~`) key']],
    missingDir: [[{ type: 'missingDir', directive: 'proxy_temp_path' }, '`proxy_temp_path` naming a directory that does not exist']],
    together: [
      [
        {
          type: 'together',
          all: [
            { type: 'uses', directive: 'proxy_pass' },
            { type: 'usesWith', directive: 'proxy_buffering', args: 'off' },
          ],
        },
        'uses `proxy_pass` and `proxy_buffering off` in the same location',
      ],
    ],
    http2: [[{ type: 'http2' }, 'a `server` with HTTP/2 turned on (`listen ... http2` or `http2 on;`)']],
    mailProtocol: [[{ type: 'mailProtocol', protocol: 'imap' }, '`mail` serving IMAP']],
    any: [[{ type: 'any' }, 'every configuration']],
  }

  it.each(flat(cases))('%j', (k, text) => {
    expect(en.condText(withCondition(k))).toBe(text)
  })

  it.each([
    [
      { type: 'param', directive: 'listen', parameter: 'quic', block: 'server' },
      '`server` の中の `listen` に `quic` パラメータを指定した設定',
    ],
    [{ type: 'mailProtocol', protocol: 'smtp' }, '`mail` で SMTP を受ける設定'],
    [
      { type: 'together', all: [{ type: 'uses', directive: 'proxy_pass' }, { type: 'proxyPassUri' }] },
      `同じ location で \`proxy_pass\` と ${ja.t.cond.proxyPassUriPart} を使う設定`,
    ],
  ] satisfies [Condition, string][])('ja: %j', (k, text) => {
    expect(ja.condText(withCondition(k))).toBe(text)
  })
})

describe('partText', () => {
  const cases: ByType<Part> = {
    uses: [[{ type: 'uses', directive: 'proxy_pass' }, '`proxy_pass`']],
    usesWith: [[{ type: 'usesWith', directive: 'proxy_buffering', args: 'off' }, '`proxy_buffering off`']],
    proxyPassUri: [[{ type: 'proxyPassUri' }, '`proxy_pass` with a path after the address']],
  }

  it.each(flat(cases))('%j', (p, text) => {
    expect(en.partText(p)).toBe(text)
  })
})

describe('connText', () => {
  const cases: ByType<ConnResult> = {
    closed: [[{ type: 'closed' }, 'no answer (connection closed)']],
    closedAfter: [
      [{ type: 'closedAfter', answered: 1 }, 'only the first command answered, then the connection closed'],
      [{ type: 'closedAfter', answered: 2 }, 'only the first 2 commands answered, then the connection closed'],
    ],
    answered: [
      [{ type: 'answered', count: 10, sent: noops }, 'all ten `NOOP` commands answered'],
      [{ type: 'answered', count: 3, sent: ['EHLO', 'NOOP', 'NOOP', 'QUIT'] }, 'only the first 3 commands answered'],
      [{ type: 'answered', count: 2, sent: ['NOOP', 'NOOP', 'NOOP'] }, 'only the first 2 commands answered'],
      [{ type: 'answered', count: 13, sent: Array.from({ length: 13 }, () => 'NOOP') }, 'all 13 answered'],
    ],
    imapTag: [
      [{ type: 'imapTag', tag: 3, sent: ['NOOP', 'NOOP', 'LOGOUT'] }, 'all three answered'],
      [{ type: 'imapTag', tag: 1, sent: ['NOOP', 'NOOP', 'LOGOUT'] }, 'only the first command answered'],
    ],
    responses: [
      [{ type: 'responses', count: 2 }, 'the next request on the same connection is answered too'],
      [{ type: 'responses', count: 1 }, 'the connection is closed after the first response'],
    ],
    backendClose: [
      [{ type: 'backendClose', how: 'nginx' }, 'nginx closes the connection to the backend after the response'],
      [{ type: 'backendClose', how: 'reset' }, '`backend-close reset`'],
    ],
  }

  it.each(flat(cases))('%j', (r, text) => {
    expect(en.connText(r)).toBe(text)
  })

  it.each([
    [{ type: 'closedAfter', answered: 1 }, '1 つ目のコマンドにだけ応答したあと接続を閉じる'],
    [{ type: 'answered', count: 10, sent: noops }, '10 個の `NOOP` すべてに応答'],
    [{ type: 'imapTag', tag: 3, sent: ['NOOP', 'NOOP', 'LOGOUT'] }, '3 つすべてに応答'],
    [{ type: 'imapTag', tag: 1, sent: ['NOOP', 'NOOP', 'LOGOUT'] }, '1 つ目のコマンドにだけ応答'],
    [{ type: 'answered', count: 2, sent: ['EHLO', 'NOOP', 'QUIT'] }, '最初の 2 つのコマンドにだけ応答'],
  ] satisfies [ConnResult, string][])('ja: %j', (r, text) => {
    expect(ja.connText(r)).toBe(text)
  })
})

describe('the mail tests that send commands together', () => {
  it('reads the commands sent together from the test lines', () => {
    expect(change('mail-imap-pipelining').after.result).toEqual({ type: 'imapTag', tag: 3, sent: ['NOOP', 'NOOP', 'LOGOUT'] })
    expect(change('smtp-pipelining-full-buffer').after.result).toEqual({ type: 'answered', count: 10, sent: noops })
  })

  // The sentences as the site showed them before the text moved into src/text.ts.
  it.each([
    [
      'mail-imap-pipelining',
      'en',
      '`mail` serving IMAP, an IMAP connection that sends `NOOP`, `NOOP` and `LOGOUT` together without waiting for answers: only the first command answered → all three answered',
    ],
    [
      'mail-imap-pipelining',
      'ja',
      '`mail` で IMAP を受ける設定で、応答を待たずに `NOOP`、`NOOP`、`LOGOUT` をまとめて送る IMAP の接続：1 つ目のコマンドにだけ応答 → 3 つすべてに応答',
    ],
    [
      'smtp-pipelining-full-buffer',
      'en',
      '`mail` serving SMTP, SMTP commands sent together without waiting for answers, longer in total than `smtp_client_buffer`: only the first command answered, then the connection closed → all ten `NOOP` commands answered',
    ],
    [
      'smtp-pipelining-full-buffer',
      'ja',
      '`mail` で SMTP を受ける設定で、応答を待たずにまとめて送った、合わせて `smtp_client_buffer` より長い SMTP コマンド：1 つ目のコマンドにだけ応答したあと接続を閉じる → 10 個の `NOOP` すべてに応答',
    ],
  ] as const)('%s (%s)', (id, L, text) => {
    const x = L === 'en' ? en : ja
    const c = change(id)
    expect(x.sentence(c)).toBe(text)
    expect(x.outcome(c)).toBe(text.slice(text.indexOf(x.t.col) + x.t.col.length))
  })
})

describe('every change', () => {
  it.each(changes.flatMap((c) => (['en', 'ja'] as const).map((L) => [c.id, L, c] as const)))('%s (%s)', (_, L, c) => {
    const x = L === 'en' ? en : ja
    for (const s of [x.title(c), x.sentence(c)]) {
      expect(s.trim()).not.toBe('')
      expect(s).not.toMatch(/undefined|NaN|\[object Object\]/)
    }
  })
})

describe('the change count', () => {
  it.each([
    [0, '0 changes'],
    [1, '1 change'],
    [2, '2 changes'],
    [7, '7 changes'],
  ])('%i (en)', (n, text) => {
    expect(en.t.cnt(n, 9)).toBe(text)
    expect(en.t.cnt0(n)).toBe(text)
  })
})
