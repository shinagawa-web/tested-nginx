import type { CheckAnswer, Directive, Files, Message, NginxDirective, Place } from '@shinagawa-web/twinx-engine'
import { droppedOf, explains, isNoScript, notRunOf, samePlace, type Slash, slashOf, takenOf, unusedOf } from './check-view'
import { type At, fromLatin1 } from './explain'
import { isSame, MAX_CHECKS } from './explain-silent'
import { changed, CONTEXTS, headOf, latin1, statementsOf } from './look-past'

type Holder = 'location' | 'server' | 'if'

export type DroppedExplanation = {
  kind: 'dropped'
  directive: string
  block: Holder
  dropped: (At & { name: string })[]
  fix: 'merge' | 'repeat'
  file: string | null
  line: number | null
}

export type SlashExplanation = {
  kind: 'slash'
  cause: 'url' | 'location'
  location: string
  url: string
  request: string
  sent: string
  fix: At & { kind: 'location' | 'url' | 'exact'; from: string; to: string; sent: string; redirects: boolean }
  file: string | null
  line: number | null
}

export type RegexExplanation = {
  kind: 'regex'
  location: string
  request: string
  regex: string
  at: At
  fix: { from: string; to: string }
  file: string
  line: number
}

type Placed = Pick<Message, 'file' | 'line'>

export type IfExplanation = Placed & { kind: 'if'; at: At; fix: 'move' | 'map' }

export type ScriptExplanation = Placed & { kind: 'script'; add: string[]; beside: At | null }

export type UnusedExplanation = Placed & { kind: 'unused'; by: string; at: At; fix: 'before' | 'merge' }

export type AdviceExplanation =
  | DroppedExplanation
  | SlashExplanation
  | RegexExplanation
  | IfExplanation
  | ScriptExplanation
  | UnusedExplanation

type Use = { block: string; canMerge: boolean }
type Group = { directive: string; at: Message; dropped: Map<string, At & { name: string }> }

const isHolder = (name: string): name is Holder => name === 'location' || name === 'server' || name === 'if'

const namesIn = (block: Directive[], directive: string): string[] =>
  block.filter((d) => d.name === directive).map((d) => (d.args[0] ?? '').toLowerCase())

const isSetInside = (block: Directive[], directive: string): boolean =>
  block.some((d) => d.block && CONTEXTS.has(d.name) && (namesIn(d.block, directive).length > 0 || isSetInside(d.block, directive)))

const usesOf = (tree: Directive[], directive: string, at: Message, above: string[] = []): Use[] => {
  const known = [...above, ...namesIn(tree, directive)]
  return tree.flatMap(({ name, block }) => {
    if (!block || !CONTEXTS.has(name)) return []
    const inner = usesOf(block, directive, at, known)
    if (!block.some((d) => d.name === directive && samePlace(d.at, at))) return inner
    const canMerge =
      !block.some((d) => d.name === `${directive}_inherit`) &&
      !namesIn(block, directive).some((name) => known.includes(name)) &&
      !isSetInside(block, directive)
    return [{ block: name, canMerge }, ...inner]
  })
}

export const explainAdvice = (advice: Message[], tree: Directive[] | null, directives: () => NginxDirective[]): DroppedExplanation[] => {
  const groups = new Map<string, Group>()
  for (const at of advice) {
    const found = droppedOf(at)
    if (!found) continue
    const { directive, name, file, line } = found
    const key = JSON.stringify([directive, at.file, at.line])
    const group = groups.get(key) ?? { directive, at, dropped: new Map() }
    group.dropped.set(JSON.stringify([name, file, line]), { name, line, file: file === at.file ? null : file })
    groups.set(key, group)
  }
  if (!tree || groups.size === 0) return []
  const known = new Set(directives().map((d) => d.name))
  return [...groups.values()].flatMap(({ directive, at, dropped }): DroppedExplanation[] => {
    const uses = usesOf(tree, directive, at)
    const block = uses[0]?.block ?? ''
    if (!isHolder(block) || uses.some((use) => use.block !== block)) return []
    const fix = known.has(`${directive}_inherit`) && uses.every((use) => use.canMerge) ? 'merge' : 'repeat'
    return [{ kind: 'dropped', directive, block, dropped: [...dropped.values()], fix, file: at.file, line: at.line }]
  })
}

export const prefixOf = ([first = '', second]: string[]): string | null => {
  if (second !== undefined) return first === '^~' ? second : null
  return /^[=~@]/.test(first) ? null : first.replace(/^\^~/, '')
}

export const isExact = (args: string[], path: string): boolean =>
  args.length === 1 ? args[0] === `=${path}` : args[0] === '=' && args[1] === path

type Prefix = Pick<Slash, 'file' | 'line' | 'location'>

const isPrefix = (d: Directive, at: Prefix): boolean => d.name === 'location' && samePlace(d.at, at) && prefixOf(d.args) === at.location

const holdersOf = (tree: Directive[], at: Prefix): Directive[][] => [
  ...(tree.some((d) => isPrefix(d, at)) ? [tree] : []),
  ...tree.flatMap((d) => (d.block && CONTEXTS.has(d.name) ? holdersOf(d.block, at) : [])),
]

const hasLocation = (block: Directive[], is: (args: string[]) => boolean): boolean => block.some((d) => d.name === 'location' && is(d.args))

const pathOf = (url: string): string => url.replace(/^https?:\/\/(?:unix:[^:]*:|[^/?]*)/, '')

const isFalse = (slash: Slash, holders: Directive[][]): boolean =>
  pathOf(slash.url).includes('?') ||
  (!slash.location.endsWith('/') &&
    holders.length > 0 &&
    holders.every((block) => hasLocation(block, (args) => prefixOf(args) === `${slash.location}/`)))

export const valueOf = (word: string): string => word.replace(/^(["'])([\s\S]*)\1$/, '$2').replace(/\\(["'\\])/g, '$1')

export const withSlash = (word: string): string => (/^["']/.test(word) ? `${word.slice(0, -1)}/${word.slice(-1)}` : `${word}/`)

type FixKind = SlashExplanation['fix']['kind'] | 'prefix'

export const readOf = (given: Files[string]): [string, (text: string) => string] =>
  typeof given === 'string' ? [given, (text) => text] : [latin1(given), fromLatin1]

export const headsAt = (files: Files, { file, line }: Place, name: string, isIt: (args: string[]) => boolean) => {
  if (file === null || !Object.hasOwn(files, file)) return []
  const [text, read] = readOf(files[file])
  return statementsOf(text).flatMap((s) => {
    if (s.line !== line || s.name !== name) return []
    const { words } = headOf(text, s.start)
    const written = words.map(({ start, end }) => text.slice(start, end))
    return isIt(written.slice(1).map((word) => read(valueOf(word)))) ? [{ file, words, end: s.end, written, read }] : []
  })
}

const fixOf = (
  files: Files,
  place: Place,
  kind: FixKind,
  isIt: (args: string[]) => boolean,
  isFixed: (next: Files) => boolean,
): { from: string; to: string } | null => {
  for (const { file, words, written, read } of headsAt(files, place, kind === 'url' ? 'proxy_pass' : 'location', isIt)) {
    const i = kind === 'exact' || kind === 'prefix' ? 1 : words.length - 1
    const exact = words.length > 2 ? '=' : `= ${written[1].replace(/^(["']?)\^~/, '$1')}`
    const word = kind === 'exact' ? exact : kind === 'prefix' ? `^~ ${written[1]}` : withSlash(written[i])
    const end = kind === 'url' ? ';' : ' {'
    const next = changed(files[file], (text) => text.slice(0, words[i].start) + word + text.slice(words[i].end))
    if (!isFixed({ ...files, [file]: next })) continue
    return { from: read(written.join(' ') + end), to: read(written.map((w, n) => (n === i ? word : w)).join(' ') + end) }
  }
  return null
}

type Advised = Pick<CheckAnswer, 'advice' | 'error'>
type Explained<T> = { advice: Message[]; explanations: T[] }

const recheck = ({ advice, error }: Advised, check: (files: Files) => Advised, isKind: (m: Message) => boolean) => {
  let checks = 0
  return (next: Files, at: Message): boolean => {
    if (++checks > MAX_CHECKS) return false
    const after = check(next)
    return isSame(after.error, error) && after.advice.every((m) => !isKind(m) || (!isSame(m, at) && advice.some((a) => isSame(a, m))))
  }
}

export const explainSlashes = (
  files: Files,
  answer: Advised,
  tree: Directive[],
  check: (files: Files) => Advised,
): Explained<SlashExplanation> => {
  const tried: Message[] = []
  const explanations: SlashExplanation[] = []
  const isFixed = recheck(answer, check, (m) => slashOf(m) !== null)
  const advice = answer.advice.filter((at) => {
    const slash = slashOf(at)
    if (!slash) return true
    const { location, url, request, sent } = slash
    const holders = holdersOf(tree, slash)
    if (isFalse(slash, holders)) return false
    if (holders.length === 0 || location === '' || tried.some((m) => isSame(m, at))) return true
    tried.push(at)
    const path = pathOf(url)
    const cause = location.endsWith('/') ? 'location' : 'url'
    const kind = cause === 'url' ? 'location' : /\.[a-z][^/]*$/i.test(path) ? 'exact' : 'url'
    const { file, line } = kind === 'url' ? at : slash
    const isIt = (args: string[]) => (kind === 'url' ? args[0] === url : prefixOf(args) === location)
    const edit = fixOf(files, { file, line }, kind, isIt, (next) => isFixed(next, at))
    if (!edit || line === null) return true
    explanations.push({
      kind: 'slash',
      cause,
      location,
      url,
      request,
      sent,
      fix: {
        kind,
        line,
        file: file === at.file ? null : file,
        ...edit,
        sent: { location: `${path}x`, url: `${path}/x`, exact: path }[kind],
        redirects: kind === 'location' && !holders.some((block) => hasLocation(block, (args) => isExact(args, location))),
      },
      file: at.file,
      line: at.line,
    })
    return true
  })
  return { advice, explanations }
}

const PASSES = new Set(['proxy_pass', 'fastcgi_pass', 'uwsgi_pass', 'scgi_pass', 'grpc_pass'])
const HANDLERS = new Set([...PASSES, 'alias', 'root'])
const ON_PURPOSE = new Set([...HANDLERS, 'return', 'rewrite', 'deny', 'try_files', 'internal'])
const STATIC_FILES = ['app.js', 'app.css', 'app.png', 'app.jpg', 'app.html']
const HIDDEN_FILES = ['a.php', '.htaccess', '.git/config']

const SAME_IN_JS = /^(?:[^\\]|\\(?:[^a-zA-Z0-9]|[bBdDwWsSnrtf]|x[\da-fA-F]{2}))*$/
const OTHER_IN_JS = /\[\^?\]|\[[^\]]*\[[:.=]|\{,/

export const isRegex = ({ name, args }: Directive): boolean => name === 'location' && (args[0] ?? '').startsWith('~')

export const regexOf = ([first = '', second]: string[]): RegExp | null => {
  const source = second ?? first.replace(/^~\*?/, '')
  if (!SAME_IN_JS.test(source) || OTHER_IN_JS.test(source)) return null
  try {
    return new RegExp(source, first.startsWith('~*') ? 'i' : '')
  } catch {
    return null
  }
}

export const holds = ({ block }: Directive, names: ReadonlySet<string>): boolean => (block ?? []).some((d) => names.has(d.name))

export const takes = (d: Directive, request: string): boolean => {
  if (isRegex(d)) return regexOf(d.args)?.test(request) ?? false
  const prefix = prefixOf(d.args)
  return prefix === null ? isExact(d.args, request) : request.startsWith(prefix)
}

const takenFrom = (block: Directive[], at: Prefix): { request: string; by: Directive } | null => {
  const own = block.find((d) => isPrefix(d, at))
  const regexes = block.filter(isRegex)
  if (!own || !holds(own, HANDLERS) || regexes.some((d) => !regexOf(d.args))) return null
  const base = at.location.replace(/\/?$/, '/')
  if (!holds(own, PASSES) && HIDDEN_FILES.some((name) => regexes.some((d) => takes(d, base + name)))) return null
  const nearer = block.filter((d) => d.name === 'location' && !isRegex(d) && (prefixOf(d.args)?.length ?? Infinity) > at.location.length)
  for (const name of STATIC_FILES) {
    const request = base + name
    const by = regexes.find((d) => takes(d, request))
    if (by && !holds(by, ON_PURPOSE) && !nearer.some((d) => takes(d, request))) return { request, by }
  }
  return null
}

export const explainRegexes = (
  files: Files,
  answer: Advised,
  tree: Directive[],
  check: (files: Files) => Advised,
): Explained<RegexExplanation> => {
  const isFixed = recheck(answer, check, (m) => takenOf(m) !== null)
  const explanations = answer.advice.flatMap((at, i): RegexExplanation[] => {
    const location = takenOf(at)
    const { file, line } = at
    if (location === null || file === null || line === null) return []
    if (answer.advice.findIndex((m) => isSame(m, at)) !== i) return []
    const [taken, ...others] = holdersOf(tree, { file, line, location }).map((block) => takenFrom(block, { file, line, location }))
    if (!taken || others.some((other) => JSON.stringify(other) !== JSON.stringify(taken))) return []
    const { request, by } = taken
    const [head] = headsAt(files, by.at, 'location', (args) => JSON.stringify(args) === JSON.stringify(by.args))
    if (!head || by.at.line === null) return []
    const fix = fixOf(
      files,
      at,
      'prefix',
      (args) => prefixOf(args) === location,
      (next) => isFixed(next, at),
    )
    if (!fix) return []
    const regex = head.read(head.written.join(' '))
    return [
      { kind: 'regex', location, request, regex, at: { line: by.at.line, file: by.at.file === file ? null : by.at.file }, fix, file, line },
    ]
  })
  return { advice: answer.advice.filter((m) => takenOf(m) === null || explanations.some((e) => explains(e, m))), explanations }
}

type Found = { found: Directive; around: Directive[] }

const findAll = (tree: Directive[], name: string, at: Placed, around: Directive[] = []): Found[] =>
  tree.flatMap((d) => [
    ...(d.name === name && samePlace(d.at, at) ? [{ found: d, around }] : []),
    ...(d.block && CONTEXTS.has(d.name) ? findAll(d.block, name, at, [d, ...around]) : []),
  ])

const atFrom = (own: Placed, { file, line }: { file: string | null; line: number }): At => ({ line, file: file === own.file ? null : file })

const explainEach = <T>(
  { advice }: Advised,
  isKind: (m: Message) => boolean,
  explainOne: (at: Message) => T | 'raw' | 'remove',
): Explained<T> => {
  const explanations: T[] = []
  const kept = advice.filter((at, i) => {
    if (!isKind(at)) return true
    const explained = explainOne(at)
    if (explained === 'remove') return false
    if (explained !== 'raw' && advice.findIndex((m) => isSame(m, at)) === i) explanations.push(explained)
    return true
  })
  return { advice: kept, explanations }
}

const hasOnly = ({ block }: Directive, names: string[]): boolean => (block ?? []).every((d) => names.includes(d.name))

export const explainIfs = (_: Files, answer: Advised, tree: Directive[]): Explained<IfExplanation> =>
  explainEach(
    answer,
    (m) => notRunOf(m) !== null,
    (own) => {
      const tried = notRunOf(own)
      if (!tried) return 'raw'
      const ifs = findAll(tree, 'if', own).filter(({ around: [location] }) =>
        location?.block?.some((d) => d.name === 'try_files' && samePlace(d.at, tried)),
      )
      if (ifs.length === 0) return 'raw'
      const wrong = ifs.filter(({ found }) => !hasOnly(found, ['break']) && !holds(found, PASSES))
      if (wrong.length === 0) return 'remove'
      const canMove = wrong.every(({ found, around }) => hasOnly(found, ['set', 'break']) && around[1]?.name === 'server')
      return { kind: 'if', at: atFrom(own, tried), fix: canMove ? 'move' : 'map', file: own.file, line: own.line }
    },
  )

const SCRIPT_PARAMS = 'include fastcgi_params;'
const SCRIPT_FILENAME = 'fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;'

const paramsOf = (d: Directive | undefined): Directive[] => (d?.block ?? []).filter(({ name }) => name === 'fastcgi_param')

const isPhp = ({ found, around }: Found): boolean =>
  [found, ...around.filter((d) => d.name === 'location')].some((d) => d.args.some((arg) => /php/i.test(arg)))

export const explainScripts = (_: Files, answer: Advised, tree: Directive[]): Explained<ScriptExplanation> =>
  explainEach(answer, isNoScript, (own) => {
    const passes = findAll(tree, 'fastcgi_pass', own)
      .map((pass) => ({ ...pass, holder: pass.around.find((d) => paramsOf(d).length > 0) }))
      .filter(({ holder }) => !paramsOf(holder).some((d) => d.args[0] === 'SCRIPT_FILENAME'))
    if (passes.length === 0) return 'raw'
    const pass = passes.find(isPhp)
    if (!pass) return 'remove'
    const { holder, around } = pass
    const [first] = paramsOf(holder)
    if (first && first.at.line === null) return 'raw'
    return {
      kind: 'script',
      add: first ? [SCRIPT_FILENAME] : [SCRIPT_PARAMS, SCRIPT_FILENAME],
      beside: first && first.at.line !== null && holder !== around[0] ? atFrom(own, { file: first.at.file, line: first.at.line }) : null,
      file: own.file,
      line: own.line,
    }
  })

export const explainUnused = (_: Files, answer: Advised): Explained<UnusedExplanation> =>
  explainEach(
    answer,
    (m) => unusedOf(m) !== null,
    (own) => {
      const unused = unusedOf(own)
      if (!unused) return 'raw'
      const { location, by, fix } = unused
      if (samePlace(unused, own) && location === by) return 'remove'
      return { kind: 'unused', by, at: atFrom(own, unused), fix, file: own.file, line: own.line }
    },
  )
