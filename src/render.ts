import { readConfig } from './config'
import {
  type Change,
  type ConnResult,
  type Exchange,
  type Lang,
  type ObservedResult,
  type Part,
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
import type { ChangeListProps, UpgradeProps } from './upgrade'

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

// The default branch of a switch over a union: a type left out of the switch fails the type check here.
const unknownType = (x: never): never => {
  throw new Error(`unknown type: ${JSON.stringify(x)}`)
}

export const makeRender = (L: Lang) => {
  const t = strings[L]
  const f = t.cond
  const partText = (p: Part) => {
    switch (p.type) {
      case 'proxyPassUri':
        return f.proxyPassUriPart
      case 'usesWith':
        return `\`${p.directive} ${p.args}\``
      case 'uses':
        return `\`${p.directive}\``
      default:
        return unknownType(p)
    }
  }
  const condText = (c: Change) => {
    const k = c.condition
    switch (k.type) {
      case 'tlsServer':
        return f.param('listen', 'ssl')
      case 'param':
        return f.param(k.directive, k.parameter, k.block)
      case 'var':
        return 'prefix' in k ? f.var(k.prefix, k.orDirective) : f.varName(k.name)
      case 'absent':
        return f.absent(k.directive, k.with)
      case 'unset':
        return f.unset(k.directive)
      case 'protocolRedefined':
        return f.protocolRedefined
      case 'predicateLocation':
        return f.predicateLocation(k.nested)
      case 'uses':
        return f.uses('directives' in k ? k.directives : [k.directive])
      case 'usesWith':
        return f.usesWith(k.directive, k.args)
      case 'errorPageToBackend':
        return f.usesWith('error_page', k.code)
      case 'usesVar':
        return f.usesVar(k.directive)
      case 'fileLacks':
        return f.fileLacks(k.directive, k.content)
      case 'fileHas':
        return f.fileHas(k.directive, k.content)
      case 'includeWildcard':
        return f.includeWildcard(k.directive)
      case 'longParamName':
        return f.longParamName(k.directive)
      case 'inBlock':
        return f.inBlock(k.directive, k.block)
      case 'ipv6Brackets':
        return f.ipv6Brackets(k.directive)
      case 'usesWithout':
        return f.usesWithout(k.directives, k.without)
      case 'streamNoHandler':
        return f.streamNoHandler
      case 'longLocation':
        return f.longLocation
      case 'proxyPassUri':
        return f.proxyPassUri
      case 'rewriteCaptures':
        return f.rewriteCaptures
      case 'rewriteEscapes':
        return f.uses(['rewrite'])
      case 'sharesSum100':
        return f.uses(['split_clients'])
      case 'mapRegex':
        return f.mapRegex
      case 'missingDir':
        return f.missingDir(k.directive)
      case 'together':
        return f.together(k.all.map(partText))
      case 'http2':
        return f.http2
      case 'mailProtocol':
        return f.mailProtocol(k.protocol)
      case 'any':
        return f.any
      default:
        return unknownType(k)
    }
  }
  const rqText = (c: Change) => {
    const r = c.request
    if (!r) return ''
    return r.type === 'tls' ? t.rq.tls(r.protocol) : r.type === 'header' ? t.rq.header(r.name) : t.rq[r.type]
  }
  const beText = (c: Change) => (c.backend ? t.be[c.backend.type] : '')
  const observed = (r: Result): r is ObservedResult => typeof r === 'object' && 'observed' in r
  const conn = (r: Result): r is ConnResult => typeof r === 'object' && 'type' in r
  const connText = (r: ConnResult) => {
    switch (r.type) {
      case 'closed':
        return t.closed
      case 'closedAfter':
        return t.answeredClosed(r.answered)
      case 'answered':
        // Only smtp-pipelining-full-buffer has this result, and the text is written for it (ten NOOP commands).
        return t.noopsAnswered
      case 'imapTag':
        return t.answered(r.tag)
      case 'responses':
        return r.count > 1 ? t.nextAnswered : t.closedAfterFirst
      case 'backendClose':
        return t.closer[r.how] ?? `\`backend-close ${r.how}\``
      default:
        return unknownType(r)
    }
  }
  const bare = (h: string[] = []) => h.map((l) => (/^content-type:/i.test(l) ? l.replace(/\s*;.*$/, '') : l))
  const resPart = (c: Change, r: Result, o: Result) => {
    if (observed(r)) return r.log ? t.logobs(r.observed, r.present) : t.obs(r.observed, r.present)
    if (c.test.kind === 'start') return t.start[r as string]
    if (c.test.kind === 'tls' && typeof r === 'string') return t.tls[r]
    if (conn(r)) return connText(r)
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

  const fixSection = (c: Change) => {
    if (kindOf(c) === 'added') return ''
    const f = c.fix
    let body: string
    if (f && 'diff' in f) {
      const lines = f.diff
        .split('\n')
        .map((l) => `<span class="${l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : ''}">${esc(l)}</span>`)
        .join('\n')
      body = `<p class="small">${esc(c.test.kind !== 'start' ? t.goalold : kindOf(c) === 'removed' ? t.goalstart : t.goalwarn)}</p><pre class="diff">${lines}</pre>`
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
    const side = (
      h: string,
      s: Change['before'],
      cls: string,
      text = conn(s.result) && s.result.type === 'closed' ? t.closed : vis(s.shown),
    ) =>
      `<div class="${cls}"><h4>${esc(h)}</h4><pre>${esc(text)}</pre>${s.log ? `<h4>${esc(t.exlog)}</h4><pre>${esc(s.log.length ? s.log.join('\n') : t.exlognone)}</pre>` : ''}</div>`
    const be = x.backend != null ? part(t.exbe, `<pre>${esc(vis(x.backend))}</pre>`) : ''
    const got =
      c.test.kind === 'start'
        ? ''
        : part(
            x.observe === 'backend-request' || x.observe === 'backend-close'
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
    const warns = msgs.some((m) => m.side === 'after')
    return `<h1>${fmt(title(c))}</h1>
  ${kindOf(c) === 'added' && !warns ? '' : `<dl class="facts"><dt>${esc(t.condl)}</dt><dd>${fmt(condAll(c))}</dd><dt>${esc(t.whatl)}</dt><dd>${fmt(outcome(c))}</dd></dl>`}
  ${c.summary ? `<p>${fmt(c.summary[L])}</p>` : ''}
  ${c.docs ? `<p>${t.docs(c.docs.map((d) => `<a href="${esc(d.url)}"><code class="nw">${esc(d.name)}</code></a>`).join(t.list))}</p>` : ''}
  <dl class="facts"><dt>${esc(t.kindh)}</dt><dd>${kindTag(c)}</dd><dt>${esc(t.changed)}</dt><dd><code>${esc(c.release ?? c.since)}</code></dd><dt>${esc(t.oldb)}</dt><dd><code>${esc(rg(c.before.from, c.before.to))}</code></dd><dt>${esc(t.newb)}</dt><dd><code>${esc(rg(c.after.from, c.after.to))}</code></dd>${steps(c)}</dl>
  ${start ? '' : exchangeBlock(c)}
  ${fixSection(c)}
  ${start && !(c.fix && 'diff' in c.fix) ? exchangeBlock(c) : ''}
  ${warns ? `<h2>${esc(t.msgsh)}</h2><ul class="plain">${msgs.map((m) => `<li><code>[${esc(m.level)}] ${esc(m.text)}</code> <span class="small">${esc(m.side === 'after' ? t.mafter : t.mbefore)}</span></li>`).join('')}</ul>` : ''}
  <h2>${esc(t.log)}</h2>${c.changes ? `<blockquote><code>${esc(c.changes.version)}</code> ${esc(c.changes.type)}: ${esc(c.changes.text)}</blockquote><p class="small" style="margin-top:6px"><a href="https://nginx.org/en/CHANGES">nginx.org/en/CHANGES</a></p>` : c.commit ? `<p>${esc(t.nologc)}<a href="https://github.com/nginx/nginx/commit/${esc(c.commit)}">${esc(c.commitTitle ?? '')}</a> <code>${esc(c.commit)}</code></p>` : `<p>${esc(t.nolog)}</p>`}`
  }

  const upgradeProps = (xs: Change[], a: string, b: string, otherBase: string): UpgradeProps => ({
    versions: V.map((v) => ({ v, label: t.patch(v, patchOf[v]) })),
    from: a,
    to: b,
    conf: EXAMPLE_CONF,
    tree: EXAMPLE_TREE,
    rows: xs.map((c) => ({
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

  const directives = (c: Change) => {
    const k = c.condition as { directive?: string; directives?: readonly string[] }
    return [k.directive ?? '', ...(k.directives ?? [])]
  }

  const changeListProps = (xs: Change[]): ChangeListProps => ({
    versions: V,
    rows: xs.map((c) => ({
      minor: minor(c.since),
      kindHtml: kindTag(c),
      href: changeUrl(L, c.id),
      titleHtml: fmt(title(c)),
      inlog: Boolean(c.changes),
      text: [title(c), sentence(c), c.id, ...directives(c), c.changes?.text ?? '', c.before.output, c.after.output].join(' ').toLowerCase(),
    })),
    t: {
      word: t.word,
      wordph: t.wordph,
      ver: t.ver,
      kindh: t.kindh,
      ch: t.ch,
      inlog: t.inlog,
      all: t.all,
      yes: t.yes,
      no: t.no,
      nomatch: t.nomatch,
    },
  })

  const homeBlock = (key: string) => {
    const b = t.home[key]
    if (!b) return ''
    const when = `<p><b>${esc(t.whenh)}${esc(t.col)}</b>${esc(b.when)}</p>`
    if (!b.what || !b.links?.length)
      return `<section class="later"><h2>${esc(b.h)} <span class="tag">${esc(t.soon)}</span></h2>${when}</section>`
    const links = b.links.map(([label, path], i) => `<a${i === 0 ? ' class="btn"' : ''} href="${url(L, path)}">${esc(label)}</a>`).join('')
    return `<section><h2>${esc(b.h)}</h2>${when}<p>${esc(b.what(changes.filter((c) => !c.changes).length, t.range(V[0], V[V.length - 1])))}</p><div class="row" style="align-items:center">${links}</div></section>`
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
    changeListProps,
    kindOf,
    condText,
    rqText,
    beText,
    resText,
    condAll,
  }
}
