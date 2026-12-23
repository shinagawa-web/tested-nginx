import type { Directive, Message } from '@shinagawa-web/twinx-engine'
import type { At } from './explain'
import { atOf, find } from './explain-by-text'

export type RootOrAliasExplanation =
  | { kind: 'root-and-alias'; line: number; file: string; earlier: At }
  | { kind: 'named-alias'; location: string }

const BOTH = /^"(root|alias)" directive is duplicate, "(root|alias)" directive was specified earlier$/
const IN_NAMED = 'the "alias" directive cannot be used inside the named location'

export const explainRootOrAlias = (error: Message, tree: () => Directive[] | null): RootOrAliasExplanation | null => {
  const { file, line, message } = error
  if (file === null || line === null) return null
  const failed = { file, line, message }
  if (message === IN_NAMED) {
    const outer = find(tree() ?? [], 'alias', failed)
      .map(({ within }) => within.at(-1))
      .find((d) => d?.name === 'location' && d.args[0].startsWith('@'))
    return outer ? { kind: 'named-alias', location: outer.args[0] } : null
  }
  const [, later, other] = BOTH.exec(message) ?? []
  if (!later) return null
  const earlier = find(tree() ?? [], later, failed)
    .map(({ before }) => before.findLast((d) => d.name === other))
    .find((d) => d !== undefined)
  return earlier ? { kind: 'root-and-alias', line, file, earlier: atOf(earlier, file) } : null
}
