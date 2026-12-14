import type { ChangeKind } from '../../src/data'

// The colored tag that says whether a change is added, changed or removed.
// It takes the kind and its label, not the change, so that the islands can use it in the browser too.
export const KindTag = ({ kind, label }: { kind: ChangeKind; label: string }) => <span class={`k k-${kind}`}>{label}</span>
