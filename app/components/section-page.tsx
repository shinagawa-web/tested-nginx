import type { Lang } from '../../src/data'
import { strings } from '../../src/i18n'

// The placeholder page of a section that has no content yet: its name, its one-line
// description and a note that it is not ready.
export const SectionPage = ({ L, sectionKey }: { L: Lang; sectionKey: string }) => {
  const t = strings[L]
  const [, name, line] = t.sections.find(([k]) => k === sectionKey) ?? ['', '', '']
  return (
    <>
      <h1>{name}</h1>
      <p>{line}</p>
      <p class="text-muted-foreground">{t.notready}</p>
    </>
  )
}
