import { useEffect, useRef, useState } from 'hono/jsx'
import { checkView } from '../../src/check-view'
import type { Checked } from '../../src/checked'
import { type ConfigCheckProps, filesOf } from '../../src/config-check'
import { CheckAnswer } from '../components/check-answer'
import { field, label, noSpellcheck, row, textarea } from '../components/fields'
import { Fmt } from '../components/fmt'
import { ask, preload } from '../engine-client'

type Result =
  | { state: 'empty' | 'checking' | 'failed' }
  | { state: 'answered'; nginx: string; answer: Checked; files: string[]; dump: boolean }

export default function ConfigCheck(p: ConfigCheckProps) {
  const { t } = p
  const [nginx, setNginx] = useState(p.nginx)
  const [result, setResult] = useState<Result>({ state: 'empty' })
  const text = useRef('')
  const version = useRef(p.nginx)
  const latest = useRef(0)

  useEffect(() => preload(), [])

  const run = async () => {
    latest.current = (latest.current ?? 0) + 1
    const id = latest.current
    const read = filesOf(text.current ?? '')
    if (!read) return setResult({ state: 'empty' })
    const at = version.current ?? p.nginx
    setResult({ state: 'checking' })
    try {
      const answer = await ask({ kind: 'check', files: read.files, main: read.main, nginx: at })
      if (id === latest.current) setResult({ state: 'answered', nginx: at, answer, files: Object.keys(read.files), dump: read.dump })
    } catch {
      if (id === latest.current) setResult({ state: 'failed' })
    }
  }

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
          <CheckAnswer view={checkView(result.answer, result.dump)} files={result.files} nginx={result.nginx} t={t} />
        ) : null}
      </div>
    </div>
  )
}
