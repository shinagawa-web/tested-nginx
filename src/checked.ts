// What the worker of the config check (app/engine-worker.ts) answers to a check (#207): the engine's check, with
// the main file always judged as a whole nginx.conf (decided 2026-12-22).
import type { CheckAnswer, Files } from '@shinagawa-web/twinx-engine'

type Check = (files: Files, main: string, nginx: string) => CheckAnswer

// Put after the text, not before it: the line numbers stay, and load_module must come before events.
const EVENTS = '\nevents {}\n'
const withEvents = (text: Files[string]): Files[string] =>
  typeof text === 'string' ? text + EVENTS : [...text, ...new TextEncoder().encode(EVENTS)]

/**
 * The engine's check of the files. The engine reads a main file with no http, events, stream or mail block as the
 * inside of http or server, and says so with wrapped. With an events block it reads the file as it is, so such a
 * file is checked again with one. When that finds nothing to refuse, the missing events block is the error, in
 * the engine's words for `http {}` alone. The answer is never wrapped.
 */
export const checked = (check: Check, files: Files, main: string, nginx: string): CheckAnswer => {
  const answer = check(files, main, nginx)
  if (!answer.wrapped) return answer
  const whole = check({ ...files, [main]: withEvents(files[main]) }, main, nginx)
  if (whole.error || whole.refused) return whole
  return { ...whole, error: { message: 'no "events" section in configuration', file: null, line: null }, refused: true }
}
