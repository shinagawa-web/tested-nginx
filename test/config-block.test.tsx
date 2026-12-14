import { describe, expect, it } from 'vitest'
import { ChangePage } from '../app/components/change-page'
import { changes } from '../src/data'
import { strings } from '../src/i18n'

const page = (id: string) => {
  const html = <ChangePage L="ja" change={changes.find((c) => c.id === id)!} />
  // A JSX element is typed as a string or a promise of one; the change page has no async parts.
  if (html instanceof Promise) throw new Error('the change page rendered as a promise')
  return html.toString()
}
const configHeading = `<h3>${strings.ja.excfg}</h3>`

describe('config block on change pages', () => {
  it('leaves it out on a start page whose fix diff already shows the config', () => {
    expect(page('http2-header-size-directives-removed')).not.toContain(configHeading)
  })

  it('keeps it on a start page without a fix diff', () => {
    expect(page('proxy-ssl-certificate-empty-refused')).toContain(configHeading)
  })

  it('keeps it on a response page with a fix diff', () => {
    expect(page('ssl-protocols-default')).toContain(configHeading)
  })
})
