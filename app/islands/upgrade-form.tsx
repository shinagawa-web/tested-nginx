import { useEffect, useRef, useState } from 'hono/jsx'
import { type Directive, type Parse, type ParseError, dropTerminalLines, readConfig, resolveIncludes } from '../../src/config'
import { fill, upgradeResult, type UpgradeProps } from '../../src/upgrade'
import { Facts } from '../components/facts'
import { field, label, noSpellcheck, row, textarea } from '../components/fields'
import { Fmt } from '../components/fmt'
import { KindTag } from '../components/kind-tag'

type Picked = [File, string]
type Reading = { state: 'loading' | 'failed' } | { state: 'read'; tree: Directive[] } | { state: 'unreadable'; errors: ParseError[] }

let engine: Promise<Parse> | undefined
const loadEngine = () =>
  (engine ??= import('../../src/engine')
    .then((m) => m.startEngine())
    .catch((e: unknown) => {
      engine = undefined
      throw e
    }))

// Runs f once the page has loaded and the browser has nothing else to do, so that it delays neither the first
// render nor the first input.
const whenIdle = (f: () => void) => {
  if ('requestIdleCallback' in window) return void requestIdleCallback(() => f())
  const later = () => setTimeout(f, 200)
  if (document.readyState === 'complete') later()
  else addEventListener('load', later, { once: true })
}

const readText = (text: string, parse: Parse): Reading => {
  try {
    const { directives, errors } = readConfig(text, parse)
    return errors.length ? { state: 'unreadable', errors } : { state: 'read', tree: directives }
  } catch {
    return { state: 'unreadable', errors: [] }
  }
}

const entries = (d: FileSystemDirectoryEntry) =>
  new Promise<FileSystemEntry[]>((ok, ng) => {
    const r = d.createReader()
    const all: FileSystemEntry[] = []
    const next = () =>
      r.readEntries((es) => {
        if (es.length) {
          all.push(...es)
          next()
        } else ok(all)
      }, ng)
    next()
  })

const walk = async (e: FileSystemEntry): Promise<Picked[]> => {
  if (e.isFile) {
    const f = await new Promise<File>((ok, ng) => (e as FileSystemFileEntry).file(ok, ng))
    return [[f, e.fullPath.replace(/^\/+/, '')]]
  }
  if (!e.isDirectory) return []
  return (await Promise.all((await entries(e as FileSystemDirectoryEntry)).map(walk))).flat()
}

const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files')

export default function UpgradeForm(p: UpgradeProps) {
  const { t } = p
  const [from, setFrom] = useState(p.from)
  const [to, setTo] = useState(p.to)
  const [conf, setConf] = useState(p.conf)
  const [reading, setReading] = useState<Reading>({ state: 'read', tree: p.tree })
  const [heading, setHeading] = useState(fill(t.h1, { a: p.from, b: p.to }))
  const [over, setOver] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const latest = useRef(0)
  const text = useRef(p.conf)
  const parser = useRef<Parse>(null)

  // Every visitor's browser loads the engine in advance, so that the first paste does not wait for it (#207).
  // A paste during the load waits for the same load. A failed load shows nothing: the next input loads again.
  useEffect(
    () =>
      whenIdle(() => {
        loadEngine().then(
          (parse) => (parser.current = parse),
          () => {},
        )
      }),
    [],
  )

  const start = () => {
    latest.current = (latest.current ?? 0) + 1
    return latest.current
  }

  const withEngine = async (id: number, use: (parse: Parse) => void) => {
    if (!parser.current) {
      setReading({ state: 'loading' })
      try {
        parser.current = await loadEngine()
      } catch {
        if (id === latest.current) setReading({ state: 'failed' })
        return
      }
    }
    if (id === latest.current) use(parser.current)
  }

  const show = (value: string) => {
    text.current = value
    setConf(value)
  }

  const edit = async (value: string) => {
    const id = start()
    show(value)
    if (value.trim() === '') setReading({ state: 'read', tree: [] })
    else await withEngine(id, (parse) => setReading(readText(dropTerminalLines(value), parse)))
  }

  const choose = (a: string, b: string) => {
    setFrom(a)
    setTo(b)
    if (upgradeResult(p, a, b, []).newer) return
    // The heading and the URL take the versions from the list the page was built with, not the values read
    // from the selects, so that only a known version goes into the address bar and the language link.
    const known = (x: string) => p.versions.find((v) => v.v === x)?.v
    const ka = known(a)
    const kb = known(b)
    if (!ka || !kb) return
    const h1 = fill(t.h1, { a: ka, b: kb })
    const path = `${ka}-to-${kb}/`
    setHeading(h1)
    document.title = `${h1} | tested-nginx`
    history.replaceState(null, '', p.base + path)
    const lang = document.querySelector<HTMLAnchorElement>('a.lang')
    if (lang) lang.href = p.other + path
  }

  const load = async (picked: Promise<Picked[]>) => {
    const id = start()
    const files = await picked.then((xs) => Promise.all(xs.map(async ([f, path]) => ({ path, text: await f.text() })))).catch(() => [])
    if (id !== latest.current) return
    if (!files.length) return edit(text.current ?? '')
    show(resolveIncludes(files))
    await withEngine(id, (parse) => {
      const joined = resolveIncludes(files, (x) => readText(x, parse).state === 'read')
      show(joined)
      setReading(readText(joined, parse))
    })
  }

  const onPick = async (e: Event) => {
    const input = e.target as HTMLInputElement
    const xs = [...(input.files ?? [])].map((f): Picked => [f, f.webkitRelativePath || f.name])
    input.value = ''
    if (xs.length) await load(Promise.resolve(xs))
  }

  const onDrop = async (e: DragEvent) => {
    setOver(false)
    if (!hasFiles(e) || !e.dataTransfer) return
    e.preventDefault()
    const es = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry())
    const files = [...e.dataTransfer.files].map((f): Picked => [f, f.name])
    await load(es.every((x) => x !== null) ? Promise.all(es.map(walk)).then((xs) => xs.flat()) : Promise.resolve(files))
  }

  const res = upgradeResult(p, from, to, reading.state === 'read' ? reading.tree : [])
  const where = ({ file, line }: ParseError) =>
    line === null ? '' : fill(file === null ? t.errLine : t.errFile, { n: line, f: file ?? '' })
  const options = (sel: string) =>
    p.versions.map(({ v, label }) => (
      <option value={v} selected={v === sel}>
        {label}
      </option>
    ))

  return (
    <div>
      <h1 id="uh">{heading}</h1>
      <Facts>
        <dt>{t.howh}</dt>
        <dd>
          <ol>
            {t.how.map((h) => (
              <li>
                <Fmt text={h} />
              </li>
            ))}
          </ol>
        </dd>
      </Facts>
      <div class={`${row} items-end`}>
        <div>
          <label class={label} for="uf">
            {t.from}
          </label>
          <select class={field} id="uf" onChange={(e: Event) => choose((e.target as HTMLSelectElement).value, to)}>
            {options(from)}
          </select>
        </div>
        <div>
          <label class={label} for="ut">
            {t.to}
          </label>
          <select class={field} id="ut" onChange={(e: Event) => choose(from, (e.target as HTMLSelectElement).value)}>
            {options(to)}
          </select>
        </div>
      </div>
      <div class="mt-4">
        <label class={label} for="uc">
          nginx.conf
        </label>
        <p class="text-sm text-muted-foreground">
          {t.ta.map((line, i) => (
            <>
              {i > 0 ? <br /> : null}
              <Fmt text={line} />
            </>
          ))}
        </p>
        <textarea
          id="uc"
          {...noSpellcheck}
          class={textarea(over)}
          value={conf}
          onInput={(e: Event) => void edit((e.target as HTMLTextAreaElement).value)}
          onDragOver={(e: DragEvent) => {
            if (!hasFiles(e) || !e.dataTransfer) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e: DragEvent) => void onDrop(e)}
        />
        <div class={`${row} mt-2 items-end`}>
          <button
            type="button"
            class="inline-flex min-h-10 cursor-pointer items-center gap-[.35em] rounded-md bg-muted px-4 py-2 text-sm font-medium text-foreground hover:bg-border [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-inherit"
            id="udb"
            onClick={() => picker.current?.click()}
          >
            <Fmt text={t.pickdir} />
          </button>
          <input type="file" id="udf" ref={picker} multiple webkitdirectory hidden onChange={(e: Event) => void onPick(e)} />
        </div>
        <p class="mt-2 text-sm text-muted-foreground">{t.local}</p>
      </div>
      <h2>{t.chs}</h2>
      <div id="ures">
        {res.newer ? (
          <p class="text-muted-foreground">{t.newer}</p>
        ) : reading.state === 'loading' ? (
          <p class="text-muted-foreground">{t.reading}</p>
        ) : reading.state === 'failed' ? (
          <p>{t.noEngine}</p>
        ) : reading.state === 'unreadable' ? (
          <>
            <p>{t.unreadable}</p>
            {reading.errors.map((e) => (
              <p class="wrap-anywhere">
                {where(e)}
                {e.message}
              </p>
            ))}
          </>
        ) : (
          <>
            <p>{res.count}</p>
            {res.rows.length ? (
              <div class="overflow-x-auto">
                <table>
                  <thead>
                    <tr>
                      <th>{t.ver}</th>
                      <th>{t.kindh}</th>
                      <th>{t.ch}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {res.rows.map((r) => (
                      <tr>
                        <td class="w-[1%] font-mono text-sm whitespace-nowrap">{r.minor}</td>
                        <td>
                          <KindTag kind={r.kind} label={t.kinds[r.kind]} />
                        </td>
                        <td>
                          <a href={r.href}>
                            <Fmt text={r.title} />
                          </a>
                          {/* The class check has no style: test/islands.test.tsx finds the note by it. */}
                          {r.check.length ? (
                            <div class="check text-sm text-muted-foreground">
                              {t.check.split('{f}')[0]}
                              {r.check.map((f, i) => (
                                <>
                                  {i ? ', ' : ''}
                                  <code>{f}</code>
                                </>
                              ))}
                              {t.check.split('{f}')[1]}
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p class="text-muted-foreground">{t.none}</p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
