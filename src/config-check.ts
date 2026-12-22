import { dropTerminalLines, splitFiles } from './config'

export type ConfigCheckText = {
  ta: string
  local: string
  version: string
  result: string
  checking: string
  accepted: string
  refused: string
  stock: string
  unjudged: string
  partial: string
  noSemicolon: string
  noSemicolonBefore: string
  fixH: string
  addSemicolon: string
  stockH: string
  misspelled: string
  removed: string
  removedFor: string
  renamed: string
  thirdParty: string
  notBuilt: string
  lua: string
  moduleFor: string
  unreadH: string
  includeNotGiven: string
  includeNoMatch: string
  fastcgiScriptFilename: string
  missingH: string
  possibleH: string
  browserVersion: string
  noCertificate: string
  quicTls13: string
  noKeyFor: string
  noKey: string
  unknownLogFormat: string
  upstreamEmpty: string
  upstreamBackupOnly: string
  upstreamNoPort: string
  cacheZone: string
  upstreamHostNotFound: string
  featuresH: string
  cannotCheck: string
  otherH: string
  cantJudge: string
  cantJudgePart: string
  tooLarge: string
  tooDeep: string
  tooManyFiles: string
  notGiven: string
  unknownVersion: string
  badFiles: string
  nginxH: string
  adviceH: string
  foldedH: string
  usersH: string
  usersNote: string
  user: string
  hostsH: string
  hostsNote: string
  hostIn: string
  filesH: string
  filesNote: string
  fileIn: string
  cpuH: string
  cpuNote: string
  cpuMasks: string
  failed: string
  errFile: string
  errLine: string
}

export type ConfigCheckProps = {
  versions: string[]
  nginx: string
  t: ConfigCheckText
}

export const filesOf = (text: string): { files: Record<string, string>; main: string; dump: boolean } | null => {
  if (text.trim() === '') return null
  const files = splitFiles(dropTerminalLines(text))
  if (!files.length) return null
  return { files: Object.fromEntries(files.map((f) => [f.path, f.text])), main: files[0].path, dump: files.some((f) => f.named) }
}
