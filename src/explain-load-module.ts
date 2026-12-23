import type { Directive, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import type { At } from './explain'
import { atOf } from './explain-by-text'

export type LoadModuleExplanation = { kind: 'load-module'; line: number; file: string; block: At & { text: string } }

const TOO_LATE = '"load_module" directive is specified too late'

export const explainLoadModule = (error: Message, tree: () => Directive[] | null): LoadModuleExplanation | null => {
  const { file, line, message } = error
  if (message !== TOO_LATE || file === null || line === null) return null
  const all = tree() ?? []
  const before = all.slice(
    0,
    all.findIndex((d) => d.name === 'load_module' && samePlace(d.at, error)),
  )
  const block = before.find((d) => d.block !== null)
  if (!block) return null
  return { kind: 'load-module', line, file, block: { ...atOf(block, file), text: `${[block.name, ...block.args].join(' ')} {` } }
}
