import { describe, expect, it } from 'vitest'
import { changes } from '../src/data'
import { strings } from '../src/i18n'
import { makeRender } from '../src/render'

const page = (id: string) => makeRender('ja').changePage(changes.find((c) => c.id === id)!)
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
