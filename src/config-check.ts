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
  wrongOutside: string
  wrongInside: string
  wrongInsideOf: string
  allowedIn: string
  allowedOutside: string
  allowedBoth: string
  placeIn: string
  moveInto: string
  moveIntoOne: string
  moveOutside: string
  moveToOne: string
  moveWeb: string
  onceInBlock: string
  once: string
  alsoOnLine: string
  alsoOnLineOf: string
  removeOne: string
  removeOneOf: string
  mergeBlocks: string
  mergeBlocksOf: string
  braceMissing: string
  notClosed: string
  blockOnLine: string
  addBrace: string
  checkBlocks: string
  unclosed: string
  closeBefore: string
  closeBeforeMany: string
  tooManyNone: string
  tooMany: string
  tooManyMax: string
  tooFewNone: string
  tooFew: string
  tooFewNoneMin: string
  tooFewMin: string
  removeValues: string
  keepValues: string
  keepValuesMax: string
  quoteValue: string
  addValues: string
  listenHttp2: string
  http2Remove: string
  http2Move: string
  http2RemoveAll: string
  http2MoveAll: string
  http2MoveEach: string
  http2MoveSome: string
  lineIn: string
  lineInOf: string
  http2Others: string
  http2OthersMore: string
  http2Lost: string
  listSep: string
  listOr: string
  listAnd: string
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
