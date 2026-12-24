import type { CheckAnswer, Directive, Files } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { named } from './explain-ssl'

export type AlwaysExplanation = {
  kind: 'always'
  file: string
  line: number
  headers: string[]
}

const PROTECTS = new Set([
  'x-frame-options',
  'x-content-type-options',
  'content-security-policy',
  'strict-transport-security',
  'referrer-policy',
  'permissions-policy',
])
const INSIDE: Record<string, string[]> = { http: ['server'], server: ['location'], location: ['location', 'if'], if: [] }

const placesIn = ({ name, block }: Directive): Directive[][] => {
  const inside = block ?? []
  return [inside, ...inside.filter((d) => INSIDE[name].includes(d.name)).flatMap(placesIn)]
}

const isOnlyWithSuccess = ({ args }: Directive): boolean => args.length === 2 && args[1] !== '' && PROTECTS.has(args[0].toLowerCase())

const byFile = (lines: Directive[]): AlwaysExplanation[] =>
  [...new Set(lines.map(({ at }) => at.file))].flatMap((file) => {
    const own = lines.filter(({ at }) => at.file === file)
    const { line } = own[0].at
    if (file === null || line === null) return []
    return [{ kind: 'always' as const, file, line, headers: [...new Set(own.map(({ args }) => args[0]))] }]
  })

export const explainAlways = (files: Files, { error }: Pick<CheckAnswer, 'error'>, tree: Directive[] | null): AlwaysExplanation[] => {
  const order = Object.keys(files)
  const seen = new Set<string>()
  return named(tree, 'http')
    .flatMap(placesIn)
    .flatMap((place) => byFile(named(place, 'add_header').filter((d) => isOnlyWithSuccess(d) && !(error && samePlace(error, d.at)))))
    .filter((one) => {
      const key = JSON.stringify(one)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
}
