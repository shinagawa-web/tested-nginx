// Takes the directives an nginx with no modules added does not have out of the files of a config check (#207). The
// engine stops at the first of them, as nginx does, and the page tells more: it lists each of them, and what is
// wrong with the rest. No wording here: a directive the engine gives no note for gets one in the engine's own words.
import type { CheckAnswer, Directive, Files, Message, Place } from '@shinagawa-web/twinx-engine'
import { noteOf } from './check-view'
import { MODULE_FILES, type Module } from './modules'

// The blocks that hold directives. The entries of map, geo, types and the like are data, and so is the inside of a
// block nginx does not know.
export const CONTEXTS = new Set(['events', 'http', 'server', 'location', 'if', 'limit_except', 'upstream', 'stream', 'mail'])

export const GEOIP = new Set(['geoip_country', 'geoip_city', 'geoip_org', 'geoip_proxy', 'geoip_proxy_recursive'])

const words = (text: string) => text.split(/\s+/)

const IMAGE_FILTER = words(`image_filter image_filter_buffer image_filter_interlace image_filter_jpeg_quality
  image_filter_sharpen image_filter_transparency image_filter_webp_quality`)
const XSLT = words('xml_entities xslt_last_modified xslt_param xslt_string_param xslt_stylesheet xslt_types')

// The directives of the modules the engine knows: it checks them itself when their module is loaded.
const CHECKED = new Map<string, Module>([
  ...IMAGE_FILTER.map((name) => [name, 'image_filter'] as const),
  ...[...XSLT, 'xml_external_entities'].map((name) => [name, 'xslt'] as const),
  ...[...GEOIP].map((name) => [name, 'geoip'] as const),
])

// The directives the engine gives no note for, or not in every place, with its words for them in the places where it
// does. Those of geoip never have a note: src/check-view.ts makes theirs. The first list is what nginx has only when
// it is built with an option or for another system, and the perl module.
export const NO_NOTE = new Map<string, string | null>([
  ...words(`acceptex_read degradation degrade devpoll_changes devpoll_events eventport_events iocp_threads kqueue_changes
    kqueue_events post_acceptex perl perl_modules perl_require perl_set`).map((name) => [name, `unknown directive "${name}"`] as const),
  ...IMAGE_FILTER.map((name) => [name, `"${name}" directive is not supported by twinx: it needs libgd`] as const),
  ...XSLT.map((name) => [name, `"${name}" directive is not supported by twinx: it needs libxslt`] as const),
  ...[...GEOIP].map((name) => [name, null] as const),
])

/** A directive in the text of a file: from its name to its ";" or "}". */
export type Statement = {
  name: string
  line: number
  start: number
  end: number
  /** The index after its "{", or null. */
  inside: number | null
  /** The names of the blocks around it in the file, the outermost first. */
  within: string[]
}

// A comment starts only where a word could. A word may have ${name} in it, and quotes that are not at its start.
const SPACE = /(?:[ \t\r\n]+|#[^\n]*)*/y
const WORD = /"(?:\\[\s\S]|[^"\\])*"(?=[ \t\r\n;{)])|'(?:\\[\s\S]|[^'\\])*'(?=[ \t\r\n;{)])|(?!["'])(?:\\[\s\S]|\$\{|[^ \t\r\n;{\\])+/y
// Lua code up to its next brace: a comment, a string, or any other text.
const LUA = /(?:--\[(=*)\[[\s\S]*?\]\1\]|--[^\n]*|\[(=*)\[[\s\S]*?\]\2\]|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[^{}"'[-]+|[[-])*/y

/** The index after what the regex matches at the index. */
const after = (re: RegExp, text: string, index: number): number => {
  re.lastIndex = index
  return re.test(text) ? re.lastIndex : index
}

/** The index after the "}" of the Lua block, or null when it has none. */
const afterLua = (text: string, inside: number): number | null => {
  let depth = 1
  for (let i = inside; ;) {
    i = after(LUA, text, i)
    if (text[i] === '{') depth++
    else if (text[i] !== '}') return null
    else if (--depth === 0) return i + 1
    i++
  }
}

/**
 * The directives of the text in reading order, those in blocks too, up to the first thing that is not nginx's syntax,
 * and the directive that was not finished there.
 */
export const scan = (text: string): { found: Statement[]; unfinished: Statement | null } => {
  const found: Statement[] = []
  const open: Statement[] = []
  let current: Statement | null = null
  let line = 1
  let counted = 0
  for (let i = 0; ;) {
    i = after(SPACE, text, i)
    if (i >= text.length) return { found, unfinished: current }
    if (current && (text[i] === ';' || text[i] === '{')) {
      i++
      found.push(current)
      current.end = i
      if (text[i - 1] === '{') {
        current.inside = i
        if (current.name.endsWith('_by_lua_block')) {
          const end = afterLua(text, i)
          if (end === null) return { found, unfinished: null }
          current.end = i = end
        } else open.push(current)
      }
      current = null
    } else if (!current && text[i] === '}') {
      const block = open.pop()
      if (!block) return { found, unfinished: current }
      block.end = ++i
    } else {
      const end = after(WORD, text, i)
      if (end === i || text[i] === ';' || text[i] === '{' || text[i] === '}') return { found, unfinished: current }
      if (!current) {
        for (; counted < i; counted++) if (text[counted] === '\n') line++
        const name = text.slice(i, end).replace(/^(["'])([\s\S]*)\1$/, '$2')
        current = { name, line, start: i, end, inside: null, within: open.map((block) => block.name) }
      }
      i = end
    }
  }
}

export const statementsOf = (text: string): Statement[] => scan(text).found

/**
 * The words of the directive that starts at the index, its name first, and the index of what follows the last one: its
 * ";" or "{", a "}", the end of the text, or something that is not nginx's syntax.
 */
export const headOf = (text: string, start: number): { words: { start: number; end: number }[]; end: number } => {
  const words: { start: number; end: number }[] = []
  for (let i = start; ;) {
    i = after(SPACE, text, i)
    const end = i >= text.length || /[;{}]/.test(text[i]) ? i : after(WORD, text, i)
    if (end === i) return { words, end }
    words.push({ start: i, end })
    i = end
  }
}

export const latin1 = (bytes: Uint8Array | number[]) => Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')

/** The file with its text changed. Bytes are given as one character for each, so that they come back as they were. */
export const changed = (given: Files[string], change: (text: string) => string): Files[string] =>
  typeof given === 'string' ? change(given) : Array.from(change(latin1(given)), (c) => c.charCodeAt(0))

const keyOf = (name: string, { file, line }: Place) => JSON.stringify([file, line, name])

/** The files with blanks for the directives of the keys: no line and no other directive moves. */
const blanked = (files: Files, targets: Directive[]): Files => {
  const next = { ...files }
  for (const file of new Set(targets.map((d) => d.at.file))) {
    if (file === null || !Object.hasOwn(files, file)) continue
    const given = files[file]
    const inFile = (name: string) => (typeof given === 'string' ? name : latin1(new TextEncoder().encode(name)))
    const keys = new Set(targets.filter((d) => d.at.file === file).map((d) => keyOf(inFile(d.name), d.at)))
    next[file] = changed(given, (text) => {
      let kept = ''
      let from = 0
      for (const { name, line, start, end, within } of statementsOf(text)) {
        if (start < from || !within.every((block) => CONTEXTS.has(block)) || !keys.has(keyOf(name, { file, line }))) continue
        kept += text.slice(from, start) + text.slice(start, end).replace(/[^\n]/g, ' ')
        from = end
      }
      return kept + text.slice(from)
    })
  }
  return next
}

/** Every directive in the blocks that hold directives, in reading order. */
export const directivesIn = (tree: Directive[]): Directive[] =>
  tree.flatMap((d) => (d.block && CONTEXTS.has(d.name) ? [d, ...directivesIn(d.block)] : [d]))

const treeWithout = (tree: Directive[], targets: ReadonlySet<Directive>): Directive[] =>
  tree.filter((d) => !targets.has(d)).map((d) => (d.block && CONTEXTS.has(d.name) ? { ...d, block: treeWithout(d.block, targets) } : d))

const LACKED = new Set(['not-built', 'removed', 'misspelled', 'third-party', 'lua', 'njs', 'needs-module'])

/** The key of the directive the note says nginx does not have, or null for any other note. */
const lackedBy = (message: Message): string | null => {
  const n = noteOf(message)
  return LACKED.has(n.kind) && 'name' in n ? keyOf(n.name, n) : null
}

/** The key of the directive the note is about, or null when the note does not name one. */
const subjectOf = (message: Message): string | null => {
  const n = noteOf(message)
  if ('directive' in n) return keyOf(n.directive, n)
  return 'name' in n ? keyOf(n.name, n) : null
}

const UNKNOWN_DIRECTIVE = /^unknown directive "([\s\S]*)"$/
const MAX_CHECKS = 50

const errorKey = ({ error }: CheckAnswer): string | null => {
  const name = error && UNKNOWN_DIRECTIVE.exec(error.message)?.[1]
  return error && name !== null && name !== undefined ? keyOf(name, error) : null
}

/** Whether the engine's error is for a directive it does not know. */
export const stopsAtDirective = (answer: CheckAnswer): boolean => errorKey(answer) !== null

export type LookedPast = {
  answer: CheckAnswer
  /** The files the answer is of. */
  files: Files
  /** Puts the notes of the directives taken out back into an answer of these files. */
  withNotes: (answer: CheckAnswer) => CheckAnswer
}

/**
 * The answer for the files without the directives nginx does not have, as the engine stops at one of them. A name
 * that only another version of nginx has is not one of them (ssl from 1.25.1): that error stays. Each change is used
 * only when the files then have the same tree but for those directives; otherwise the engine's own answer stays.
 */
export const lookPast = (
  first: CheckAnswer,
  given: Files,
  tree: Directive[],
  loaded: ReadonlySet<string>,
  check: (files: Files) => CheckAnswer,
  treeOf: (files: Files) => Directive[] | null,
): LookedPast => {
  const modules = new Set([...loaded].map((file) => MODULE_FILES.get(file)))
  const isChecked = (name: string) => {
    const module = CHECKED.get(name)
    return module !== undefined && modules.has(module)
  }
  const all = directivesIn(tree)
  const kept = new Map<string, Message[]>()
  let refused = false
  let answer = first
  let files = given
  let left = tree
  for (let checks = 1; checks < MAX_CHECKS; checks++) {
    const noted = new Set(answer.notes.map(lackedBy))
    const targets = directivesIn(left).filter((d) => !isChecked(d.name) && (NO_NOTE.has(d.name) || noted.has(keyOf(d.name, d.at))))
    const keys = new Set(targets.map((d) => keyOf(d.name, d.at)))
    // Whatever the error is: one that src/checked.ts gets past, an unknown variable, may come before these.
    if (targets.length === 0) break
    const next = blanked(files, targets)
    const rest = treeOf(next)
    if (!rest || JSON.stringify(rest) !== JSON.stringify(treeWithout(left, new Set(targets)))) break
    for (const m of answer.notes) {
      const key = subjectOf(m)
      if (key !== null && keys.has(key)) kept.set(key, [...(kept.get(key) ?? []), m])
    }
    // src/check-view.ts takes refused as said of the other modules only.
    refused ||= targets.some((d) => !CHECKED.has(d.name))
    files = next
    left = rest
    answer = check(files)
  }

  const withNotes = (last: CheckAnswer): CheckAnswer => {
    // An unknown directive that is still the error is not listed too.
    const stopped = errorKey(last)
    const own = last.notes.filter((m) => stopped === null || lackedBy(m) !== stopped)
    const listed = new Set(own.map(lackedBy))
    // The notes to add, each with the place of its directive in reading order.
    const added: { note: Message; index: number }[] = []
    const ranks = new Map<string, number>()
    all.forEach(({ name, at }, index) => {
      const key = keyOf(name, at)
      // The engine's notes of load_module come last.
      if (!ranks.has(key)) ranks.set(key, name === 'load_module' ? Infinity : index)
      if (key === stopped) return
      const left = kept.get(key) ?? []
      const message = NO_NOTE.get(name)
      if (message && !isChecked(name) && !listed.has(key) && (left.length === 0 || lackedBy(left[0]) !== key))
        added.push({ note: { message, ...at }, index })
      // A file read twice has each directive twice. The notes that follow one are of the variable it defines.
      const next = left.findIndex((m, i) => i > 0 && lackedBy(m) === key)
      for (const note of left.splice(0, next < 0 ? left.length : next)) added.push({ note, index })
    })
    // The engine's notes of directives are in reading order too.
    const notes: Message[] = []
    let used = 0
    for (const note of own) {
      const index = ranks.get(subjectOf(note) ?? '') ?? -1
      while (used < added.length && added[used].index < index) notes.push(added[used++].note)
      notes.push(note)
    }
    notes.push(...added.slice(used).map(({ note }) => note))
    return { ...last, notes, refused: last.refused || refused }
  }
  return { answer, files, withNotes }
}
