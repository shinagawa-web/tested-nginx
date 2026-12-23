import type { Directive, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import type { At } from './explain'
import { atOf } from './explain-by-text'
import { holdersOf } from './explain-parameter'

export type DuplicateNameExplanation = { kind: 'duplicate-name'; written: string; name: string; earlier: At | null }

const MESSAGES = [
  /^duplicate (?:upstream|"log_format" name|zone) "([\s\S]+)"$/,
  /^limit_(?:req|conn)_zone "([\s\S]+)" is already bound to key /,
  /^the shared memory zone "([\s\S]+)" is already declared for a different use$/,
]
const DEFINES_ZONE = /^(?:limit_(?:req|conn)_zone|(?:proxy|fastcgi|uwsgi|scgi)_cache_path)$/
const ZONE = /^((?:keys_)?zone=)([^:]+)/

const definedBy = ({ name, args }: Directive): { of: string; written: string; name: string } | null => {
  if (name === 'upstream') return { of: name, written: `${name} ${args[0]}`, name: args[0].toLowerCase() }
  if (name === 'log_format') return { of: name, written: `${name} ${args[0]}`, name: args[0] }
  const zone = DEFINES_ZONE.test(name) ? args.map((arg) => ZONE.exec(arg)).find(Boolean) : null
  return zone ? { of: 'zone', written: zone[0], name: zone[2] } : null
}

export const explainDuplicateName = (error: Message, tree: () => Directive[] | null): DuplicateNameExplanation | null => {
  const { file, message } = error
  const name = MESSAGES.map((re) => re.exec(message)?.[1]).find(Boolean)
  if (name === undefined || file === null) return null
  const isIt = (d: Directive) => samePlace(d.at, error) && definedBy(d)?.name.toLowerCase() === name.toLowerCase()
  for (const { directive, within } of holdersOf(tree() ?? [], isIt)) {
    const own = definedBy(directive)
    const siblings = within.at(-1)?.block ?? []
    const earlier = siblings.slice(0, siblings.indexOf(directive)).findLast((d) => {
      const other = definedBy(d)
      return other?.of === own?.of && other?.name === own?.name
    })
    const isBuiltIn = !earlier && own?.of === 'log_format' && name === 'combined' && within[0]?.name === 'http'
    if (!own || (earlier ? samePlace(earlier.at, error) : !isBuiltIn)) continue
    return { kind: 'duplicate-name', written: own.written, name, earlier: earlier ? atOf(earlier, file) : null }
  }
  return null
}
