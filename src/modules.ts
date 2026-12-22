import { BROTLI_FILES } from './brotli'
import type { NoteData } from './check-view'

export const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

export type Module = 'lua' | 'njs' | 'perl' | Extract<NoteData, { kind: 'needs-module' }>['module']

export const MODULE_FILES = new Map<string, Module>([
  ['ngx_http_lua_module.so', 'lua'],
  ['ngx_stream_lua_module.so', 'lua'],
  ['ngx_http_js_module.so', 'njs'],
  ['ngx_stream_js_module.so', 'njs'],
  ['ngx_http_perl_module.so', 'perl'],
  ['ngx_http_image_filter_module.so', 'image_filter'],
  ['ngx_http_xslt_filter_module.so', 'xslt'],
  ['ngx_http_geoip_module.so', 'geoip'],
  ['ngx_stream_geoip_module.so', 'geoip'],
  ...[...BROTLI_FILES.values()].map((file): [string, Module] => [file, 'brotli']),
  ['ngx_http_subs_filter_module.so', 'subs_filter'],
  ['ngx_http_geoip2_module.so', 'geoip2'],
  ['ngx_stream_geoip2_module.so', 'geoip2'],
])

const NO_NEW_DIRECTIVES = new Set(['ngx_stream_module.so', 'ngx_mail_module.so', 'ndk_http_module.so'])

export const loadsUnknownModule = (files: string[]): boolean =>
  files.some((file) => !MODULE_FILES.has(file) && !NO_NEW_DIRECTIVES.has(file))
