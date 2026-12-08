import { type Change, type Lang, type Result, type RespResult, V } from './data'
import { en, type Strings } from './i18n/en'
import { ja } from './i18n/ja'

export const strings: Record<Lang, Strings> = { en, ja }

const BASE = import.meta.env.BASE_URL.endsWith('/') ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`

export const url = (L: Lang, path: string) => `${BASE}${L === 'ja' ? 'ja/' : ''}${path}`
export const changeUrl = (L: Lang, id: string) => url(L, `changes/${id}/`)

const vi = (v: string) => V.indexOf(v.split('.').slice(0, 2).join('.'))

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
export const fmt = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code class="nw">$1</code>')

export const makeRender = (L: Lang) => {
  const t = strings[L]
  const condText = (c: Change) => {
    const k = c.condition
    const f = t.cond
    return k.type === 'param'
      ? f.param(k.directive, k.parameter)
      : k.type === 'var'
        ? f.var(k.prefix)
        : k.type === 'absent'
          ? f.absent(k.directive, k.with)
          : k.type === 'conflict'
            ? f.conflict(k.directive)
            : f.any
  }
  const rqText = (c: Change) => {
    const r = c.request
    if (!r) return ''
    return r.type === 'tls' ? t.rq.tls(r.protocol) : t.rq[r.type]
  }
  const resPart = (c: Change, r: Result, o: Result) => {
    if (c.test.kind === 'start') return t.start[r as string]
    if (c.test.kind === 'tls') return t.tls[r as string]
    const a = r as RespResult
    const b = o as RespResult
    const p: string[] = []
    if (a.status !== b.status) p.push(t.status(a.status))
    if (a.body != null && b.body != null && a.body !== b.body) p.push(t.body(a.body))
    return p.join(t.list)
  }
  const resText = (c: Change, r: Result) => resPart(c, r, r === c.before.result ? c.after.result : c.before.result)
  const resFull = (c: Change, r: Result) => {
    if (c.test.kind !== 'resp') return resText(c, r)
    const a = r as RespResult
    return [t.status(a.status), a.body != null ? t.body(a.body) : ''].filter(Boolean).join(t.list)
  }
  const condAll = (c: Change) => {
    const a = c.condition.type === 'any' && c.request ? '' : condText(c)
    const b = rqText(c)
    return a && b ? a + t.join + b : a || b
  }
  const title = (c: Change) => `${condAll(c)}${t.col}${resText(c, c.before.result)} → ${resText(c, c.after.result)}`
  const kindOf = (c: Change) => {
    const b = c.before.result
    const a = c.after.result
    if (c.test.kind === 'start' && b === 'emerg' && a !== 'emerg') return 'added'
    if (c.test.kind === 'start' && a === 'emerg' && b !== 'emerg') return 'removed'
    return 'changed'
  }
  const kindTag = (c: Change) => `<span class="k k-${kindOf(c)}">${esc(t.kinds[kindOf(c)])}</span>`
  const rg = (a: string, b: string) => t.range(a, b)
  const lastOld = (c: Change) => V[vi(c.since) - 1]
  const firstNew = (c: Change) => V[vi(c.since)]
  const last = V[V.length - 1]

  const messages = (c: Change) => {
    const out: { level: string; text: string; side: 'before' | 'after' }[] = []
    for (const side of ['before', 'after'] as const) {
      const m = c[side].output.match(/\[(warn|emerg)\] (.*?)(?: in \/etc\/nginx\/nginx\.conf:\d+)?$/m)
      if (m) out.push({ level: m[1], text: m[2], side })
    }
    return out
  }

  const changeTable = (xs: Change[], cols = false) => {
    if (!xs.length) return `<p class="sub">${esc(t.none)}</p>`
    return `<div class="scroll"><table><thead><tr><th>${esc(t.ver)}</th><th>${esc(t.kindh)}</th><th>${esc(t.ch)}</th>${cols ? `<th>${esc(t.inlog)}</th>` : ''}</tr></thead><tbody>${xs.map((c) => `<tr><td class="v">${esc(c.since)}</td><td>${kindTag(c)}</td><td><a href="${changeUrl(L, c.id)}">${fmt(title(c))}</a></td>${cols ? `<td>${esc(c.changes ? t.yes : t.no)}</td>` : ''}</tr>`).join('')}</tbody></table></div>`
  }

  const fixSection = (c: Change) => {
    if (kindOf(c) === 'added') return ''
    const f = c.fix
    let body: string
    if (f && 'diff' in f) {
      const lines = f.diff
        .split('\n')
        .map((l) => `<span class="${l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : ''}">${esc(l)}</span>`)
        .join('\n')
      body = `<p class="small">${esc(c.test.kind === 'start' ? t.goalwarn : t.goalold)}</p><pre class="diff">${lines}</pre><p style="margin-top:8px">${esc(t.fixres(rg(f.checked.from, f.checked.to)))}${t.col}${fmt(resFull(c, f.result))}</p>`
    } else {
      body = `<p>${esc(f && 'none' in f ? t.fixnone : t.fixtodo)}</p>`
    }
    return `<h2>${esc(t.fixh)}</h2>${body}`
  }

  const changePage = (c: Change, repo: string) => {
    const msgs = messages(c)
    const start = c.test.kind === 'start'
    return `<h1>${fmt(title(c))}</h1>
  <dl class="facts"><dt>${esc(t.kindh)}</dt><dd>${kindTag(c)}</dd><dt>${esc(t.changed)}</dt><dd><code>${esc(c.since)}</code></dd><dt>${esc(t.aff)}</dt><dd>${fmt(condText(c))}</dd>${c.request ? `<dt>${esc(t.rqh)}</dt><dd>${fmt(rqText(c))}</dd>` : ''}<dt>${esc(t.oldb)}</dt><dd><code>${esc(rg(V[0], lastOld(c)))}</code></dd><dt>${esc(t.newb)}</dt><dd><code>${esc(rg(firstNew(c), last))}</code></dd></dl>
  ${start ? '' : `<h2>${esc(t.cmp)}</h2><div class="two"><div><h3>${esc(t.oldr(V[0], lastOld(c)))}</h3><p class="res">${fmt(resFull(c, c.before.result))}</p><pre>${esc(c.before.output)}</pre></div><div class="after"><h3>${esc(t.newr(firstNew(c), last))}</h3><p class="res">${fmt(resFull(c, c.after.result))}</p><pre>${esc(c.after.output)}</pre></div></div>`}
  ${start ? '' : `<h2>${esc(t.ran)}</h2><div class="two"><div><h3>${esc(t.cfg)}</h3><pre>${esc(c.run.config)}</pre></div><div><h3>${esc(c.run.request === 'nginx -t' ? t.cmd : t.reqr)}</h3><pre>${esc(c.run.request)}</pre></div></div>`}
  ${fixSection(c)}
  ${msgs.length ? `<h2>${esc(t.msgsh)}</h2><ul class="plain">${msgs.map((m) => `<li><code>[${esc(m.level)}] ${esc(m.text)}</code> <span class="small">${esc(m.side === 'after' ? t.mafter : t.mbefore)}</span></li>`).join('')}</ul>` : ''}
  <h2>${esc(t.log)}</h2>${c.changes ? `<blockquote><code>${esc(c.changes.version)}</code> ${esc(c.changes.type)}: ${esc(c.changes.text)}</blockquote><p class="small" style="margin-top:6px"><a href="https://nginx.org/en/CHANGES">nginx.org/en/CHANGES</a></p>` : `<p>${esc(t.nolog)}</p>`}
  <p class="small" style="margin-top:24px">${esc(t.tfile)} <a href="${repo}/blob/main/${esc(c.test.file)}">${esc(c.test.file)}</a></p>`
  }

  const homePage = (xs: Change[]) => `<h1>${esc(t.h1)}</h1><p class="sub">${esc(t.hsub)}</p><h2>${esc(t.latest)}</h2>${changeTable(xs)}`

  return { t, title, changePage, homePage, changeTable, kindOf, condText, rqText, resText, resFull, condAll }
}
