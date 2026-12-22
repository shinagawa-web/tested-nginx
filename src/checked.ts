// What the worker of the config check (app/engine-worker.ts) answers to a check (#207): the engine's check, with
// the main file always judged as a whole nginx.conf (decided 2026-12-22), what nginx says of the brotli directives
// (src/brotli.ts), and what src/check-view.ts needs to know of the directives themselves, so that the tree of the
// configuration stays in the worker.
import type { CheckAnswer, Directive, Files, Message, ParseAnswer, Place } from '@shinagawa-web/twinx-engine'
import { judgeBrotli } from './brotli'

type FromTree = {
  /** The path of every load_module, as written. */
  loaded: string[]
  /** The directives of the geoip module, with their places: the engine accepts them and does not say so. */
  geoip: { name: string; file: string | null; line: number | null }[]
}
export type Checked = CheckAnswer & FromTree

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

/** The name of the file at the end of a path of load_module. */
export const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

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

/** The answer with what nginx says of the brotli directives, which the engine does not know. */
const withBrotli = (answer: CheckAnswer, tree: Directive[], loaded: string[]): CheckAnswer => {
  const { error, warnings } = judgeBrotli(tree, new Set(loaded.map(fileName)))
  const all = warnings.length ? { ...answer, warnings: [...answer.warnings, ...warnings] } : answer
  return error && (!answer.error || comesFirst(tree, error, answer.error)) ? { ...all, error, refused: true } : all
}

/**
 * The engine's check of the files, with this site's own check of the brotli directives. The engine reads a main file
 * with no http, events, stream or mail block as the inside of http or server, and says so with wrapped. With an events
 * block it reads the file as it is, so such a file is checked again with one. When that finds nothing to refuse, the
 * missing events block is the error, in the engine's words for `http {}` alone. The answer is never wrapped. Check runs
 * before parse, so that a parse that breaks the wasm never takes the check's answer with it.
 */
export const checked = (engine: Engine, files: Files, main: string, nginx: string): Checked => {
  const asGiven = engine.check(files, main, nginx)
  const { wrapped } = asGiven
  const whole = wrapped ? engine.check({ ...files, [main]: withEvents(files[main]) }, main, nginx) : asGiven
  const tree = treeOf(engine, files, main, nginx)
  const found = walk(tree, { loaded: [], geoip: [] })
  const answer = { ...withBrotli(whole, tree, found.loaded), ...found }
  // The engine's refused without an error may be only for a directive whose module is loaded: then the missing
  // events block is still what nginx refuses.
  if (!wrapped || answer.error || (answer.refused && found.loaded.length === 0)) return answer
  return { ...answer, error: { message: 'no "events" section in configuration', file: null, line: null }, refused: true }
}
