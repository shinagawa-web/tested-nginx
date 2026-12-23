import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { LoadModuleExplanation } from '../src/explain-load-module'

const main = 'nginx.conf'
const load = 'load_module modules/ngx_stream_module.so;'
const TOO_LATE = '"load_module" directive is specified too late'
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const late = (line: number, text: string, at: number, files: [own?: string, other?: string] = []): LoadModuleExplanation => ({
  kind: 'load-module',
  line,
  file: files[0] ?? main,
  block: { line: at, file: files[1] ?? null, text },
})

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ what: string; given: string | Files; explanation: LoadModuleExplanation }>([
    { what: 'after events', given: `events {}\n${load}\nhttp {}\n`, explanation: late(2, 'events {', 1) },
    { what: 'after both blocks', given: `user a;\nevents {\n}\nhttp {}\n${load}\n`, explanation: late(5, 'events {', 2) },
    { what: 'between http and events', given: `http {}\n${load}\nevents {}\n`, explanation: late(2, 'http {', 1) },
    { what: 'one before and one after', given: `${load}\nevents {}\nload_module b.so;\n`, explanation: late(3, 'events {', 2) },
    {
      what: 'in an included file',
      given: { [main]: 'events {}\ninclude a.conf;\n', 'a.conf': `\n${load}` },
      explanation: late(2, 'events {', 1, ['a.conf', main]),
    },
    {
      what: 'after an included block',
      given: { [main]: `include a.conf;\n${load}\n`, 'a.conf': '\nevents {}' },
      explanation: late(2, 'events {', 2, [main, 'a.conf']),
    },
    { what: 'before text that cannot be read', given: `events {}\n${load}\nhttp {\ngzip on "a;\n}\n`, explanation: late(2, 'events {', 1) },
  ])('explains a load_module that comes too late: $what', ({ given, explanation }) => {
    const { error, explanation: found } = answerOf(given, nginx)
    expect(error).toEqual({ message: TOO_LATE, file: explanation.file, line: explanation.line })
    expect(found).toEqual(explanation)
  })

  it('says nothing about one above every block', () => {
    const { error, explanation } = answerOf(`${load}\nevents {}\nhttp {}\n`, nginx)
    expect([error, explanation]).toEqual([null, undefined])
  })

  it.each(['events', 'http'])('keeps the explanation of one inside %s', (block) => {
    const { error, explanation } = answerOf(`${block} {\n${load}\n}\n`, nginx)
    expect(error?.message).toBe('"load_module" directive is not allowed here')
    expect(explanation).toMatchObject({ kind: 'wrong-place', directive: 'load_module', inside: { name: block, line: 1 }, outsideToo: true })
  })
})
