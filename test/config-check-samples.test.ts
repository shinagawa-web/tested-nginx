// The sample configurations of test/fixtures/config-check (see its README.md), meant to be tried on the
// config check page (#207), and what twinx's engine answers for each, through src/engine-node.ts.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { dropTerminalLines, splitFiles } from '../src/config'
import { check } from '../src/engine-node'

type Answer = ReturnType<typeof check>
type Message = Answer['notes'][number]

const root = fileURLToPath(new URL('fixtures/config-check', import.meta.url))
// The start log is not pinned: the page does not show it.
const answer = (a: Partial<Answer>): Answer => ({
  error: null,
  notes: [],
  warnings: [],
  ignored: [],
  conflicts: [],
  advice: [],
  start: expect.any(Array) as Answer['start'],
  refused: false,
  wrapped: false,
  ...a,
})
const at = (file: string | null, line: number | null, message: string): Message => ({ message, file, line })
// A place in a folder sample, given as /etc/nginx.
const etc = (file: string, line: number, message: string) => at(`/etc/nginx/${file}`, line, message)
// Every folder's nginx.conf starts with "user nginx;".
const user = etc('nginx.conf', 1, 'not checked: user "nginx" and group "nginx" cannot be looked up here')
const certificate = (line: number, name: string) =>
  etc(
    'conf.d/site.conf',
    line,
    `not checked: file "/etc/nginx/ssl/example.${name.endsWith('key') ? 'key' : 'crt'}" in "${name}" was not given`,
  )

// The folders are given as /etc/nginx, with nginx.conf as the main file.
const folders: { sample: string; nginx: string; answer: Answer }[] = [
  { sample: '01-ok', nginx: '1.30', answer: answer({ notes: [user] }) },
  {
    sample: '02-typo',
    nginx: '1.30',
    answer: answer({
      refused: true,
      error: etc('conf.d/site.conf', 5, 'unknown directive "proxy_pas"'),
      notes: [etc('conf.d/site.conf', 5, 'unknown directive "proxy_pas"; did you mean "proxy_pass"?'), user],
    }),
  },
  {
    sample: '03-unclosed-block',
    nginx: '1.30',
    answer: answer({ refused: true, error: etc('conf.d/site.conf', 8, 'unexpected end of file, expecting "}"') }),
  },
  {
    sample: '04-ssl-on-old-style',
    nginx: '1.24',
    answer: answer({
      warnings: [etc('conf.d/site.conf', 4, 'the "ssl" directive is deprecated, use the "listen ... ssl" directive instead')],
      notes: [
        user,
        etc('conf.d/site.conf', 4, `"ssl on" is accepted by nginx; twinx's server does not run it`),
        certificate(5, 'ssl_certificate'),
        certificate(6, 'ssl_certificate_key'),
      ],
    }),
  },
  {
    sample: '04-ssl-on-old-style',
    nginx: '1.25',
    answer: answer({ refused: true, error: etc('conf.d/site.conf', 4, 'unknown directive "ssl"'), notes: [user] }),
  },
  {
    sample: '04-ssl-on-old-style',
    nginx: '1.30',
    answer: answer({ refused: true, error: etc('conf.d/site.conf', 4, 'unknown directive "ssl"'), notes: [user] }),
  },
  {
    sample: '05-listen-ssl-without-certificate',
    nginx: '1.30',
    answer: answer({
      refused: true,
      error: etc('conf.d/site.conf', 1, 'no "ssl_certificate" is defined for the "listen ... ssl" directive'),
      notes: [user],
    }),
  },
  {
    sample: '06-easy-to-get-wrong',
    nginx: '1.30',
    answer: answer({
      advice: [
        etc('conf.d/site.conf', 11, '"add_header X-Frame-Options" of /etc/nginx/conf.d/site.conf:5 is dropped by the "add_header"'),
        etc(
          'conf.d/site.conf',
          8,
          '"proxy_pass http://127.0.0.1:8080/" in location "/app" of /etc/nginx/conf.d/site.conf:7 sends a request for "/app/x" upstream as "//x", as the location and the URI part disagree about the trailing slash',
        ),
        etc(
          'conf.d/site.conf',
          22,
          'location "~ \\.php$" is never used: location "~ .*" of /etc/nginx/conf.d/site.conf:19 before it matches every URI',
        ),
        etc(
          'conf.d/site.conf',
          7,
          'location "~ .*" of /etc/nginx/conf.d/site.conf:19 answers "/appaa" instead of location "/app": nginx tries the regexes before a prefix without "^~"',
        ),
        etc(
          'conf.d/site.conf',
          10,
          'location "~ .*" of /etc/nginx/conf.d/site.conf:19 answers "/static/aa" instead of location "/static/": nginx tries the regexes before a prefix without "^~"',
        ),
        etc('conf.d/site.conf', 15, '"try_files" of /etc/nginx/conf.d/site.conf:14 is not run when the "if" matches'),
      ],
      notes: [user],
    }),
  },
  {
    sample: '07-duplicate-server-name',
    nginx: '1.30',
    answer: answer({ conflicts: [at(null, null, 'conflicting server name "example.com" on 0.0.0.0:80, ignored')], notes: [user] }),
  },
  {
    sample: '08-lua-and-third-party',
    nginx: '1.30',
    answer: answer({
      refused: true,
      error: etc('conf.d/site.conf', 5, 'unknown directive "content_by_lua_block"'),
      notes: [
        etc('conf.d/site.conf', 5, '"content_by_lua_block" is Lua (lua-nginx-module), which twinx does not run'),
        etc('conf.d/site.conf', 8, 'unknown directive "js_content", perhaps from a third-party module'),
        user,
      ],
    }),
  },
  {
    sample: '09-cannot-judge-in-browser',
    nginx: '1.30',
    answer: answer({
      refused: true,
      error: etc('conf.d/site.conf', 5, 'unknown directive "image_filter"'),
      notes: [
        etc('conf.d/site.conf', 5, '"image_filter" directive is not supported by twinx: it needs libgd'),
        etc('conf.d/site.conf', 8, '"xslt_stylesheet" directive is not supported by twinx: it needs libxslt'),
        user,
      ],
    }),
  },
  {
    sample: '10-regex-not-readable',
    nginx: '1.30',
    answer: answer({
      refused: true,
      error: etc(
        'conf.d/site.conf',
        4,
        'pcre2_compile() failed: a conditional group is not supported by twinx in "^/(a)?(?(1)b|c)$" at "(1)b|c)$"',
      ),
      notes: [user],
    }),
  },
  {
    sample: '11-http2-on-listen',
    nginx: '1.24',
    answer: answer({ notes: [user, certificate(4, 'ssl_certificate'), certificate(5, 'ssl_certificate_key')] }),
  },
  ...['1.25', '1.30'].map((nginx) => ({
    sample: '11-http2-on-listen',
    nginx,
    answer: answer({
      warnings: [etc('conf.d/site.conf', 2, 'the "listen ... http2" directive is deprecated, use the "http2" directive instead')],
      notes: [user, certificate(4, 'ssl_certificate'), certificate(5, 'ssl_certificate_key')],
    }),
  })),
  {
    sample: '12-include-not-given',
    nginx: '1.30',
    answer: answer({ notes: [etc('nginx.conf', 12, 'include "/etc/nginx/sites-enabled/*" not read: no matching file was given'), user] }),
  },
  {
    sample: '13-directive-in-wrong-place',
    nginx: '1.30',
    answer: answer({ refused: true, error: etc('conf.d/site.conf', 6, '"try_files" directive is not allowed here'), notes: [user] }),
  },
]

// The paste files are given as { 'nginx.conf': text }; the nginx -T ones are split as the upgrade form does
// (dropTerminalLines, then splitFiles), into the files listed in split, the first of them the main file.
const pastes: { sample: string; split?: string[]; answer: Answer }[] = [
  { sample: 'a-fragment-server-only.conf', answer: answer({ wrapped: true }) },
  { sample: 'b-fragment-location-only.conf', answer: answer({ wrapped: true }) },
  {
    sample: 'c-nginx-T-output.txt',
    split: ['/etc/nginx/nginx.conf', '/etc/nginx/mime.types', '/etc/nginx/conf.d/site.conf'],
    answer: answer({}),
  },
  {
    sample: 'd-nginx-T-with-error.txt',
    split: ['/etc/nginx/nginx.conf', '/etc/nginx/conf.d/site.conf'],
    answer: answer({ refused: true, error: at('/etc/nginx/conf.d/site.conf', 6, 'unexpected "}"') }),
  },
  {
    sample: 'e-nested-too-deep.conf',
    answer: answer({ refused: true, error: at('nginx.conf', 35, 'blocks are nested too deeply to be read here') }),
  },
  { sample: 'f-empty.conf', answer: answer({ wrapped: true }) },
]

describe('the folders, as /etc/nginx', () => {
  it('has a case for every folder', () => {
    const samples = readdirSync(root).filter((n) => n !== 'paste' && n !== 'README.md')
    expect([...new Set(folders.map((f) => f.sample))]).toEqual(samples.sort())
  })

  it.each(folders)('$sample at $nginx', ({ sample, nginx, answer }) => {
    const base = join(root, sample, 'nginx')
    const files = Object.fromEntries(
      readdirSync(base, { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => join(d.parentPath, d.name))
        .map((path) => [`/etc/nginx/${relative(base, path)}`, readFileSync(path, 'utf8')]),
    )
    expect(Object.keys(files).sort()).toEqual(['/etc/nginx/conf.d/site.conf', '/etc/nginx/mime.types', '/etc/nginx/nginx.conf'])
    expect(check(files, '/etc/nginx/nginx.conf', nginx)).toEqual(answer)
  })
})

describe('the paste files, at 1.30', () => {
  it('has a case for every file', () => {
    expect(pastes.map((p) => p.sample)).toEqual(readdirSync(join(root, 'paste')).sort())
  })

  it.each(pastes)('$sample', ({ sample, split, answer }) => {
    const text = readFileSync(join(root, 'paste', sample), 'utf8')
    const files = split ? splitFiles(dropTerminalLines(text)) : [{ path: 'nginx.conf', text }]
    expect(files.map((f) => f.path)).toEqual(split ?? ['nginx.conf'])
    expect(check(Object.fromEntries(files.map((f) => [f.path, f.text])), files[0].path, '1.30')).toEqual(answer)
  })
})
