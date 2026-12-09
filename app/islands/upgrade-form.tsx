import { useRef, useState } from 'hono/jsx'
import { resolveIncludes } from '../../src/match-text'
import { fill, upgradeResult, type UpgradeProps } from '../../src/upgrade'

type Picked = [File, string]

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
  const [heading, setHeading] = useState(fill(t.h1, { a: p.from, b: p.to }))
  const [over, setOver] = useState(false)
  const picker = useRef<HTMLInputElement>(null)

  const choose = (a: string, b: string) => {
    setFrom(a)
    setTo(b)
    if (upgradeResult(p, a, b, '').newer) return
    const h1 = fill(t.h1, { a, b })
    const path = `${a}-to-${b}/`
    setHeading(h1)
    document.title = `${h1} | tested-nginx`
    history.replaceState(null, '', p.base + path)
    const lang = document.querySelector<HTMLAnchorElement>('a.lang')
    if (lang) lang.href = p.other + path
  }

  const load = async (xs: Picked[]) => {
    if (!xs.length) return
    setConf(resolveIncludes(await Promise.all(xs.map(async ([f, path]) => ({ path, text: await f.text() })))))
  }

  const onPick = async (e: Event) => {
    const input = e.target as HTMLInputElement
    const xs = [...(input.files ?? [])].map((f): Picked => [f, f.webkitRelativePath || f.name])
    input.value = ''
    await load(xs)
  }

  const onDrop = async (e: DragEvent) => {
    setOver(false)
    if (!hasFiles(e) || !e.dataTransfer) return
    e.preventDefault()
    const es = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry())
    const xs = es.every((x) => x !== null)
      ? (await Promise.all(es.map(walk))).flat()
      : [...e.dataTransfer.files].map((f): Picked => [f, f.name])
    await load(xs)
  }

  const res = upgradeResult(p, from, to, conf)
  const options = (sel: string) =>
    p.versions.map(({ v, label }) => (
      <option value={v} selected={v === sel}>
        {label}
      </option>
    ))

  return (
    <div>
      <h1 id="uh">{heading}</h1>
      <dl class="facts">
        <dt>{t.howh}</dt>
        <dd>
          <ol class="steps">
            {t.howHtml.map((h) => (
              <li dangerouslySetInnerHTML={{ __html: h }} />
            ))}
          </ol>
        </dd>
      </dl>
      <div class="row">
        <div>
          <label for="uf">{t.from}</label>
          <select id="uf" onChange={(e: Event) => choose((e.target as HTMLSelectElement).value, to)}>
            {options(from)}
          </select>
        </div>
        <div>
          <label for="ut">{t.to}</label>
          <select id="ut" onChange={(e: Event) => choose(from, (e.target as HTMLSelectElement).value)}>
            {options(to)}
          </select>
        </div>
      </div>
      <div style="margin-top:16px">
        <label for="uc">nginx.conf</label>
        <p class="small" dangerouslySetInnerHTML={{ __html: t.taHtml }} />
        <textarea
          id="uc"
          spellcheck={false}
          class={over ? 'over' : undefined}
          value={conf}
          onInput={(e: Event) => setConf((e.target as HTMLTextAreaElement).value)}
          onDragOver={(e: DragEvent) => {
            if (!hasFiles(e) || !e.dataTransfer) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e: DragEvent) => void onDrop(e)}
        />
        <div class="row" style="margin-top:8px">
          <button
            type="button"
            class="btn"
            id="udb"
            onClick={() => picker.current?.click()}
            dangerouslySetInnerHTML={{ __html: t.pickdirHtml }}
          />
          <input type="file" id="udf" ref={picker} multiple webkitdirectory hidden onChange={(e: Event) => void onPick(e)} />
        </div>
        <p class="small" style="margin-top:8px">
          {t.local}
        </p>
      </div>
      <h2>{t.chs}</h2>
      <div id="ures">
        {res.newer ? (
          <p class="sub">{t.newer}</p>
        ) : (
          <>
            <p>{res.count}</p>
            {res.rows.length ? (
              <div class="scroll">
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
                        <td class="v">{r.minor}</td>
                        <td dangerouslySetInnerHTML={{ __html: r.kindHtml }} />
                        <td>
                          <a href={r.href} dangerouslySetInnerHTML={{ __html: r.titleHtml }} />
                          {r.check.length ? (
                            <div class="small check">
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
              <p class="sub">{t.none}</p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
