import type { Message, Place } from '@shinagawa-web/twinx-engine'
import type { Child } from 'hono/jsx'
import {
  type CertificateFor,
  type CheckView,
  isListenHttp2,
  isPerl,
  isSslWarning,
  type Note,
  samePlace,
  type Unjudged,
} from '../../src/check-view'
import type { ConfigCheckText } from '../../src/config-check'
import type { At, Explanation } from '../../src/explain'
import type { AddressExplanation } from '../../src/explain-address'
import type {
  AdviceExplanation,
  DroppedExplanation,
  IfExplanation,
  RegexExplanation,
  ScriptExplanation,
  SlashExplanation,
  UnusedExplanation,
} from '../../src/explain-advice'
import type { BuffersExplanation } from '../../src/explain-buffers'
import type { CharactersExplanation } from '../../src/explain-characters'
import type { ChoiceExplanation } from '../../src/explain-choice'
import type { CopiedExplanation } from '../../src/explain-copied'
import type { IfErrorExplanation } from '../../src/explain-if'
import type { MapExplanation } from '../../src/explain-map'
import type { MimeExplanation } from '../../src/explain-mime'
import type { NameExplanation } from '../../src/explain-names'
import type { NestedExplanation } from '../../src/explain-nested'
import type { OpenBraceExplanation } from '../../src/explain-open-brace'
import type { ParameterExplanation } from '../../src/explain-parameter'
import type { RangeExplanation } from '../../src/explain-range'
import type { RegexErrorExplanation } from '../../src/explain-regex'
import type { ResolverExplanation } from '../../src/explain-resolver'
import type { SilentSemicolon } from '../../src/explain-silent'
import type { AliasExplanation } from '../../src/explain-alias'
import type { AllowExplanation } from '../../src/explain-allow'
import type { AlwaysExplanation } from '../../src/explain-always'
import type { HiddenExplanation } from '../../src/explain-hidden'
import type { HttpsExplanation } from '../../src/explain-https'
import type { RootExplanation } from '../../src/explain-root'
import type { SelfExplanation } from '../../src/explain-self'
import type { ServerNameExplanation } from '../../src/explain-server-name'
import type { SilentCharacters } from '../../src/explain-silent-characters'
import type { SslExplanation } from '../../src/explain-ssl'
import type { SyntaxExplanation } from '../../src/explain-syntax'
import type { ValueExplanation } from '../../src/explain-value'
import type { TlsExplanation } from '../../src/explain-tls'
import type { TryFilesExplanation } from '../../src/explain-try-files'
import type { OriginExplanation } from '../../src/explain-origin'
import type { PhpExplanation } from '../../src/explain-php'
import type { RealIpExplanation } from '../../src/explain-real-ip'
import type { TargetExplanation } from '../../src/explain-target'
import type { UriExplanation } from '../../src/explain-uri'
import type { WebsocketExplanation } from '../../src/explain-websocket'
import type { ConflictExplanation, WarningExplanation } from '../../src/explain-warnings'
import { fill } from '../../src/upgrade'
import { Fmt } from './fmt'

type Props = { view: CheckView; nginx: string; t: ConfigCheckText }

const MAX_SERVERS = 5
const MAX_NAMES = 3
const MAX_DROPPED = 5
const ORIGIN_MAP = 'map $http_origin $allowed_origin { https://app.example.com $http_origin; }'
const UPGRADE_MAP = "map $http_upgrade $connection_upgrade { default upgrade; '' close; }"

type WordsProps = { text: string; code: Record<string, string>; parts?: Record<string, Child> }
const Words = ({ text, code, parts = {} }: WordsProps) => (
  <>
    {text
      .split(/\{(\w+)\}/)
      .map((s, i) => (i % 2 === 0 ? <Fmt text={s} /> : s in code ? <code>{code[s]}</code> : s in parts ? parts[s] : `{${s}}`))}
  </>
)

const counted = (text: string, numbers: Record<string, number>): string =>
  fill(
    text.replace(/\{(\w+):([^{}]*)\}/g, (_, key: string, forms: string) => {
      const [one, other, ten = other] = forms.split('|')
      return numbers[key] === 1 ? one : numbers[key] < 10 ? other : ten
    }),
    numbers,
  )

const listed = (items: Child[], separator: string, last: string): Child => (
  <>
    {items.map((item, i) => (
      <>
        {i === 0 ? '' : i === items.length - 1 ? last : separator}
        {item}
      </>
    ))}
  </>
)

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
  const where = ({ file, line }: Place) =>
    line === null ? null : (
      <span class="text-muted-foreground">{fill(file === null ? t.errLine : t.errFile, { n: line, f: file ?? '' })}</span>
    )
  const cantJudge = (x: string | null) => (x === null ? t.cantJudgePart : <Words text={t.cantJudge} code={{ x }} />)

  const words = (n: Note): Child => {
    switch (n.kind) {
      case 'browser-version':
        return <Fmt text={t.browserVersion} />
      case 'no-certificate':
        return <Words text={t.noCertificate} code={{ x: mode(n.for) }} />
      case 'quic-tls13':
        return <Fmt text={t.quicTls13} />
      case 'no-key':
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

  const toCheck = (n: Note): Child => <Words text={t.cannotCheck} code={{ x: subject(n) ?? '' }} />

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

  const paragraphs = (cause: Child, fix: Child): Child => (
    <>
      <p class="wrap-anywhere">{cause}</p>
      <p class="wrap-anywhere">
        <strong>{t.fixH}</strong>
        {fix}
      </p>
    </>
  )

  const placed = (path: string[]): Child =>
    path.length === 1 ? <code>{path[0]}</code> : <Words text={t.placeIn} code={{ a: path[0], b: path[1] }} />

  const blocksOf = (blocks: { text: string; line: number }[]): Child =>
    listed(
      blocks.map(({ text, line }) => <Words text={fill(t.blockOnLine, { n: line })} code={{ x: text }} />),
      t.listSep,
      t.listAnd,
    )

  const lineOf = ({ line, file }: At): Child => (
    <Words text={fill(file === null ? t.lineIn : t.lineInOf, { n: line })} code={{ f: file ?? '' }} />
  )

  const upToMax = (items: Child[]): { p: Child; more: number } => {
    const more = Math.max(0, items.length - MAX_SERVERS)
    return { p: listed(items.slice(0, MAX_SERVERS), t.listSep, more > 0 ? t.listSep : t.listAnd), more }
  }

  const sslExplained = ({ removed, inHttp, lines, listens, onListen, add }: SslExplanation): Child => {
    const places = lines.filter((a, i) => lines.findIndex((b) => b.line === a.line && b.file === a.file) === i)
    const from = upToMax(places.map(lineOf))
    const x = listed(
      [...new Set(lines.map(({ written }) => written))].map((written) => <code>{written}</code>),
      t.listSep,
      t.listAnd,
    )
    const p = from.more > 0 ? <Words text={fill(t.droppedMore, { m: from.more })} code={{}} parts={{ p: from.p }} /> : from.p
    const to = upToMax(listens.map((at) => <Words text={t.sslChangeTo} code={{ x: at.fixed }} parts={{ w: lineOf(at) }} />))
    return paragraphs(
      <Fmt text={(removed ? t.sslRemoved : t.sslOld) + (inHttp || listens.length > 0 || onListen ? t.sslOnListen : '')} />,
      <>
        <Words text={t.sslRemove} code={{}} parts={{ p, x }} />
        {add ? <Words text={t.sslAdd} code={{ l: add }} /> : null}
        {listens.length > 0 ? (
          <Words text={to.more > 0 ? fill(t.sslChangeMore, { m: to.more }) : t.sslChange} code={{}} parts={{ p: to.p }} />
        ) : null}
      </>,
    )
  }

  const changedTo = (line: number, fixed: string[]): Child => {
    if (fixed.length === 1) return <Words text={fill(t.changeLine, { n: line })} code={{ x: fixed[0] }} />
    const x = listed(
      fixed.slice(0, -1).map((one) => <code>{one}</code>),
      t.listSep,
      t.listSep,
    )
    return <Words text={fill(t.splitLine, { n: line })} code={{ y: fixed[fixed.length - 1] }} parts={{ x }} />
  }

  const valueExplained = ({ cause, directive, line, last, value, inLocation, fixed }: ValueExplanation): Child => {
    const why = {
      size: t.unitSize,
      'size-no-g': t.unitSizeNoG,
      time: t.unitTime,
      equals: t.noEquals,
      'one-address': t.oneAddress,
      'one-path': t.onePath,
      comma: t.noCommas,
      'line-break': t.lineBreak,
      'not-value': t.notValue,
      'no-off': t.noOff,
    }[cause]
    const code = { d: directive, v: value ?? '' }
    const said = <Words text={why} code={code} />
    if (cause === 'line-break') return paragraphs(said, <Fmt text={fill(t.joinLines, { n: line, m: last ?? '' })} />)
    if (cause === 'no-off')
      return paragraphs(said, <Words text={fill(t.removeLine, { n: line }) + (inLocation ? t.noOffAnother : '')} code={code} />)
    return fixed.length === 0 ? <p class="wrap-anywhere">{said}</p> : paragraphs(said, changedTo(line, fixed))
  }

  const orOnly = (cause: Child, line: number, fixed: string | null): Child =>
    fixed === null ? <p class="wrap-anywhere">{cause}</p> : paragraphs(cause, changedTo(line, [fixed]))

  const choiceExplained = ({ directive, line, choices, of, fixed }: ChoiceExplanation): Child => {
    const why = { value: t.choiceOf, level: t.choiceLevel, some: t.choiceSome }[of]
    const c = listed(
      choices.map((choice) => <code>{choice}</code>),
      t.listSep,
      of === 'some' ? t.listSep : t.listOr,
    )
    return orOnly(<Words text={why} code={{ d: directive }} parts={{ c }} />, line, fixed)
  }

  const rangeExplained = (e: RangeExplanation): Child => {
    const why = {
      port: t.portRange,
      number: t.numberRange,
      status: t.statusRange,
      return: t.returnValue,
      rate: t.rateUnit,
      memory: t.memorySmall,
      'no-size': t.sizeMissing,
      'no-zone': t.keysZone,
      key: t.keyFirst,
    }[e.cause]
    const numbers = e.cause === 'number' ? { a: e.min, b: e.max } : { a: '', b: '' }
    const said = <Words text={fill(why, numbers)} code={{ d: e.directive, x: e.cause === 'no-size' ? e.value : '' }} />
    if (e.cause !== 'no-zone') return orOnly(said, e.line, e.fixed)
    return paragraphs(said, <Words text={t.keysZoneAdd} code={{ u: `${e.directive.replace(/_path$/, '')} my_cache;` }} />)
  }

  const mapExplained = (e: MapExplanation): Child => {
    if (e.cause === 'count') {
      const said = <Words text={t.mapCount} code={{ d: e.directive }} />
      return e.quote ? paragraphs(said, <Fmt text={t.mapQuote} />) : <p class="wrap-anywhere">{said}</p>
    }
    const code = { x: e.value }
    if (e.cause === 'network') return paragraphs(<Words text={t.mapNetwork} code={code} />, <Words text={t.addressFix} code={code} />)
    const said = e.earlier ? (
      <Words text={t.nameTwice} code={code} parts={{ w: lineOf(e.earlier) }} />
    ) : (
      <Words text={t.mapTwice} code={code} />
    )
    return paragraphs(said, <Fmt text={t.mapTwiceFix} />)
  }

  const parameterExplained = (e: ParameterExplanation): Child => {
    const say = (text: string, more: Record<string, string> = {}) => (
      <Words text={fill(text, { n: e.line })} code={{ x: e.value, d: e.directive, ...more }} />
    )
    const to = (fixed: string[]) => changedTo(e.line, fixed)
    switch (e.cause) {
      case 'ports':
        return paragraphs(say(t.onePort), to(e.fixed))
      case 'spdy':
        return paragraphs(
          say(t.spdyGone),
          <>
            {to(e.fixed)}
            {e.addHttp2 ? say(t.spdyHttp2) : null}
          </>,
        )
      case 'http3':
        return paragraphs(say(t.http3Quic), to(e.fixed))
      case 'no-http3':
        return paragraphs(say(t.http3Old), say(fill(t.takeOutOr, { v: '1.25.0' })))
      case 'udp':
        return paragraphs(say(t.udpInHttp), say(t.udpFix))
      case 'host':
        return paragraphs(say(t.hostOnListen), say(t.hostFix))
      case 'split':
        return paragraphs(say(t.spaceAround), to(e.fixed))
      case 'plus':
        return paragraphs(say(t.onlyPlus), say(t.takeOut))
      case 'resolve':
        return paragraphs(say(t.resolveOld), say(fill(t.takeOutOr, { v: '1.27.3' })))
      case 'address': {
        const why = e.wrong && { variable: t.noVariable, host: t.noHost, number: t.over255, prefix: t.over32 }[e.wrong]
        return paragraphs(say(t.onlyAddress + (why ?? '')), e.fixed.length > 0 ? to(e.fixed) : say(t.addressFix))
      }
      case 'similar':
        return paragraphs(say(t.noParameter), say(t.parameterFix, { s: e.suggestion }))
      case 'placeholder':
        return paragraphs(say(t.placeholder), say(t.placeholderFix))
    }
  }

  const addressExplained = (e: AddressExplanation): Child => {
    const say = (text: string, code: Record<string, string> = {}) => (
      <Words text={fill(text, { n: e.line })} code={{ x: e.value, d: e.directive, ...code }} />
    )
    const to = (fixed: string, more = '') => say(t.changeLine + more, { x: fixed })
    switch (e.cause) {
      case 'no-scheme':
        return paragraphs(say(t.addressScheme), to(e.fixed))
      case 'no-upstream':
        return paragraphs(
          say(t.noUpstream),
          e.similar === null ? say(t.noUpstreamFix, { u: e.add, l: e.fixed }) : say(t.parameterFix, { s: e.similar }),
        )
      case 'no-port':
        return paragraphs(say(t.addressPort), to(e.fixed))
      case 'scheme-not-taken':
        return paragraphs(
          say(e.directive === 'server' ? t.serverNoScheme : t.noScheme, { s: e.scheme }),
          to(e.fixed, e.path ? t.pathOnPass : ''),
        )
      case 'path-not-taken':
        return paragraphs(say(t.serverNoPath), to(e.fixed, e.path ? t.pathOnPass : ''))
      case 'socket':
        return paragraphs(say(t.socketPath), to(e.fixed))
      case 'bad-port':
        return paragraphs(
          e.port === '' ? say(t.noPortAfter) : say(t.badPort, { p: e.port }),
          e.fixed === null ? say(t.badPortFix) : to(e.fixed),
        )
      case 'variable':
        return paragraphs(say(t.serverNoVariable), say(t.serverVariableFix))
      case 'upstream-port':
        return paragraphs(say(t.upstreamPort), to(e.fixed))
      case 'empty-upstream': {
        const file = e.file === why.error?.file ? null : e.file
        return paragraphs(
          <Words text={t.emptyUpstream} code={{ u: `upstream ${e.value}` }} parts={{ w: lineOf({ line: e.line, file }) }} />,
          say(t.emptyUpstreamFix, { s: e.add }),
        )
      }
    }
  }

  const codesOf = (chars: string[], separator: string): Child =>
    listed(
      chars.map((char) => <code>{char}</code>),
      separator,
      separator,
    )

  const charactersExplained = ({ what, found, normal, lines, fixed }: CharactersExplanation): Child => {
    const { p: shown, more } = upToMax(lines.map((line) => lineOf({ line, file: null })))
    const p = more > 0 ? <Words text={fill(t.droppedMore, { m: more })} code={{}} parts={{ p: shown }} /> : shown
    const say = (text: string) => (
      <Words
        text={counted(text, { k: lines.length, c: found.length })}
        code={{}}
        parts={{ p, x: codesOf(found, ' '), y: codesOf(normal, ' ') }}
      />
    )
    if (what === 'space') return paragraphs(say(t.hiddenSpace), say(normal.includes(' ') ? t.hiddenSpaceFix : t.hiddenCharacterFix))
    return paragraphs(
      say(what === 'quote' ? t.wrongQuote : t.fullWidth),
      fixed === null ? say(t.writeAgain) : <Words text={fill(t.changeLine, { n: lines[0] })} code={{ x: fixed }} />,
    )
  }

  const syntaxExplained = ({ cause, line, value, fixed }: SyntaxExplanation): Child => {
    const say = (text: string) => <Words text={fill(text, { n: line })} code={{ q: value, x: value }} />
    const isCommand = value.startsWith('{%')
    const texts: Record<SyntaxExplanation['cause'], [why: string, how: string | null]> = {
      'open-quote': [t.openQuote, null],
      'cut-line': [t.cutLine, t.cutLineFix],
      'extra-semicolon': [t.extraSemicolon, t.extraSemicolonFix],
      template: isCommand ? [t.templateCommand, t.templateCommandFix] : [t.template, t.templateFix],
      'regex-brace': [t.regexBrace, null],
      'after-quote': [t.afterQuote, null],
    }
    const [why, how] = texts[cause]
    if (fixed !== null) return paragraphs(say(why), <Words text={fill(t.changeLine, { n: line })} code={{ x: fixed }} />)
    return how === null ? <p class="wrap-anywhere">{say(why)}</p> : paragraphs(say(why), say(how))
  }

  const copiedExplained = ({ cause, line, last, value, fixed }: CopiedExplanation): Child => {
    const say = (text: string) => <Words text={fill(text, { n: line, m: last ?? '' })} code={{ x: fixed ?? value }} />
    const mark = <Words text={t.copiedMark} code={{ x: value }} />
    switch (cause) {
      case 'numbers':
        return paragraphs(say(t.copiedNumbers), say(value === '' ? t.copiedNumbersFix : t.copiedNumbersFixWith))
      case 'fence':
        return paragraphs(say(t.copiedMarkdown), say(last === null ? t.removeLine : t.removeLines))
      case 'backtick':
        return paragraphs(say(t.copiedMarkdown), say(last === null ? t.removeFromLine : t.removeFromLines))
      case 'mark':
        return paragraphs(mark, say(fixed === null ? t.removeLine : t.changeLine))
      case 'php':
        return <p class="wrap-anywhere">{say(t.copiedPhp)}</p>
      case 'php-tag':
        return paragraphs(say(t.copiedPhp), say(t.removeLine))
      default:
        return paragraphs(say({ terminal: t.copiedTerminal, 'file-name': t.copiedFileName, log: t.copiedLog }[cause]), say(t.removeLine))
    }
  }

  const ifErrorExplained = ({ cause, line, file, value, fixed, how }: IfErrorExplanation): Child => {
    const code = { x: fixed ?? value, z: `if (${value} ~ ^0?$)`, f: file }
    const change = why.error?.file === null ? t.changeLine.replace(t.lineIn, t.lineInOf) : t.changeLine
    const whys: Record<IfErrorExplanation['cause'], string> = {
      'no-space': t.ifSpace,
      'double-equals': t.ifEquals,
      'and-or': t.ifOne,
      not: t.ifNot,
      'no-dollar': t.ifDollar,
      'quoted-variable': t.ifQuoted,
      'extra-paren': t.ifParens,
      'no-paren': t.ifNoParens,
      'operator-space': t.ifSpaces,
      else: t.noElse,
      'no-block': t.ifBlock,
      spaces: t.ifValueSpace,
      comparison: t.ifNumbers,
    }
    const said = <Words text={whys[cause]} code={{ x: value }} />
    const hows = { map: t.ifOneMap, opposite: t.elseOpposite, after: t.elseAfter, zero: null }
    const fix = fixed === null ? how && hows[how] : change + (how === 'zero' ? t.ifNotZero : '')
    return fix ? paragraphs(said, <Words text={fill(fix, { n: line })} code={code} />) : <p class="wrap-anywhere">{said}</p>
  }

  const nestedExplained = ({ cause, line, written, outer, path }: NestedExplanation): Child => {
    const say = (text: string) => <Words text={fill(text, { n: line })} code={{ l: written, o: outer, p: path }} />
    return paragraphs(say({ prefix: t.nestedPrefix, regex: t.nestedRegex, closed: t.nestedClosed }[cause]), say(t.nestedMove))
  }

  const regexErrorExplained = ({ cause, regex, sign, line, fixed }: RegexErrorExplanation): Child => {
    const code = { r: regex, s: sign, e: `\\${sign}`, c: cause === 'no-bracket' ? ']' : ')', x: fixed ?? '' }
    const [why, how] = {
      'no-close': [t.regexNoClose, t.regexNoCloseFix],
      'no-bracket': [t.regexNoClose, t.regexNoCloseFix],
      'no-open': [t.regexNoOpen, t.regexNoOpenFix],
      repeat: [t.regexRepeat, sign === '*' ? t.regexAny : t.regexItself],
    }[cause]
    return paragraphs(<Words text={why} code={code} />, <Words text={fixed === null ? how : fill(t.changeLine, { n: line })} code={code} />)
  }

  const buffersExplained = ({ cause, module, size, at, fix, fixed }: BuffersExplanation): Child => {
    const code = { a: `${module}_buffer_size`, b: `${module}_buffers`, c: `${module}_busy_buffers_size`, v: size, x: fixed }
    const why = { size: t.buffersSize, total: t.buffersTotal, busy: t.buffersBusy }[cause]
    const how = fix === 'add' ? t.buffersAdd : t.buffersChange
    return paragraphs(<Words text={why} code={code} />, <Words text={how} code={code} parts={{ w: lineOf(at) }} />)
  }

  const openBraceExplained = ({ written, line, fix }: OpenBraceExplanation): Child => {
    const cause = <Words text={t.noOpenBrace} code={{ l: written }} />
    if (!fix) return <p class="wrap-anywhere">{cause}</p>
    const how = fill(fix.how === 'empty' ? t.emptyBraces : t.changeLine, { n: line })
    return paragraphs(cause, <Words text={how} code={{ x: fix.how === 'change' ? fix.fixed : '' }} />)
  }

  const explained = (e: Explanation): Child => {
    switch (e.kind) {
      case 'load-module':
        return paragraphs(
          <Fmt text={t.loadModuleFirst} />,
          <Words
            text={t.loadModuleMove}
            code={{ b: e.block.text }}
            parts={{ w: lineOf({ line: e.line, file: null }), o: lineOf(e.block) }}
          />,
        )
      case 'root-and-alias': {
        const isOneLine = e.earlier.file === null && e.earlier.line === e.line
        const parts = { o: lineOf(e.earlier), w: lineOf({ line: e.line, file: null }) }
        return paragraphs(
          <Fmt text={t.rootAndAlias} />,
          <Words text={isOneLine ? t.sameListenFix : t.rootOrAlias} code={{}} parts={parts} />,
        )
      }
      case 'named-alias':
        return paragraphs(<Words text={t.namedAlias} code={{ l: e.location }} />, <Fmt text={t.namedAliasFix} />)
      case 'nested-location':
        return nestedExplained(e)
      case 'regex-error':
        return regexErrorExplained(e)
      case 'buffers':
        return buffersExplained(e)
      case 'duplicate-name':
        if (!e.earlier) return paragraphs(<Words text={t.nameBuiltIn} code={{ x: e.name }} />, <Fmt text={t.nameBuiltInFix} />)
        return paragraphs(
          <Words text={t.nameTwice} code={{ x: e.written }} parts={{ w: lineOf(e.earlier) }} />,
          <Fmt text={t.nameTwiceFix} />,
        )
      case 'open-brace':
        return openBraceExplained(e)
      case 'characters':
        return charactersExplained(e)
      case 'copied':
        return copiedExplained(e)
      case 'syntax':
        return syntaxExplained(e)
      case 'if':
        return ifErrorExplained(e)
      case 'value':
        return valueExplained(e)
      case 'choice':
        return choiceExplained(e)
      case 'range':
        return rangeExplained(e)
      case 'map':
        return mapExplained(e)
      case 'invalid-parameter':
        return parameterExplained(e)
      case 'address':
        return addressExplained(e)
      case 'ssl-on':
        return sslExplained(e)
      case 'missing-semicolon':
        return paragraphs(
          <Words
            text={fill(e.file !== undefined ? t.noSemicolonBeforeOf : e.next ? t.noSemicolonBefore : t.noSemicolon, {
              n: e.line,
              m: e.next?.line ?? '',
            })}
            code={{ x: e.text, d: e.directive, w: e.next?.name ?? '', f: e.file ?? '' }}
          />,
          <Words text={fill(t.addSemicolon, { n: e.line })} code={{ x: e.fixed }} />,
        )
      case 'wrong-place': {
        const { inside, places, outsideToo, web } = e
        const wrong = !inside ? t.wrongOutside : inside.file === null ? t.wrongInside : t.wrongInsideOf
        const allowed = places.length === 0 ? t.allowedOutside : outsideToo ? t.allowedBoth : t.allowedIn
        const move = web
          ? t.moveWeb
          : places.length === 0
            ? t.moveOutside
            : outsideToo
              ? t.moveToOne
              : places.length === 1
                ? t.moveInto
                : t.moveIntoOne
        return paragraphs(
          <>
            <Words text={fill(wrong, { n: inside?.line ?? '' })} code={{ d: e.directive, b: inside?.name ?? '', f: inside?.file ?? '' }} />
            <Words text={allowed} code={{ d: e.directive }} parts={{ p: listed(places.map(placed), t.listSep, t.listOr) }} />
          </>,
          <Words text={move} code={{}} parts={{ p: placed(web ?? places[0] ?? ['']) }} />,
        )
      }
      case 'duplicate': {
        const { line, file } = e.earlier
        const code = { d: e.directive, x: `${e.directive} off`, f: file ?? '', g: e.file }
        const fix = e.isBlock ? (file === null ? t.mergeBlocks : t.mergeBlocksOf) : file === null ? t.removeOne : t.removeOneOf
        return paragraphs(
          <>
            <Words text={e.off ? t.offAlone : e.inBlock ? t.onceInBlock : t.once} code={code} />
            <Words text={fill(file === null ? t.alsoOnLine : t.alsoOnLineOf, { m: line })} code={code} />
          </>,
          <Words text={fill(fix, { m: line, n: e.line })} code={code} />,
        )
      }
      case 'omitted': {
        const say = (text: string) => <Words text={fill(text, { n: e.line })} code={{ x: e.text }} />
        return paragraphs(say(t.omitted), say(t.omittedFix))
      }
      case 'slash-comment':
        return paragraphs(<Fmt text={t.slashComment} />, <Words text={fill(t.changeLine, { n: e.line })} code={{ x: e.fixed }} />)
      case 'extra-brace': {
        const { last, line } = e
        const extra = last ? e.extra : (e.extra ?? 1)
        const fix = extra === null ? t.extraBraceLook : extra === 1 ? t.extraBraceOne : t.extraBraceMany
        const numbers = { n: line, o: last?.line ?? '', c: last?.closed ?? '', k: extra ?? '' }
        return paragraphs(
          <Words text={fill(t.extraBrace + (last ? t.extraBraceLast : ''), numbers)} code={{ x: last?.text ?? '' }} />,
          <Fmt text={fill(fix, numbers)} />,
        )
      }
      case 'missing-brace':
        return paragraphs(
          <>
            <Fmt text={counted(t.braceMissing, { n: e.open.length })} />
            <Words text={t.notClosed} code={{}} parts={{ p: blocksOf(e.open) }} />
          </>,
          <Fmt text={t.addBrace + (e.closedAfter ? fill(t.checkBlocks, { n: e.open[0].line }) : '')} />,
        )
      case 'unclosed-block': {
        const { blocks } = e
        const numbers = { n: e.line, k: blocks.length }
        const code = { d: e.directive }
        const fix = fill(blocks.length === 1 ? t.closeBefore : t.closeBeforeMany, numbers)
        const more = e.closedAfter ? fill(t.checkBlocks, { n: blocks[blocks.length - 1].line }) : ''
        return paragraphs(
          <Words text={counted(t.unclosed, numbers)} code={code} parts={{ p: blocksOf(blocks) }} />,
          <Words text={fix + more} code={code} />,
        )
      }
      case 'value-count': {
        const { min, max, count } = e
        const code = { d: e.directive }
        if (max === null || count < min) {
          const few = min === max ? (count === 0 ? t.tooFewNone : t.tooFew) : count === 0 ? t.tooFewNoneMin : t.tooFewMin
          return paragraphs(
            <Words text={counted(few, { n: min, m: count })} code={code} />,
            <Fmt text={counted(t.addValues, { n: min - count })} />,
          )
        }
        const many = max === 0 ? t.tooManyNone : min === max ? t.tooMany : t.tooManyMax
        const keep = max === 0 ? t.removeValues : min === max ? t.keepValues : t.keepValuesMax
        return paragraphs(
          <Words text={counted(many, { n: max, m: count })} code={code} />,
          <Fmt text={counted(keep, { n: max, m: count }) + (max > 0 && e.quote ? t.quoteValue : '')} />,
        )
      }
      case 'proxy-pass-uri': {
        const { uri, rewrite, example } = e
        const place = { regex: t.inRegex, named: t.inNamed, if: t.inIf, limit_except: t.inLimitExcept }[e.where]
        const more = !example ? t.rewriteAll : uri === '/' ? t.rewriteAway : t.rewritePrefix
        return paragraphs(
          <Words text={t.uriPart} code={{ u: uri }} parts={{ p: <Fmt text={place} /> }} />,
          <>
            <Words text={fill(t.changeUrl, { n: e.line })} code={{ x: e.fixed }} />
            {e.rewritten ? null : t.pathSent}
            {rewrite === null ? null : <Words text={more} code={{ u: uri, r: rewrite }} />}
          </>,
        )
      }
      case 'unknown-variable': {
        const { written, cause, suggestion } = e
        const code = { d: e.directive, f: e.file ?? '', v: written }
        const plain = { v: written.replace(/[{}]/g, '') }
        if (cause === 'in-if')
          return paragraphs(
            <Words text={t.captureInIf} code={code} parts={{ w: lineOf(e) }} />,
            <Words text={t.captureInIfFix} code={{ s: `set $x ${plain.v};` }} />,
          )
        if (cause === 'braces')
          return paragraphs(
            <Words text={t.captureBraces} code={code} parts={{ w: lineOf(e) }} />,
            <Words text={t.captureBracesFix} code={{ s: suggestion ?? '' }} />,
          )
        if (cause === 'in-log-format')
          return paragraphs(
            <Words text={t.captureInLogFormat} code={code} parts={{ w: lineOf(e) }} />,
            <Words text={t.captureInLogFormatFix} code={{ s: `set $x $${plain.v[1]};` }} />,
          )
        const said = <Words text={fill(e.file === null ? t.unknownVariable : t.unknownVariableOf, { n: e.line })} code={code} />
        if (cause === 'zero' || cause === 'whole-match') {
          const numbers = (
            <>
              {said}
              <Fmt text={t.captureNumbers} />
            </>
          )
          if (cause === 'zero') return <p class="wrap-anywhere">{numbers}</p>
          return paragraphs(
            numbers,
            <Words text={fill(suggestion === null ? t.captureWhole : t.captureWholeLine, { n: e.line })} code={{ x: suggestion ?? '' }} />,
          )
        }
        const more = {
          similar: written.includes('-') ? t.noHyphen : '',
          upgrade: '',
          environment: t.notEnvironment,
          undefined: t.notDefined,
        }
        const fix = { similar: t.useSimilar, upgrade: t.addMap, environment: t.useValue, undefined: t.defineVariable }
        return paragraphs(
          <>
            {said}
            <Words text={more[cause]} code={plain} />
          </>,
          <Words text={fix[cause]} code={{ ...plain, s: suggestion ?? '', m: UPGRADE_MAP }} />,
        )
      }
      case 'duplicate-listen': {
        const { what, address, options, merge } = e
        const [cause, fix] = {
          default: [t.oneDefault, t.oneDefaultFix],
          listen: [t.sameListen, t.sameListenFix + (merge ? t.sameListenMerge : '')],
          options: merge ? [t.socketSettings, t.socketSettingsFix] : [t.socketOptions, t.socketOptionsFix],
        }[what]
        const o = listed(
          options.map((option) => <code>{option}</code>),
          t.listSep,
          t.listAnd,
        )
        const say = (text: string) => (
          <Words
            text={counted(text, { n: e.line, k: options.length })}
            code={{ a: address, d: options[0] }}
            parts={{ o, w: lineOf(e.earlier) }}
          />
        )
        return paragraphs(say(cause), say(fix))
      }
      case 'duplicate-location':
        return paragraphs(
          <Words
            text={e.modifier ? t.sameLocationPath : t.sameLocation}
            code={{ l: e.written, e: e.earlier.written }}
            parts={{ w: lineOf(e.earlier) }}
          />,
          <Fmt text={e.same ? t.sameLocationFix : t.sameLocationMerge} />,
        )
      case 'no-certificate': {
        if (e.missing === 'key')
          return paragraphs(
            <Words text={t.certNoKey} code={{ c: e.certificate.written }} parts={{ w: lineOf(e.certificate) }} />,
            <Fmt text={t.certAddKey} />,
          )
        const [cause, fix] = e.missing === 'both' ? [t.certNone, t.certAddBoth] : [t.certOnlyKey, t.certAdd]
        return paragraphs(
          <>
            <Words text={cause} code={{ l: e.listen.written }} parts={{ w: lineOf(e.listen) }} />
            {e.other ? <Words text={e.byDefault ? t.certDefault : t.certFirst} code={{}} parts={{ o: lineOf(e.other) }} /> : null}
          </>,
          <Fmt text={fix + (e.canDropSsl ? t.certNoTls : '')} />,
        )
      }
      case 'undefined-name': {
        const { what, later, similar, included, alone } = e
        const say = (text: string) => (
          <Words
            text={text}
            code={{ x: e.name, d: e.define, s: similar ?? '' }}
            parts={{ w: lineOf(e.at), o: later ? lineOf(later) : null }}
          />
        )
        if (later) return paragraphs(say(t.definedLater), say(included ? t.moveFormatInclude : t.moveFormat))
        if (what === 'log-level') return paragraphs(say(t.logLevel), say(alone ? t.removeName : t.useCombined))
        const add =
          what === 'log-format' ? (included ? t.addFormatInclude : t.addFormat) + (alone ? t.orRemove : t.orCombined) : t.addDefinition
        return paragraphs(say(t.undefinedName), say(similar === null ? add : t.useSimilar))
      }
      case 'names-hash': {
        const { existing, directive } = e.fix
        return paragraphs(
          <Words text={t.longName} code={{ s: e.name, b: `${e.size}` }} parts={{ w: lineOf(e.at) }} />,
          existing ? (
            <Words text={t.longNameChange} code={{ a: existing.from, x: directive }} parts={{ w: lineOf(existing) }} />
          ) : (
            <Words text={t.longNameAdd} code={{ x: directive }} />
          ),
        )
      }
    }
  }

  const silentExplained = (s: SilentSemicolon): Child =>
    paragraphs(
      <Words text={fill(t.silentSemicolon, { m: s.next.line })} code={{ x: s.text, w: s.next.name, d: s.directive }} />,
      <Words text={fill(t.addSemicolon, { n: s.line })} code={{ x: s.fixed }} />,
    )

  const silentCharactersExplained = ({ what, line, found, directive, fixed }: SilentCharacters): Child => {
    const x =
      what === 'quote'
        ? codesOf(found, ' ')
        : codesOf(
            found.map((char) => `U+${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`),
            t.listSep,
          )
    const cause = <Words text={what === 'quote' ? t.silentQuote : t.silentSpace} code={{ d: directive }} parts={{ x }} />
    if (fixed === null) return <p class="wrap-anywhere">{cause}</p>
    return paragraphs(cause, <Words text={fill(t.changeLine, { n: line })} code={{ x: fixed }} />)
  }

  const aliasExplained = ({ cause, line, location, alias, request, path, fixed, redirect }: AliasExplanation): Child => {
    const code = { l: `location ${location}`, a: `alias ${alias}`, r: request, p: path }
    const said = <Words text={cause === 'above' ? t.aliasAbove : t.aliasJoined} code={code} />
    if (fixed === null) return <p class="wrap-anywhere">{said}</p>
    return paragraphs(
      said,
      <>
        <Words text={fill(t.changeLine, { n: line })} code={{ x: fixed }} />
        {redirect === null ? null : <Words text={t.aliasRedirect} code={{ q: location, x: redirect }} />}
      </>,
    )
  }

  const resolverExplained = ({ cause, line, host, fixed, add }: ResolverExplanation): Child => {
    const code = { h: host, u: add ?? '', x: fixed ?? '' }
    const said = <Words text={cause === 'port' ? t.resolverPort : t.resolverMissing} code={code} />
    if (add === null)
      return paragraphs(said, <Words text={fixed === null ? t.resolverOnly : fill(t.changeLine, { n: line })} code={code} />)
    return paragraphs(
      said,
      <>
        <Words text={fixed === null ? t.resolverAdd : fill(t.resolverAddChange, { n: line })} code={code} />
        <Words text={t.resolverInstead} code={code} />
      </>,
    )
  }

  const websocketExplained = ({ cause, line, add, fixed }: WebsocketExplanation): Child => {
    const isWritten = add.length === 0
    const text = { version: isWritten ? t.websocketHttp10 : t.websocketDefault, connection: t.websocketConnection, both: t.websocketBoth }
    const said = <Fmt text={fill(text[cause], { v: nginx })} />
    if (fixed !== null) return paragraphs(said, <Words text={fill(t.changeLine, { n: line })} code={{ x: fixed }} />)
    if (isWritten) return <p class="wrap-anywhere">{said}</p>
    const x = listed(
      add.map((one) => <code>{one}</code>),
      t.listSep,
      t.listAnd,
    )
    return paragraphs(said, <Words text={t.websocketAdd} code={{}} parts={{ x }} />)
  }

  const httpsExplained = ({ cause, line, listen, hasCertificate, fixed }: HttpsExplanation): Child => {
    const code = { l: listen ?? '', x: fixed ?? '' }
    const said = <Words text={{ 'no-ssl': t.httpsNoSsl, 'ssl-on-80': t.httpsOn80, loop: t.httpsLoop }[cause]} code={code} />
    if (listen !== null && cause === 'loop') return paragraphs(said, <Words text={t.httpsSplit} code={code} />)
    if (fixed === null) return <p class="wrap-anywhere">{said}</p>
    const fix = fixed === '' ? t.httpsRemove : cause === 'no-ssl' && !hasCertificate ? t.httpsAddCertificate : t.changeLine
    return paragraphs(said, <Words text={fill(fix, { n: line })} code={code} />)
  }

  const tryFilesExplained = ({ cause, line, value, fixed }: TryFilesExplanation): Child => {
    const code = { v: value, l: `location ${value} { … }`, x: fixed ?? '' }
    const text = { cycle: t.tryFilesCycle, 'no-slash': t.tryFilesNoSlash, 'no-name': t.tryFilesNoName }[cause]
    const said = <Words text={text} code={code} />
    if (fixed === null && cause !== 'no-name') return <p class="wrap-anywhere">{said}</p>
    return paragraphs(said, <Words text={fixed === null ? t.tryFilesAddName : fill(t.changeLine, { n: line })} code={code} />)
  }

  const rootExplained = ({ line, request, path, fixed }: RootExplanation): Child => {
    const said = <Words text={t.rootAdded} code={{ r: request, p: path }} />
    if (fixed === null) return <p class="wrap-anywhere">{said}</p>
    return paragraphs(said, <Words text={fill(t.changeLine, { n: line })} code={{ x: fixed }} />)
  }

  const hiddenExplained = ({ name, line, locations, fixed }: HiddenExplanation): Child => {
    const places = locations.map((at) => <Words text={fill(t.blockOnLine, { n: at.line })} code={{ x: `location ${at.args}` }} />)
    const { p, more } = upToMax(places)
    const l = more > 0 ? <Words text={fill(t.droppedMore, { m: more })} code={{}} parts={{ p }} /> : p
    return paragraphs(
      <Words text={counted(t.hiddenLocations, { k: locations.length })} code={{ d: name }} parts={{ l }} />,
      <Words text={fill(fixed === null ? t.hiddenRemove : t.changeLine, { n: line })} code={{ d: name, x: fixed ?? '' }} />,
    )
  }

  const selfExplained = ({ listen }: SelfExplanation): Child => {
    const code = { l: `listen ${listen?.address}` }
    const l = listen && <Words text={t.selfListen} code={code} parts={{ w: lineOf(listen) }} />
    return paragraphs(<Words text={t.selfPass} code={{}} parts={{ l }} />, <Fmt text={t.selfFix} />)
  }

  const serverNameExplained = ({ cause, line, name, fixed }: ServerNameExplanation): Child => {
    const said = <Words text={cause === 'port' ? t.serverNamePort : t.serverNameComma} code={{ s: name }} />
    if (fixed === null) return <p class="wrap-anywhere">{said}</p>
    return paragraphs(said, <Words text={fill(t.changeLine, { n: line })} code={{ x: fixed }} />)
  }

  const tlsExplained = ({ line, protocols, fixed }: TlsExplanation): Child => {
    const said = <Words text={t.tlsOld} code={{ p: protocols }} />
    if (fixed === null) return <p class="wrap-anywhere">{said}</p>
    return paragraphs(said, <Words text={fill(t.changeLine, { n: line })} code={{ x: fixed }} />)
  }

  const allowExplained = ({ line, block, isDenied, add, fixed }: AllowExplanation): Child => {
    const said = <Words text={t.allowOnly + (isDenied ? t.allowOutside : '')} code={{ b: block }} />
    const x = add ?? fixed
    if (x === null) return <p class="wrap-anywhere">{said}</p>
    return paragraphs(said, <Words text={fill(add === null ? t.changeLine : t.allowAdd, { n: line })} code={{ x }} />)
  }

  const uriExplained = ({ line, directive, variable, fixed }: UriExplanation): Child => {
    const instead = directive === 'rewrite' ? t.uriCapture : t.uriInstead
    const isHeader = directive === 'add_header'
    const change = fill(t.changeLine, { n: line }) + (isHeader ? t.uriQuery : '')
    return paragraphs(
      <Words text={isHeader ? t.uriHeader : t.uriBreak} code={{ u: variable }} />,
      <Words text={fixed === null ? instead : change} code={{ u: variable, x: fixed ?? '' }} />,
    )
  }

  const phpExplained = ({ file, location, request, php, phpFile, phpLine }: PhpExplanation): Child => {
    const code = { r: request, l: `location ${location}`, p: php }
    const w = lineOf({ line: phpLine, file: phpFile === file ? null : phpFile })
    return paragraphs(<Words text={t.phpOpen} code={code} parts={{ w }} />, <Words text={t.phpInside} code={code} />)
  }

  const targetExplained = ({ variable }: TargetExplanation): Child => {
    const code = { u: variable, m: `map ${variable.replace(/[{}]/g, '')} $backend { app1 10.0.0.1:8080; }` }
    return paragraphs(<Words text={t.targetOpen} code={code} />, <Words text={t.targetMap} code={code} />)
  }

  const originExplained = ({ variable }: OriginExplanation): Child => {
    const code = { u: variable, m: ORIGIN_MAP, v: '$allowed_origin' }
    return paragraphs(<Words text={t.originAny} code={code} />, <Words text={t.originMap} code={code} />)
  }

  const realIpExplained = ({ value }: RealIpExplanation): Child =>
    paragraphs(<Words text={t.realIpAny} code={{ v: value }} />, <Words text={t.realIpProxy} code={{}} />)

  const alwaysExplained = ({ headers }: AlwaysExplanation): Child => {
    const say = (text: string) => <Words text={counted(text, { k: headers.length })} code={{}} parts={{ h: codesOf(headers, t.listSep) }} />
    return paragraphs(say(t.alwaysErrors), say(t.alwaysAdd))
  }

  const autoindexExplained = (): Child => paragraphs(<Words text={t.autoindexAny} code={{}} />, <Words text={t.autoindexOff} code={{}} />)

  const serversAt = (servers: At[]): Child => {
    const more = Math.max(0, servers.length - MAX_SERVERS)
    const lines = listed(servers.slice(0, MAX_SERVERS).map(lineOf), t.listSep, more > 0 ? t.listSep : t.listAnd)
    return (
      <Words text={counted(more > 0 ? t.http2OthersMore : t.http2Others, { k: servers.length, m: more })} code={{}} parts={{ p: lines }} />
    )
  }

  const warningExplained = (e: WarningExplanation | SslExplanation, line: number | null): Child => {
    if (e.kind === 'ssl-on') return sslExplained(e)
    const { count, servers, add, others } = e
    const one = add === 'none' ? t.http2Remove : t.http2Move
    const many = { none: t.http2RemoveAll, some: t.http2MoveSome, all: servers === 1 ? t.http2MoveAll : t.http2MoveEach }[add]
    return (
      <>
        {paragraphs(<Fmt text={t.listenHttp2} />, <Fmt text={count === 1 ? fill(one, { n: line ?? '' }) : many} />)}
        {others.length ? (
          <p class="wrap-anywhere">
            <Words text={counted(t.http2Lost, { k: others.length })} code={{}} parts={{ s: serversAt(others) }} />
          </p>
        ) : null}
      </>
    )
  }

  const mimeExplained = ({ always, type, directive, remove, at }: MimeExplanation): Child =>
    paragraphs(
      <Words text={always ? t.mimeAlways : t.mimeTwice} code={{ x: type, d: directive }} />,
      <Words text={fill(t.mimeRemove, { n: at })} code={{ x: remove }} />,
    )

  const lineExplained = (e: NameExplanation | MimeExplanation | undefined): Child => {
    if (!e) return null
    if (e.kind === 'mime-type') return mimeExplained(e)
    const { name, host, path, port, fix } = e
    const how = { replace: t.nameReplace, remove: t.nameRemove, location: t.nameLocation }[fix]
    const more = (port === null ? '' : t.namePort) + (path === null ? '' : t.namePath)
    const code = { s: name, h: host ?? '', o: port ?? '', p: path ?? '', l: `location ${path} { }` }
    return paragraphs(<Words text={t.nameSlash} code={code} />, <Words text={how + more} code={code} />)
  }

  const conflictExplained = ({ names, servers }: ConflictExplanation): Child => {
    const s = serversAt(servers)
    if (names[0] === '') return paragraphs(<Words text={t.noServerName} code={{}} parts={{ s }} />, <Fmt text={t.noServerNameFix} />)
    if (names[0] === '_') return paragraphs(<Words text={t.underscoreName} code={{}} parts={{ s }} />, <Fmt text={t.underscoreNameFix} />)
    const more = names.length > MAX_NAMES
    const p = listed(
      names.slice(0, MAX_NAMES).map((name) => <code>{name}</code>),
      t.listSep,
      more ? t.listSep : t.listAnd,
    )
    const cause = names.length === 1 ? t.sameName : more ? t.sameNamesMore : t.sameNames
    return paragraphs(<Words text={cause} code={{ a: names[0] }} parts={{ s, p, w: lineOf(servers[0]) }} />, <Fmt text={t.sameNameFix} />)
  }

  const droppedExplained = ({ directive, block, dropped, fix }: DroppedExplanation): Child => {
    const code = { b: block, k: directive, i: `${directive}_inherit merge;` }
    const more = dropped.length - MAX_DROPPED
    const shown = listed(
      dropped
        .slice(0, MAX_DROPPED)
        .map(({ name, line, file }) => (
          <Words text={fill(file === null ? t.droppedAt : t.droppedAtOf, { n: line })} code={{ x: name, f: file ?? '' }} />
        )),
      t.listSep,
      more > 0 ? t.listSep : t.listAnd,
    )
    const p = more > 0 ? <Words text={fill(t.droppedMore, { m: more })} code={{}} parts={{ p: shown }} /> : shown
    return paragraphs(
      <Words text={t.droppedOutside} code={code} parts={{ p }} />,
      <Words text={fix === 'merge' ? t.droppedMerge : t.droppedRepeat} code={code} />,
    )
  }

  const slashExplained = ({ cause, location, request, sent, fix }: SlashExplanation): Child => {
    const code = { l: location, q: request, s: sent, a: fix.from, x: fix.to, r: fix.sent, d: `${location}/` }
    const how = fix.kind === 'exact' ? t.slashFixExact : fix.redirects ? t.slashFixLocation : t.slashFixUrl
    return paragraphs(
      <Words text={cause === 'url' ? t.slashOfUrl : t.slashOfLocation} code={code} />,
      <Words text={how} code={code} parts={{ w: lineOf(fix) }} />,
    )
  }

  const regexExplained = ({ request, regex, at, fix, line }: RegexExplanation): Child =>
    paragraphs(
      <Words text={t.regexTakes} code={{ q: request, r: regex }} parts={{ w: lineOf(at) }} />,
      <Words text={fill(t.regexFix, { n: line })} code={{ a: fix.from, x: fix.to }} />,
    )

  const ifExplained = ({ at, fix }: IfExplanation): Child =>
    paragraphs(<Words text={t.ifSkips} code={{}} parts={{ w: lineOf(at) }} />, <Fmt text={fix === 'move' ? t.ifMove : t.ifMap} />)

  const scriptExplained = ({ add, beside }: ScriptExplanation): Child => {
    const x = listed(
      add.map((line) => <code>{line}</code>),
      t.listSep,
      t.listAnd,
    )
    return paragraphs(
      <Fmt text={add.length > 1 ? t.scriptNone : t.scriptNoName} />,
      beside ? (
        <Words text={t.scriptFixBeside} code={{}} parts={{ x, w: lineOf(beside) }} />
      ) : (
        <Words text={t.scriptFix} code={{}} parts={{ x }} />
      ),
    )
  }

  const unusedExplained = ({ by, at, fix }: UnusedExplanation): Child => {
    const code = { r: `location ${by}` }
    return paragraphs(
      <Words text={t.unusedLocation} code={code} parts={{ w: lineOf(at) }} />,
      <Words text={fix === 'before' ? t.unusedMove : t.unusedMerge} code={code} parts={{ w: lineOf(at) }} />,
    )
  }

  const adviceExplained = (e: AdviceExplanation): Child => {
    switch (e.kind) {
      case 'dropped':
        return droppedExplained(e)
      case 'slash':
        return slashExplained(e)
      case 'regex':
        return regexExplained(e)
      case 'if':
        return ifExplained(e)
      case 'script':
        return scriptExplained(e)
      case 'unused':
        return unusedExplained(e)
    }
  }

  const items = (xs: Note[], say = words) =>
    xs.map((n) => (
      <li>
        {where(n)}
        {say(n)}
      </li>
    ))
  const group = (heading: string, xs: Note[], say = words) =>
    xs.length ? (
      <>
        <h3 class="mt-6 mb-2 font-semibold">{heading}</h3>
        <ul class="mb-4 list-disc pl-[1.2em] wrap-anywhere">{items(xs, say)}</ul>
      </>
    ) : null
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
  const { explanation } = view.nginx
  const lineExplanationOf = (m: Message, i: number): NameExplanation | MimeExplanation | undefined => {
    const isSame = (x: Message) => x.message === m.message && samePlace(x, m)
    return view.nginx.lineExplanations.filter(isSame)[said.slice(0, i).filter(isSame).length]
  }
  const lastExplained = view.nginx.warnings.findLast(explanation?.kind === 'ssl-on' ? isSslWarning : isListenHttp2)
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
      {group(t.otherH, view.other)}
      {said.length ? (
        <>
          <h3 class="mt-6 mb-2 font-semibold">{t.nginxH}</h3>
          <ul class="mb-4 list-disc pl-[1.2em] wrap-anywhere">
            {said.map((m, i) => (
              <li>
                {where(m)}
                {m.message}
                {explanation && m === lastExplained ? warningExplained(explanation, m.line) : null}
                {lineExplained(lineExplanationOf(m, i))}
                {view.nginx.conflictExplanations
                  .filter(({ message }) => message === m.message && said.findLastIndex((x) => x.message === message) === i)
                  .map(conflictExplained)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {view.silentSemicolons.length +
      view.silentCharacters.length +
      view.aliases.length +
      view.resolvers.length +
      view.websockets.length +
      view.https.length +
      view.tryFiles.length +
      view.roots.length +
      view.hidden.length +
      view.selfPasses.length +
      view.serverNames.length +
      view.tls.length +
      view.allows.length +
      view.uris.length +
      view.phps.length +
      view.targets.length +
      view.origins.length +
      view.realIps.length +
      view.always.length +
      view.autoindexes.length +
      view.advice.length ? (
        <section class="mt-6 mb-4 rounded-lg bg-muted px-6 py-4 narrow:px-4">
          <h3 class="mb-2 font-semibold">{t.adviceH}</h3>
          <ul class="list-disc pl-[1.2em] wrap-anywhere">
            {view.silentSemicolons.map((s) => (
              <li>
                {where(s)}
                {silentExplained(s)}
              </li>
            ))}
            {view.silentCharacters.map((s) => (
              <li>
                {where(s)}
                {silentCharactersExplained(s)}
              </li>
            ))}
            {view.aliases.map((a) => (
              <li>
                {where(a)}
                {aliasExplained(a)}
              </li>
            ))}
            {view.resolvers.map((r) => (
              <li>
                {where(r)}
                {resolverExplained(r)}
              </li>
            ))}
            {view.websockets.map((w) => (
              <li>
                {where(w)}
                {websocketExplained(w)}
              </li>
            ))}
            {view.https.map((h) => (
              <li>
                {where(h)}
                {httpsExplained(h)}
              </li>
            ))}
            {view.tryFiles.map((f) => (
              <li>
                {where(f)}
                {tryFilesExplained(f)}
              </li>
            ))}
            {view.roots.map((r) => (
              <li>
                {where(r)}
                {rootExplained(r)}
              </li>
            ))}
            {view.hidden.map((h) => (
              <li>
                {where(h)}
                {hiddenExplained(h)}
              </li>
            ))}
            {view.selfPasses.map((s) => (
              <li>
                {where(s)}
                {selfExplained(s)}
              </li>
            ))}
            {view.serverNames.map((s) => (
              <li>
                {where(s)}
                {serverNameExplained(s)}
              </li>
            ))}
            {view.tls.map((one) => (
              <li>
                {where(one)}
                {tlsExplained(one)}
              </li>
            ))}
            {view.allows.map((one) => (
              <li>
                {where(one)}
                {allowExplained(one)}
              </li>
            ))}
            {view.uris.map((one) => (
              <li>
                {where(one)}
                {uriExplained(one)}
              </li>
            ))}
            {view.phps.map((one) => (
              <li>
                {where(one)}
                {phpExplained(one)}
              </li>
            ))}
            {view.targets.map((one) => (
              <li>
                {where(one)}
                {targetExplained(one)}
              </li>
            ))}
            {view.origins.map((one) => (
              <li>
                {where(one)}
                {originExplained(one)}
              </li>
            ))}
            {view.realIps.map((one) => (
              <li>
                {where(one)}
                {realIpExplained(one)}
              </li>
            ))}
            {view.always.map((one) => (
              <li>
                {where(one)}
                {alwaysExplained(one)}
              </li>
            ))}
            {view.autoindexes.map((one) => (
              <li>
                {where(one)}
                {autoindexExplained()}
              </li>
            ))}
            {view.advice.map((m) => (
              <li>
                {where(m)}
                {'kind' in m ? adviceExplained(m) : m.message}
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
