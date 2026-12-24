import type { Message } from '@shinagawa-web/twinx-engine'
import { BROTLI_FILES } from './brotli'
import type { Checked } from './checked'
import type { Explanation } from './explain'
import type { AdviceExplanation } from './explain-advice'
import type { AliasExplanation } from './explain-alias'
import type { AllowExplanation } from './explain-allow'
import type { AlwaysExplanation } from './explain-always'
import type { AutoindexExplanation } from './explain-autoindex'
import type { HttpsExplanation } from './explain-https'
import type { ResolverExplanation } from './explain-resolver'
import type { SelfExplanation } from './explain-self'
import type { ServerNameExplanation } from './explain-server-name'
import type { SilentSemicolon } from './explain-silent'
import type { SilentCharacters } from './explain-silent-characters'
import type { SslExplanation } from './explain-ssl'
import type { HiddenExplanation } from './explain-hidden'
import type { RootExplanation } from './explain-root'
import type { TlsExplanation } from './explain-tls'
import type { TryFilesExplanation } from './explain-try-files'
import type { UriExplanation } from './explain-uri'
import type { WebsocketExplanation } from './explain-websocket'
import type { MimeExplanation } from './explain-mime'
import type { NameExplanation } from './explain-names'
import type { PhpExplanation } from './explain-php'
import type { OriginExplanation } from './explain-origin'
import type { RealIpExplanation } from './explain-real-ip'
import type { TargetExplanation } from './explain-target'
import type { ConflictExplanation, WarningExplanation } from './explain-warnings'
import { fileName, loadsUnknownModule, MODULE_FILES, type Module } from './modules'

export type State = 'refused' | 'stock' | 'unjudged' | 'partial' | 'accepted'

export type CertificateFor = 'listen ... ssl' | 'listen ... quic' | 'ssl' | 'starttls'

export type NoteData =
  | { kind: 'include-not-given'; path: string }
  | { kind: 'include-no-match'; pattern: string }
  | { kind: 'fastcgi-script-filename' }
  | { kind: 'not-built'; name: string }
  | { kind: 'removed'; name: string; change: 'removed' | 'renamed'; version: string; replacement: string | null }
  | { kind: 'misspelled'; name: string; suggestion: string }
  | { kind: 'third-party'; name: string }
  | { kind: 'lua'; name: string }
  | { kind: 'njs'; name: string }
  | { kind: 'needs-module'; name: string; module: 'image_filter' | 'xslt' | 'geoip' | 'brotli' | 'subs_filter' | 'geoip2' }
  | { kind: 'needs-library'; name: string; needs: string }
  | { kind: 'not-implemented'; name: string }
  | { kind: 'tls-list'; directive: string; list: string }
  | { kind: 'ciphers-dhe'; directive: string }
  | { kind: 'command'; command: string; directive: string }
  | { kind: 'charset-map-utf8' }
  | { kind: 'ticket-key-early-data' }
  | { kind: 'buffer-size-0' }
  | { kind: 'set-variable'; variable: string }
  | { kind: 'variable-not-provided'; variable: string }
  | { kind: 'not-run'; name: string }
  | { kind: 'tunnel-pass' }
  | { kind: 'not-used'; name: string }
  | { kind: 'alpn-not-sent' }
  | { kind: 'variable-unknown'; variable: string; directive: string }
  | { kind: 'browser-version' }
  | { kind: 'no-certificate'; for: CertificateFor }
  | { kind: 'quic-tls13' }
  | { kind: 'no-key'; certificate: string | null; for: Exclude<CertificateFor, 'listen ... quic'> | null }
  | { kind: 'unknown-log-format'; name: string; combined: boolean }
  | { kind: 'upstream-empty' }
  | { kind: 'upstream-backup-only'; upstream: string }
  | { kind: 'upstream-no-port'; upstream: string }
  | { kind: 'cache-zone'; directive: string; zone: string }
  | { kind: 'upstream-host-not-found'; host: string }
  | { kind: 'user'; user: string; group: string }
  | { kind: 'host-not-looked-up'; host: string; directive: string }
  | { kind: 'host-not-resolved'; host: string }
  | { kind: 'file-not-given'; path: string; directive: string }
  | { kind: 'not-loaded'; directive: string; path: string }
  | { kind: 'cpu-affinity' }
  | { kind: 'unknown' }

export type Kind = NoteData['kind']
export type Note = Message & NoteData

export type Unjudged =
  | { kind: 'regex'; what: string; regex: string; rest: string }
  | { kind: 'command'; command: string; directive: string }
  | { kind: 'twinx' }
  | { kind: 'too-large'; path: string }
  | { kind: 'too-deep' }
  | { kind: 'too-many-files'; path: string }
  | { kind: 'not-given'; path: string }
  | { kind: 'version'; version: string }
  | { kind: 'files' }

export type CheckView = {
  state: State
  why: {
    error: Message | null
    explanation: Explanation | null
    unjudged: Unjudged | null
    stock: Note[]
    unread: Note[]
    missing: Note[]
    possible: Note[]
    features: Note[]
  }
  nginx: {
    warnings: Message[]
    explanation: WarningExplanation | SslExplanation | null
    lineExplanations: (NameExplanation | MimeExplanation)[]
    conflicts: Message[]
    conflictExplanations: ConflictExplanation[]
    ignored: Message[]
  }
  silentSemicolons: SilentSemicolon[]
  silentCharacters: SilentCharacters[]
  aliases: AliasExplanation[]
  resolvers: ResolverExplanation[]
  websockets: WebsocketExplanation[]
  https: HttpsExplanation[]
  tryFiles: TryFilesExplanation[]
  roots: RootExplanation[]
  hidden: HiddenExplanation[]
  selfPasses: SelfExplanation[]
  serverNames: ServerNameExplanation[]
  tls: TlsExplanation[]
  allows: AllowExplanation[]
  uris: UriExplanation[]
  phps: PhpExplanation[]
  targets: TargetExplanation[]
  origins: OriginExplanation[]
  realIps: RealIpExplanation[]
  always: AlwaysExplanation[]
  autoindexes: AutoindexExplanation[]
  advice: (Message | AdviceExplanation)[]
  folded: { users: Note[]; hosts: Note[]; files: Note[]; cpu: Note[] }
  dropped: Note[]
  other: Note[]
}

type Template = { re: RegExp; data: (m: RegExpExecArray) => NoteData | null }

const CERT_FOR = String.raw`listen \.\.\. ssl|listen \.\.\. quic|ssl|starttls`

const removal = (what: string): Pick<Extract<NoteData, { kind: 'removed' }>, 'change' | 'version' | 'replacement'> | null => {
  let m = /^(?:SPDY|it) was removed in nginx (\S+), "(.+)" replaces it$/.exec(what)
  if (m) return { change: 'removed', version: m[1], replacement: m[2] }
  m = /^it was removed in nginx (\S+)$/.exec(what)
  if (m) return { change: 'removed', version: m[1], replacement: null }
  m = /^it was renamed to "(.+)" in nginx (\S+)$/.exec(what)
  if (m) return { change: 'renamed', version: m[2], replacement: m[1] }
  return null
}

const TEMPLATES: Template[] = [
  { re: /^include "(.+)" not read: file "(.+)" was not given$/, data: (m) => ({ kind: 'include-not-given', path: m[1] }) },
  { re: /^include "(.+)" not read: no matching file was given$/, data: (m) => ({ kind: 'include-no-match', pattern: m[1] }) },
  {
    re: /^whether "fastcgi_param SCRIPT_FILENAME" applies to "fastcgi_pass" is not known: an include was not read$/,
    data: () => ({ kind: 'fastcgi-script-filename' }),
  },
  { re: /^unknown directive "([^"]+)"$/, data: (m) => ({ kind: 'not-built', name: m[1] }) },
  {
    re: /^unknown directive "(.+)"; did you mean "([^"]+)"\?$/s,
    data: (m) => ({ kind: 'misspelled', name: m[1], suggestion: m[2] }),
  },
  {
    re: /^unknown directive "([^"]+)"; (.+)$/,
    data: (m) => {
      const r = removal(m[2])
      return r && { kind: 'removed', name: m[1], ...r }
    },
  },
  { re: /^unknown directive "(.+)", perhaps from a third-party module$/s, data: (m) => ({ kind: 'third-party', name: m[1] }) },
  { re: /^"([^"]+)" is Lua \(lua-nginx-module\), which twinx does not run$/, data: (m) => ({ kind: 'lua', name: m[1] }) },
  {
    re: /^"(image_filter(?:_[^"]+)?)" directive is not supported by twinx: it needs .+$/,
    data: (m) => ({ kind: 'needs-module', name: m[1], module: 'image_filter' }),
  },
  {
    re: /^"(xslt_[^"]+|xml_(?:external_)?entities)" directive is not supported by twinx: it needs .+$/,
    data: (m) => ({ kind: 'needs-module', name: m[1], module: 'xslt' }),
  },
  {
    re: /^"([^"]+)" directive is not supported by twinx: it needs (.+)$/,
    data: (m) => ({ kind: 'needs-library', name: m[1], needs: m[2] }),
  },
  { re: /^"([^"]+)" directive is not implemented by twinx$/, data: (m) => ({ kind: 'not-implemented', name: m[1] }) },
  { re: /^"([^"]+)" is accepted by nginx; twinx's server does not run it$/, data: (m) => ({ kind: 'not-run', name: m[1] }) },
  {
    re: /^resolver "(.+)" is accepted by nginx; twinx's server does not run it$/s,
    data: (m) => ({ kind: 'not-run', name: `resolver ${m[1]}` }),
  },
  {
    re: /^"tunnel_pass" is accepted by nginx; twinx's server does not open tunnels for CONNECT requests$/,
    data: () => ({ kind: 'tunnel-pass' }),
  },
  { re: /^"([^"]+)" is accepted by nginx; twinx's server does not use it$/, data: (m) => ({ kind: 'not-used', name: m[1] }) },
  { re: /^"proxy_ssl_alpn" is accepted by nginx; twinx's server does not send it$/, data: () => ({ kind: 'alpn-not-sent' }) },
  {
    re: /^"([^"]+)" value "(.*)" is not implemented by twinx$/s,
    data: (m) => ({ kind: 'tls-list', directive: m[1], list: m[2] }),
  },
  {
    re: /^"([^"]+)" allowing only DHE cipher suites is not implemented by twinx$/,
    data: (m) => ({ kind: 'ciphers-dhe', directive: m[1] }),
  },
  {
    re: /^"(.+)" in "([^"]+)" is not implemented by twinx$/s,
    data: (m) => ({ kind: 'command', command: m[1], directive: m[2] }),
  },
  {
    re: /^"ssl_session_ticket_key" with "ssl_early_data on" is not implemented by twinx$/,
    data: () => ({ kind: 'ticket-key-early-data' }),
  },
  { re: /^"ssl_buffer_size" 0 is not implemented by twinx$/, data: () => ({ kind: 'buffer-size-0' }) },
  {
    re: /^"set" of the "\$(.+)" variable is not implemented by twinx$/,
    data: (m) => ({ kind: 'set-variable', variable: m[1] }),
  },
  { re: /^"charset_map" to "utf-8" is not implemented by twinx$/, data: () => ({ kind: 'charset-map-utf8' }) },
  {
    re: /^the value of \$(\S+) is not known: twinx does not provide it$/,
    data: (m) => ({ kind: 'variable-not-provided', variable: m[1] }),
  },
  {
    re: /^the value of \$(\S+) \("([^"]+)"\) is not known$/,
    data: (m) => ({ kind: 'variable-unknown', variable: m[1], directive: m[2] }),
  },
  {
    re: /^nginx refuses "modern_browser" with one parameter other than "unlisted" and prints no message$/,
    data: () => ({ kind: 'browser-version' }),
  },
  {
    re: new RegExp(`^no "ssl_certificate" is defined for the "(${CERT_FOR})" directive$`),
    data: (m) => ({ kind: 'no-certificate', for: m[1] as CertificateFor }),
  },
  {
    re: /^"ssl_protocols" must enable TLSv1\.3 for the "listen \.\.\. quic" directive$/,
    data: () => ({ kind: 'quic-tls13' }),
  },
  {
    re: /^no "ssl_certificate_key" is defined for (?:certificate "(.+?)"(?: and the "(ssl|listen \.\.\. ssl|starttls)" directive)?|the "(ssl|listen \.\.\. ssl|starttls)" directive)$/,
    data: (m) => ({
      kind: 'no-key',
      certificate: m[1] ?? null,
      for: (m[2] ?? m[3] ?? null) as Extract<NoteData, { kind: 'no-key' }>['for'],
    }),
  },
  {
    re: /^unknown log format "(.+?)"(, read as "combined")?$/,
    data: (m) => ({ kind: 'unknown-log-format', name: m[1], combined: m[2] !== undefined }),
  },
  { re: /^no servers are inside upstream$/, data: () => ({ kind: 'upstream-empty' }) },
  { re: /^no servers in upstream "(.+)"$/, data: (m) => ({ kind: 'upstream-backup-only', upstream: m[1] }) },
  { re: /^no port in upstream "(.+)"$/, data: (m) => ({ kind: 'upstream-no-port', upstream: m[1] }) },
  { re: /^"([^"]+)" zone "(.+)" is unknown$/, data: (m) => ({ kind: 'cache-zone', directive: m[1], zone: m[2] }) },
  { re: /^host not found in upstream "(.+)"$/, data: (m) => ({ kind: 'upstream-host-not-found', host: m[1] }) },
  {
    re: /^not checked: user "(.+)" and group "(.+)" cannot be looked up here$/,
    data: (m) => ({ kind: 'user', user: m[1], group: m[2] }),
  },
  {
    re: /^not checked: host "(.+)" in "([^"]+)" cannot be looked up here$/,
    data: (m) => ({ kind: 'host-not-looked-up', host: m[1], directive: m[2] }),
  },
  { re: /^host "(.+)" not resolved$/, data: (m) => ({ kind: 'host-not-resolved', host: m[1] }) },
  {
    re: /^not checked: file "(.+)" in "([^"]+)" was not given$/,
    data: (m) => ({ kind: 'file-not-given', path: m[1], directive: m[2] }),
  },
  { re: /^([a-z_]+) "(.+)" not loaded$/, data: (m) => ({ kind: 'not-loaded', directive: m[1], path: m[2] }) },
  {
    re: /^not checked: the number of "worker_cpu_affinity" masks, the number of CPUs is not known here$/,
    data: () => ({ kind: 'cpu-affinity' }),
  },
]

const NJS = new Set(
  `js_access js_body_filter js_content js_context_reuse js_engine js_fetch_buffer_size js_fetch_ciphers
  js_fetch_conf_command js_fetch_keepalive js_fetch_keepalive_requests js_fetch_keepalive_time
  js_fetch_keepalive_timeout js_fetch_max_response_buffer_size js_fetch_protocols js_fetch_proxy js_fetch_timeout
  js_fetch_trusted_certificate js_fetch_verify js_fetch_verify_depth js_filter js_header_filter js_import js_include
  js_load_http_native_module js_load_stream_native_module js_path js_periodic js_preload_object js_preread js_set
  js_shared_dict_zone js_var`.split(/\s+/),
)

type Named = 'brotli' | 'subs_filter' | 'geoip2'

const NAMED = new Map<string, Named>([
  ...[...BROTLI_FILES.keys()].map((name): [string, Named] => [name, 'brotli']),
  ['subs_filter', 'subs_filter'],
  ['subs_filter_bypass', 'subs_filter'],
  ['subs_filter_types', 'subs_filter'],
  ['subs_line_buffer_size', 'subs_filter'],
  ['subs_buffers', 'subs_filter'],
  ['geoip2', 'geoip2'],
  ['geoip2_proxy', 'geoip2'],
  ['geoip2_proxy_recursive', 'geoip2'],
])

export const isOfModule = (directive: string): boolean =>
  NJS.has(directive) || NAMED.has(directive) || /^lua_\w+$|_by_lua(?:_\w+)?$/.test(directive)

export const noteOf = (message: Message): Note => {
  for (const t of TEMPLATES) {
    const m = t.re.exec(message.message)
    const data = m && t.data(m)
    if (!data) continue
    if (data.kind === 'third-party' || data.kind === 'misspelled') {
      const { name } = data
      if (NJS.has(name)) return { ...message, kind: 'njs', name }
      const module = NAMED.get(name)
      if (module) return { ...message, kind: 'needs-module', name, module }
    }
    return { ...message, ...data }
  }
  return { ...message, kind: 'unknown' }
}

const UNJUDGED: { re: RegExp; data: (m: RegExpExecArray) => Unjudged }[] = [
  {
    re: /^pcre2_compile\(\) failed: (.+) is not supported by twinx in "(.*)" at "(.*)"$/,
    data: (m) => ({ kind: 'regex', what: m[1], regex: m[2], rest: m[3] }),
  },
  { re: /^"([^"]+)" in "([^"]+)" is not implemented by twinx$/, data: (m) => ({ kind: 'command', command: m[1], directive: m[2] }) },
  { re: /^the configuration with "(.+)" is too large to be read here$/, data: (m) => ({ kind: 'too-large', path: m[1] }) },
  { re: /^blocks are nested too deeply to be read here$/, data: () => ({ kind: 'too-deep' }) },
  { re: /^open\(\) "(.+)" failed \(24: Too many open files\)$/, data: (m) => ({ kind: 'too-many-files', path: m[1] }) },
  { re: /^file "(.+)" was not given$/, data: (m) => ({ kind: 'not-given', path: m[1] }) },
  { re: /^unknown nginx version "(.*)"$/, data: (m) => ({ kind: 'version', version: m[1] }) },
  { re: /^files must be an object that maps paths to text or bytes$/, data: () => ({ kind: 'files' }) },
  { re: / is not (?:supported|implemented) by twinx\b|: twinx does not provide it$/, data: () => ({ kind: 'twinx' }) },
]

export const unjudgedOf = (error: Message): Unjudged | null => {
  for (const u of UNJUDGED) {
    const m = u.re.exec(error.message)
    if (m) return u.data(m)
  }
  return null
}

type Place = 'stock' | 'unread' | 'missing' | 'possible' | 'features' | 'users' | 'hosts' | 'files' | 'cpu' | 'dropped' | 'other'

const PLACE: Record<Exclude<Kind, 'variable-unknown'>, Place> = {
  'include-not-given': 'unread',
  'include-no-match': 'unread',
  'fastcgi-script-filename': 'unread',
  'not-built': 'stock',
  removed: 'stock',
  misspelled: 'stock',
  'third-party': 'stock',
  lua: 'stock',
  njs: 'stock',
  'needs-module': 'stock',
  'needs-library': 'features',
  'not-implemented': 'features',
  'tls-list': 'features',
  'ciphers-dhe': 'features',
  command: 'features',
  'charset-map-utf8': 'features',
  'ticket-key-early-data': 'dropped',
  'buffer-size-0': 'dropped',
  'set-variable': 'dropped',
  'variable-not-provided': 'dropped',
  'not-run': 'dropped',
  'tunnel-pass': 'dropped',
  'not-used': 'dropped',
  'alpn-not-sent': 'dropped',
  'browser-version': 'missing',
  'no-certificate': 'missing',
  'quic-tls13': 'missing',
  'no-key': 'missing',
  'unknown-log-format': 'missing',
  'upstream-empty': 'missing',
  'upstream-backup-only': 'missing',
  'upstream-no-port': 'missing',
  'cache-zone': 'missing',
  'upstream-host-not-found': 'possible',
  user: 'users',
  'host-not-looked-up': 'hosts',
  'host-not-resolved': 'hosts',
  'file-not-given': 'files',
  'not-loaded': 'files',
  'cpu-affinity': 'cpu',
  unknown: 'other',
}

export const isListenHttp2 = ({ message }: Message): boolean =>
  message === 'the "listen ... http2" directive is deprecated, use the "http2" directive instead'

export const isSslWarning = ({ message }: Message): boolean =>
  message === 'the "ssl" directive is deprecated, use the "listen ... ssl" directive instead'

export const suspiciousOf = ({ message }: Message): string | null =>
  /^server name "([\s\S]*)" has suspicious symbols$/.exec(message)?.[1] ?? null

export const mimeOf = ({ message }: Message): string | null => /^duplicate MIME type "([\s\S]*)"$/.exec(message)?.[1] ?? null

export const conflictOf = ({ message }: Message): { name: string; address: string } | null => {
  const m = /^conflicting server name "(.*)" on (.+), ignored$/.exec(message)
  return m && { name: m[1], address: m[2] }
}

const DROPPED =
  /^"(add_header|add_trailer|proxy_set_header|grpc_set_header|fastcgi_param|scgi_param|uwsgi_param) ([\s\S]*)" of ([\s\S]+):(\d+) is dropped by the "\1"$/

export const droppedOf = ({ message }: Message): { directive: string; name: string; file: string; line: number } | null => {
  const m = DROPPED.exec(message)
  return m && { directive: m[1], name: m[2], file: m[3], line: Number(m[4]) }
}

type At = Pick<Message, 'file' | 'line'>

const SLASH =
  /^"proxy_pass ([\s\S]+)" in location "([\s\S]*)" of ([\s\S]+):(\d+) sends a request for "([\s\S]*)" upstream as "([\s\S]*)", as the location and the URI part disagree about the trailing slash$/

export type Slash = { url: string; location: string; file: string; line: number; request: string; sent: string }

export const slashOf = ({ message }: Message): Slash | null => {
  const m = SLASH.exec(message)
  return m && { url: m[1], location: m[2], file: m[3], line: Number(m[4]), request: m[5], sent: m[6] }
}

const TAKEN =
  /^location "[\s\S]*" of [\s\S]+:\d+ answers "[\s\S]*" instead of location "([\s\S]*)": nginx tries the regexes before a prefix without "\^~"$/

export const takenOf = ({ message }: Message): string | null => TAKEN.exec(message)?.[1] ?? null

export const isScriptAdvice = ({ message }: Message): boolean =>
  /^location "[\s\S]*" of [\s\S]+:\d+ passes to FastCGI without checking that the script exists, /.test(message)

const NOT_RUN = /^"try_files" of ([\s\S]+):(\d+) is not run when the "if" matches$/

export const notRunOf = ({ message }: Message): { file: string; line: number } | null => {
  const m = NOT_RUN.exec(message)
  return m && { file: m[1], line: Number(m[2]) }
}

export const isNoScript = ({ message }: Message): boolean =>
  message.startsWith('no "fastcgi_param SCRIPT_FILENAME" applies to "fastcgi_pass": ')

const UNUSED = /^location "([\s\S]*)" is never used: location "([\s\S]*)" of ([\s\S]+):(\d+) before it matches every URI( it matches)?$/
const EVERY_URI = /^\^?(?:\/?(?:\.\*\$?)?|\.(?:\+\$?)?)$/

const sourceOf = (location: string): string => location.replace(/^~\*? ?/, '')

type Unused = { location: string; by: string; file: string; line: number; fix: 'before' | 'merge' }

export const unusedOf = ({ message }: Message): Unused | null => {
  const m = UNUSED.exec(message)
  if (!m) return null
  const source = sourceOf(m[1])
  const isAlike = m[5] !== undefined || source === sourceOf(m[2]) || EVERY_URI.test(source.replace(/[()]/g, ''))
  return { location: m[1], by: m[2], file: m[3], line: Number(m[4]), fix: isAlike ? 'merge' : 'before' }
}

export const samePlace = (a: At, b: At): boolean => a.file === b.file && a.line === b.line

export const explains = (e: AdviceExplanation, m: Message): boolean => {
  if (!samePlace(e, m)) return false
  if (e.kind === 'dropped') return e.directive === droppedOf(m)?.directive
  if (e.kind === 'regex') return e.location === takenOf(m)
  if (e.kind === 'script') return isNoScript(m)
  if (e.kind === 'if' || e.kind === 'unused') {
    const at = { line: e.at.line, file: e.at.file ?? e.file }
    const [tried, unused] = [notRunOf(m), unusedOf(m)]
    if (e.kind === 'if') return tried !== null && samePlace(at, tried)
    return unused !== null && samePlace(at, unused) && e.by === unused.by && e.fix === unused.fix
  }
  const slash = slashOf(m)
  if (!slash || e.location !== slash.location || e.url !== slash.url) return false
  return e.fix.kind === 'url' || samePlace({ line: e.fix.line, file: e.fix.file ?? e.file }, slash)
}

const adviceOf = ({ advice, adviceExplanations = [] }: Checked): (Message | AdviceExplanation)[] => {
  const shown = advice.map((m) => adviceExplanations.find((e) => explains(e, m)) ?? m)
  return [...new Set(shown)]
}

export const isPerl = (directive: string): boolean => /^perl(_modules|_require|_set)?$/.test(directive)

const KNOWN_TO_ENGINE = new Set<Module>(['image_filter', 'xslt', 'geoip'])

const moduleOf = (n: Note): Module | null => {
  switch (n.kind) {
    case 'lua':
    case 'njs':
      return n.kind
    case 'needs-module':
      return n.module
    case 'not-built':
      return isPerl(n.name) ? 'perl' : null
    default:
      return null
  }
}

export const checkView = (answer: Checked, dump = false): CheckView => {
  const notes = answer.notes.map(noteOf)
  const loadedFiles = answer.loaded.map(fileName)
  const loaded = new Set(loadedFiles.map((file) => MODULE_FILES.get(file)))
  const loadsUnknown = loadsUnknownModule(loadedFiles)
  const isLoaded = (n: Note) => {
    if (n.kind === 'third-party') return loadsUnknown
    const module = moduleOf(n)
    if (n.kind === 'needs-module' && module === 'brotli') return loadedFiles.includes(BROTLI_FILES.get(n.name) ?? '')
    return module !== null && loaded.has(module)
  }
  const places: Place[] = []
  notes.forEach((n, i) => {
    if (n.kind === 'variable-unknown') {
      const before = i > 0 ? places[i - 1] : 'other'
      places.push(before === 'stock' || (i > 0 && isLoaded(notes[i - 1])) ? 'dropped' : before)
      return
    }
    if (isLoaded(n)) {
      places.push(moduleOf(n) === 'brotli' ? 'dropped' : 'features')
      return
    }
    places.push(dump && n.kind === 'include-no-match' ? 'dropped' : PLACE[n.kind])
  })
  const at = (place: Place) => notes.filter((_, i) => places[i] === place)

  const notGiven = new Set(notes.filter((n) => n.kind === 'file-not-given').map((n) => n.path))
  const isDropped = (n: Note) => n.kind === 'not-loaded' && notGiven.has(n.path)

  const geoip = loaded.has('geoip')
    ? []
    : answer.geoip.map((d): Note => ({ kind: 'needs-module', module: 'geoip', name: d.name, message: '', file: d.file, line: d.line }))

  const variables = answer.variables.map((v): Note => ({
    kind: 'variable-not-provided',
    variable: v.name,
    message: '',
    file: v.file,
    line: v.line,
  }))

  const why = {
    stock: [...at('stock'), ...geoip],
    unread: at('unread'),
    missing: at('missing'),
    possible: at('possible'),
    features: [...at('features'), ...variables],
  }
  const other = at('other')

  const unjudged = answer.error && unjudgedOf(answer.error)
  const matters = [why.unread, why.possible, why.features, other].some((l) => l.length > 0)
  const refused = why.missing.length > 0 || why.stock.some((n) => n.kind === 'misspelled' || n.kind === 'removed')
  const refusedForLoaded = notes.some((n) => {
    const module = moduleOf(n)
    return isLoaded(n) && !(module && KNOWN_TO_ENGINE.has(module))
  })
  const stock = why.stock.length > 0 || (answer.refused && !refusedForLoaded)
  const state: State = answer.error
    ? unjudged
      ? 'unjudged'
      : 'refused'
    : refused
      ? 'refused'
      : stock
        ? 'stock'
        : matters
          ? 'partial'
          : 'accepted'

  return {
    state,
    why: {
      error: answer.error,
      explanation: (state === 'refused' && answer.explanation) || null,
      unjudged,
      ...why,
    },
    nginx: {
      warnings: answer.warnings,
      explanation: answer.warningExplanation ?? null,
      lineExplanations: answer.lineExplanations ?? [],
      conflicts: answer.conflicts,
      conflictExplanations: answer.conflictExplanations ?? [],
      ignored: answer.ignored,
    },
    silentSemicolons: answer.silentSemicolons ?? [],
    silentCharacters: answer.silentCharacters ?? [],
    aliases: answer.aliases ?? [],
    resolvers: answer.resolvers ?? [],
    websockets: answer.websockets ?? [],
    https: answer.https ?? [],
    tryFiles: answer.tryFiles ?? [],
    roots: answer.roots ?? [],
    hidden: answer.hidden ?? [],
    selfPasses: answer.selfPasses ?? [],
    serverNames: answer.serverNames ?? [],
    tls: answer.tls ?? [],
    allows: answer.allows ?? [],
    uris: answer.uris ?? [],
    phps: answer.phps ?? [],
    targets: answer.targets ?? [],
    origins: answer.origins ?? [],
    realIps: answer.realIps ?? [],
    always: answer.always ?? [],
    autoindexes: answer.autoindexes ?? [],
    advice: adviceOf(answer),
    folded: {
      users: at('users'),
      hosts: at('hosts'),
      files: at('files').filter((n) => !isDropped(n)),
      cpu: at('cpu'),
    },
    dropped: notes.filter((n, i) => places[i] === 'dropped' || (places[i] === 'files' && isDropped(n))),
    other,
  }
}
