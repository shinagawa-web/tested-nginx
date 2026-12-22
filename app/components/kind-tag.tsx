import type { ChangeKind } from '../../src/data'

const colors: Record<ChangeKind, string> = {
  added: 'bg-added-bg text-added',
  changed: 'bg-changed-bg text-changed',
  removed: 'bg-removed-bg text-removed',
}

export const KindTag = ({ kind, label }: { kind: ChangeKind; label: string }) => (
  <span class={`inline-block rounded-full px-2 py-0.5 text-xs leading-normal font-medium whitespace-nowrap ${colors[kind]}`}>{label}</span>
)
