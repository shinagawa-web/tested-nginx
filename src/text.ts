// The sentences of the site as plain text. A name in backticks (`listen`) is still text here;
// app/components/fmt.tsx, and src/render.ts for the island props, turn it into a code element.
import type { Change, ConnResult, Lang, ObservedResult, Part, Result, RespResult } from './data'
import { strings } from './i18n'

// A tab shown as a visible marker, for request lines and bodies.
export const vis = (s: string) => s.replace(/\t/g, '<TAB>')

// The default branch of a switch over a union: a type left out of the switch fails the type check here.
const unknownType = (x: never): never => {
  throw new Error(`unknown type: ${JSON.stringify(x)}`)
}

const observed = (r: Result): r is ObservedResult => typeof r === 'object' && 'observed' in r
export const conn = (r: Result): r is ConnResult => typeof r === 'object' && 'type' in r

// Content-Type without its parameters (; charset=...), so that only the media type is compared and shown.
const bare = (h: string[] = []) => h.map((l) => (/^content-type:/i.test(l) ? l.replace(/\s*;.*$/, '') : l))

export const makeText = (L: Lang) => {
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
  // nginx answered the first n of the commands sent together. When those n are every command of one name
  // that was sent (all the NOOP commands before a QUIT), the sentence names the command.
  const answeredText = (n: number, sent: string[]) => {
    const first = sent.slice(0, n)
    if (n > 1 && n < sent.length && first.every((x) => x === first[0]) && sent.filter((x) => x === first[0]).length === n)
      return t.answeredAllOf(n, first[0])
    return t.answered(n, sent.length)
  }
  const connText = (r: ConnResult) => {
    switch (r.type) {
      case 'closed':
        return t.closed
      case 'closedAfter':
        return t.answeredClosed(r.answered)
      case 'answered':
        return answeredText(r.count, r.sent)
      case 'imapTag':
        return answeredText(r.tag, r.sent)
      case 'responses':
        return r.count > 1 ? t.nextAnswered : t.closedAfterFirst
      case 'backendClose':
        return t.closer[r.how] ?? `\`backend-close ${r.how}\``
      default:
        return unknownType(r)
    }
  }
  // One side's result, told by how it differs from the other side's result o.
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
  const rg = (a: string, b: string) => (a === b ? a : t.range(a, b))
  const shownRange = (s: Change['before']) => (s.shownAt ? t.shownAt(rg(s.from, s.to), s.shownAt) : rg(s.from, s.to))

  // The [warn] and [emerg] lines nginx printed on start, before and after the change.
  const messages = (c: Change) => {
    const out: { level: string; text: string; side: 'before' | 'after' }[] = []
    for (const side of ['before', 'after'] as const) {
      const m = c[side].output.match(/^nginx: \[(warn|emerg)\] (.*?)(?: in \/etc\/nginx\/nginx\.conf:\d+)?$/m)
      if (m) out.push({ level: m[1], text: m[2], side })
    }
    return out
  }

  return {
    t,
    partText,
    condText,
    rqText,
    beText,
    connText,
    resText,
    condAll,
    outcome,
    sentence,
    title,
    rg,
    shownRange,
    messages,
  }
}
