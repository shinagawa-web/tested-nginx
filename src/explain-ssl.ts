import type { CheckAnswer, Directive, Files, Message, Place } from '@shinagawa-web/twinx-engine'
import { isSslWarning, samePlace } from './check-view'
import type { At } from './explain'
import { headsAt, readOf, valueOf } from './explain-advice'
import { blank } from './explain-listen'
import { isSame } from './explain-silent'
import { changed, headOf, statementsOf } from './look-past'
import { listenKey } from './match'

export type SslExplanation = {
  kind: 'ssl-on'
  removed: boolean
  inHttp: boolean
  lines: (At & { written: string })[]
  listens: (At & { fixed: string })[]
  onListen?: boolean
  add?: string
}

type Judge = (files: Files) => Pick<CheckAnswer, 'error' | 'warnings'>
type Targets = Map<string, Place>
type Plan = { ssls: Targets; listens: Targets; inHttp: boolean }
type Edit = { at: Place; text: string }

const LISTEN_SSL = 'listen 443 ssl;'

const keyOf = (name: string, { file, line }: Place, args: string[]): string => JSON.stringify([file, line, name, args])
const targetsOf = (directives: Directive[]): Targets => new Map(directives.map(({ name, at, args }) => [keyOf(name, at, args), at]))

const isSslError = (error: Message | null): boolean => error?.message === 'unknown directive "ssl"'
export const named = (block: Directive[] | null, name: string): Directive[] => (block ?? []).filter((d) => d.name === name)
const isOnOrOff = ({ args, block }: Directive): boolean => !block && args.length === 1 && /^(?:on|off)$/i.test(args[0])
const isOn = (ssl: Directive | undefined): boolean => ssl?.args[0].toLowerCase() === 'on'

const isUnix = ({ args: [address = ''] }: Directive): boolean => /^unix:/i.test(address)
export const isPort80 = ({ args: [address = ''] }: Directive): boolean =>
  !/(?:^|:)\d+-\d+$/.test(address) && listenKey(address).endsWith(':80')
const isPlain = (listen: Directive): boolean => !isUnix(listen) && !listen.args.slice(1).some((word) => word === 'ssl' || word === 'quic')

const planOf = (http: Directive[]): Plan | null => {
  const ssls = http.flatMap((d) => (d.name === 'server' ? named(d.block, 'ssl') : d.name === 'ssl' ? [d] : []))
  if (ssls.length === 0 || !ssls.every(isOnOrOff)) return null
  const [outer] = named(http, 'ssl')
  const toChange: Directive[] = []
  const toKeep: Directive[] = []
  for (const { block } of named(http, 'server')) {
    const [own] = named(block, 'ssl')
    const listens = named(block, 'listen')
    if (isOn(own) && listens.length === 0) return null
    const keeps80 = !own || listens.some((d) => !isUnix(d) && !isPort80(d))
    for (const d of listens) (isOn(own ?? outer) && isPlain(d) && !(keeps80 && isPort80(d)) ? toChange : toKeep).push(d)
  }
  const listens = targetsOf(toChange)
  return [...targetsOf(toKeep).keys()].some((key) => listens.has(key)) ? null : { ssls: targetsOf(ssls), listens, inHttp: isOn(outer) }
}

const applied = (files: Files, { ssls, listens }: Plan): { next: Files; texts: Map<string, string> } => {
  const texts = new Map<string, string>()
  const next = Object.entries(files).map(([file, given]) => {
    const [, read] = readOf(given)
    const change = (text: string) =>
      statementsOf(text).reduceRight((left, { name, line, start }) => {
        if (name !== 'ssl' && name !== 'listen') return left
        const { words, end } = headOf(text, start)
        const written = words.map((word) => text.slice(word.start, word.end))
        const args = written.slice(1).map((word) => read(valueOf(word)))
        const key = keyOf(name, { file, line }, args)
        if (ssls.has(key)) {
          texts.set(key, read(`${written.join(' ')};`))
          return blank(left, start, end + 1)
        }
        if (!listens.has(key)) return left
        texts.set(key, read(`${written.toSpliced(2, 0, 'ssl').join(' ')};`))
        return `${left.slice(0, words[1].end)} ssl${left.slice(words[1].end)}`
      }, text)
    return [file, changed(given, change)]
  })
  return { next: Object.fromEntries(next), texts }
}

const fixOf = (
  files: Files,
  tree: Directive[],
  error: Message | null,
  judge: Judge,
): { lines: Edit[]; listens: Edit[]; inHttp: boolean } | null => {
  const plan = planOf(tree.find((d) => d.name === 'http')?.block ?? [])
  if (!plan) return null
  const { next, texts } = applied(files, plan)
  if (texts.size !== plan.ssls.size + plan.listens.size) return null
  const after = judge(next)
  if (isSslError(after.error) || after.warnings.some(isSslWarning) || (!error && after.error)) return null
  const editsOf = (targets: Targets) => [...targets].map(([key, at]) => ({ at, text: texts.get(key) ?? '' }))
  return { lines: editsOf(plan.ssls), listens: editsOf(plan.listens), inHttp: plan.inHttp }
}

const placeOf = ({ file, line }: Place, shown: string | null): At => ({ line: line ?? 0, file: file === shown ? null : file })

const inServer = (files: Files, tree: Directive[], error: Message, judge: Judge): SslExplanation | null => {
  const servers = named(tree.find((d) => d.name === 'http')?.block ?? [], 'server')
  const isIt = (d: Directive) => samePlace(d.at, error) && isOnOrOff(d)
  const server = servers.find(({ block }) => named(block, 'ssl').some(isIt))
  const ssl = named(server?.block ?? [], 'ssl').find(isIt)
  if (!server || !ssl || error.file === null) return null
  const heads = headsAt(files, error, 'ssl', (args) => JSON.stringify(args) === JSON.stringify(ssl.args))
  if (heads.length === 0) return null
  const listens = named(server.block, 'listen')
  const onListen = isOn(ssl) && listens.some(isPlain)
  const add = isOn(ssl) && listens.length === 0
  if (add) {
    const next = changed(files[error.file], (text) =>
      heads.reduceRight((left, { words: [{ start }], end }) => left.slice(0, start) + LISTEN_SSL + left.slice(end), text),
    )
    if (isSame(judge({ ...files, [error.file]: next }).error, error)) return null
  }
  const [{ written, read }] = heads
  const lines = [{ ...placeOf(ssl.at, error.file), written: read(`${written.join(' ')};`) }]
  return {
    kind: 'ssl-on',
    removed: true,
    inHttp: false,
    lines,
    listens: [],
    ...(onListen && { onListen }),
    ...(add && { add: LISTEN_SSL }),
  }
}

export const explainSslError = (files: Files, error: Message, judge: Judge, tree: () => Directive[] | null): SslExplanation | null => {
  if (!isSslError(error)) return null
  const parsed = tree() ?? []
  const fix = fixOf(files, parsed, error, judge)
  return (
    (fix && {
      kind: 'ssl-on',
      removed: true,
      inHttp: fix.inHttp,
      lines: fix.lines.map(({ at, text }) => ({ ...placeOf(at, error.file), written: text })),
      listens: fix.listens.map(({ at, text }) => ({ ...placeOf(at, error.file), fixed: text })),
    }) ??
    inServer(files, parsed, error, judge)
  )
}

export const explainSslWarnings = (
  files: Files,
  { error, warnings }: Pick<CheckAnswer, 'error' | 'warnings'>,
  judge: Judge,
  tree: Directive[],
): SslExplanation | null => {
  const warned = warnings.filter(isSslWarning)
  const fix = warned.length > 0 ? fixOf(files, tree, error, judge) : null
  if (!fix) return null
  const { file } = warned[0]
  const isOneFile = [...warned, ...[...fix.lines, ...fix.listens].map(({ at }) => at)].every((at) => at.file === file)
  const shown = isOneFile ? file : null
  return {
    kind: 'ssl-on',
    removed: false,
    inHttp: fix.inHttp,
    lines: fix.lines.map(({ at, text }) => ({ ...placeOf(at, shown), written: text })),
    listens: fix.listens.map(({ at, text }) => ({ ...placeOf(at, shown), fixed: text })),
  }
}
