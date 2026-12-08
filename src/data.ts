import versions from '../data/versions.json'

export type Lang = 'en' | 'ja'
export type Kind = 'start' | 'tls' | 'resp'
export type RespResult = { status: number; body?: string }
export type Result = string | RespResult
export type Condition =
  | { type: 'param'; directive: string; parameter: string }
  | { type: 'var'; prefix: string }
  | { type: 'absent'; directive: string; with: string }
  | { type: 'conflict'; directive: string }
  | { type: 'any' }
export type RequestCondition = { type: 'tls'; protocol: string } | { type: 'dupHeader' } | { type: 'ctlUri' }
export type Fix =
  | { none: true }
  | { diff: string; checked: { from: string; to: string }; result: Result }
export type Change = {
  id: string
  since: string
  verified: boolean
  test: { kind: Kind; file: string }
  condition: Condition
  request?: RequestCondition
  run: { config: string; request: string }
  before: { result: Result; output: string }
  after: { result: Result; output: string }
  fix?: Fix
  changes?: { version: string; type: string; text: string }
}

export const V: string[] = versions

const files = import.meta.glob<Change>('/data/changes/*.json', { eager: true, import: 'default' })

export const changes: Change[] = Object.values(files).sort((a, b) =>
  b.since.localeCompare(a.since, undefined, { numeric: true })
)

export const findChange = (id: string) => changes.find((c) => c.id === id)
