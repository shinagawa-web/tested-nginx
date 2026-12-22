// What the worker of the config check (app/engine-worker.ts) answers to a check (#207): the engine's check, with
// the main file always judged as a whole nginx.conf (decided 2026-12-22), what nginx says of the brotli directives
// (src/brotli.ts), and what src/check-view.ts needs to know of the directives themselves, so that the tree of the
// configuration stays in the worker.
import type { CheckAnswer, Directive, Files, Message, ParseAnswer, Place } from '@shinagawa-web/twinx-engine'
import { judgeBrotli } from './brotli'
import { fileName, loadsUnknownModule } from './modules'

type FromTree = {
  /** The path of every load_module, as written. */
  loaded: string[]
  /** The directives of the geoip module, with their places: the engine accepts them and does not say so. */
  geoip: { name: string; file: string | null; line: number | null }[]
}
/** The variables that only a module this site does not know can define, each once, where the engine met it first. */
type Variables = { name: string; file: string | null; line: number | null }[]
export type Checked = CheckAnswer & FromTree & { variables: Variables }

type Engine = {
  check: (files: Files, main: string, nginx: string) => CheckAnswer
  parse: (files: Files, main: string, nginx: string) => ParseAnswer
}

// Put after the text, not before it: the line numbers stay, and load_module must come before events.
const EVENTS = '\nevents {}\n'
const withEvents = (text: Files[string]): Files[string] =>
  typeof text === 'string' ? text + EVENTS : [...text, ...new TextEncoder().encode(EVENTS)]

const GEOIP = new Set(['geoip_country', 'geoip_city', 'geoip_org', 'geoip_proxy', 'geoip_proxy_recursive'])
// The blocks that hold directives. The entries of map, geo, types and the like are data, and so is the inside of a
// block nginx does not know.
const CONTEXTS = new Set(['events', 'http', 'server', 'location', 'if', 'limit_except', 'upstream', 'stream', 'mail'])

const walk = (directives: Directive[], found: FromTree): FromTree => {
  for (const { name, args, block, at } of directives) {
    if (name === 'load_module' && args.length > 0) found.loaded.push(args[0])
    else if (GEOIP.has(name)) found.geoip.push({ name, file: at.file, line: at.line })
    else if (block && CONTEXTS.has(name)) walk(block, found)
  }
  return found
}

// An include of a file that was not given is an error of parse, though not of check: such a file is given as an
// empty one, and parse is asked again.
const NOT_GIVEN = /^file "(.+)" was not given$/

/** No directives when parse gives any other error (a syntax error, say) or throws: the check's answer is still shown. */
const treeOf = (engine: Engine, files: Files, main: string, nginx: string): Directive[] => {
  let given = files
  try {
    for (;;) {
      const parsed = engine.parse(given, main, nginx)
      if ('directives' in parsed) return parsed.directives
      const path = NOT_GIVEN.exec(parsed.error.message)?.[1]
      if (path === undefined || Object.hasOwn(given, path)) return []
      given = { ...given, [path]: '' }
    }
  } catch {
    return []
  }
}

const samePlace = (a: Place, b: Place) => a.file === b.file && a.line === b.line

/**
 * Whether nginx meets b before a. The place met first in the tree is the first error; when both have the same place, it
 * is a. An error whose place is not in the tree is one nginx finds after it has read everything.
 */
const comesFirst = (tree: Directive[], b: Message, a: Message): boolean => {
  const first = (list: Directive[]): Message | null => {
    for (const { at, block } of list) {
      const met = samePlace(at, a) ? a : samePlace(at, b) ? b : first(block ?? [])
      if (met) return met
    }
    return null
  }
  return first(tree) === b
}

type Protocol = 'http' | 'stream'

/** Adds the variables, in lower case as nginx keeps them, that the loaded modules define in the block. */
const addVariables = (block: Directive[], protocol: Protocol, loaded: ReadonlySet<string>, found: Set<string>): Set<string> => {
  for (const { name, args, block: inner } of block) {
    let names: string[] = []
    if (name === 'geoip2' && loaded.has(`ngx_${protocol}_geoip2_module.so`)) names = (inner ?? []).map((entry) => entry.name)
    else if ((name === 'js_var' || name === 'js_set') && loaded.has(`ngx_${protocol}_js_module.so`)) names = args.slice(0, 1)
    else if (inner && CONTEXTS.has(name)) addVariables(inner, protocol, loaded, found)
    for (const n of names) if (n.startsWith('$')) found.add(n.slice(1).toLowerCase())
  }
  return found
}

const hasPlace = (list: Directive[], place: Place): boolean =>
  list.some(({ at, block }) => samePlace(at, place) || hasPlace(block ?? [], place))

// The tokens of a configuration: a comment, a quoted word, a sign, or a word, which may have ${name} in it.
const TOKEN = /#[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[;{}]|(?:\\[\s\S]|\$\{|[^\s;{\\])+/g

/** The index after the "{" of the block that starts on the line, or null. */
const insideOf = (text: string, name: string, line: number): number | null => {
  // From the line, not from the top: what is above may be Lua code, which has other tokens.
  let start = 0
  for (let n = 1; n < line; n++) start = text.indexOf('\n', start) + 1
  let words: string[] = []
  for (const { 0: token, index } of text.slice(start).matchAll(TOKEN)) {
    if (token.startsWith('#')) continue
    if (token === '{' && words.length === 1 && words[0].replace(/^(["'])(.*)\1$/, '$2') === name) return start + index + 1
    if (/^[;{}]$/.test(token)) words = []
    else words.push(token)
  }
  return null
}

/**
 * The files with the variable defined right after the "{" of the block, so that no line number moves; null when the
 * "{" is not found. With geo, not map: nginx refuses a map_hash_bucket_size that comes after a map.
 */
const define = (files: Files, variable: string, protocol: Protocol, { file, line }: Place): Files | null => {
  if (file === null || line === null || !Object.hasOwn(files, file)) return null
  const given = files[file]
  // Of bytes, one character for each, so that they come back as they were.
  const text = typeof given === 'string' ? given : Array.from(given, (byte) => String.fromCharCode(byte)).join('')
  const index = insideOf(text, protocol, line)
  if (index === null) return null
  const defined = `${text.slice(0, index)} geo $${variable} { default ""; }${text.slice(index)}`
  return { ...files, [file]: typeof given === 'string' ? defined : Array.from(defined, (c) => c.charCodeAt(0)) }
}

const UNKNOWN_VARIABLE = /^unknown "(\w+)" variable$/
const MAX_CHECKS = 50

/**
 * The answer with the variables that the loaded modules define, which the engine does not know. It stops at its first
 * error, so the files are checked again with the variable defined.
 */
const withVariables = (
  first: CheckAnswer,
  check: (files: Files) => CheckAnswer,
  files: Files,
  tree: Directive[],
  loaded: ReadonlySet<string>,
): { answer: CheckAnswer; variables: Variables } => {
  const variables: Variables = []
  const blocks = tree.flatMap(({ name, block, at }) => {
    if (!block || (name !== 'http' && name !== 'stream')) return []
    const own = addVariables(block, name, loaded, new Set())
    if (name === 'http' && loaded.has('ngx_http_brotli_filter_module.so')) own.add('brotli_ratio')
    return [{ protocol: name as Protocol, block, at, own, added: new Set<string>() }]
  })
  const anyName = loadsUnknownModule([...loaded])
  let answer = first
  for (let checks = 1; checks < MAX_CHECKS; checks++) {
    const { error } = answer
    const name = error && UNKNOWN_VARIABLE.exec(error.message)?.[1].toLowerCase()
    if (!name) break
    // http and stream have their own variables. An error in a map has no place, so it may be of either block.
    const around = blocks.filter((b) => hasPlace(b.block, error))
    const left = (around.length > 0 ? around : blocks).filter((b) => !b.added.has(name))
    const own = left.filter((b) => b.own.has(name))
    const into = own.length > 0 || !anyName ? own : left
    if (into.length === 0) break
    let next: Files | null = files
    for (const b of into) {
      next = next && define(next, name, b.protocol, b.at)
      b.added.add(name)
    }
    if (!next) break
    if (own.length === 0 && !variables.some((v) => v.name === name)) variables.push({ name, file: error.file, line: error.line })
    files = next
    answer = check(files)
  }
  return { answer, variables }
}

/** The answer with what nginx says of the brotli directives, which the engine does not know. */
const withBrotli = (answer: CheckAnswer, tree: Directive[], loaded: ReadonlySet<string>): CheckAnswer => {
  const { error, warnings } = judgeBrotli(tree, loaded)
  const all = warnings.length ? { ...answer, warnings: [...answer.warnings, ...warnings] } : answer
  return error && (!answer.error || comesFirst(tree, error, answer.error)) ? { ...all, error, refused: true } : all
}

/**
 * The engine's check of the files, with the variables of the loaded modules and with this site's own check of the
 * brotli directives. The engine reads a main file with no http, events, stream or mail block as the inside of http or
 * server, and says so with wrapped. With an events block it reads the file as it is, so such a file is checked again
 * with one. When that finds nothing to refuse, the missing events block is the error, in the engine's words for
 * `http {}` alone. The answer is never wrapped. Check runs before parse, so that a parse that breaks the wasm never
 * takes the check's answer with it.
 */
export const checked = (engine: Engine, files: Files, main: string, nginx: string): Checked => {
  const asGiven = engine.check(files, main, nginx)
  const { wrapped } = asGiven
  const given = wrapped ? { ...files, [main]: withEvents(files[main]) } : files
  const whole = wrapped ? engine.check(given, main, nginx) : asGiven
  const tree = treeOf(engine, files, main, nginx)
  const found = walk(tree, { loaded: [], geoip: [] })
  const loaded = new Set(found.loaded.map(fileName))
  const { answer: known, variables } = withVariables(whole, (next) => engine.check(next, main, nginx), given, tree, loaded)
  const answer = { ...withBrotli(known, tree, loaded), ...found, variables }
  // The engine's refused without an error may be only for a directive whose module is loaded: then the missing
  // events block is still what nginx refuses.
  if (!wrapped || answer.error || (answer.refused && found.loaded.length === 0)) return answer
  return { ...answer, error: { message: 'no "events" section in configuration', file: null, line: null }, refused: true }
}
