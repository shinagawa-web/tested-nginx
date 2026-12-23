import type { CheckAnswer, Directive, Files, Message, Place } from '@shinagawa-web/twinx-engine'
import { noteOf } from './check-view'
import { MODULE_FILES, type Module } from './modules'

export const CONTEXTS = new Set(['events', 'http', 'server', 'location', 'if', 'limit_except', 'upstream', 'stream', 'mail'])

export const GEOIP = new Set(['geoip_country', 'geoip_city', 'geoip_org', 'geoip_proxy', 'geoip_proxy_recursive'])

const words = (text: string) => text.split(/\s+/)

const IMAGE_FILTER = words(`image_filter image_filter_buffer image_filter_interlace image_filter_jpeg_quality
  image_filter_sharpen image_filter_transparency image_filter_webp_quality`)
const XSLT = words('xml_entities xslt_last_modified xslt_param xslt_string_param xslt_stylesheet xslt_types')

const CHECKED = new Map<string, Module>([
  ...IMAGE_FILTER.map((name) => [name, 'image_filter'] as const),
  ...[...XSLT, 'xml_external_entities'].map((name) => [name, 'xslt'] as const),
  ...[...GEOIP].map((name) => [name, 'geoip'] as const),
])

export const NO_NOTE = new Map<string, string | null>([
  ...words(`acceptex_read degradation degrade devpoll_changes devpoll_events eventport_events iocp_threads kqueue_changes
    kqueue_events post_acceptex perl perl_modules perl_require perl_set`).map((name) => [name, `unknown directive "${name}"`] as const),
  ...IMAGE_FILTER.map((name) => [name, `"${name}" directive is not supported by twinx: it needs libgd`] as const),
  ...XSLT.map((name) => [name, `"${name}" directive is not supported by twinx: it needs libxslt`] as const),
  ...[...GEOIP].map((name) => [name, null] as const),
])

export type Statement = {
  name: string
  line: number
  start: number
  end: number
  inside: number | null
  within: string[]
}

const SPACE = /(?:[ \t\r\n]+|#[^\n]*)*/y
const WORD = /"(?:\\[\s\S]|[^"\\])*"(?=[ \t\r\n;{)])|'(?:\\[\s\S]|[^'\\])*'(?=[ \t\r\n;{)])|(?!["'])(?:\\[\s\S]|\$\{|[^ \t\r\n;{\\])+/y
const LUA = /(?:--\[(=*)\[[\s\S]*?\]\1\]|--[^\n]*|\[(=*)\[[\s\S]*?\]\2\]|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[^{}"'[-]+|[[-])*/y

const after = (re: RegExp, text: string, index: number): number => {
  re.lastIndex = index
  return re.test(text) ? re.lastIndex : index
}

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

export type Scan = { found: Statement[]; unfinished: Statement | null; open: Statement[] | null }

export const scan = (text: string): Scan => {
  const found: Statement[] = []
  const open: Statement[] = []
  let current: Statement | null = null
  let line = 1
  let counted = 0
  for (let i = 0; ;) {
    i = after(SPACE, text, i)
    if (i >= text.length) return { found, unfinished: current, open }
    if (current && (text[i] === ';' || text[i] === '{')) {
      i++
      found.push(current)
      current.end = i
      if (text[i - 1] === '{') {
        current.inside = i
        if (current.name.endsWith('_by_lua_block')) {
          const end = afterLua(text, i)
          if (end === null) return { found, unfinished: null, open: null }
          current.end = i = end
        } else open.push(current)
      }
      current = null
    } else if (!current && text[i] === '}') {
      const block = open.pop()
      if (!block) return { found, unfinished: current, open: null }
      block.end = ++i
    } else {
      const end = after(WORD, text, i)
      if (end === i || text[i] === ';' || text[i] === '{' || text[i] === '}') return { found, unfinished: current, open: null }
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

export const stopOf = (text: string): ReturnType<typeof headOf> =>
  headOf(
    text,
    scan(text).found.reduce((to, s) => Math.max(to, s.end), 0),
  )

export const isStray = (name: string): boolean =>
  !/^[a-z_]/i.test(name) || /[^ -~]|^(?:else)?if\(|^else(?:if)?$|@|[$#]$|\.conf:?$/.test(name)

export const straysIn = (text: string): Statement[] =>
  statementsOf(text).filter((s) => isStray(s.name) && s.within.every((block) => CONTEXTS.has(block)))

export const latin1 = (bytes: Uint8Array | number[]) => Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')

export const changed = (given: Files[string], change: (text: string) => string): Files[string] =>
  typeof given === 'string' ? change(given) : Array.from(change(latin1(given)), (c) => c.charCodeAt(0))

const keyOf = (name: string, { file, line }: Place) => JSON.stringify([file, line, name])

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

export const directivesIn = (tree: Directive[]): Directive[] =>
  tree.flatMap((d) => (d.block && CONTEXTS.has(d.name) ? [d, ...directivesIn(d.block)] : [d]))

const treeWithout = (tree: Directive[], targets: ReadonlySet<Directive>): Directive[] =>
  tree.filter((d) => !targets.has(d)).map((d) => (d.block && CONTEXTS.has(d.name) ? { ...d, block: treeWithout(d.block, targets) } : d))

const LACKED = new Set(['not-built', 'removed', 'misspelled', 'third-party', 'lua', 'njs', 'needs-module'])

const lackedBy = (message: Message): string | null => {
  const n = noteOf(message)
  return LACKED.has(n.kind) && 'name' in n ? keyOf(n.name, n) : null
}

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

export const isStrayMessage = ({ message }: Message): boolean =>
  /^unknown directive "(?:[^a-z_]|[^"]*[^ -~]|(?:else)?if\(|else(?:if)?"|[^"]*(?:@|[$#]"|\.conf:?"))/i.test(message)

export const stopsAtDirective = (answer: CheckAnswer): boolean => errorKey(answer) !== null

export type LookedPast = {
  answer: CheckAnswer
  files: Files
  withNotes: (answer: CheckAnswer) => CheckAnswer
}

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
    if (targets.length === 0) break
    const next = blanked(files, targets)
    const rest = treeOf(next)
    if (!rest || JSON.stringify(rest) !== JSON.stringify(treeWithout(left, new Set(targets)))) break
    for (const m of answer.notes) {
      const key = subjectOf(m)
      if (key !== null && keys.has(key)) kept.set(key, [...(kept.get(key) ?? []), m])
    }
    refused ||= targets.some((d) => !CHECKED.has(d.name))
    files = next
    left = rest
    answer = check(files)
  }

  const withNotes = (last: CheckAnswer): CheckAnswer => {
    const stopped = errorKey(last)
    const own = last.notes.filter((m) => stopped === null || lackedBy(m) !== stopped)
    const listed = new Set(own.map(lackedBy))
    const added: { note: Message; index: number }[] = []
    const ranks = new Map<string, number>()
    all.forEach(({ name, at }, index) => {
      const key = keyOf(name, at)
      if (!ranks.has(key)) ranks.set(key, name === 'load_module' ? Infinity : index)
      if (key === stopped) return
      const left = kept.get(key) ?? []
      const message = NO_NOTE.get(name)
      if (message && !isChecked(name) && !listed.has(key) && (left.length === 0 || lackedBy(left[0]) !== key))
        added.push({ note: { message, ...at }, index })
      const next = left.findIndex((m, i) => i > 0 && lackedBy(m) === key)
      for (const note of left.splice(0, next < 0 ? left.length : next)) added.push({ note, index })
    })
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
