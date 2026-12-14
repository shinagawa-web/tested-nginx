import type { ChangeKind } from '../../src/data'

const colors: Record<ChangeKind, string> = {
  added: 'bg-added-bg text-added',
  changed: 'bg-changed-bg text-changed',
  removed: 'bg-removed-bg text-removed',
}

// The colored tag that says whether a change is added, changed or removed.
// It takes the kind and its label, not the change, so that the islands can use it in the browser too.
export const KindTag = ({ kind, label }: { kind: ChangeKind; label: string }) => (
  <span class={`inline-block rounded-full px-2 py-0.5 text-xs leading-normal font-medium whitespace-nowrap ${colors[kind]}`}>{label}</span>
)
