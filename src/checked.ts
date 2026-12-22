// What the worker of the config check (app/engine-worker.ts) answers to a check (#207): the engine's check, with
// the main file always judged as a whole nginx.conf (decided 2026-12-22), past the directives nginx does not have
// (src/look-past.ts), what nginx says of the brotli directives (src/brotli.ts), and what src/check-view.ts needs to
// know of the directives themselves, so that the tree of the configuration stays in the worker. What nginx says has
// nginx's lines.
import type { CheckAnswer, Directive, Files, Message, NginxDirective, ParseAnswer, Place } from '@shinagawa-web/twinx-engine'
import { judgeBrotli } from './brotli'
import { unjudgedOf } from './check-view'
import { type Explanation, explain } from './explain'
import { changed, CONTEXTS, directivesIn, GEOIP, lookPast, type Statement, statementsOf, stopsAtDirective } from './look-past'
import { fileName, loadsUnknownModule } from './modules'

type FromTree = {
  /** The path of every load_module, as written. */
  loaded: string[]
  /** The directives of the geoip module, with their places: the engine has no note for them. */
  geoip: { name: string; file: string | null; line: number | null }[]
}
/** The variables that only a module this site does not know can define, each once, where it is first used. */
type Variables = { name: string; file: string | null; line: number | null }[]
type Judged = CheckAnswer & FromTree & { variables: Variables }
/** explanation is there only when the cause of the error was found. */
export type Checked = Judged & { explanation?: Explanation }

type Engine = {
  check: (files: Files, main: string, nginx: string) => CheckAnswer
  parse: (files: Files, main: string, nginx: string) => ParseAnswer
  directives: (nginx: string) => NginxDirective[]
}

// Put after the text, not before it: the line numbers stay, and load_module must come before events.
const EVENTS = '\nevents {}\n'
const withEvents = (text: Files[string]): Files[string] =>
  typeof text === 'string' ? text + EVENTS : [...text, ...new TextEncoder().encode(EVENTS)]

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

/** The tree, or parse's error; null for one that has no place, and when parse throws. */
type Parsed = { tree: Directive[]; error: null } | { tree: null; error: Message | null }

const treeOf = (engine: Engine, files: Files, main: string, nginx: string): Parsed => {
  let given = files
  try {
    for (;;) {
      const parsed = engine.parse(given, main, nginx)
      if ('directives' in parsed) return { tree: parsed.directives, error: null }
      const { error } = parsed
      const path = NOT_GIVEN.exec(error.message)?.[1]
      if (path === undefined) return { tree: null, error: error.line === null ? null : error }
      if (Object.hasOwn(given, path)) return { tree: null, error: null }
      given = { ...given, [path]: '' }
    }
  } catch {
    return { tree: null, error: null }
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

// These define a variable also when their module is not loaded: what is then wrong is the directive, not each use of
// its variable.
const DEFINES = /^(?:js_set|perl_set|set_by_lua(?:_block|_file)?)$/
const GEOIP_VARIABLES = `area_code city city_continent_code city_country_code city_country_code3 city_country_name country_code
  country_code3 country_name dma_code latitude longitude org postal_code region region_name`
  .split(/\s+/)
  .map((name) => `$geoip_${name}`)

/** Adds the variables, in lower case as nginx keeps them, that the directives of modules define in the block. */
const addVariables = (block: Directive[], protocol: Protocol, loaded: ReadonlySet<string>, found: Set<string>): Set<string> => {
  for (const { name, args, block: inner } of block) {
    let names: string[] = []
    if (name === 'geoip2' && loaded.has(`ngx_${protocol}_geoip2_module.so`)) names = (inner ?? []).map((entry) => entry.name)
    else if (DEFINES.test(name) || (name === 'js_var' && loaded.has(`ngx_${protocol}_js_module.so`))) names = args.slice(0, 1)
    else if (GEOIP.has(name) && !loaded.has(`ngx_${protocol}_geoip_module.so`)) names = GEOIP_VARIABLES
    else if (inner && CONTEXTS.has(name)) addVariables(inner, protocol, loaded, found)
    for (const n of names) if (/^\$\w+$/.test(n)) found.add(n.slice(1).toLowerCase())
  }
  return found
}

const hasPlace = (list: Directive[], place: Place): boolean =>
  list.some(({ at, block }) => samePlace(at, place) || hasPlace(block ?? [], place))

/**
 * The files with the variables defined right after the "{" of the block, so that no line number moves; null when the
 * "{" is not found. With geo, not map: nginx refuses a map_hash_bucket_size that comes after a map.
 */
const define = (files: Files, variables: string[], protocol: Protocol, { file, line }: Place): Files | null => {
  if (file === null || line === null || !Object.hasOwn(files, file)) return null
  let found = false
  const next = changed(files[file], (text) => {
    const inside = statementsOf(text).find((s) => s.name === protocol && s.line === line && s.within.length === 0)?.inside
    if (!inside) return text
    found = true
    return `${text.slice(0, inside)} ${variables.map((v) => `geo $${v} { default ""; } `).join('')}${text.slice(inside)}`
  })
  return found ? { ...files, [file]: next } : null
}

/**
 * Where the variable is first used, as nginx gives no place for one it does not know. None for a use in the arguments
 * of a block with data in it, such as map.
 */
const placeOf = (variable: string, directives: Directive[]): Place => {
  const use = new RegExp(`\\$(?:${variable}(?!\\w)|\\{${variable}\\})`, 'i')
  const found = directives.find(({ name, args, block }) => (!block || CONTEXTS.has(name)) && args.some((arg) => use.test(arg)))
  return found?.at ?? { file: null, line: null }
}

const UNKNOWN_VARIABLE = /^unknown "(\w+)" variable$/
const DUPLICATE = /^the duplicate "(\w+)" variable$/
const MAX_CHECKS = 50

/**
 * The answer with the variables that the directives of modules define, which the engine does not know. It stops at its
 * first error, so the files are checked again with the variable defined.
 */
const withVariables = (
  first: CheckAnswer,
  check: (files: Files) => CheckAnswer,
  files: Files,
  tree: Directive[],
  loaded: ReadonlySet<string>,
): { answer: CheckAnswer; variables: Variables } => {
  const names: string[] = []
  const blocks = tree.flatMap(({ name, block, at }) => {
    if (!block || (name !== 'http' && name !== 'stream')) return []
    const own = addVariables(block, name, loaded, new Set())
    if (name === 'http' && loaded.has('ngx_http_brotli_filter_module.so')) own.add('brotli_ratio')
    return [{ protocol: name as Protocol, block, at, own, added: new Set<string>() }]
  })
  const anyName = loadsUnknownModule([...loaded])
  let answer = first
  let guessed = 0
  for (;;) {
    const { error } = answer
    const name = error && UNKNOWN_VARIABLE.exec(error.message)?.[1].toLowerCase()
    if (!name) break
    // http and stream have their own variables. An error in a map has no place, so it may be of either block.
    const around = blocks.filter((b) => hasPlace(b.block, error))
    const left = (around.length > 0 ? around : blocks).filter((b) => !b.added.has(name))
    const own = left.filter((b) => b.own.has(name))
    const into = own.length > 0 || !anyName ? own : left
    // The directives define only so many, but a module this site does not know may define any number.
    if (into.length === 0 || (own.length === 0 && ++guessed === MAX_CHECKS)) break
    for (const b of into) b.added.add(name)
    // Those the directives define all at once, as each check of a long configuration takes a while.
    let next: Files | null
    for (;;) {
      next = files
      for (const b of into) next = next && define(next, own.length > 0 ? [...b.own] : [name], b.protocol, b.at)
      if (!next) break
      answer = check(next)
      // One that nginx has itself: the engine takes the directive that defines it.
      const taken = answer.error && DUPLICATE.exec(answer.error.message)?.[1].toLowerCase()
      if (!taken || !own.some((b) => b.own.delete(taken))) break
    }
    if (!next) break
    if (own.length === 0 && !names.includes(name)) names.push(name)
    files = next
  }
  // In reading order, those with no place first.
  const directives = directivesIn(tree)
  const index = (v: Variables[number]) => directives.findIndex(({ at }) => samePlace(at, v))
  const variables = names.map((name) => ({ name, ...placeOf(name, directives) })).sort((a, b) => index(a) - index(b))
  return { answer, variables }
}

// The engine reads the path of load_module from /etc/nginx, and every other path from the folder of the main file.
const MODULE_NOTE = /^not checked: file "\/etc\/nginx\/(.+)" in "load_module" was not given$/

/** The answer with the paths of load_module as those of other files: as written, for a text with no folder. */
const withPaths = (answer: CheckAnswer, tree: Directive[], main: string): CheckAnswer => {
  const written = new Set(tree.filter((d) => d.name === 'load_module').map((d) => d.args[0]))
  const folder = main.slice(0, main.lastIndexOf('/') + 1)
  const notes = answer.notes.map((n) => {
    const path = MODULE_NOTE.exec(n.message)?.[1]
    if (path === undefined || !written.has(path)) return n
    return { ...n, message: `not checked: file "${folder}${path}" in "load_module" was not given` }
  })
  return { ...answer, notes }
}

/** The answer with what nginx says of the brotli directives, which the engine does not know. */
const withBrotli = (answer: CheckAnswer, tree: Directive[], loaded: ReadonlySet<string>): CheckAnswer => {
  const { error, warnings } = judgeBrotli(tree, loaded)
  const all = warnings.length ? { ...answer, warnings: [...answer.warnings, ...warnings] } : answer
  return error && (!answer.error || comesFirst(tree, error, answer.error)) ? { ...all, error, refused: true } : all
}

/**
 * The engine's check of the files, past the directives nginx does not have, with the variables of modules and with
 * this site's own check of the brotli directives. The engine reads a main file with no http, events, stream or mail
 * block as the inside of http or server, and says so with wrapped. With an events block it reads the file as it is, so
 * such a file is checked again with one. When that finds nothing to refuse, the missing events block is the error, in
 * the engine's words for `http {}` alone. The answer is never wrapped. Check runs before parse, so that a parse that
 * breaks the wasm never takes the check's answer with it.
 */
const judged = (engine: Engine, files: Files, main: string, nginx: string): Judged => {
  const asGiven = engine.check(files, main, nginx)
  const { wrapped } = asGiven
  const given = wrapped ? { ...files, [main]: withEvents(files[main]) } : files
  const whole = wrapped ? engine.check(given, main, nginx) : asGiven
  const parsed = treeOf(engine, given, main, nginx)
  const tree = parsed.tree ?? []
  const found = walk(tree, { loaded: [], geoip: [] })
  const loaded = new Set(found.loaded.map(fileName))
  const check = (next: Files) => engine.check(next, main, nginx)
  // With a syntax error in the text there is no tree, so no telling whether a loaded module has the directive the
  // engine stops at: the syntax error is refused either way.
  const first = parsed.error && stopsAtDirective(whole) ? { ...whole, error: parsed.error } : whole
  const past = lookPast(first, given, tree, loaded, check, (next) => treeOf(engine, next, main, nginx).tree)
  const { answer: known, variables } = withVariables(past.answer, check, past.files, tree, loaded)
  const noted = withPaths(past.withNotes(known), tree, main)
  const answer = { ...withBrotli(noted, tree, loaded), ...found, variables }
  // The engine's refused without an error may be only for a directive whose module is loaded: then the missing
  // events block is still what nginx refuses.
  if (!wrapped || answer.error || (answer.refused && found.loaded.length === 0)) return answer
  return { ...answer, error: { message: 'no "events" section in configuration', file: null, line: null }, refused: true }
}

/**
 * Whether the message is about the last of the directives that start on a line. When something else is on the line, it
 * must quote more of that one than of any other: when that does not tell, the answer is no.
 */
const isAboutLast = (message: string, text: string, onLine: Statement[]): boolean => {
  const last = onLine[onLine.length - 1]
  const others = onLine.slice(0, -1)
  // An error at the end of a block has the line of its "}".
  const closes = text.slice(text.lastIndexOf('\n', last.start) + 1, last.start).includes('}')
  // A message about the start of a block always quotes something.
  if (!closes && (others.length === 0 || (!message.includes('"') && others.every((s) => s.inside !== null)))) return true
  const quoted = [...message.matchAll(/"([^"]+)"/g)].map(
    ([, part]) => new RegExp(`(?<!\\w)${part.replace(/[$()*+.?[\\\]^{|}]/g, '\\$&')}(?!\\w)`),
  )
  const quotes = (s: Statement) => {
    const head = text.slice(s.start, s.inside ?? s.end)
    return quoted.filter((part) => part.test(head)).length
  }
  return quotes(last) > Math.max(0, ...others.map(quotes))
}

/**
 * The answer with nginx's lines for what nginx says: a directive has the line of the ";" or "{" that ends its values,
 * where the engine gives the line it starts on. To be done last, as all else finds a directive by where it starts.
 */
const withNginxLines = (answer: Checked, files: Files): Checked => {
  const read = new Map<string, { text: string; statements: Statement[] }>()
  const moved = (m: Message): Message => {
    const { file, line, message } = m
    // The line of a parameter that is too long is the one the parameter starts on, in nginx too.
    if (file === null || line === null || !Object.hasOwn(files, file) || message.startsWith('too long parameter')) return m
    let known = read.get(file)
    if (!known) {
      const given = files[file]
      const text = typeof given === 'string' ? given : new TextDecoder().decode(Uint8Array.from(given))
      read.set(file, (known = { text, statements: statementsOf(text) }))
    }
    const { text, statements } = known
    const onLine = statements.filter((s) => s.line === line)
    if (onLine.length === 0) return m
    // Only the last one can go on to another line.
    const last = onLine[onLine.length - 1]
    const more = text.slice(last.start, last.inside ?? last.end).split('\n').length - 1
    return more > 0 && isAboutLast(message, text, onLine) ? { ...m, line: line + more } : m
  }
  const { error, warnings, ignored, conflicts } = answer
  return {
    ...answer,
    // One the browser cannot judge is not nginx's.
    error: error && !unjudgedOf(error) ? moved(error) : error,
    warnings: warnings.map(moved),
    ignored: ignored.map(moved),
    conflicts: conflicts.map(moved),
  }
}

/** The answer with what explains its error, where the cause is found. */
const explained = (engine: Engine, files: Files, main: string, nginx: string): Checked => {
  const answer = judged(engine, files, main, nginx)
  if (!answer.error || unjudgedOf(answer.error)) return answer
  try {
    const explanation = explain(
      files,
      answer.error,
      (next) => judged(engine, next, main, nginx).error,
      () => engine.directives(nginx).map((d) => d.name),
    )
    return explanation ? { ...answer, explanation } : answer
  } catch {
    // A check of a changed text that breaks the wasm does not take the answer with it.
    return answer
  }
}

/** What the worker answers: the check of the files, explained, with the lines nginx gives. */
export const checked = (engine: Engine, files: Files, main: string, nginx: string): Checked =>
  withNginxLines(explained(engine, files, main, nginx), files)
