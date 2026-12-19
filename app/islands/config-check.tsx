import type { CheckAnswer, Message } from '@shinagawa-web/twinx-engine'
import { useEffect, useRef, useState } from 'hono/jsx'
import { type ConfigCheckProps, filesOf } from '../../src/config-check'
import { fill } from '../../src/upgrade'
import { field, label, noSpellcheck, row, textarea } from '../components/fields'
import { Fmt } from '../components/fmt'
import { ask, preload } from '../engine-client'

// What the result shows: nothing for an empty box, the answer of the engine for one version, or a check that
// could not run.
type Result = { state: 'empty' | 'checking' | 'failed' } | { state: 'answered'; nginx: string; answer: CheckAnswer }

export default function ConfigCheck(p: ConfigCheckProps) {
  const { t } = p
  const [nginx, setNginx] = useState(p.nginx)
  const [result, setResult] = useState<Result>({ state: 'empty' })
  const text = useRef('')
  const version = useRef(p.nginx)
  const latest = useRef(0)

  // Every visitor's browser loads the engine in advance, so that the first check does not wait for it (#207).
  useEffect(() => preload(), [])

  // Checks the text in the box at the chosen version. Only the answer to the latest input is shown: an answer
  // that comes after a newer input, and a failure of an older ask, change nothing.
  const run = async () => {
    latest.current = (latest.current ?? 0) + 1
    const id = latest.current
    const read = filesOf(text.current ?? '')
    if (!read) return setResult({ state: 'empty' })
    const at = version.current ?? p.nginx
    setResult({ state: 'checking' })
    try {
      const answer = await ask({ kind: 'check', ...read, nginx: at })
      if (id === latest.current) setResult({ state: 'answered', nginx: at, answer })
    } catch {
      if (id === latest.current) setResult({ state: 'failed' })
    }
  }

  const where = ({ file, line }: Message) => (line === null ? '' : fill(file === null ? t.errLine : t.errFile, { n: line, f: file ?? '' }))
  const messages = (heading: string, xs: Message[]) =>
    xs.length ? (
      <>
        <h3 class="mt-6 mb-2 font-semibold">{heading}</h3>
        <ul class="mb-4 list-disc pl-[1.2em]">
          {xs.map((m) => (
            <li class="wrap-anywhere">
              {where(m)}
              {m.message}
            </li>
          ))}
        </ul>
      </>
    ) : null

  return (
    <div>
      <div class={`${row} items-end`}>
        <div>
          <label class={label} for="cv">
            {t.version}
          </label>
          <select
            class={field}
            id="cv"
            onChange={(e: Event) => {
              version.current = (e.target as HTMLSelectElement).value
              setNginx(version.current)
              void run()
            }}
          >
            {p.versions.map((v) => (
              <option value={v} selected={v === nginx}>
                {v}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div class="mt-4">
        <label class={label} for="cc">
          nginx.conf
        </label>
        <p class="text-sm text-muted-foreground">
          <Fmt text={t.ta} />
        </p>
        <textarea
          id="cc"
          {...noSpellcheck}
          class={textarea(false)}
          onInput={(e: Event) => {
            text.current = (e.target as HTMLTextAreaElement).value
            void run()
          }}
        />
        <p class="mt-2 text-sm text-muted-foreground">{t.local}</p>
      </div>
      <h2>{t.result}</h2>
      <div id="cres">
        {result.state === 'checking' ? (
          <p class="text-muted-foreground">{t.checking}</p>
        ) : result.state === 'failed' ? (
          <p>{t.failed}</p>
        ) : result.state === 'answered' ? (
          <>
            <p>{fill(result.answer.refused ? t.refused : t.accepted, { v: result.nginx })}</p>
            {result.answer.error ? (
              <p class="wrap-anywhere">
                {where(result.answer.error)}
                {result.answer.error.message}
              </p>
            ) : null}
            {result.answer.wrapped ? (
              <p>
                <Fmt text={t.wrapped} />
              </p>
            ) : null}
            {messages(t.warnings, result.answer.warnings)}
            {messages(t.notes, result.answer.notes)}
          </>
        ) : null}
      </div>
    </div>
  )
}
