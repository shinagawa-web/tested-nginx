import { directives, type Files, parse } from '@shinagawa-web/twinx-engine'
import { describe, expect, it, vi } from 'vitest'
import { checkView } from '../src/check-view'
import { checked } from '../src/checked'
import { check, checkByEngine } from '../src/engine-node'
import type { AliasExplanation } from '../src/explain-alias'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)

const above = (line: number, fixed: string | null, more: Partial<AliasExplanation> = {}): AliasExplanation => ({
  kind: 'alias',
  cause: 'above',
  file: main,
  line,
  location: '/a',
  alias: '/srv/pub/',
  request: '/a../',
  path: '/srv/',
  fixed,
  redirect: fixed === null ? null : 'location = /a { return 301 /a/; }',
  ...more,
})
const joined = (line: number, fixed: string | null, more: Partial<AliasExplanation> = {}): AliasExplanation => ({
  kind: 'alias',
  cause: 'joined',
  file: main,
  line,
  location: '/b/',
  alias: '/srv/pub',
  request: '/b/x.html',
  path: '/srv/pubx.html',
  fixed,
  redirect: null,
  ...more,
})

describe.each(['1.18', '1.30'])('a location and its alias of which one ends in a slash, on nginx %s', (nginx) => {
  it.each<{ what: string; text: string; found: AliasExplanation[] }>([
    { what: 'the alias', text: inServer('location /a {\nalias /srv/pub/;\n}'), found: [above(4, 'location /a/ {')] },
    { what: 'all on one line', text: inServer('location /a { alias /srv/pub/; }'), found: [above(4, 'location /a/ { alias /srv/pub/; }')] },
    { what: '^~', text: inServer('location ^~ /a {\nalias /srv/pub/;\n}'), found: [above(4, 'location ^~ /a/ {')] },
    { what: '^~ without a space', text: inServer('location ^~/a {\nalias /srv/pub/;\n}'), found: [above(4, 'location ^~/a/ {')] },
    {
      what: 'quotes',
      text: inServer('location "/a" {\nalias "/srv/pub/";\n}'),
      found: [above(4, 'location "/a/" {', { redirect: 'location = "/a" { return 301 "/a/"; }' })],
    },
    { what: 'try_files', text: inServer('location /a {\nalias /srv/pub/;\ntry_files $uri =404;\n}'), found: [above(4, 'location /a/ {')] },
    { what: 'autoindex', text: inServer('location /a {\nautoindex on;\nalias /srv/pub/;\n}'), found: [above(4, 'location /a/ {')] },
    {
      what: 'a nested regex location',
      text: inServer('location /a {\nalias /srv/pub/;\nlocation ~ \\.txt$ { expires 1d; }\n}'),
      found: [above(4, 'location /a/ {')],
    },
    {
      what: 'a folder at the top',
      text: inServer('location /a {\nalias /static/;\n}'),
      found: [above(4, 'location /a/ {', { alias: '/static/', path: '/' })],
    },
    {
      what: 'a variable before the last folder',
      text: inServer('set $r /srv;\nlocation /a {\nalias $r/a/;\n}'),
      found: [above(5, 'location /a/ {', { alias: '$r/a/', path: '$r/' })],
    },
    {
      what: 'a variable as the last folder',
      text: inServer('set $r /srv;\nlocation /a {\nalias $r/;\n}'),
      found: [above(5, 'location /a/ {', { alias: '$r/', path: '$r/../' })],
    },
    {
      what: 'a relative alias',
      text: inServer('location /a {\nalias html/;\n}'),
      found: [above(4, 'location /a/ {', { alias: 'html/', path: 'html/../' })],
    },
    {
      what: 'a location with the slash beside it',
      text: inServer('location /a {\nalias /srv/pub/;\n}\nlocation /a/ { }'),
      found: [above(5, 'alias /srv/pub;', { redirect: null })],
    },
    {
      what: 'an exact location beside it',
      text: inServer('location /a {\nalias /srv/pub/;\n}\nlocation = /a { return 404; }'),
      found: [above(4, 'location /a/ {', { redirect: null })],
    },
    {
      what: 'a path on the next line',
      text: inServer('location\n/a {\nalias /srv/pub/;\n}'),
      found: [above(4, null)],
    },
    { what: 'the location', text: inServer('location /b/ {\nalias /srv/pub;\n}'), found: [joined(5, 'alias /srv/pub/;')] },
    {
      what: 'the location, with quotes around the alias',
      text: inServer("location /b/ {\nalias '/srv/pub';\n}"),
      found: [joined(5, "alias '/srv/pub/';")],
    },
    {
      what: 'the location /',
      text: inServer('location / {\nalias /srv/dist;\n}'),
      found: [joined(5, 'alias /srv/dist/;', { location: '/', alias: '/srv/dist', request: '/x.html', path: '/srv/distx.html' })],
    },
    {
      what: 'the same location in two servers',
      text: inHttp(
        'server {\nlisten 81;\nlocation /a {\nalias /srv/pub/;\n}\n}\nserver {\nlisten 82;\nlocation /a {\nalias /srv/pub/;\n}\nlocation /a/ { }\n}',
      ),
      found: [above(5, 'location /a/ {'), above(12, 'alias /srv/pub;', { redirect: null })],
    },
    {
      what: 'nested locations',
      text: inServer('location /n {\nlocation /n/b/ {\nalias /srv/pub;\n}\nlocation /n/a {\nalias /srv/pub/;\n}\n}'),
      found: [
        joined(6, 'alias /srv/pub/;', { location: '/n/b/', request: '/n/b/x.html' }),
        above(8, 'location /n/a/ {', { location: '/n/a', request: '/n/a../', redirect: 'location = /n/a { return 301 /n/a/; }' }),
      ],
    },
    {
      what: 'names that are not ASCII',
      text: inServer('location /あ {\nalias /srv/い/;\n}'),
      found: [
        above(4, 'location /あ/ {', {
          location: '/あ',
          alias: '/srv/い/',
          request: '/あ../',
          redirect: 'location = /あ { return 301 /あ/; }',
        }),
      ],
    },
  ])('is reported: $what', ({ text, found }) => {
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.aliases).toEqual(found)
      expect(checkView(answer)).toMatchObject({ state: 'accepted', aliases: found })
    }
  })

  it.each([
    { what: 'both end in a slash', body: 'location /a/ { alias /srv/pub/; }' },
    { what: 'neither ends in a slash', body: 'location /a { alias /srv/pub; }' },
    { what: 'the location ends in a dot', body: 'location /l. { alias /srv/pub/; }' },
    { what: 'the alias is /', body: 'location /a { alias /; }' },
    { what: 'the alias ends in a variable', body: 'set $r /srv/pub/;\nlocation /a { alias $r; }\nlocation /b/ { alias /srv/${r}; }' },
    { what: 'the alias names a file', body: 'location /b/ { alias /srv/index.html; }' },
    { what: 'the location returns', body: 'location /a { alias /srv/pub/; return 404; }\nlocation /b/ { alias /srv/pub; return 404; }' },
    { what: 'the location passes on', body: 'location /a { alias /srv/pub/; proxy_pass http://127.0.0.1; }' },
    { what: 'the location is internal', body: 'location /a { internal; alias /srv/pub/; }' },
    { what: 'the location is closed to all', body: 'location /a { deny all; alias /srv/pub/; }' },
    { what: 'a longer location covers the request', body: 'location /a { alias /srv/pub/; }\nlocation /a.. { return 404; }' },
    { what: 'the location is a regex', body: 'location ~ /a { alias /srv/pub/; }' },
    { what: 'the location is exact', body: 'location = /a { alias /srv/pub/; }\nlocation = /b/ { alias /srv/pub; }' },
    { what: 'the location has root', body: 'location /a { root /srv/pub/; }' },
  ])('is not reported when $what', ({ body }) => {
    const answer = answerOf(inServer(body), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('aliases')
    expect(checkView(answer).aliases).toEqual([])
  })

  it('is reported once in a file that two servers include', () => {
    const files = {
      [main]: inHttp('server { listen 81; include a.conf; }\nserver { listen 82; include a.conf; }'),
      'a.conf': 'location /b/ {\nalias /srv/pub;\n}\nlocation /a {\nalias /srv/pub/;\n}\n',
    }
    expect(answerOf(files, nginx).aliases).toEqual([
      joined(2, 'alias /srv/pub/;', { file: 'a.conf' }),
      above(4, 'location /a/ {', { file: 'a.conf' }),
    ])
  })

  it.each(['gzip maybe;\nlocation /a {\nalias /srv/pub/;\n}', 'location /a {\nalias /srv/pub/;\n}\ngzip maybe;'])(
    'is reported next to an unrelated error: %j',
    (body) => {
      const answer = answerOf(inServer(body), nginx)
      expect(answer.error?.message).toContain('gzip')
      expect(checkView(answer).state).toBe('refused')
      expect(answer.aliases).toEqual([above(body.startsWith('gzip') ? 5 : 4, 'location /a/ {')])
    },
  )

  it('is not reported when the text does not parse', () => {
    expect(answerOf(inServer('location /a {\nalias /srv/pub/;\n'), nginx)).not.toHaveProperty('aliases')
  })
})

it('gives no fix past the checks it takes', () => {
  const spy = vi.fn<typeof check>(check)
  const text = inServer(Array.from({ length: 30 }, (_, i) => `location /b${i}/ {\nalias /srv/pub;\n}`).join('\n'))
  const { aliases = [] } = checked({ check: spy, parse, directives }, { [main]: text }, main, '1.30')
  expect(aliases.map(({ fixed }) => fixed !== null)).toEqual(Array.from({ length: 30 }, (_, i) => i < 20))
  expect(spy).toHaveBeenCalledTimes(21)
})
