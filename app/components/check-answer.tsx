// The answer of a check on the config check page (#207), laid out as decided on 2026-12-21 (#207, "How the page
// shows a check"): the verdict, why right under it, what nginx says, this site's advice apart from it, and the
// things not checked, folded. The parts come from src/check-view.ts; this file only words and places them.
import type { Message } from '@shinagawa-web/twinx-engine'
import type { Child } from 'hono/jsx'
import { type CertificateFor, type CheckView, isPerl, type Note, type Unjudged } from '../../src/check-view'
import type { ConfigCheckText } from '../../src/config-check'
import type { Explanation } from '../../src/explain'
import { fill } from '../../src/upgrade'
import { Fmt } from './fmt'

type Props = { view: CheckView; nginx: string; t: ConfigCheckText }

// A template of ConfigCheckText with its {…} names shown as code. Plain values ({v}) are filled in before.
const Words = ({ text, code }: { text: string; code: Record<string, string> }) => (
  <>{text.split(/\{(\w+)\}/).map((s, i) => (i % 2 === 0 ? <Fmt text={s} /> : s in code ? <code>{code[s]}</code> : `{${s}}`))}</>
)

// The directive or value a note or an error is about, for the line of something the browser cannot judge.
// The directives of a module are here for when the module is loaded.
const subject = (n: Note): string | null => {
  switch (n.kind) {
    case 'needs-library':
    case 'not-implemented':
    case 'lua':
    case 'njs':
    case 'needs-module':
    case 'not-built':
    case 'third-party':
      return n.name
    case 'tls-list':
      return `${n.directive} ${n.list}`.trim()
    case 'ciphers-dhe':
      return n.directive
    case 'command':
      return n.command
    case 'charset-map-utf8':
      return 'charset_map'
    case 'variable-not-provided':
    case 'variable-unknown':
      return `$${n.variable}`
    default:
      return null
  }
}

// The directive that needs a certificate, as written: the "ssl" of the engine's notes is `ssl on`.
const mode = (f: CertificateFor): string => (f === 'ssl' ? 'ssl on' : f)

const unjudgedSubject = (u: Unjudged): string | null => {
  switch (u.kind) {
    case 'regex':
      return u.regex
    case 'command':
      return u.command
    default:
      return null
  }
}

export const CheckAnswer = ({ view, nginx, t }: Props) => {
  const { why } = view
  const where = ({ file, line }: Message) =>
    line === null ? null : (
      <span class="text-muted-foreground">{fill(file === null ? t.errLine : t.errFile, { n: line, f: file ?? '' })}</span>
    )
  const cantJudge = (x: string | null) => (x === null ? t.cantJudgePart : <Words text={t.cantJudge} code={{ x }} />)

  // The words of a note. A directive nginx does not have, an include not read, a possible error and an item of the
  // folded list are worded from their template's data; an item of the folded list names only its subject, as its
  // group's heading and line say the rest. Any other note shows the engine's own message after its place, except
  // one that names twinx, which this site does not name: that shows a neutral line. The features the page cannot
  // check are worded by toCheck.
  const words = (n: Note): Child => {
    switch (n.kind) {
      case 'browser-version':
        return <Fmt text={t.browserVersion} />
      case 'no-certificate':
        return <Words text={t.noCertificate} code={{ x: mode(n.for) }} />
      case 'quic-tls13':
        return <Fmt text={t.quicTls13} />
      case 'no-key':
        // The template gives a certificate, a mode or both; with a certificate, it is what lacks the key.
        return n.certificate === null && n.for !== null ? (
          <Words text={t.noKey} code={{ x: mode(n.for) }} />
        ) : (
          <Words text={t.noKeyFor} code={{ c: n.certificate ?? '' }} />
        )
      case 'unknown-log-format':
        return <Words text={t.unknownLogFormat} code={{ f: `log_format ${n.name}` }} />
      case 'upstream-empty':
        return <Fmt text={t.upstreamEmpty} />
      case 'upstream-backup-only':
        return <Words text={t.upstreamBackupOnly} code={{ u: `upstream ${n.upstream}` }} />
      case 'upstream-no-port':
        return <Words text={t.upstreamNoPort} code={{ u: n.upstream, b: `upstream ${n.upstream}` }} />
      case 'cache-zone':
        return <Words text={t.cacheZone} code={{ d: n.directive, z: n.zone, p: `${n.directive}_path` }} />
      case 'upstream-host-not-found':
        return <Words text={t.upstreamHostNotFound} code={{ h: n.host }} />
      case 'include-not-given':
        return <Words text={t.includeNotGiven} code={{ p: n.path }} />
      case 'include-no-match':
        return <Words text={t.includeNoMatch} code={{ p: n.pattern }} />
      case 'fastcgi-script-filename':
        return <Fmt text={t.fastcgiScriptFilename} />
      case 'user':
        return <Words text={t.user} code={{ u: n.user, g: n.group }} />
      case 'host-not-looked-up':
        return <Words text={t.hostIn} code={{ h: n.host, d: n.directive }} />
      case 'host-not-resolved':
        return <Words text="{h}" code={{ h: n.host }} />
      case 'file-not-given':
      case 'not-loaded':
        return <Words text={t.fileIn} code={{ p: n.path, d: n.directive }} />
      case 'cpu-affinity':
        return <Fmt text={t.cpuMasks} />
      case 'misspelled':
        return <Words text={t.misspelled} code={{ d: n.name, s: n.suggestion }} />
      case 'removed':
        return (
          <Words
            text={fill(n.change === 'renamed' ? t.renamed : n.replacement === null ? t.removed : t.removedFor, { v: n.version })}
            code={{ d: n.name, r: n.replacement ?? '' }}
          />
        )
      case 'third-party':
        return <Words text={fill(t.thirdParty, { v: nginx })} code={{ d: n.name }} />
      case 'not-built':
        return <Words text={isPerl(n.name) ? fill(t.moduleFor, { m: 'perl' }) : fill(t.notBuilt, { v: nginx })} code={{ d: n.name }} />
      case 'lua':
        return <Words text={t.lua} code={{ d: n.name }} />
      case 'njs':
        return <Words text={fill(t.moduleFor, { m: 'njs' })} code={{ d: n.name }} />
      case 'needs-module':
        return <Words text={fill(t.moduleFor, { m: n.module })} code={{ d: n.name }} />
    }
    return n.message.includes('twinx') ? cantJudge(subject(n)) : n.message
  }

  // The words of a feature the page cannot check: what the reader does to check it.
  const toCheck = (n: Note): Child => <Words text={t.cannotCheck} code={{ x: subject(n) ?? '' }} />

  // Why the page cannot judge an error that is not of nginx (state 3).
  const reason = (u: Unjudged): Child => {
    switch (u.kind) {
      case 'too-large':
        return t.tooLarge
      case 'too-deep':
        return t.tooDeep
      case 'too-many-files':
        return t.tooManyFiles
      case 'not-given':
        return <Words text={t.notGiven} code={{ p: u.path }} />
      case 'version':
        return <Words text={t.unknownVersion} code={{ x: u.version }} />
      case 'files':
        return t.badFiles
    }
    return cantJudge(unjudgedSubject(u))
  }

  // What is wrong and how to fix it, under nginx's error.
  const explained = (e: Explanation): Child => {
    switch (e.kind) {
      case 'missing-semicolon':
        return (
          <>
            <p class="wrap-anywhere">
              <Words
                text={fill(e.next ? t.noSemicolonBefore : t.noSemicolon, { n: e.line, m: e.next?.line ?? '' })}
                code={{ x: e.text, d: e.directive, w: e.next?.name ?? '' }}
              />
            </p>
            <p class="wrap-anywhere">
              <strong>{t.fixH}</strong>
              <Words text={fill(t.addSemicolon, { n: e.line })} code={{ x: e.fixed }} />
            </p>
          </>
        )
    }
  }

  const items = (xs: Note[], say = words) =>
    xs.map((n) => (
      <li>
        {where(n)}
        {say(n)}
      </li>
    ))
  // A group under the verdict: its heading and its notes; nothing when it is empty.
  const group = (heading: string, xs: Note[], say = words) =>
    xs.length ? (
      <>
        <h3 class="mt-6 mb-2 font-semibold">{heading}</h3>
        <ul class="mb-4 list-disc pl-[1.2em] wrap-anywhere">{items(xs, say)}</ul>
      </>
    ) : null
  // A group of the folded list, in smaller type: its heading, what real nginx -t does about it, and its notes.
  const folded = (heading: string, note: string, xs: Note[]) =>
    xs.length ? (
      <>
        <h3 class="mt-4 mb-1 text-sm font-semibold text-muted-foreground">{heading}</h3>
        <p class="mb-1 text-sm text-muted-foreground">
          <Fmt text={note} />
        </p>
        <ul class="mb-2 list-disc pl-[1.2em] text-sm wrap-anywhere">{items(xs)}</ul>
      </>
    ) : null

  const verdict = {
    refused: fill(t.refused, { v: nginx }),
    stock: fill(t.stock, { v: nginx }),
    unjudged: t.unjudged,
    partial: fill(t.partial, { v: nginx }),
    accepted: fill(t.accepted, { v: nginx }),
  }[view.state]
  const said = [...view.nginx.warnings, ...view.nginx.conflicts, ...view.nginx.ignored]
  const { users, hosts, files, cpu } = view.folded
  const rest = users.length + hosts.length + files.length + cpu.length

  return (
    <>
      <p class="text-lg font-semibold">{verdict}</p>
      {why.error && view.state === 'refused' ? (
        <p class="wrap-anywhere">
          {where(why.error)}
          {why.error.message}
        </p>
      ) : null}
      {why.explanation ? explained(why.explanation) : null}
      {why.error && why.unjudged ? (
        <p class="wrap-anywhere">
          {where(why.error)}
          {reason(why.unjudged)}
        </p>
      ) : null}
      {group(t.stockH, why.stock)}
      {group(t.missingH, why.missing)}
      {group(t.unreadH, why.unread)}
      {group(t.possibleH, why.possible)}
      {group(t.featuresH, why.features, toCheck)}
      {/* Notes of no known template make state 4 (src/check-view.ts), so they are shown here, not folded. */}
      {group(t.otherH, view.other)}
      {said.length ? (
        <>
          <h3 class="mt-6 mb-2 font-semibold">{t.nginxH}</h3>
          <ul class="mb-4 list-disc pl-[1.2em] wrap-anywhere">
            {said.map((m) => (
              <li>
                {where(m)}
                {m.message}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {view.advice.length ? (
        <section class="mt-6 mb-4 rounded-lg bg-muted px-6 py-4 narrow:px-4">
          <h3 class="mb-2 font-semibold">{t.adviceH}</h3>
          {/* The engine's own words for now: replaced by the wording slice of #207. */}
          <ul class="list-disc pl-[1.2em] wrap-anywhere">
            {view.advice.map((m) => (
              <li>
                {where(m)}
                {m.message}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {rest ? (
        <details class="mt-6 border-t border-border pt-4">
          <summary class="cursor-pointer font-semibold">{fill(t.foldedH, { n: rest })}</summary>
          {folded(t.usersH, t.usersNote, users)}
          {folded(t.hostsH, t.hostsNote, hosts)}
          {folded(t.filesH, t.filesNote, files)}
          {folded(t.cpuH, t.cpuNote, cpu)}
        </details>
      ) : null}
    </>
  )
}
