// The config check page (#207): the props its island gets, and how the island reads the text in its box.
import { dropTerminalLines, splitFiles } from './config'

export type ConfigCheckText = {
  /** The help under the box, and the note below it: plain text with names in backticks. */
  ta: string
  local: string
  version: string
  result: string
  checking: string
  /**
   * The verdict lines of the five states (#207, "How the page shows a check"). Templates with {v}, the minor
   * version the answer is for; unjudged has none.
   */
  accepted: string
  refused: string
  stock: string
  unjudged: string
  partial: string
  /**
   * What explains the error (src/explain.ts), then how to fix it after its label. A missing ";": {n} is a line
   * number, {x} the text of that line; the second template is for when the directive {d} goes on to the word {w} on
   * line {m}. {x}, {w} and {d} are shown as code.
   */
  noSemicolon: string
  noSemicolonBefore: string
  fixH: string
  addSemicolon: string
  /**
   * The headings of the groups under the verdict, and the lines of the directives nginx does not have. In the
   * lines, {d}, {s} and {r} are names, shown as code; {v} is a version and {m} the name of an nginx module, shown as
   * text.
   */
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
  /**
   * The lines of the includes not read: {p} is the include's path or pattern, shown as code. Each says what was
   * not checked and, where the reader can do something, what.
   */
  includeNotGiven: string
  includeNoMatch: string
  fastcgiScriptFilename: string
  missingH: string
  possibleH: string
  /**
   * The lines of the missing settings, each saying what the text lacks, and of the possible error (a host that is
   * not found), saying when nginx stops and what to check. {x} is a directive with its mode (`listen ... ssl`,
   * `ssl on`), {c} a certificate, {f} a `log_format` with its name, {u} an upstream (or `upstream` with its name),
   * {b} an `upstream` block, {d} a directive, {z} a zone, {p} the directive that defines it and {h} a host, all
   * shown as code.
   */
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
  /**
   * The features the page cannot check, saying what to do: {x} is a directive, a value or a variable, shown as code.
   */
  featuresH: string
  cannotCheck: string
  /** The heading of the notes of no known template, the last group under the verdict. */
  otherH: string
  /** A line for a note or an error the browser cannot judge: {x} is the directive or value, shown as code. */
  cantJudge: string
  cantJudgePart: string
  /** Why the page cannot judge an error that is not of nginx: {p} is a path and {x} a version, shown as code. */
  tooLarge: string
  tooDeep: string
  tooManyFiles: string
  notGiven: string
  unknownVersion: string
  badFiles: string
  /** What nginx says, this site's advice, and the folded list; foldedH is a template with {n}, the count. */
  nginxH: string
  adviceH: string
  foldedH: string
  /**
   * Each group of the folded list: its heading, what real nginx -t does about it, and the line of an item, which
   * names only its subject. In the lines, {u}, {g}, {h}, {p} and {d} are a user, a group, a host, a path and a
   * directive, shown as code.
   */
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
  /** Templates with {f} and {n}, put before a message that has a file and a line, or only a line. */
  errFile: string
  errLine: string
}

export type ConfigCheckProps = {
  /** The minors that can be chosen, and the one chosen first. */
  versions: string[]
  nginx: string
  t: ConfigCheckText
}

/**
 * The files of the text in the box, read as the upgrade form reads pasted text: nginx -T output is split by its
 * "# configuration file" lines, with the terminal lines dropped, and the first file is the main one; any other
 * text is one file, nginx.conf. dump says whether the text was nginx -T output: it had a "# configuration file"
 * line. Null for a box with nothing but spaces in it.
 */
export const filesOf = (text: string): { files: Record<string, string>; main: string; dump: boolean } | null => {
  if (text.trim() === '') return null
  const files = splitFiles(dropTerminalLines(text))
  if (!files.length) return null
  return { files: Object.fromEntries(files.map((f) => [f.path, f.text])), main: files[0].path, dump: files.some((f) => f.named) }
}
