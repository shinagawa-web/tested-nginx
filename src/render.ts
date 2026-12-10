import { readConfig } from './config'
import {
  type Change,
  type Exchange,
  type Lang,
  type ObservedResult,
  type Result,
  type RespResult,
  V,
  changes,
  findChange,
  kindOf,
  minor,
  patchOf,
} from './data'
import { parse } from './engine-node'
import { en, type Strings } from './i18n/en'
import { ja } from './i18n/ja'
import type { SearchProps, UpgradeProps } from './upgrade'

export const strings: Record<Lang, Strings> = { en, ja }

const BASE = __BASE_PATH__

export const url = (L: Lang, path: string) => `${BASE}${L === 'ja' ? 'ja/' : ''}${path}`
export const versionsUrl = (L: Lang, path: string) => url(L, `versions/${path}`)
export const changeUrl = (L: Lang, id: string) => versionsUrl(L, `${id}/`)
export const upgradeUrl = (L: Lang, a: string, b: string) => versionsUrl(L, `${a}-to-${b}/`)

export const EXAMPLE_CONF =
  'server {\n    listen 443 ssl http2;\n    server_name example.com;\n    ssl_certificate     /etc/ssl/example.crt;\n    ssl_certificate_key /etc/ssl/example.key;\n\n    location /api/ {\n        proxy_pass http://app:8000/;\n        proxy_set_header X-User $http_x_user;\n    }\n}'
const EXAMPLE_TREE = readConfig(EXAMPLE_CONF, parse).directives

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
    if (k.type === 'tlsServer') return f.param('listen', 'ssl')
    return k.type === 'param'
      ? f.param(k.directive, k.parameter, k.block)
      : k.type === 'var'
        ? 'prefix' in k
          ? f.var(k.prefix, k.orDirective)
          : f.varName(k.name)
        : k.type === 'absent'
          ? f.absent(k.directive, k.with)
          : k.type === 'unset'
            ? f.unset(k.directive)
            : k.type === 'protocolRedefined'
              ? f.protocolRedefined
              : k.type === 'predicateLocation'
                ? f.predicateLocation(k.nested)
                : k.type === 'uses'
                  ? f.uses('directives' in k ? k.directives : [k.directive])
                  : k.type === 'usesWith' || k.type === 'errorPageToBackend'
                    ? f.usesWith('directive' in k ? k.directive : 'error_page', 'args' in k ? k.args : k.code)
                    : k.type === 'usesVar'
                      ? f.usesVar(k.directive)
                      : k.type === 'fileLacks'
                        ? f.fileLacks(k.directive, k.content)
                        : k.type === 'fileHas'
                          ? f.fileHas(k.directive, k.content)
                          : k.type === 'includeWildcard'
                            ? f.includeWildcard(k.directive)
                            : k.type === 'longParamName'
                              ? f.longParamName(k.directive)
                              : k.type === 'inBlock'
                                ? f.inBlock(k.directive, k.block)
                                : k.type === 'ipv6Brackets'
                                  ? f.ipv6Brackets(k.directive)
                                  : k.type === 'usesWithout'
                                    ? f.usesWithout(k.directives, k.without)
                                    : k.type === 'streamNoHandler'
                                      ? f.streamNoHandler
                                      : k.type === 'longLocation'
                                        ? f.longLocation
                                        : k.type === 'proxyPassUri'
                                          ? f.proxyPassUri
                                          : k.type === 'rewriteCaptures'
                                            ? f.rewriteCaptures
                                            : k.type === 'rewriteEscapes'
                                              ? f.uses(['rewrite'])
                                              : k.type === 'sharesSum100'
                                                ? f.uses(['split_clients'])
                                                : k.type === 'mapRegex'
                                                  ? f.mapRegex
                                                  : k.type === 'missingDir'
                                                    ? f.missingDir(k.directive)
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
                                                      : k.type === 'http2'
                                                        ? f.http2
                                                        : k.type === 'mailProtocol'
                                                          ? f.mailProtocol(k.protocol)
                                                          : f.any
  }
  const rqText = (c: Change) => {
    const r = c.request
    if (!r) return ''
    return r.type === 'tls' ? t.rq.tls(r.protocol) : r.type === 'header' ? t.rq.header(r.name) : t.rq[r.type]
  }
  const beText = (c: Change) => (c.backend ? t.be[c.backend.type] : '')
  const observed = (r: Result): r is ObservedResult => typeof r === 'object' && 'observed' in r
  const bare = (h: string[] = []) => h.map((l) => (/^content-type:/i.test(l) ? l.replace(/\s*;.*$/, '') : l))
  const resPart = (c: Change, r: Result, o: Result) => {
    if (observed(r)) return r.log ? t.logobs(r.observed, r.present) : t.obs(r.observed, r.present)
    if (c.test.kind === 'start') return t.start[r as string]
    if (c.test.kind === 'tls' && typeof r === 'string') return t.tls[r]
    if (r === 'closed') return t.closed
    if (typeof r === 'string' && /^responses \d+$/.test(r)) return Number(r.slice(10)) > 1 ? t.nextAnswered : t.closedAfterFirst
    if (typeof r === 'string') return `\`${r}\``
    const a = r
    const b = o as RespResult
    const p: string[] = []
    if (a.status !== b.status) p.push(t.status(a.status))
    else if (a.reason !== b.reason) p.push(t.reason(a.reason ?? ''))
    if (a.body != null && b.body != null && a.body !== b.body) p.push(t.body(vis(a.body)))
    if (a.header?.length && JSON.stringify(bare(a.header)) !== JSON.stringify(bare(b.header))) p.push(t.header(bare(a.header)))
    return p.join(t.list)
  }
  const resText = (c: Change, r: Result) => resPart(c, r, r === c.before.result ? c.after.result : c.before.result)
  const resFull = (c: Change, r: Result) => {
    if (c.test.kind !== 'resp' || observed(r) || typeof r === 'string') return resText(c, r)
    const a = r
    return [t.status(a.status), a.header ? t.header(bare(a.header)) : '', a.body != null ? t.body(vis(a.body)) : '']
      .filter(Boolean)
      .join(t.list)
  }
  const condAll = (c: Change) => {
    if (c.condition_text) return c.condition_text[L]
    const a = c.condition.type === 'any' && (c.request || c.backend) ? '' : condText(c)
    if (c.request && c.backend) return t.joinBe(a, rqText(c), beText(c))
    return [a, rqText(c), beText(c)].filter(Boolean).join(t.join)
  }
  const outcome = (c: Change) => {
    const b = c.before.result
    const a = c.after.result
    if (observed(b) && observed(a)) return b.log ? t.logobs(b.observed, b.present, a.present) : t.obs(b.observed, b.present, a.present)
    if (c.request?.type === 'imapPipelining' && typeof b === 'string' && typeof a === 'string') {
      const n = (r: string) => Number(r.match(/^a(\d+) /)?.[1])
      return `${t.answered(n(b))} → ${t.answered(n(a))}`
    }
    if (c.request?.type === 'smtpPipelinedOverBuffer' && typeof b === 'string' && typeof a === 'string') {
      const n = (r: string) => Number(r.match(/^closed after (\d+)$/)?.[1])
      return `${t.answeredClosed(n(b))} → ${t.noopsAnswered}`
    }
    return `${resText(c, b)} → ${resText(c, a)}`
  }
  const sentence = (c: Change) => `${condAll(c)}${t.col}${outcome(c)}`
  const title = (c: Change) => c.title?.[L] ?? sentence(c)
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
    const line = (l: NonNullable<Exchange['blocks']>[number]['lines'][number]) =>
      `<div class="rl"><span class="rt">${esc(vis(l.text))}</span>${l.note ? `<span class="rn">${esc(l.note[L])}</span>` : ''}</div>`
    const blocks = (bs: NonNullable<Exchange['blocks']>) =>
      `<div class="rq">${bs.map((b) => (b.times > 1 ? `<div class="rp"><div class="rh">${esc(t.exrep(b.lines.length, b.times))}</div>${b.lines.map(line).join('')}</div>` : b.lines.map(line).join(''))).join('')}</div>`
    const sent =
      x.request != null
        ? part(x.repeat ? t.exreqn(x.repeat) : t.exreq, x.blocks ? blocks(x.blocks) : `<pre>${esc(vis(x.request))}</pre>`)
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
            x.observe === 'backend-request'
              ? t.exberq
              : c.test.kind === 'tls'
                ? t.exres
                : x.repeat
                  ? t.exrespn(x.repeat)
                  : x.last
                    ? t.exrespn(x.last)
                    : t.exresp,
            `<div class="sides">${side(t.oldr(c.panel_note ? rg(c.before.from, c.before.to) : shownRange(c.before)), c.before, 'side')}${side(t.newr(c.panel_note ? rg(c.after.from, c.after.to) : shownRange(c.after)), c.after, 'side after')}</div>${c.panel_note ? `<p class="small">${fmt(c.panel_note[L])}</p>` : ''}`,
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

  const changePage = (c: Change) => {
    const msgs = messages(c)
    const start = c.test.kind === 'start'
    return `<h1>${fmt(title(c))}</h1>
  <dl class="facts"><dt>${esc(t.condl)}</dt><dd>${fmt(condAll(c))}</dd><dt>${esc(t.whatl)}</dt><dd>${fmt(outcome(c))}</dd></dl>
  ${c.summary ? `<p>${fmt(c.summary[L])}</p>` : ''}
  ${c.docs ? `<p>${t.docs(c.docs.map((d) => `<a href="${esc(d.url)}"><code class="nw">${esc(d.name)}</code></a>`).join(t.list))}</p>` : ''}
  <dl class="facts"><dt>${esc(t.kindh)}</dt><dd>${kindTag(c)}</dd><dt>${esc(t.changed)}</dt><dd><code>${esc(c.release ?? c.since)}</code></dd><dt>${esc(t.oldb)}</dt><dd><code>${esc(rg(c.before.from, c.before.to))}</code></dd><dt>${esc(t.newb)}</dt><dd><code>${esc(rg(c.after.from, c.after.to))}</code></dd>${steps(c)}</dl>
  ${start ? '' : exchangeBlock(c)}
  ${fixSection(c)}
  ${start ? exchangeBlock(c) : ''}
  ${msgs.some((m) => m.side === 'after') ? `<h2>${esc(t.msgsh)}</h2><ul class="plain">${msgs.map((m) => `<li><code>[${esc(m.level)}] ${esc(m.text)}</code> <span class="small">${esc(m.side === 'after' ? t.mafter : t.mbefore)}</span></li>`).join('')}</ul>` : ''}
  <h2>${esc(t.log)}</h2>${c.changes ? `<blockquote><code>${esc(c.changes.version)}</code> ${esc(c.changes.type)}: ${esc(c.changes.text)}</blockquote><p class="small" style="margin-top:6px"><a href="https://nginx.org/en/CHANGES">nginx.org/en/CHANGES</a></p>` : c.commit ? `<p>${esc(t.nologc)}<a href="https://github.com/nginx/nginx/commit/${esc(c.commit)}">${esc(c.commitTitle ?? '')}</a> <code>${esc(c.commit)}</code></p>` : `<p>${esc(t.nolog)}</p>`}`
  }

  const upgradeProps = (xs: Change[], a: string, b: string, otherBase: string): UpgradeProps => ({
    versions: V.map((v) => ({ v, label: t.patch(v, patchOf[v]) })),
    from: a,
    to: b,
    conf: EXAMPLE_CONF,
    tree: EXAMPLE_TREE,
    rows: xs.toReversed().map((c) => ({
      v: vi(c.since),
      condition: c.condition,
      minor: minor(c.since),
      href: changeUrl(L, c.id),
      kindHtml: kindTag(c),
      titleHtml: fmt(title(c)),
    })),
    base: versionsUrl(L, ''),
    other: otherBase,
    t: {
      h1: t.uh1('{a}', '{b}'),
      cnt: t.cnt('{n}', '{m}'),
      cnt0: t.cnt0('{m}'),
      from: t.from,
      to: t.to,
      taHtml: fmt(t.ta).replace(/\n/g, '<br>'),
      pickdirHtml: fmt(t.pickdir),
      local: t.local,
      howh: t.howh,
      howHtml: t.how.map(fmt),
      chs: t.chs,
      ver: t.ver,
      kindh: t.kindh,
      ch: t.ch,
      none: t.none,
      newer: t.newer,
      check: t.check('{f}'),
      reading: t.reading,
      noEngine: t.noEngine,
      unreadable: t.unreadable,
      errFile: t.errAt('{f}', '{n}'),
      errLine: t.errAt(null, '{n}'),
    },
  })

  const searchProps = (xs: Change[]): SearchProps => ({
    items: xs.map((c) => ({
      href: changeUrl(L, c.id),
      titleHtml: fmt(title(c)),
      text: [title(c), sentence(c), c.id, c.changes?.text ?? '', c.before.output, c.after.output].join(' ').toLowerCase(),
    })),
    none: t.none,
    placeholder: t.findph,
    label: t.find,
  })

  const homeBlock = (key: string) => {
    const b = t.home[key]
    if (!b) return ''
    const when = `<p><b>${esc(t.whenh)}${esc(t.col)}</b>${esc(b.when)}</p>`
    if (!b.what || !b.links?.length)
      return `<section class="later"><h2>${esc(b.h)} <span class="tag">${esc(t.soon)}</span></h2>${when}</section>`
    const links = b.links.map(([label, path], i) => `<a${i === 0 ? ' class="btn"' : ''} href="${url(L, path)}">${esc(label)}</a>`).join('')
    return `<section><h2>${esc(b.h)}</h2>${when}<p>${esc(b.what(changes.length, t.range(V[0], V[V.length - 1])))}</p><div class="row" style="align-items:center">${links}</div></section>`
  }

  const sitePage = () =>
    `<h1>tested-nginx</h1><p>${t.intro.map(esc).join(L === 'ja' ? '' : ' ')}</p>${t.sections.map(([key]) => homeBlock(key)).join('')}`

  const sectionPage = (key: string) => {
    const [, name, line] = t.sections.find(([k]) => k === key) ?? ['', '', '']
    return `<h1>${esc(name)}</h1><p>${esc(line)}</p><p class="sub">${esc(t.notready)}</p>`
  }

  return {
    t,
    title,
    sentence,
    sitePage,
    sectionPage,
    changePage,
    upgradeProps,
    searchProps,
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
