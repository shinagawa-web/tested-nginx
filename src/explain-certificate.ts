import type { CheckAnswer, Directive, Files } from '@shinagawa-web/twinx-engine'
import { noteOf, samePlace } from './check-view'
import type { At } from './explain'
import { headsAt } from './explain-advice'
import { atOf } from './explain-by-text'
import { isDefault, isUdp, keyOf } from './explain-listen'
import { isPort80, named } from './explain-ssl'

type Written = At & { written: string }

export type CertificateExplanation =
  | { kind: 'no-certificate'; missing: 'both' | 'certificate'; listen: Written; other: At | null; byDefault: boolean; canDropSsl: boolean }
  | { kind: 'no-certificate'; missing: 'key'; certificate: Written }

type Listen = { server: Directive; listen: Directive }

const NO_CERTIFICATE = /^no "ssl_certificate" is defined for the "listen \.\.\. (?:ssl|quic)" directive$/
const NO_KEY = /^no "ssl_certificate_key" is defined for certificate "([\s\S]+)"$/
const NAMES = ['ssl_certificate', 'ssl_certificate_key']

const holderOf = (server: Directive, http: Directive, name: string): Directive => (named(server.block, name).length > 0 ? server : http)
const inEffect = (server: Directive, http: Directive, name: string): Directive[] => named(holderOf(server, http, name).block, name)

const isTls = ({ args }: Directive): boolean => args.includes('ssl') || args.includes('quic')
const addressOf = (listen: Directive): string => `${isUdp(listen) ? 'udp' : 'tcp'} ${keyOf(listen.args[0])}`

const listensOf = (server: Directive): Listen[] => {
  const listens = named(server.block, 'listen')
  return (listens.length > 0 ? listens : [{ ...server, name: 'listen', args: ['80'] }]).map((listen) => ({ server, listen }))
}

const isWrittenWrong = (blocks: Directive[], notes: CheckAnswer['notes']): boolean => {
  const wrong = notes.map(noteOf).flatMap((n) => (n.kind === 'misspelled' && NAMES.includes(n.suggestion) ? [n] : []))
  return blocks.some(({ block }) =>
    (block ?? []).some((d) => d.args.some((arg) => NAMES.includes(arg)) || wrong.some((n) => n.name === d.name && samePlace(n, d.at))),
  )
}

const writtenAt = (files: Files, d: Directive, shown: string): Written | null => {
  const [head] = headsAt(files, d.at, d.name, (args) => JSON.stringify(args) === JSON.stringify(d.args))
  return head ? { ...atOf(d, shown), written: head.read(`${head.written.join(' ')};`) } : null
}

const withoutKey = (files: Files, main: string, path: string, http: Directive, notes: CheckAnswer['notes']) => {
  for (const server of named(http.block, 'server')) {
    const certificates = inEffect(server, http, 'ssl_certificate')
    const last = certificates.at(-1)
    if (last?.args[0] !== path || inEffect(server, http, 'ssl_certificate_key').length >= certificates.length) continue
    const { block } = holderOf(server, http, 'ssl_certificate')
    if (certificates.length - named(block, 'ssl_certificate_key').length !== 1 || isWrittenWrong([http, server], notes)) return null
    const certificate = writtenAt(files, last, main)
    return certificate && { kind: 'no-certificate' as const, missing: 'key' as const, certificate }
  }
  return null
}

export const explainCertificate = (
  files: Files,
  main: string,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  tree: () => Directive[] | null,
): CertificateExplanation | null => {
  const path = error && NO_KEY.exec(error.message)?.[1]
  if (!error || (!path && !NO_CERTIFICATE.test(error.message))) return null
  const http = (tree() ?? []).find((d) => d.name === 'http')
  if (!http) return null
  if (path) return withoutKey(files, main, path, http, notes)

  const servers = named(http.block, 'server')
  const listens = servers.flatMap(listensOf)
  const sharing = (listen: Directive) => listens.filter((l) => addressOf(l.listen) === addressOf(listen))
  const defaultOf = (all: Listen[]) => all.find((l) => l.listen.args.slice(1).some(isDefault)) ?? all[0]
  const failing = listens.find(
    ({ server, listen }) =>
      samePlace(server.at, error) &&
      isTls(listen) &&
      defaultOf(sharing(listen)).server === server &&
      inEffect(server, http, 'ssl_certificate').length === 0 &&
      !inEffect(server, http, 'ssl_reject_handshake').some((d) => d.args[0]?.toLowerCase() === 'on'),
  )
  if (!failing || error.file === null || isWrittenWrong([http, failing.server], notes)) return null
  const { server } = failing
  const all = sharing(failing.listen)
  const other = all.find((l) => l.server !== server && named(l.server.block, 'ssl_certificate').length > 0)
  const listen = writtenAt(files, failing.listen, error.file)
  const own = named(server.block, 'listen').filter(isTls)
  return (
    listen && {
      kind: 'no-certificate',
      missing: inEffect(server, http, 'ssl_certificate_key').length > 0 ? 'certificate' : 'both',
      listen,
      other: other ? atOf(other.server, error.file) : null,
      byDefault: all[0].server !== server,
      canDropSsl: own.every(
        (d) => d.args.includes('ssl') && isPort80(d) && sharing(d).every((l) => l.server === server || !isTls(l.listen)),
      ),
    }
  )
}
