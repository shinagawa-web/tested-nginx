import {
  type Change,
  type Condition,
  type Lang,
  type Part,
  type ObservedResult,
  type Result,
  type RespResult,
  V,
  findChange,
  kindOf,
  minor,
  patchOf,
} from './data'
import { en, type Strings } from './i18n/en'
import { ja } from './i18n/ja'

export const strings: Record<Lang, Strings> = { en, ja }

const BASE = __BASE_PATH__

export const url = (L: Lang, path: string) => `${BASE}${L === 'ja' ? 'ja/' : ''}${path}`
export const versionsUrl = (L: Lang, path: string) => url(L, `versions/${path}`)
export const changeUrl = (L: Lang, id: string) => versionsUrl(L, `${id}/`)
export const upgradeUrl = (L: Lang, a: string, b: string) => versionsUrl(L, `${a}-to-${b}/`)

export const EXAMPLE_CONF =
  'server {\n    listen 443 ssl http2;\n    server_name example.com;\n    ssl_certificate     /etc/ssl/example.crt;\n    ssl_certificate_key /etc/ssl/example.key;\n\n    location /api/ {\n        proxy_pass http://app:8000/;\n        proxy_set_header X-User $http_x_user;\n    }\n}'

export function matches(k: Condition | Part, conf: string): boolean {
  const listens = [...conf.replace(/#.*$/gm, '').matchAll(/(?<=^|[;{}])\s*listen\s+([^;{}]+);/gm)].map((m) => m[1].trim().split(/\s+/))
  if (k.type === 'any') return true
  if (k.type === 'param') return listens.some((a) => a.slice(1).includes(k.parameter))
  if (k.type === 'var') {
    if ('prefix' in k) return conf.includes(k.prefix)
    const n = k.name.slice(1)
    return new RegExp(`\\$(?:${n}(?![A-Za-z0-9_])|\\{${n}\\})`).test(conf)
  }
  if (k.type === 'uses' && 'directives' in k) return k.directives.some((d) => new RegExp(`(?<=^|[;{}])\\s*${d}\\s`, 'm').test(conf))
  if (k.type === 'uses' || k.type === 'fileLacks') return new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s`, 'm').test(conf)
  if (k.type === 'usesWith') {
    // These directives take a list in any order, so the arguments may be anywhere in it.
    if (['dav_methods'].includes(k.directive)) {
      const want = k.args.trim().split(/\s+/)
      const uses = [...conf.matchAll(new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s+([^;{}]+);`, 'gm'))]
      return uses.some((u) => want.every((a) => u[1].trim().split(/\s+/).includes(a)))
    }
    const args = k.args
      .trim()
      .split(/\s+/)
      .map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('\\s+')
    return new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s+${args}(?=[\\s;])`, 'm').test(conf)
  }
  if (k.type === 'usesVar') return new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s[^;{}]*\\$`, 'm').test(conf.replace(/#.*$/gm, ''))
  if (k.type === 'proxyPassUri')
    return [...conf.replace(/#.*$/gm, '').matchAll(/(?<=^|[;{}])\s*proxy_pass\s+([^;{}]+);/gm)].some((m) => {
      const u = m[1].trim().replace(/^["']|["']$/g, '')
      if (u.includes('$')) return false
      const rest = u.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
      return /^unix:/i.test(rest) ? /^unix:[^:]*:./i.test(rest) : rest.includes('/')
    })
  if (k.type === 'together') {
    const stack: { open: boolean; body: string[] }[] = []
    for (const m of conf.replace(/#.*$/gm, '').matchAll(/([^;{}]*)([;{}])/g)) {
      const stmt = m[1].trim()
      if (m[2] === '{') stack.push({ open: /^(location|server)$/.test(stmt.split(/\s+/)[0]), body: [] })
      else if (m[2] === ';') stack[stack.length - 1]?.body.push(`${stmt};`)
      else {
        const b = stack.pop()
        if (b?.open && k.all.every((p) => matches(p, b.body.join('\n')))) return true
      }
    }
    return false
  }
  if (k.type === 'absent') return listens.some((a) => a.includes('ssl')) && !new RegExp(`\\b${k.directive}\\b`).test(conf)
  if (k.type === 'predicateLocation') {
    const stack: string[] = []
    for (const m of conf.replace(/#.*$/gm, '').matchAll(/([^;{}]*)([;{}])/g)) {
      const stmt = m[1].trim()
      if (m[2] === '{') {
        if (/^location\s+\$/.test(stmt) && stack.includes('location') === k.nested) return true
        stack.push(stmt.split(/\s+/)[0])
      } else if (m[2] === '}') stack.pop()
    }
    return false
  }
  if (k.type === 'protocolRedefined') {
    const key = (a: string) => {
      if (a.startsWith('unix:')) return a
      const s = /^\d+$/.test(a) ? `*:${a}` : /:\d+$/.test(a) ? a : `${a}:80`
      return s.replace(/^0\.0\.0\.0:/, '*:')
    }
    const sock = (o: string) =>
      ['reuseport', 'bind', 'deferred'].includes(o) ||
      ['backlog=', 'rcvbuf=', 'sndbuf=', 'accept_filter=', 'setfib=', 'fastopen=', 'so_keepalive=', 'ipv6only='].some((p) =>
        o.startsWith(p),
      )
    const proto = ['ssl', 'http2', 'proxy_protocol']
    const by: Record<string, string[][]> = {}
    for (const a of listens) (by[key(a[0])] ??= []).push(a.slice(1))
    return Object.values(by).some((g) => g.some((x) => x.some(sock) && g.some((y) => y.some((o) => proto.includes(o) && !x.includes(o)))))
  }
  return false
}

export function clean(conf: string) {
  return conf.replace(/^\s*nginx: .*$/gm, '').replace(/#.*$/gm, '')
}

export function resolveIncludes(files: { path: string; text: string }[]) {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '')
  const fs = files.map((f) => ({ path: norm(f.path), text: f.text }))
  const glob = (g: string) =>
    g
      .replace(/[.+^${}()|\\]/g, '\\$&')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '[^/]')
  const find = (pattern: string, skip: Set<string>) => {
    const parts = pattern
      .replace(/^["']|["']$/g, '')
      .replace(/^\/+/, '')
      .split('/')
      .filter((x) => x && x !== '.')
    for (let i = 0; i < parts.length; i++) {
      const re = new RegExp(`(^|/)${glob(parts.slice(i).join('/'))}$`)
      const hit = fs.filter((f) => re.test(f.path) && !skip.has(f.path))
      if (hit.length) return hit.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    }
    return []
  }
  const incs = (text: string) => [...text.replace(/#.*$/gm, '').matchAll(/(?<=^|[;{}])\s*include\s+([^;{}\s]+)\s*;/gm)].map((m) => m[1])
  const included = new Set<string>()
  for (const f of fs) for (const p of incs(f.text)) for (const h of find(p, new Set([f.path]))) included.add(h.path)
  const depth = (p: string) => p.split('/').length
  const roots = fs
    .filter((f) => !included.has(f.path))
    .sort((a, b) => Number(/(^|\/)nginx\.conf$/.test(b.path)) - Number(/(^|\/)nginx\.conf$/.test(a.path)) || depth(a.path) - depth(b.path))
  const seen = new Set<string>()
  const out: string[] = []
  const visit = (f: { path: string; text: string }) => {
    if (seen.has(f.path)) return
    seen.add(f.path)
    out.push(`# configuration file ${f.path}:\n${f.text.replace(/\n?$/, '\n')}`)
    for (const p of incs(f.text)) for (const h of find(p, seen)) visit(h)
  }
  for (const r of roots.length ? roots : fs.slice(0, 1)) visit(r)
  for (const f of fs) visit(f)
  return out.join('\n')
}

const vi = (v: string) => V.indexOf(v.split('.').slice(0, 2).join('.'))

export const esc = (s: string | number | null | undefined) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
export const vis = (s: string) => s.replace(/\t/g, '<TAB>')
export const fmt = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code class="nw">$1</code>')

export const makeRender = (L: Lang) => {
  const t = strings[L]
  const condText = (c: Change) => {
    const k = c.condition
    const f = t.cond
    return k.type === 'param'
      ? f.param(k.directive, k.parameter)
      : k.type === 'var'
        ? 'prefix' in k
          ? f.var(k.prefix)
          : f.varName(k.name)
        : k.type === 'absent'
          ? f.absent(k.directive, k.with)
          : k.type === 'protocolRedefined'
            ? f.protocolRedefined
            : k.type === 'predicateLocation'
              ? f.predicateLocation(k.nested)
              : k.type === 'uses'
                ? f.uses('directives' in k ? k.directives : [k.directive])
                : k.type === 'usesWith'
                  ? f.usesWith(k.directive, k.args)
                  : k.type === 'usesVar'
                    ? f.usesVar(k.directive)
                    : k.type === 'fileLacks'
                      ? f.fileLacks(k.directive, k.content)
                      : k.type === 'proxyPassUri'
                        ? f.proxyPassUri
                        : k.type === 'together'
                          ? f.together(
                              k.all.map((p) =>
                                p.type === 'proxyPassUri'
                                  ? f.proxyPassUriPart
                                  : p.type === 'usesWith'
                                    ? `\`${p.directive} ${p.args}\``
                                    : `\`${p.directive}\``,
                              ),
                            )
                          : f.any
  }
  const rqText = (c: Change) => {
    const r = c.request
    if (!r) return ''
    return r.type === 'tls' ? t.rq.tls(r.protocol) : r.type === 'header' ? t.rq.header(r.name) : t.rq[r.type]
  }
  const beText = (c: Change) => (c.backend ? t.be[c.backend.type] : '')
  const observed = (r: Result): r is ObservedResult => typeof r === 'object' && 'observed' in r
  const resPart = (c: Change, r: Result, o: Result) => {
    if (observed(r)) return r.log ? t.logobs(r.observed, r.present) : t.obs(r.observed, r.present)
    if (c.test.kind === 'start') return t.start[r as string]
    if (c.test.kind === 'tls' && typeof r === 'string') return t.tls[r]
    if (r === 'closed') return t.closed
    if (typeof r === 'string') return `\`${r}\``
    const a = r
    const b = o as RespResult
    const p: string[] = []
    if (a.status !== b.status) p.push(t.status(a.status))
    else if (a.reason !== b.reason) p.push(t.reason(a.reason ?? ''))
    if (a.body != null && b.body != null && a.body !== b.body) p.push(t.body(vis(a.body)))
    if (a.header && JSON.stringify(a.header) !== JSON.stringify(b.header)) p.push(t.header(a.header))
    return p.join(t.list)
  }
  const resText = (c: Change, r: Result) => resPart(c, r, r === c.before.result ? c.after.result : c.before.result)
  const resFull = (c: Change, r: Result) => {
    if (c.test.kind !== 'resp' || observed(r) || typeof r === 'string') return resText(c, r)
    const a = r
    return [t.status(a.status), a.header ? t.header(a.header) : '', a.body != null ? t.body(vis(a.body)) : ''].filter(Boolean).join(t.list)
  }
  const condAll = (c: Change) => {
    const a = c.condition.type === 'any' && (c.request || c.backend) ? '' : condText(c)
    if (c.request && c.backend) return t.joinBe(a, rqText(c), beText(c))
    return [a, rqText(c), beText(c)].filter(Boolean).join(t.join)
  }
  const outcome = (c: Change) => {
    const b = c.before.result
    const a = c.after.result
    if (observed(b) && observed(a)) return b.log ? t.logobs(b.observed, b.present, a.present) : t.obs(b.observed, b.present, a.present)
    return `${resText(c, b)} → ${resText(c, a)}`
  }
  const title = (c: Change) => `${condAll(c)}${t.col}${outcome(c)}`
  const kindTag = (c: Change) => `<span class="k k-${kindOf(c)}">${esc(t.kinds[kindOf(c)])}</span>`
  const rg = (a: string, b: string) => (a === b ? a : t.range(a, b))
  const shownRange = (s: Change['before']) => (s.shownAt ? t.shownAt(rg(s.from, s.to), s.shownAt) : rg(s.from, s.to))

  const messages = (c: Change) => {
    const out: { level: string; text: string; side: 'before' | 'after' }[] = []
    for (const side of ['before', 'after'] as const) {
      const m = c[side].output.match(/^nginx: \[(warn|emerg)\] (.*?)(?: in \/etc\/nginx\/nginx\.conf:\d+)?$/m)
      if (m) out.push({ level: m[1], text: m[2], side })
    }
    return out
  }

  const changeTable = (xs: Change[], cols = false) => {
    if (!xs.length) return `<p class="sub">${esc(t.none)}</p>`
    return `<div class="scroll"><table><thead><tr><th>${esc(t.ver)}</th><th>${esc(t.kindh)}</th><th>${esc(t.ch)}</th>${cols ? `<th>${esc(t.inlog)}</th>` : ''}</tr></thead><tbody>${xs.map((c) => `<tr><td class="v">${esc(minor(c.since))}</td><td>${kindTag(c)}</td><td><a href="${changeUrl(L, c.id)}">${fmt(title(c))}</a></td>${cols ? `<td>${esc(c.changes ? t.yes : t.no)}</td>` : ''}</tr>`).join('')}</tbody></table></div>`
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

  const exchangeBlock = (c: Change) => {
    const x = c.exchange
    const part = (h: string, body: string) => `<h3>${esc(h)}</h3>${body}`
    const sent =
      x.request != null
        ? part(x.repeat ? t.exreqn(x.repeat) : t.exreq, `<pre>${esc(vis(x.request))}</pre>`)
        : x.client != null
          ? part(t.excli, `<pre>${esc(x.client)}</pre>`)
          : ''
    const side = (h: string, s: Change['before'], cls: string, text = s.result === 'closed' ? t.closed : vis(s.shown)) =>
      `<div class="${cls}"><h4>${esc(h)}</h4><pre>${esc(text)}</pre>${s.log ? `<h4>${esc(t.exlog)}</h4><pre>${esc(s.log.length ? s.log.join('\n') : t.exlognone)}</pre>` : ''}</div>`
    const be = x.backend != null ? part(t.exbe, `<pre>${esc(vis(x.backend))}</pre>`) : ''
    const got =
      c.test.kind === 'start'
        ? ''
        : part(
            x.observe === 'backend-request' ? t.exberq : c.test.kind === 'tls' ? t.exres : x.repeat ? t.exrespn(x.repeat) : t.exresp,
            `<div class="sides">${side(t.oldr(shownRange(c.before)), c.before, 'side')}${side(t.newr(shownRange(c.after)), c.after, 'side after')}</div>`,
          )
    const then =
      x.then != null
        ? part(t.exthen, `<pre>${esc(vis(x.then))}</pre>`) +
          part(
            t.exthenresp,
            `<div class="sides">${side(t.oldr(shownRange(c.before)), c.before, 'side', c.before.then ?? '')}${side(t.newr(shownRange(c.after)), c.after, 'side after', c.after.then ?? '')}</div>`,
          )
        : ''
    return `<section class="ex">${part(t.excfg, `<pre>${esc(x.config)}</pre>`)}${sent}${be}${got}${then}</section>`
  }

  const steps = (c: Change) =>
    c.steps.length
      ? `<dt>${esc(t.steps)}</dt><dd>${c.steps
          .flatMap((id) => findChange(id) ?? [])
          .map((o) => `<a href="${changeUrl(L, o.id)}"><code>${esc(o.release ?? o.since)}</code> ${fmt(outcome(o))}</a>`)
          .join('<br>')}</dd>`
      : ''

  const changePage = (c: Change, repo: string) => {
    const msgs = messages(c)
    const start = c.test.kind === 'start'
    return `<h1>${fmt(title(c))}</h1>
  ${c.summary ? `<p>${fmt(c.summary[L])}</p>` : ''}
  <dl class="facts"><dt>${esc(t.kindh)}</dt><dd>${kindTag(c)}</dd><dt>${esc(t.changed)}</dt><dd><code>${esc(c.release ?? c.since)}</code></dd><dt>${esc(t.aff)}</dt><dd>${fmt(condText(c))}</dd>${c.request ? `<dt>${esc(t.rqh)}</dt><dd>${fmt(rqText(c))}</dd>` : ''}${c.backend ? `<dt>${esc(t.beh)}</dt><dd>${fmt(beText(c))}</dd>` : ''}<dt>${esc(t.oldb)}</dt><dd><code>${esc(rg(c.before.from, c.before.to))}</code></dd><dt>${esc(t.newb)}</dt><dd><code>${esc(rg(c.after.from, c.after.to))}</code></dd>${steps(c)}</dl>
  ${start ? '' : exchangeBlock(c)}
  ${fixSection(c)}
  ${start ? exchangeBlock(c) : ''}
  ${msgs.length ? `<h2>${esc(t.msgsh)}</h2><ul class="plain">${msgs.map((m) => `<li><code>[${esc(m.level)}] ${esc(m.text)}</code> <span class="small">${esc(m.side === 'after' ? t.mafter : t.mbefore)}</span></li>`).join('')}</ul>` : ''}
  <h2>${esc(t.log)}</h2>${c.changes ? `<blockquote><code>${esc(c.changes.version)}</code> ${esc(c.changes.type)}: ${esc(c.changes.text)}</blockquote><p class="small" style="margin-top:6px"><a href="https://nginx.org/en/CHANGES">nginx.org/en/CHANGES</a></p>` : c.commit ? `<p>${esc(t.nologc)}<a href="https://github.com/nginx/nginx/commit/${esc(c.commit)}">${esc(c.commitTitle ?? '')}</a> <code>${esc(c.commit)}</code></p>` : `<p>${esc(t.nolog)}</p>`}
  <p class="small" style="margin-top:24px">${esc(t.tfile)} <a href="${repo}/blob/main/${esc(c.test.file)}">${esc(c.test.file)}</a></p>`
  }

  const opts = (sel: string) =>
    V.map((v) => `<option value="${v}"${v === sel ? ' selected' : ''}>${esc(t.patch(v, patchOf[v]))}</option>`).join('')

  const fixCell = (c: Change) =>
    kindOf(c) === 'added'
      ? '–'
      : c.fix && 'diff' in c.fix
        ? `<a href="${changeUrl(L, c.id)}">${esc(t.fixy)}</a>`
        : esc(c.fix && 'none' in c.fix ? t.fixn : t.fixq)

  const upgradeRow = (c: Change) =>
    `<tr><td class="v">${esc(minor(c.since))}</td><td>${kindTag(c)}</td><td><a href="${changeUrl(L, c.id)}">${fmt(condAll(c))}</a></td><td>${fixCell(c)}</td></tr>`

  const upgradeHead = `<div class="scroll"><table><thead><tr><th>${esc(t.ver)}</th><th>${esc(t.kindh)}</th><th>${esc(t.condh)}</th><th>${esc(t.fixc)}</th></tr></thead><tbody>`
  const upgradeTail = '</tbody></table></div>'
  const noneHtml = `<p class="sub">${esc(t.none)}</p>`

  const inRange = (xs: Change[], a: string, b: string) => xs.filter((c) => vi(c.since) > vi(a) && vi(c.since) <= vi(b)).reverse()

  const upgradeResults = (all: Change[], conf: string) => {
    const cf = clean(conf)
    const has = cf.trim() !== ''
    const yes = has ? all.filter((c) => matches(c.condition, cf)) : all
    const tbl = yes.length ? upgradeHead + yes.map(upgradeRow).join('') + upgradeTail : noneHtml
    return `<p>${esc(has ? t.cnt(yes.length, all.length) : t.cnt0(all.length))}</p>${tbl}`
  }

  const upgradePage = (xs: Change[], a: string, b: string, otherBase: string) => {
    const all = inRange(xs, a, b)
    const data = {
      base: versionsUrl(L, ''),
      other: otherBase,
      rows: [...xs].reverse().map((c) => ({ v: vi(c.since), c: c.condition, h: upgradeRow(c) })),
      h1: t.uh1('{a}', '{b}'),
      cnt: t.cnt('{n}', '{m}'),
      cnt0: t.cnt0('{m}'),
      head: upgradeHead,
      tail: upgradeTail,
      none: noneHtml,
      newer: `<p class="sub">${esc(t.newer)}</p>`,
    }
    return `<h1 id="uh">${esc(t.uh1(a, b))}</h1>
  <div class="row"><div><label for="uf">${esc(t.from)}</label><select id="uf">${opts(a)}</select></div><div><label for="ut">${esc(t.to)}</label><select id="ut">${opts(b)}</select></div></div>
  <div style="margin-top:16px"><label for="uc">nginx.conf</label><p class="small">${fmt(t.ta)}</p><textarea id="uc" spellcheck="false">${esc(EXAMPLE_CONF)}</textarea><div class="row" style="margin-top:8px"><button type="button" class="btn" id="udb">${fmt(t.pickdir)}</button><input type="file" id="udf" multiple webkitdirectory hidden></div><p class="small" style="margin-top:8px">${esc(t.local)}</p></div>
  <h2>${esc(t.chs)}</h2><div id="ures">${upgradeResults(all, EXAMPLE_CONF)}</div>
  <script type="application/json" id="udata">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
  <script>${upgradeScript}</script>`
  }

  const changesPage = (xs: Change[]) => {
    const data = {
      none: `<li class="small">${esc(t.none)}</li>`,
      items: xs.map((c) => ({
        h: `<li><a href="${changeUrl(L, c.id)}">${fmt(title(c))}</a></li>`,
        s: [title(c), c.id, c.changes?.text ?? '', c.before.output, c.after.output].join(' ').toLowerCase(),
      })),
    }
    return `<h1>${esc(t.chh1)}</h1>
  <div style="margin-bottom:16px"><input id="q" type="search" placeholder="${esc(t.findph)}" aria-label="${esc(t.find)}"><ul class="plain" id="hits"></ul></div>
  ${changeTable(xs, true)}
  <script type="application/json" id="qdata">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
  <script>${searchScript}</script>`
  }

  const sitePage = () =>
    `<h1>tested-nginx</h1><ul class="plain">${t.sections.map(([key, name, line]) => `<li><a href="${url(L, `${key}/`)}">${esc(name)}</a> ${esc(line)}${key === 'versions' ? '' : ` <span class="small">${esc(t.soon)}</span>`}</li>`).join('')}</ul>`

  const sectionPage = (key: string) => {
    const [, name, line] = t.sections.find(([k]) => k === key) ?? ['', '', '']
    return `<h1>${esc(name)}</h1><p>${esc(line)}</p><p class="sub">${esc(t.notready)}</p>`
  }

  return {
    t,
    title,
    sitePage,
    sectionPage,
    changePage,
    upgradePage,
    changesPage,
    changeTable,
    kindOf,
    condText,
    rqText,
    beText,
    resText,
    resFull,
    condAll,
  }
}

const upgradeScript = `{
const matches=${matches.toString()};
const clean=${clean.toString()};
const resolveIncludes=${resolveIncludes.toString()};
const D=JSON.parse(document.getElementById("udata").textContent);
const $=id=>document.getElementById(id);
const put=(s,o)=>Object.keys(o).reduce((x,k)=>x.split("{"+k+"}").join(o[k]),s);
const show=()=>{
  const V=[...$("uf").options].map(o=>o.value),a=$("uf").value,b=$("ut").value,i=V.indexOf(a),j=V.indexOf(b);
  if(i>=j){$("ures").innerHTML=D.newer;return}
  const all=D.rows.filter(r=>r.v>i&&r.v<=j);
  const conf=clean($("uc").value),has=conf.trim()!=="";
  const yes=has?all.filter(r=>matches(r.c,conf)):all;
  $("ures").innerHTML="<p></p>"+(yes.length?D.head+yes.map(r=>r.h).join("")+D.tail:D.none);
  $("ures").firstChild.textContent=has?put(D.cnt,{n:yes.length,m:all.length}):put(D.cnt0,{m:all.length});
};
const go=()=>{
  const V=[...$("uf").options].map(o=>o.value),a=$("uf").value,b=$("ut").value;
  if(V.indexOf(a)<V.indexOf(b)){
    const h1=put(D.h1,{a,b}),p=a+"-to-"+b+"/";
    $("uh").textContent=h1;
    document.title=h1+" | tested-nginx";
    history.replaceState(null,"",D.base+p);
    const l=document.querySelector("a.lang");
    if(l)l.href=D.other+p;
  }
  show();
};
$("uc").addEventListener("input",show);
const read=(f,path)=>new Promise((ok,ng)=>{const r=new FileReader();r.onload=()=>ok({path,text:String(r.result)});r.onerror=()=>ng(r.error);r.readAsText(f)});
const fill=async xs=>{
  if(!xs.length)return;
  $("uc").value=resolveIncludes(await Promise.all(xs.map(([f,p])=>read(f,p))));
  show();
};
const entries=d=>new Promise((ok,ng)=>{const r=d.createReader(),all=[];const next=()=>r.readEntries(es=>{if(es.length){all.push(...es);next()}else ok(all)},ng);next()});
const walk=async e=>{
  if(e.isFile)return [[await new Promise((ok,ng)=>e.file(ok,ng)),e.fullPath.replace(/^[/]+/,"")]];
  if(!e.isDirectory)return [];
  return (await Promise.all((await entries(e)).map(walk))).flat();
};
$("udf").addEventListener("change",async e=>{
  const xs=[...e.target.files].map(f=>[f,f.webkitRelativePath||f.name]);
  e.target.value="";
  await fill(xs);
});
$("udb").addEventListener("click",()=>$("udf").click());
$("uc").addEventListener("dragover",e=>{if([...e.dataTransfer.types].includes("Files")){e.preventDefault();e.dataTransfer.dropEffect="copy";$("uc").classList.add("over")}});
$("uc").addEventListener("dragleave",()=>$("uc").classList.remove("over"));
$("uc").addEventListener("drop",async e=>{
  $("uc").classList.remove("over");
  if(![...e.dataTransfer.types].includes("Files"))return;
  e.preventDefault();
  const es=[...e.dataTransfer.items].map(i=>i.webkitGetAsEntry&&i.webkitGetAsEntry());
  const xs=es.every(Boolean)?(await Promise.all(es.map(walk))).flat():[...e.dataTransfer.files].map(f=>[f,f.name]);
  await fill(xs);
});
$("uf").addEventListener("change",go);
$("ut").addEventListener("change",go);
}`

const searchScript = `{
const D=JSON.parse(document.getElementById("qdata").textContent);
const $=id=>document.getElementById(id);
$("q").addEventListener("input",()=>{
  const q=$("q").value.trim().toLowerCase();
  if(!q){$("hits").innerHTML="";return}
  $("hits").innerHTML=D.items.filter(c=>c.s.includes(q)).map(c=>c.h).join("")||D.none;
});
}`
