import { useState } from 'hono/jsx'
import { search, type SearchProps } from '../../src/upgrade'

export default function ChangeSearch(p: SearchProps) {
  const [q, setQ] = useState('')
  const hits = search(p.items, q)
  return (
    <div style="margin-bottom:16px">
      <input
        id="q"
        type="search"
        placeholder={p.placeholder}
        aria-label={p.label}
        value={q}
        onInput={(e: Event) => setQ((e.target as HTMLInputElement).value)}
      />
      <ul class="plain" id="hits">
        {q.trim() === '' ? null : hits.length ? (
          hits.map((c) => (
            <li>
              <a href={c.href} dangerouslySetInnerHTML={{ __html: c.titleHtml }} />
            </li>
          ))
        ) : (
          <li class="small">{p.none}</li>
        )}
      </ul>
    </div>
  )
}
