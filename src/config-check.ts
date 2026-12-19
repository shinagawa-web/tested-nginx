// The config check page (#207): the props its island gets, and how the island reads the text in its box.
import { dropTerminalLines, splitFiles } from './config'

export type ConfigCheckText = {
  /** The help under the box, and the note below it: plain text with names in backticks. */
  ta: string
  local: string
  version: string
  result: string
  checking: string
  /** Templates with {v}, the minor version the answer is for. */
  accepted: string
  refused: string
  /** Plain text with names in backticks. */
  wrapped: string
  warnings: string
  notes: string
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
 * text is one file, nginx.conf. Null for a box with nothing but spaces in it.
 */
export const filesOf = (text: string): { files: Record<string, string>; main: string } | null => {
  if (text.trim() === '') return null
  const files = splitFiles(dropTerminalLines(text))
  if (!files.length) return null
  return { files: Object.fromEntries(files.map((f) => [f.path, f.text])), main: files[0].path }
}
