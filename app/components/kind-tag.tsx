import { type Change, type Lang, kindOf } from '../../src/data'
import { strings } from '../../src/i18n'

// The colored tag that says whether a change is added, changed or removed.
export const KindTag = ({ L, change }: { L: Lang; change: Change }) => {
  const kind = kindOf(change)
  return <span class={`k k-${kind}`}>{strings[L].kinds[kind]}</span>
}
