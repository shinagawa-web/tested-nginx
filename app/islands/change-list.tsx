import { useState } from 'hono/jsx'
import { type ChangeFilter, type ChangeListProps, filterChanges } from '../../src/upgrade'
import { field, label, row } from '../components/fields'
import { Fmt } from '../components/fmt'
import { KindTag } from '../components/kind-tag'

export default function ChangeList(p: ChangeListProps) {
  const { t } = p
  const [f, setF] = useState<ChangeFilter>({ q: '', v: '', log: '' })
  const rows = filterChanges(p.rows, f)
  const val = (e: Event) => (e.target as HTMLInputElement | HTMLSelectElement).value
  return (
    <div>
      <div class={`${row} mb-4 items-end`}>
        <div>
          <label class={label} for="cq">
            {t.word}
          </label>
          <input
            id="cq"
            class={`${field} w-full`}
            type="search"
            placeholder={t.wordph}
            value={f.q}
            onInput={(e: Event) => setF({ ...f, q: val(e) })}
          />
        </div>
        <div>
          <label class={label} for="cv">
            {t.ver}
          </label>
          <select class={field} id="cv" onChange={(e: Event) => setF({ ...f, v: val(e) })}>
            <option value="" selected={f.v === ''}>
              {t.all}
            </option>
            {p.versions.map((v) => (
              <option value={v} selected={f.v === v}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label class={label} for="cl">
            {t.inlog}
          </label>
          <select class={field} id="cl" onChange={(e: Event) => setF({ ...f, log: val(e) as ChangeFilter['log'] })}>
            <option value="" selected={f.log === ''}>
              {t.all}
            </option>
            <option value="yes" selected={f.log === 'yes'}>
              {t.yes}
            </option>
            <option value="no" selected={f.log === 'no'}>
              {t.no}
            </option>
          </select>
        </div>
      </div>
      {rows.length ? (
        <div class="overflow-x-auto">
          <table id="clist">
            <thead>
              <tr>
                <th>{t.ver}</th>
                <th>{t.kindh}</th>
                <th>{t.ch}</th>
                <th>{t.inlog}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr>
                  <td class="w-[1%] font-mono text-sm whitespace-nowrap">{r.minor}</td>
                  <td>
                    <KindTag kind={r.kind} label={t.kinds[r.kind]} />
                  </td>
                  <td>
                    <a href={r.href}>
                      <Fmt text={r.title} />
                    </a>
                  </td>
                  <td>{r.inlog ? t.yes : t.no}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p class="text-muted-foreground" id="cnone">
          {t.nomatch}
        </p>
      )}
    </div>
  )
}
