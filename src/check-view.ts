// What the config check page (#207) shows for an answer of the engine's check(), in the order decided on
// 2026-12-21 (#207, "How the page shows a check"): the verdict's state, why, what nginx says, this site's advice,
// and the folded list of things not checked. No wording here: each note keeps its message, file and line, and
// the variable parts of its template (paths, names) as data, for the page to word.
import type { Message } from '@shinagawa-web/twinx-engine'
import { BROTLI_FILES } from './brotli'
import type { Checked } from './checked'
import type { Explanation } from './explain'
import { fileName, loadsUnknownModule, MODULE_FILES, type Module } from './modules'

/**
 * The five states of the verdict: refused by nginx; refused by an nginx with no modules added (it lacks a directive
 * that a module could add, with no error); not judged here (the error is one the browser cannot judge); accepted, but
 * partly not checked; accepted.
 */
export type State = 'refused' | 'stock' | 'unjudged' | 'partial' | 'accepted'

/** The modes of `no "ssl_certificate" is defined for the "…" directive`. */
export type CertificateFor = 'listen ... ssl' | 'listen ... quic' | 'ssl' | 'starttls'

/** A note of the engine matched to its template, with the template's variable parts. */
export type NoteData =
  // Includes not read, and what that leaves unknown.
  | { kind: 'include-not-given'; path: string }
  | { kind: 'include-no-match'; pattern: string }
  | { kind: 'fastcgi-script-filename' }
  // Directives an nginx with no modules added does not have. They make the engine's refused true, without an error,
  // but for those of image_filter, xslt and geoip.
  | { kind: 'not-built'; name: string }
  | { kind: 'removed'; name: string; change: 'removed' | 'renamed'; version: string; replacement: string | null }
  | { kind: 'misspelled'; name: string; suggestion: string }
  | { kind: 'third-party'; name: string }
  | { kind: 'lua'; name: string }
  | { kind: 'njs'; name: string }
  // geoip has no note of the engine: checkView makes one, with no message, for each of its directives.
  | { kind: 'needs-module'; name: string; module: 'image_filter' | 'xslt' | 'geoip' | 'brotli' | 'subs_filter' | 'geoip2' }
  // Features the browser cannot judge.
  | { kind: 'needs-library'; name: string; needs: string }
  | { kind: 'not-implemented'; name: string }
  | { kind: 'tls-list'; directive: string; list: string }
  | { kind: 'ciphers-dhe'; directive: string }
  | { kind: 'command'; command: string; directive: string }
  | { kind: 'charset-map-utf8' }
  // Settings the engine cannot check, and nginx always accepts.
  | { kind: 'ticket-key-early-data' }
  | { kind: 'buffer-size-0' }
  | { kind: 'set-variable'; variable: string }
  // The engine's note is for a variable nginx has. checkView also makes one, with no message, for each variable that
  // only a module this site does not know can define: nginx may not accept that one, so it is in features.
  | { kind: 'variable-not-provided'; variable: string }
  // Features nginx is known to accept, which only the engine's own server does not run.
  | { kind: 'not-run'; name: string }
  | { kind: 'tunnel-pass' }
  | { kind: 'not-used'; name: string }
  | { kind: 'alpn-not-sent' }
  // The follow-up of a directive that defines a variable and is not run: it joins the group of the note before it,
  // or is left out after a directive nginx does not have.
  | { kind: 'variable-unknown'; variable: string; directive: string }
  // nginx refuses modern_browser with a browser and no version, and prints no message.
  | { kind: 'browser-version' }
  // nginx errors kept as notes, because a part was not read.
  | { kind: 'no-certificate'; for: CertificateFor }
  | { kind: 'quic-tls13' }
  | { kind: 'no-key'; certificate: string | null; for: Exclude<CertificateFor, 'listen ... quic'> | null }
  | { kind: 'unknown-log-format'; name: string; combined: boolean }
  | { kind: 'upstream-empty' }
  | { kind: 'upstream-backup-only'; upstream: string }
  | { kind: 'upstream-no-port'; upstream: string }
  | { kind: 'cache-zone'; directive: string; zone: string }
  | { kind: 'upstream-host-not-found'; host: string }
  // Machine and files: the folded list.
  | { kind: 'user'; user: string; group: string }
  | { kind: 'host-not-looked-up'; host: string; directive: string }
  | { kind: 'host-not-resolved'; host: string }
  | { kind: 'file-not-given'; path: string; directive: string }
  | { kind: 'not-loaded'; directive: string; path: string }
  | { kind: 'cpu-affinity' }
  // A note that matches no template above.
  | { kind: 'unknown' }

export type Kind = NoteData['kind']
export type Note = Message & NoteData

/** Why the page cannot judge a configuration (state 3), from the error. */
export type Unjudged =
  // Errors that name twinx.
  | { kind: 'regex'; what: string; regex: string; rest: string }
  | { kind: 'command'; command: string; directive: string }
  | { kind: 'twinx' }
  // Limits of this page, and input errors.
  | { kind: 'too-large'; path: string }
  | { kind: 'too-deep' }
  | { kind: 'too-many-files'; path: string }
  | { kind: 'not-given'; path: string }
  | { kind: 'version'; version: string }
  | { kind: 'files' }

export type CheckView = {
  state: State
  /** Right under the verdict. The state says which part leads; every part is filled in every state. */
  why: {
    /** The engine's error, unchanged (states 1 and 3). */
    error: Message | null
    /** State 1: what is wrong and how to fix it, where src/explain.ts found the cause of the error. */
    explanation: Explanation | null
    /** State 3: why the error cannot be judged here. */
    unjudged: Unjudged | null
    /**
     * Directives an nginx with no modules added does not have (state 2), but for those whose module the
     * configuration loads, or may load (an unknown directive, with a module this site does not know): these are in
     * features. Those of geoip and brotli, which are checked (by the engine, and by src/brotli.ts), are then nowhere
     * for geoip and in dropped for brotli. A misspelled or removed one makes the state refused, as no module adds it.
     */
    stock: Note[]
    /** The notes that matter for the verdict (state 4). */
    unread: Note[]
    /**
     * Settings that are nowhere in the text and that nginx stops without, and the version a modern_browser lacks: they
     * make the state refused.
     */
    missing: Note[]
    possible: Note[]
    features: Note[]
  }
  /** What nginx itself says, unchanged. */
  nginx: { warnings: Message[]; conflicts: Message[]; ignored: Message[] }
  /** Advice from this site, unchanged. */
  advice: Message[]
  /** Other things not checked, folded. */
  folded: { users: Note[]; hosts: Note[]; files: Note[]; cpu: Note[] }
  /**
   * Notes left out: `… "…" not loaded` for a file that is in folded.files as not given, a feature or setting nginx
   * is known to accept, a brotli directive whose module is loaded (src/brotli.ts has checked it), the follow-up of a
   * directive of a module or of one nginx does not have, and, for nginx -T output, an include that matches no file.
   */
  dropped: Note[]
  /** Notes that match no known template: shown as they are, so nothing is lost. */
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

// The note templates of check() at twinx engine v0.15.0. Order matters only where one regex would also match
// another's notes ("did you mean" before the other "unknown directive …; …", and the directives of the image_filter
// and xslt modules before the other "it needs …").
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
  // ssl_ciphers, also of a module that connects to a server (proxy_ssl_ciphers), and ssl_ecdh_curve.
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

// The directives of njs, from nginx.org's pages of ngx_http_js_module and ngx_stream_js_module. The engine does not
// know them: it says "perhaps from a third-party module", or suggests another name (ssl_engine for js_engine).
const NJS = new Set(
  `js_access js_body_filter js_content js_context_reuse js_engine js_fetch_buffer_size js_fetch_ciphers
  js_fetch_conf_command js_fetch_keepalive js_fetch_keepalive_requests js_fetch_keepalive_time
  js_fetch_keepalive_timeout js_fetch_max_response_buffer_size js_fetch_protocols js_fetch_proxy js_fetch_timeout
  js_fetch_trusted_certificate js_fetch_verify js_fetch_verify_depth js_filter js_header_filter js_import js_include
  js_load_http_native_module js_load_stream_native_module js_path js_periodic js_preload_object js_preread js_set
  js_shared_dict_zone js_var`.split(/\s+/),
)

type Named = 'brotli' | 'subs_filter' | 'geoip2'

// The directives of other modules the engine does not know. As with njs, it may suggest another name (sub_filter for
// subs_filter, geoip_proxy for geoip2_proxy).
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

/** Whether it is a directive of a module that this site knows and the engine does not. */
export const isOfModule = (directive: string): boolean =>
  NJS.has(directive) || NAMED.has(directive) || /^lua_\w+$|_by_lua(?:_\w+)?$/.test(directive)

/** The note matched to its template; kind 'unknown' when none matches. */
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

// The errors that the browser cannot judge (state 3).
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
  // Any other error that says twinx does not support or implement something.
  { re: / is not (?:supported|implemented) by twinx\b|: twinx does not provide it$/, data: () => ({ kind: 'twinx' }) },
]

/** Why the browser cannot judge this error, or null for an error of nginx (state 1). */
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
  // nginx accepts these, so there is nothing for the reader to do (decided 2026-12-22). The first four were compared
  // with nginx -t of 1.18.0, 1.24.0, 1.30.9 and 1.31.11. checkView puts the variables of answer.variables in features.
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

/** Whether a directive the engine says is not built is one of the perl module; kqueue_events is not. */
export const isPerl = (directive: string): boolean => /^perl(_modules|_require|_set)?$/.test(directive)

// The modules whose directives the engine knows: it does not refuse for them.
const KNOWN_TO_ENGINE = new Set<Module>(['image_filter', 'xslt', 'geoip'])

/** The module that has the directive of the note, or null when this site does not know one. */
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

/**
 * What the page shows for an answer of check(), asked through src/checked.ts, so never a wrapped one.
 * dump is true when the text was nginx -T output (see filesOf in src/config-check.ts).
 */
export const checkView = (answer: Checked, dump = false): CheckView => {
  const notes = answer.notes.map(noteOf)
  const loadedFiles = answer.loaded.map(fileName)
  const loaded = new Set(loadedFiles.map((file) => MODULE_FILES.get(file)))
  const loadsUnknown = loadsUnknownModule(loadedFiles)
  // A directive whose module is loaded: nginx has it, but the engine cannot check how it is written. One this site does
  // not know may be of any loaded module this site does not know either. The brotli module comes as two files, each
  // with its own directives.
  const isLoaded = (n: Note) => {
    if (n.kind === 'third-party') return loadsUnknown
    const module = moduleOf(n)
    if (n.kind === 'needs-module' && module === 'brotli') return loadedFiles.includes(BROTLI_FILES.get(n.name) ?? '')
    return module !== null && loaded.has(module)
  }
  const places: Place[] = []
  notes.forEach((n, i) => {
    if (n.kind === 'variable-unknown') {
      // After a directive nginx does not have, or one of a loaded module, the reader has nothing more to do about
      // its variable.
      const before = i > 0 ? places[i - 1] : 'other'
      places.push(before === 'stock' || (i > 0 && isLoaded(notes[i - 1])) ? 'dropped' : before)
      return
    }
    if (isLoaded(n)) {
      places.push(moduleOf(n) === 'brotli' ? 'dropped' : 'features')
      return
    }
    // nginx -T prints every file there is, so an include that matches none of them matches none on the machine
    // either, and nginx accepts that: nothing to show (decided 2026-12-21).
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
  // Refused with any module: a misspelled or removed directive, which no module adds, and a setting missing from the
  // text. The verdict is for the text as given, though that setting may be in a file that was not given (decided
  // 2026-12-22).
  const refused = why.missing.length > 0 || why.stock.some((n) => n.kind === 'misspelled' || n.kind === 'removed')
  // The engine's refused is false for a directive of the image_filter, xslt or geoip module, so its place counts too.
  // It is true for one of any other module even when the module is loaded; for any other reason, it still counts.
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
    nginx: { warnings: answer.warnings, conflicts: answer.conflicts, ignored: answer.ignored },
    advice: answer.advice,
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
