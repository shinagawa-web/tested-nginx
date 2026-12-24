import type { CheckAnswer, Directive, Files, Message, NginxDirective, ParseAnswer, Place } from '@shinagawa-web/twinx-engine'
import { judgeBrotli } from './brotli'
import {
  conflictOf,
  droppedOf,
  isListenHttp2,
  isNoScript,
  isScriptAdvice,
  isSslWarning,
  mimeOf,
  notRunOf,
  samePlace,
  slashOf,
  suspiciousOf,
  takenOf,
  unjudgedOf,
  unusedOf,
} from './check-view'
import type { Explanation } from './explain'
import { explainAddress } from './explain-address'
import {
  type AdviceExplanation,
  explainAdvice,
  explainIfs,
  explainRegexes,
  explainScripts,
  explainSlashes,
  explainUnused,
} from './explain-advice'
import { type AliasExplanation, explainAlias } from './explain-alias'
import { type AllowExplanation, explainAllow } from './explain-allow'
import { type AlwaysExplanation, explainAlways } from './explain-always'
import { explainAutoindex, type AutoindexExplanation } from './explain-autoindex'
import { explainBrace } from './explain-brace'
import { explainBuffers } from './explain-buffers'
import { explainCertificate } from './explain-certificate'
import { explainCharacters } from './explain-characters'
import { explainChoice } from './explain-choice'
import { explainCopied } from './explain-copied'
import { beforeSyntaxError, cutsOf, dependsOnRest, isRaisedWhileReading, MARK } from './explain-cut'
import { explainDuplicateName } from './explain-duplicate-name'
import { explainHidden, type HiddenExplanation } from './explain-hidden'
import { explainHttps, type HttpsExplanation } from './explain-https'
import { explainIf, gluedIn } from './explain-if'
import { explainListen } from './explain-listen'
import { explainLoadModule } from './explain-load-module'
import { explainLocation } from './explain-location'
import { explainMap } from './explain-map'
import { explainMime, type MimeExplanation } from './explain-mime'
import { explainNames, type NameExplanation } from './explain-names'
import { explainNamesHash } from './explain-names-hash'
import { explainNested } from './explain-nested'
import { explainOpenBrace } from './explain-open-brace'
import { explainOrigin, type OriginExplanation } from './explain-origin'
import { explainParameter } from './explain-parameter'
import { explainPhp, type PhpExplanation } from './explain-php'
import { explainRange } from './explain-range'
import { explainRealIp, type RealIpExplanation } from './explain-real-ip'
import { explainRegex } from './explain-regex'
import { explainResolver, type ResolverExplanation } from './explain-resolver'
import { explainRoot, type RootExplanation } from './explain-root'
import { explainRootOrAlias } from './explain-root-or-alias'
import { explainSelf, type SelfExplanation } from './explain-self'
import { explainServerName, type ServerNameExplanation } from './explain-server-name'
import { explainSilent, isSame, type SilentSemicolon } from './explain-silent'
import { explainSilentCharacters, type SilentCharacters } from './explain-silent-characters'
import { explainSslError, explainSslWarnings, named, type SslExplanation } from './explain-ssl'
import { explainSwallowed } from './explain-swallowed'
import { explainSyntax } from './explain-syntax'
import { explainTarget, type TargetExplanation } from './explain-target'
import { explainTls, type TlsExplanation } from './explain-tls'
import { explainTryFiles, type TryFilesExplanation } from './explain-try-files'
import { explainUndefined } from './explain-undefined'
import { explainUri, type UriExplanation } from './explain-uri'
import { explainValue } from './explain-value'
import { explainVariable, UNKNOWN_VARIABLE, useOf } from './explain-variable'
import { type ConflictExplanation, explainConflicts, explainWarnings, type WarningExplanation } from './explain-warnings'
import { explainWebsocket, type WebsocketExplanation } from './explain-websocket'
import {
  changed,
  CONTEXTS,
  directivesIn,
  GEOIP,
  isStray,
  isStrayMessage,
  latin1,
  lookPast,
  type Statement,
  statementsOf,
  stopsAtDirective,
  straysIn,
} from './look-past'
import { fileName, loadsUnknownModule } from './modules'
import { certificateVariables, numberOf, withNumbersNamed } from './odd-variables'

type FromTree = {
  loaded: string[]
  geoip: { name: string; file: string | null; line: number | null }[]
}
type Variables = { name: string; file: string | null; line: number | null }[]
type Judged = CheckAnswer & FromTree & { variables: Variables }
export type Checked = Judged & {
  explanation?: Explanation
  warningExplanation?: WarningExplanation | SslExplanation
  lineExplanations?: (NameExplanation | MimeExplanation)[]
  conflictExplanations?: ConflictExplanation[]
  silentSemicolons?: SilentSemicolon[]
  silentCharacters?: SilentCharacters[]
  aliases?: AliasExplanation[]
  resolvers?: ResolverExplanation[]
  websockets?: WebsocketExplanation[]
  https?: HttpsExplanation[]
  tryFiles?: TryFilesExplanation[]
  roots?: RootExplanation[]
  hidden?: HiddenExplanation[]
  selfPasses?: SelfExplanation[]
  serverNames?: ServerNameExplanation[]
  tls?: TlsExplanation[]
  allows?: AllowExplanation[]
  uris?: UriExplanation[]
  phps?: PhpExplanation[]
  targets?: TargetExplanation[]
  origins?: OriginExplanation[]
  realIps?: RealIpExplanation[]
  always?: AlwaysExplanation[]
  autoindexes?: AutoindexExplanation[]
  adviceExplanations?: AdviceExplanation[]
}

type Engine = {
  check: (files: Files, main: string, nginx: string) => CheckAnswer
  parse: (files: Files, main: string, nginx: string) => ParseAnswer
  directives: (nginx: string) => NginxDirective[]
}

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

const NOT_GIVEN = /^file "(.+)" was not given$/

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

const isBeforeMark = (tree: Directive[], error: Message): boolean => {
  const all = tree.flatMap(function inside(d): Directive[] {
    return [d, ...(d.block ?? []).flatMap(inside)]
  })
  const met = all.find((d) => d.name === MARK || samePlace(d.at, error))
  return met !== undefined && met.name !== MARK
}

type Protocol = 'http' | 'stream'

const DEFINES = /^(?:js_set|perl_set|set_by_lua(?:_block|_file)?)$/
const GEOIP_VARIABLES = `area_code city city_continent_code city_country_code city_country_code3 city_country_name country_code
  country_code3 country_name dma_code latitude longitude org postal_code region region_name`
  .split(/\s+/)
  .map((name) => `$geoip_${name}`)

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

const insert = (files: Files, added: string, protocol: Protocol, { file, line }: Place, atEnd = false): Files | null => {
  if (file === null || line === null || !Object.hasOwn(files, file)) return null
  let found = false
  const next = changed(files[file], (text) => {
    const block = statementsOf(text).find((s) => s.name === protocol && s.line === line && s.within.length === 0)
    if (!block?.inside) return text
    found = true
    const to = atEnd ? block.end - 1 : block.inside
    return `${text.slice(0, to)} ${added}${text.slice(to)}`
  })
  return found ? { ...files, [file]: next } : null
}

const define = (files: Files, variables: string[], protocol: Protocol, place: Place): Files | null =>
  insert(files, variables.map((v) => `geo $${v} { default ""; } `).join(''), protocol, place)

const withCertificatesRead = (files: Files, tree: Directive[]): Files | null => {
  let next: Files | null = null
  for (const http of named(tree, 'http')) {
    const names = certificateVariables(http.block ?? [])
    if (names.length > 0)
      next = insert(next ?? files, `log_format ${MARK} "${names.map((n) => `\${${n}}`).join('')}"; `, 'http', http.at, true)
  }
  return next
}

const UNKNOWN_READ = /^unknown "(?:\w+|\{\w+\})" variable$/

const withNumbers = (answer: CheckAnswer, files: Files, check: (files: Files) => CheckAnswer): CheckAnswer => {
  if (answer.error && !UNKNOWN_READ.test(answer.error.message)) return answer
  const next = withNumbersNamed(files)
  const number = next && numberOf(check(next).error)
  return number ? { ...answer, error: { message: `unknown "${number}" variable`, file: null, line: null }, refused: true } : answer
}

const placeOf = (variable: string, directives: Directive[]): Place => {
  const use = useOf(variable)
  const found = directives.find(({ name, args, block }) => (!block || CONTEXTS.has(name)) && args.some((arg) => use.test(arg)))
  return found?.at ?? { file: null, line: null }
}

const DUPLICATE = /^the duplicate "(\w+)" variable$/
const MAX_CHECKS = 50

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
  let isRead = false
  for (;;) {
    const { error } = answer
    const read = error || isRead ? null : withCertificatesRead(files, tree)
    if (read) {
      isRead = true
      files = read
      answer = check(files)
      continue
    }
    const name = error && UNKNOWN_VARIABLE.exec(error.message)?.[1].toLowerCase()
    if (!name) break
    const around = blocks.filter((b) => hasPlace(b.block, error))
    const left = (around.length > 0 ? around : blocks).filter((b) => !b.added.has(name))
    const own = left.filter((b) => b.own.has(name))
    const into = own.length > 0 || !anyName ? own : left
    if (into.length === 0 || (own.length === 0 && ++guessed === MAX_CHECKS)) break
    for (const b of into) b.added.add(name)
    let next: Files | null
    for (;;) {
      next = files
      for (const b of into) next = next && define(next, own.length > 0 ? [...b.own] : [name], b.protocol, b.at)
      if (!next) break
      answer = check(next)
      const taken = answer.error && DUPLICATE.exec(answer.error.message)?.[1].toLowerCase()
      if (!taken || !own.some((b) => b.own.delete(taken))) break
    }
    if (!next) break
    if (own.length === 0 && !names.includes(name)) names.push(name)
    files = next
  }
  const directives = directivesIn(tree)
  const index = (v: Variables[number]) => directives.findIndex(({ at }) => samePlace(at, v))
  const variables = names.map((name) => ({ name, ...placeOf(name, directives) })).sort((a, b) => index(a) - index(b))
  return { answer: withNumbers(answer, files, check), variables }
}

const MODULE_NOTE = /^not checked: file "\/etc\/nginx\/(.+)" in "load_module" was not given$/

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

const withBrotli = (answer: CheckAnswer, tree: Directive[], loaded: ReadonlySet<string>): CheckAnswer => {
  const { error, warnings } = judgeBrotli(tree, loaded)
  const all = warnings.length ? { ...answer, warnings: [...answer.warnings, ...warnings] } : answer
  return error && (!answer.error || comesFirst(tree, error, answer.error)) ? { ...all, error, refused: true } : all
}

const comesBefore = (stray: Place, given: Files, files: Files, check: (files: Files) => CheckAnswer): boolean => {
  const { file, line } = stray
  if (file === null || !Object.hasOwn(given, file)) return false
  const text = given[file]
  const start = straysIn(typeof text === 'string' ? text : latin1(text)).find((s) => s.line === line)?.start
  if (start === undefined) return false
  const stopped = changed(files[file], (t) => `${t.slice(0, start)};${t.slice(start)}`)
  return check({ ...files, [file]: stopped }).error?.message === 'unexpected ";"'
}

const withStray = (
  answer: CheckAnswer,
  tree: Directive[],
  given: Files,
  files: Files,
  check: (files: Files) => CheckAnswer,
): CheckAnswer => {
  const stray = directivesIn(tree).find((d) => isStray(d.name))
  if (!stray) return answer
  const known = { ...answer, notes: answer.notes.filter((n) => !isStrayMessage(n)) }
  if (answer.error && !comesBefore(stray.at, given, files, check)) return known
  return { ...known, error: { message: `unknown directive "${stray.name}"`, ...stray.at }, refused: true }
}

const withGlued = (answer: CheckAnswer, tree: Directive[], loaded: ReadonlySet<string>): CheckAnswer => {
  if (answer.error || loadsUnknownModule([...loaded])) return answer
  const names = directivesIn(tree).flatMap(({ name, args }) => (name === 'if' && gluedIn(args)) || [])
  if (names.length === 0) return answer
  return { ...answer, error: { message: `unknown "${names[0]}" variable`, file: null, line: null }, refused: true }
}

const stoppedBy = (whole: CheckAnswer, unread: Message | null): CheckAnswer =>
  unread && stopsAtDirective(whole) ? { ...whole, error: unread } : whole

const judgedAsRead = (engine: Engine, files: Files, main: string, nginx: string): Judged => {
  const asGiven = engine.check(files, main, nginx)
  const { wrapped } = asGiven
  const given = wrapped ? { ...files, [main]: withEvents(files[main]) } : files
  const whole = wrapped ? engine.check(given, main, nginx) : asGiven
  const parsed = treeOf(engine, given, main, nginx)
  const tree = parsed.tree ?? []
  const found = walk(tree, { loaded: [], geoip: [] })
  const loaded = new Set(found.loaded.map(fileName))
  const check = (next: Files) => engine.check(next, main, nginx)
  const first = stoppedBy(whole, parsed.error)
  const past = lookPast(first, given, tree, loaded, check, (next) => treeOf(engine, next, main, nginx).tree)
  const { answer: known, variables } = withVariables(past.answer, check, past.files, tree, loaded)
  const noted = withPaths(past.withNotes(known), tree, main)
  const answer = {
    ...withGlued(withBrotli(withStray(noted, tree, given, past.files, check), tree, loaded), tree, loaded),
    ...found,
    variables,
  }
  if (!wrapped || answer.error || (answer.refused && found.loaded.length === 0)) return answer
  return { ...answer, error: { message: 'no "events" section in configuration', file: null, line: null }, refused: true }
}

const MAX_CUTS = 2

const judged = (engine: Engine, files: Files, main: string, nginx: string, cuts = MAX_CUTS): Judged => {
  const whole = judgedAsRead(engine, files, main, nginx)
  const cut = cuts > 0 && whole.error && beforeSyntaxError(files, whole.error)
  if (!cut) return whole
  const { tree } = treeOf(engine, cut.marked, main, nginx)
  if (!tree) return whole
  const before = judged(engine, cut.files, main, nginx, cuts - 1)
  const { error } = before
  return error && isRaisedWhileReading(error) && isBeforeMark(tree, error) ? before : whole
}

const isAboutLast = (message: string, text: string, onLine: Statement[]): boolean => {
  const last = onLine[onLine.length - 1]
  const others = onLine.slice(0, -1)
  const closes = text.slice(text.lastIndexOf('\n', last.start) + 1, last.start).includes('}')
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

const withNginxLines = (answer: Checked, files: Files): Checked => {
  const read = new Map<string, { text: string; statements: Statement[] }>()
  const moved = <M extends Message>(m: M): M => {
    const { file, line, message } = m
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
    const stray = isStrayMessage(m) ? straysIn(text).find((s) => s.line === line) : undefined
    const last = stray ?? onLine[onLine.length - 1]
    const more = text.slice(last.start, last.inside ?? last.end).split('\n').length - 1
    return more > 0 && (stray || isAboutLast(message, text, onLine)) ? { ...m, line: line + more } : m
  }
  const { error, warnings, lineExplanations, ignored, conflicts } = answer
  return {
    ...answer,
    error: error && !unjudgedOf(error) ? moved(error) : error,
    warnings: warnings.map(moved),
    ...(lineExplanations && { lineExplanations: lineExplanations.map(moved) }),
    ignored: ignored.map(moved),
    conflicts: conflicts.map(moved),
  }
}

const explanationOf = (engine: Engine, files: Files, main: string, nginx: string, answer: Judged, error: Message): Explanation | null => {
  const judge = (next: Files) => judged(engine, next, main, nginx)
  const check = (next: Files) => judge(next).error
  const directives = () => engine.directives(nginx)
  const treeIn = (next: Files) => treeOf(engine, next, main, nginx).tree
  const tree = () => treeIn(files)
  const byBrace = () => {
    const found = explainBrace(files, error, check, directives, tree)
    return (found?.kind === 'value-count' ? explainValue(files, error, check, directives) : null) ?? found
  }
  return (
    explainCharacters(files, error, check) ??
    explainCopied(files, error, check, directives) ??
    explainSyntax(files, error, check) ??
    explainIf(files, error, check, treeIn) ??
    byBrace() ??
    explainSwallowed(files, main, error, check, directives) ??
    explainVariable(files, main, error, check, directives, tree) ??
    explainListen(files, error, check, tree) ??
    explainLocation(files, error, check, tree) ??
    explainNamesHash(files, main, error, check, tree) ??
    explainSslError(files, error, judge, tree) ??
    explainCertificate(files, main, answer, tree) ??
    explainUndefined(files, main, answer, check, tree) ??
    explainValue(files, error, check, directives) ??
    explainChoice(files, error, check) ??
    explainRange(files, error, check) ??
    explainMap(files, error, check, tree) ??
    explainParameter(files, error, check, directives, tree) ??
    explainAddress(files, answer, check, tree) ??
    explainLoadModule(error, tree) ??
    explainRootOrAlias(error, tree) ??
    explainNested(files, error, check, tree) ??
    explainRegex(files, error, check) ??
    explainBuffers(files, error, check, tree) ??
    explainDuplicateName(error, tree) ??
    explainOpenBrace(files, error, check, directives)
  )
}

const explainedByCut = (engine: Engine, files: Files, main: string, nginx: string, error: Message): Explanation | null => {
  const isRead = (given: Files) => treeOf(engine, given, main, nginx).tree !== null
  const whole = treeOf(engine, files, main, nginx)
  if (whole.tree || isSame(whole.error, error)) return null
  for (const cut of cutsOf(files, error)) {
    const answer = isRead(cut.files) ? judged(engine, cut.files, main, nginx) : null
    if (!answer || !isSame(answer.error, error)) continue
    const explanation = explanationOf(engine, cut.files, main, nginx, answer, error)
    return explanation && !dependsOnRest(explanation, cut, error.line) ? explanation : null
  }
  return null
}

const explained = (engine: Engine, files: Files, main: string, nginx: string): Checked => {
  const answer = judged(engine, files, main, nginx)
  const { error } = answer
  if (!error || unjudgedOf(error)) return answer
  try {
    const explanation = explanationOf(engine, files, main, nginx, answer, error) ?? explainedByCut(engine, files, main, nginx, error)
    return explanation ? { ...answer, explanation } : answer
  } catch {
    return answer
  }
}

const withSilentExplained = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const silentSemicolons = explainSilent(
      files,
      answer.error,
      (next) => judged(engine, next, main, nginx).error,
      () => engine.directives(nginx),
    )
    return silentSemicolons.length > 0 ? { ...answer, silentSemicolons } : answer
  } catch {
    return answer
  }
}

const readTree = (engine: Engine, files: Files, main: string, nginx: string): Directive[] => {
  const { tree, error } = treeOf(engine, files, main, nginx)
  if (tree || !error) return tree ?? []
  for (const cut of cutsOf(files, error)) {
    const read = treeOf(engine, cut.files, main, nginx).tree
    if (read) return read
  }
  return []
}

const withSilentCharacters = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const silentCharacters = explainSilentCharacters(
      files,
      answer,
      answer.explanation?.kind === 'characters' ? answer.explanation : null,
      (next) => judged(engine, next, main, nginx),
      () => readTree(engine, files, main, nginx),
    )
    return silentCharacters.length > 0 ? { ...answer, silentCharacters } : answer
  } catch {
    return answer
  }
}

const withAliases = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const aliases = explainAlias(
      files,
      answer.error,
      (next) => judged(engine, next, main, nginx).error,
      treeOf(engine, files, main, nginx).tree ?? [],
    )
    return aliases.length > 0 ? { ...answer, aliases } : answer
  } catch {
    return answer
  }
}

const withResolvers = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const resolvers = explainResolver(
      files,
      answer,
      (next) => judged(engine, next, main, nginx).error,
      (next) => treeOf(engine, next, main, nginx).tree,
    )
    return resolvers.length > 0 ? { ...answer, resolvers } : answer
  } catch {
    return answer
  }
}

const withWebsockets = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const websockets = explainWebsocket(files, answer, nginx, (next) => treeOf(engine, next, main, nginx).tree)
    return websockets.length > 0 ? { ...answer, websockets } : answer
  } catch {
    return answer
  }
}

const withHttps = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const https = explainHttps(
      files,
      answer,
      nginx,
      (next) => judged(engine, next, main, nginx).error,
      (next) => treeOf(engine, next, main, nginx).tree,
    )
    return https.length > 0 ? { ...answer, https } : answer
  } catch {
    return answer
  }
}

const withTryFiles = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const tryFiles = explainTryFiles(
      files,
      answer,
      (next) => judged(engine, next, main, nginx).error,
      (next) => treeOf(engine, next, main, nginx).tree,
    )
    return tryFiles.length > 0 ? { ...answer, tryFiles } : answer
  } catch {
    return answer
  }
}

const withRoots = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const roots = explainRoot(
      files,
      answer,
      (next) => judged(engine, next, main, nginx).error,
      (next) => treeOf(engine, next, main, nginx).tree,
    )
    return roots.length > 0 ? { ...answer, roots } : answer
  } catch {
    return answer
  }
}

const withHidden = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const hidden = explainHidden(
      files,
      answer,
      (next) => judged(engine, next, main, nginx).error,
      (next) => treeOf(engine, next, main, nginx).tree,
    )
    return hidden.length > 0 ? { ...answer, hidden } : answer
  } catch {
    return answer
  }
}

const withSelfPasses = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const selfPasses = explainSelf(files, answer, (next) => treeOf(engine, next, main, nginx).tree)
    return selfPasses.length > 0 ? { ...answer, selfPasses } : answer
  } catch {
    return answer
  }
}

const withTls = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const tls = explainTls(
      files,
      answer,
      nginx,
      (next) => judged(engine, next, main, nginx).error,
      (next) => treeOf(engine, next, main, nginx).tree,
    )
    return tls.length > 0 ? { ...answer, tls } : answer
  } catch {
    return answer
  }
}

const withAllows = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const allows = explainAllow(
      files,
      answer,
      (next) => judged(engine, next, main, nginx).error,
      (next) => treeOf(engine, next, main, nginx).tree,
    )
    return allows.length > 0 ? { ...answer, allows } : answer
  } catch {
    return answer
  }
}

const withUris = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const uris = explainUri(
      files,
      answer,
      (next) => judged(engine, next, main, nginx).error,
      (next) => treeOf(engine, next, main, nginx).tree,
    )
    return uris.length > 0 ? { ...answer, uris } : answer
  } catch {
    return answer
  }
}

const withPhps = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const phps = explainPhp(files, answer, (next) => treeOf(engine, next, main, nginx).tree)
    return phps.length > 0 ? { ...answer, phps } : answer
  } catch {
    return answer
  }
}

const withTargets = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const targets = explainTarget(files, answer, (next) => treeOf(engine, next, main, nginx).tree)
    return targets.length > 0 ? { ...answer, targets } : answer
  } catch {
    return answer
  }
}

const withOrigins = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const origins = explainOrigin(files, answer, (next) => treeOf(engine, next, main, nginx).tree)
    return origins.length > 0 ? { ...answer, origins } : answer
  } catch {
    return answer
  }
}

const withRealIps = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const realIps = explainRealIp(files, answer, (next) => treeOf(engine, next, main, nginx).tree)
    return realIps.length > 0 ? { ...answer, realIps } : answer
  } catch {
    return answer
  }
}

const withAlways = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const always = explainAlways(files, answer, treeOf(engine, files, main, nginx).tree)
    return always.length > 0 ? { ...answer, always } : answer
  } catch {
    return answer
  }
}

const withAutoindexes = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const autoindexes = explainAutoindex(files, answer, (next) => treeOf(engine, next, main, nginx).tree)
    return autoindexes.length > 0 ? { ...answer, autoindexes } : answer
  } catch {
    return answer
  }
}

const swallowingOf = ({ silentSemicolons = [], explanation, error }: Checked, main: string): SilentSemicolon[] => {
  if (explanation?.kind !== 'missing-semicolon' || !explanation.next) return silentSemicolons
  const { next, file = error?.file ?? main } = explanation
  return [...silentSemicolons, { ...explanation, kind: 'silent-semicolon', file, next }]
}

const withWarningsExplained = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const said = [...answer.warnings, ...answer.conflicts]
    if (!said.some((m) => isListenHttp2(m) || isSslWarning(m) || suspiciousOf(m) !== null || mimeOf(m) !== null || conflictOf(m)))
      return answer
    const { tree } = treeOf(engine, files, main, nginx)
    if (!tree) return answer
    const warningExplanation =
      explainWarnings(tree, answer.warnings) ?? explainSslWarnings(files, answer, (next) => judged(engine, next, main, nginx), tree)
    const silent = swallowingOf(answer, main)
    const lineExplanations = [...explainNames(tree, answer.warnings, silent), ...explainMime(files, tree, answer.warnings, silent)]
    const conflictExplanations = explainConflicts(tree, said)
    return {
      ...answer,
      ...(warningExplanation && { warningExplanation }),
      ...(lineExplanations.length > 0 && { lineExplanations }),
      ...(conflictExplanations.length > 0 && { conflictExplanations }),
    }
  } catch {
    return answer
  }
}

const withServerNames = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    const serverNames = explainServerName(
      files,
      answer.error,
      (answer.lineExplanations ?? []).filter((e) => e.kind === 'server-name-slash'),
      swallowingOf(answer, main),
      (next) => judged(engine, next, main, nginx).error,
      treeOf(engine, files, main, nginx).tree ?? [],
    )
    return serverNames.length > 0 ? { ...answer, serverNames } : answer
  } catch {
    return answer
  }
}

const withAdviceExplained = (answer: Checked, engine: Engine, files: Files, main: string, nginx: string): Checked => {
  try {
    if (!answer.advice.some(droppedOf)) return answer
    const { tree } = treeOf(engine, files, main, nginx)
    const adviceExplanations = explainAdvice(answer.advice, tree, () => engine.directives(nginx))
    return adviceExplanations.length > 0 ? { ...answer, adviceExplanations } : answer
  } catch {
    return answer
  }
}

const withFixesExplained = (
  answer: Checked,
  engine: Engine,
  files: Files,
  main: string,
  nginx: string,
  explainAll: typeof explainSlashes | typeof explainRegexes | typeof explainIfs | typeof explainScripts | typeof explainUnused,
  isKind: (m: Message) => boolean,
  failed = answer,
): Checked => {
  try {
    if (!answer.advice.some(isKind)) return answer
    const tree = treeOf(engine, files, main, nginx).tree ?? []
    const { advice, explanations } = explainAll(files, answer, tree, (next) => judged(engine, next, main, nginx))
    const adviceExplanations = [...(answer.adviceExplanations ?? []), ...explanations]
    return { ...answer, advice, ...(adviceExplanations.length > 0 && { adviceExplanations }) }
  } catch {
    return failed
  }
}

export const checked = (engine: Engine, files: Files, main: string, nginx: string): Checked => {
  const silent = withSilentExplained(explained(engine, files, main, nginx), engine, files, main, nginx)
  const aliased = withAliases(withSilentCharacters(silent, engine, files, main, nginx), engine, files, main, nginx)
  const resolved = withResolvers(aliased, engine, files, main, nginx)
  const secured = withHttps(withWebsockets(resolved, engine, files, main, nginx), engine, files, main, nginx)
  const rooted = withRoots(withTryFiles(secured, engine, files, main, nginx), engine, files, main, nginx)
  const passed = withSelfPasses(withHidden(rooted, engine, files, main, nginx), engine, files, main, nginx)
  const allowed = withAllows(withTls(passed, engine, files, main, nginx), engine, files, main, nginx)
  const limited = withPhps(withUris(allowed, engine, files, main, nginx), engine, files, main, nginx)
  const opened = withOrigins(withTargets(limited, engine, files, main, nginx), engine, files, main, nginx)
  const headed = withAlways(withRealIps(opened, engine, files, main, nginx), engine, files, main, nginx)
  const answer = withAutoindexes(headed, engine, files, main, nginx)
  const kept = { ...answer, advice: answer.advice.filter((m) => !isScriptAdvice(m)) }
  const dropped = withAdviceExplained(kept, engine, files, main, nginx)
  const slashed = withFixesExplained(dropped, engine, files, main, nginx, explainSlashes, (m) => slashOf(m) !== null)
  const isTaken = (m: Message) => takenOf(m) !== null
  const failed = { ...slashed, advice: slashed.advice.filter((m) => !isTaken(m)) }
  const taken = withFixesExplained(slashed, engine, files, main, nginx, explainRegexes, isTaken, failed)
  const unused = withFixesExplained(taken, engine, files, main, nginx, explainUnused, (m) => unusedOf(m) !== null)
  const ifs = withFixesExplained(unused, engine, files, main, nginx, explainIfs, (m) => notRunOf(m) !== null)
  const advised = withFixesExplained(ifs, engine, files, main, nginx, explainScripts, isNoScript)
  const warned = withWarningsExplained(advised, engine, files, main, nginx)
  return withNginxLines(withServerNames(warned, engine, files, main, nginx), files)
}
