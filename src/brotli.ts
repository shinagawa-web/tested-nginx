// Judges the directives of the brotli module (google/ngx_brotli), which the engine does not know, as nginx 1.30 does.
import type { Directive, Message } from '@shinagawa-web/twinx-engine'

const FILTER = 'ngx_http_brotli_filter_module.so'
const STATIC = 'ngx_http_brotli_static_module.so'

/** The file that load_module must name for each directive. */
export const BROTLI_FILES: ReadonlyMap<string, string> = new Map([
  ['brotli', FILTER],
  ['brotli_buffers', FILTER],
  ['brotli_types', FILTER],
  ['brotli_comp_level', FILTER],
  ['brotli_window', FILTER],
  ['brotli_min_length', FILTER],
  ['brotli_static', STATIC],
])

type Place = 'main' | 'events' | 'http' | 'server' | 'location' | 'if in server' | 'if in location' | 'limit_except' | 'other'

// The blocks that hold directives, by the place they are in. No other block is read: it holds data (map, types, geo),
// or nginx refuses the block itself before it reads the inside.
const BLOCKS: Record<Place, Record<string, Place>> = {
  main: { events: 'events', http: 'http', stream: 'other', mail: 'other' },
  events: {},
  http: { server: 'server', upstream: 'other' },
  server: { location: 'location', if: 'if in server' },
  location: { location: 'location', if: 'if in location', limit_except: 'limit_except' },
  'if in server': { if: 'if in server' },
  'if in location': { if: 'if in location' },
  limit_except: {},
  // stream and mail, and the blocks in them.
  other: { server: 'other', upstream: 'other' },
}

const PLACES: Place[] = ['http', 'server', 'location']

const MAX = 2n ** 63n - 1n

/** ngx_atoi: null when it is not a number. */
const numberOf = (s: string): bigint | null => {
  if (!/^[0-9]+$/.test(s)) return null
  const n = BigInt(s)
  return n > MAX ? null : n
}

/** ngx_parse_size: null when it is not a size. */
const sizeOf = (s: string): bigint | null => {
  const unit = /[km]$/i.exec(s)?.[0].toLowerCase()
  const n = numberOf(unit ? s.slice(0, -1) : s)
  if (n === null) return null
  const size = n * (unit === 'k' ? 1024n : unit === 'm' ? 1024n ** 2n : 1n)
  return size > MAX ? null : size
}

const WINDOWS = new Set(Array.from({ length: 15 }, (_, i) => 1024n << BigInt(i)))

/** What nginx says of the value, or null. The number of arguments is already right. */
const valueError = (name: string, args: string[]): string | null => {
  const [value] = args
  switch (name) {
    case 'brotli':
      return /^(?:on|off)$/i.test(value) ? null : `invalid value "${value}" in "brotli" directive, it must be "on" or "off"`
    case 'brotli_static':
      return /^(?:on|off|always)$/i.test(value) ? null : `invalid value "${value}"`
    case 'brotli_comp_level': {
      const level = numberOf(value)
      if (level === null) return '"brotli_comp_level" directive invalid number'
      return level > 11n ? 'value must be between 0 and 11' : null
    }
    case 'brotli_window': {
      const size = sizeOf(value)
      if (size === null) return '"brotli_window" directive invalid value'
      if (WINDOWS.has(size)) return null
      return '"brotli_window" directive must be 1k, 2k, 4k, 8k, 16k, 32k, 64k, 128k, 256k, 512k, 1m, 2m, 4m, 8m or 16m'
    }
    case 'brotli_min_length':
      return sizeOf(value) === null ? '"brotli_min_length" directive invalid value' : null
    case 'brotli_buffers':
      return numberOf(value) && sizeOf(args[1]) ? null : '"brotli_buffers" directive invalid value'
    default:
      return null
  }
}

const rightCount = (name: string, count: number) => (name === 'brotli_types' ? count >= 1 : count === (name === 'brotli_buffers' ? 2 : 1))

/** What one block has set so far. */
type Block = { place: Place; set: Set<string>; types: Set<string>; allTypes: boolean }

const errorOf = ({ name, args, block }: Directive, within: Block): string | null => {
  if (!PLACES.includes(within.place) && !(name === 'brotli' && within.place === 'if in location'))
    return `"${name}" directive is not allowed here`
  if (block) return `directive "${name}" is not terminated by ";"`
  if (!rightCount(name, args.length)) return `invalid number of arguments in "${name}" directive`
  if (name !== 'brotli_types' && within.set.has(name)) return `"${name}" directive is duplicate`
  return valueError(name, args)
}

/** Adds the types to those of the block, and returns the ones already there. After a "*" nginx reads no more types. */
const addTypes = (args: string[], within: Block): string[] => {
  const twice: string[] = []
  for (const arg of args) {
    if (arg === '*') within.allTypes = true
    if (within.allTypes) break
    const type = arg.replace(/[A-Z]/g, (c) => c.toLowerCase())
    if (within.types.has(type)) twice.push(type)
    within.types.add(type)
  }
  return twice
}

export type BrotliAnswer = { error: Message | null; warnings: Message[] }

/**
 * The first error in reading order, and the warnings before it. Only the directives whose file is in loaded (file
 * names without a folder) are judged. The line is where a directive starts, as in the engine's own messages; nginx
 * gives the line where it ends.
 */
export const judgeBrotli = (directives: Directive[], loaded: ReadonlySet<string>): BrotliAnswer => {
  const warnings: Message[] = []
  const walk = (list: Directive[], place: Place): Message | null => {
    // text/html is always compressed, so nginx starts the list with it.
    const within: Block = { place, set: new Set(), types: new Set(['text/html']), allTypes: false }
    for (const directive of list) {
      const { name, args, block, at } = directive
      const file = BROTLI_FILES.get(name)
      if (file !== undefined) {
        if (!loaded.has(file)) continue
        const message = errorOf(directive, within)
        if (message !== null) return { message, ...at }
        within.set.add(name)
        if (name === 'brotli_types')
          warnings.push(...addTypes(args, within).map((type) => ({ message: `duplicate MIME type "${type}"`, ...at })))
      } else if (block && Object.hasOwn(BLOCKS[place], name)) {
        const error = walk(block, BLOCKS[place][name])
        if (error) return error
      }
    }
    return null
  }
  const error = walk(directives, 'main')
  return { error, warnings }
}
