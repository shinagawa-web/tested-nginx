// What src/brotli.ts says of the brotli directives, against what nginx itself said (test/fixtures/brotli).
import { describe, expect, it } from 'vitest'
import { type BrotliAnswer, judgeBrotli } from '../src/brotli'
import { parse } from '../src/engine-node'
import cases from './fixtures/brotli/nginx-t.json'

const judge = (files: Record<string, string>): BrotliAnswer => {
  const parsed = parse(files, 'nginx.conf')
  if ('error' in parsed) throw new Error(parsed.error.message)
  const loaded = parsed.directives.filter((d) => d.name === 'load_module').map((d) => d.args[0].replace(/^.*\//, ''))
  return judgeBrotli(parsed.directives, new Set(loaded))
}
const at = (line: number, message: string, file = 'nginx.conf') => ({ message, file, line })
const accepted: BrotliAnswer = { error: null, warnings: [] }

// The cases where nginx's error is not about a brotli directive it knows: what nginx says, and what the function gives.
const NOT_BROTLI: Record<string, { nginx: string; ours: BrotliAnswer }> = {
  'map brotli_buffers': { nginx: 'invalid number of the map parameters', ours: accepted },
  'brotli error after nginx error': {
    nginx: 'invalid value "yes" in "gzip" directive, it must be "on" or "off"',
    ours: { error: at(6, 'invalid value "yes" in "brotli" directive, it must be "on" or "off"'), warnings: [] },
  },
  'only filter, static used': { nginx: 'unknown directive "brotli_static"', ours: accepted },
  'only static, filter used': { nginx: 'unknown directive "brotli"', ours: accepted },
  'none loaded': { nginx: 'unknown directive "brotli"', ours: accepted },
  'loaded twice': { nginx: 'module "ngx_http_brotli_filter_module" is already loaded', ours: accepted },
}

describe('the cases nginx was run with', () => {
  it('has every case of NOT_BROTLI once', () => {
    const names = cases.map((c) => c.name).filter((name) => Object.hasOwn(NOT_BROTLI, name))
    expect(names.toSorted()).toEqual(Object.keys(NOT_BROTLI).toSorted())
  })

  it.each(cases.filter((c) => !Object.hasOwn(NOT_BROTLI, c.name)))('says what nginx says: $name', ({ conf, error, warnings }) => {
    expect(judge({ 'nginx.conf': conf })).toEqual({
      error: error && at(error.line, error.message),
      warnings: warnings.map((w) => at(w.line, w.message)),
    })
  })

  it.each(cases.filter((c) => Object.hasOwn(NOT_BROTLI, c.name)))('leaves the error to others: $name', ({ name, conf, error }) => {
    expect(error?.message).toBe(NOT_BROTLI[name].nginx)
    expect(judge({ 'nginx.conf': conf })).toEqual(NOT_BROTLI[name].ours)
  })
})

// Written from nginx's source, then run on the same nginx too (they are not in nginx-t.json).
describe('what the cases lack', () => {
  const LOAD = 'load_module modules/ngx_http_brotli_filter_module.so;'
  const http = (inside: string) => `${LOAD}\nevents {}\nhttp {\n${inside}\n}\n`

  it('reads an included file as part of the block that includes it', () => {
    const files = { 'nginx.conf': http('include a.conf;\nbrotli on;'), 'a.conf': '\nbrotli on;\n' }
    expect(judge(files).error).toEqual(at(5, '"brotli" directive is duplicate'))
    expect(judge({ ...files, 'a.conf': '\nbrotli yes;\n' }).error).toEqual(
      at(2, 'invalid value "yes" in "brotli" directive, it must be "on" or "off"', 'a.conf'),
    )
  })

  it('takes each location, and each if in one, as a block of its own', () => {
    const inner = (last: string) =>
      judge({
        'nginx.conf': http(`server {\nlocation / {\nbrotli on;\nlocation /a {\nbrotli on;\nif ($uri) {\nbrotli on;\n${last}\n}\n}\n}\n}`),
      })
    expect(inner('')).toEqual(accepted)
    expect(inner('brotli off;').error).toEqual(at(11, '"brotli" directive is duplicate'))
    expect(inner('brotli_types a/b;').error).toEqual(at(11, '"brotli_types" directive is not allowed here'))
  })

  it('gives the warnings before the error, and not those after it', () => {
    expect(judge({ 'nginx.conf': http('brotli_types text/html;\nbrotli yes;\nbrotli_types text/html;') })).toEqual({
      error: at(5, 'invalid value "yes" in "brotli" directive, it must be "on" or "off"'),
      warnings: [at(4, 'duplicate MIME type "text/html"')],
    })
  })

  it('reads no types after a "*"', () => {
    expect(judge({ 'nginx.conf': http('brotli_types a/b * a/b;\nbrotli_types a/b;') })).toEqual(accepted)
  })

  it.each([
    ['9223372036854775807', true],
    ['9223372036854775808', false],
    ['9007199254740991k', true],
    ['9007199254740992k', false],
    ['8796093022207m', true],
    ['8796093022208m', false],
  ])('takes a size up to the largest nginx can hold: %s', (size, fits) => {
    const error = fits ? null : at(4, '"brotli_min_length" directive invalid value')
    expect(judge({ 'nginx.conf': http(`brotli_min_length ${size};`) })).toEqual({ error, warnings: [] })
  })
})
