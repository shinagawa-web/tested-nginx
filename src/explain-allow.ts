import type { CheckAnswer, Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { KNOWN_INCLUDES, UNREAD, withUnread, withWord } from './explain-resolver'
import { isSame, MAX_CHECKS } from './explain-silent'
import { named } from './explain-ssl'

export type AllowExplanation = {
  kind: 'allow'
  file: string
  line: number
  allow: string
  block: string
  isDenied: boolean
  add: string | null
  fixed: string | null
}

type Block = { name: string; own: Directive[]; outer: Block[] }

const DENY = 'deny all;'
const EVERYONE = /^(?:all|0\.0\.0\.0\/0|::\/0)$/
const INNER: Record<string, string> = { http: 'server', server: 'location', location: 'location' }

const blocksIn = ({ name, block }: Directive, outer: Block[] = []): Block[] => {
  const own = block ?? []
  const one = { name, own, outer }
  return [one, ...named(own, INNER[name]).flatMap((inner) => blocksIn(inner, [one, ...outer]))]
}

const has = ({ own }: Block, name: string): boolean => named(own, name).length > 0

const isAnyEnough = (block: Block): boolean =>
  [block, ...block.outer].flatMap(({ own }) => named(own, 'satisfy'))[0]?.args[0]?.toLowerCase() === 'any'

const isEnded = (block: Block): boolean => has(block, 'return') || block.outer.some((one) => one.name === 'server' && has(one, 'return'))

const openAllowOf = (block: Block): Directive | null => {
  const allows = named(block.own, 'allow')
  const isLimited = has(block, 'deny') || has(block, UNREAD) || allows.some(({ args }) => EVERYONE.test(args[0] ?? ''))
  return isLimited || isAnyEnough(block) || isEnded(block) ? null : (allows.at(-1) ?? null)
}

export const explainAllow = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  check: (files: Files) => Message | null,
  treeIn: (files: Files) => Directive[] | null,
): AllowExplanation[] => {
  let checks = 0
  const fixOf = (directive: Directive): Pick<AllowExplanation, 'add' | 'fixed'> => {
    const none = { add: null, fixed: null }
    const fix = withWord(
      files,
      directive,
      () => ` ${DENY}`,
      (_, end) => ({ start: end, end }),
    )
    if (!fix || !fix.fixed.includes(DENY) || checks >= MAX_CHECKS) return none
    checks++
    const left = check(fix.next)
    if (left && !isSame(left, error)) return none
    return /deny all;\s*(?:#.*)?$/.test(fix.fixed) ? { add: DENY, fixed: null } : { add: null, fixed: fix.fixed }
  }

  const order = Object.keys(files)
  const seen = new Set<string>()
  return named(treeIn(withUnread(files, notes, KNOWN_INCLUDES)), 'http')
    .flatMap((http) => blocksIn(http))
    .flatMap((block) => {
      const directive = openAllowOf(block)
      if (!directive) return []
      const { at, args } = directive
      const { file, line } = at
      const key = JSON.stringify([at, args])
      if (file === null || line === null || seen.has(key) || (error && samePlace(error, at))) return []
      seen.add(key)
      const isDenied = block.outer.some((one) => has(one, 'deny'))
      return [{ kind: 'allow' as const, file, line, allow: args[0], block: block.name, isDenied, fix: () => fixOf(directive) }]
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
    .map(({ fix, ...one }) => ({ ...one, ...fix() }))
}
