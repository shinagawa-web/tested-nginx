// What the worker of the config check (app/engine-worker.ts) answers to a check (#207): the engine's check, with
// the names of the main file's top-level directives, which src/check-view.ts needs to tell whether a fragment
// was read inside http or server.
import type { CheckAnswer, Files, ParseAnswer } from '@shinagawa-web/twinx-engine'

export type Checked = CheckAnswer & { topLevel: string[] }

type Engine = {
  check: (files: Files, main: string, nginx: string) => CheckAnswer
  parse: (files: Files, main: string, nginx: string) => ParseAnswer
}

// parse puts the directives of an included file where its include was, so a directive at the top level may come
// from another file: only those whose file is the main one are kept. An include of a file that was not given is
// an error of parse, though not of check: such a file is given as an empty one, and parse is asked again.
const NOT_GIVEN = /^file "(.+)" was not given$/

const topLevelOf = (engine: Engine, files: Files, main: string, nginx: string): string[] => {
  let given = files
  for (;;) {
    const parsed = engine.parse(given, main, nginx)
    if ('directives' in parsed) return parsed.directives.filter((d) => d.at.file === main).map((d) => d.name)
    const path = NOT_GIVEN.exec(parsed.error.message)?.[1]
    if (path === undefined || path in given) return []
    given = { ...given, [path]: '' }
  }
}

/**
 * The engine's check of the files, with the names of the main file's top-level directives, in order. The names
 * are [] when parse gives an error (a syntax error, say) or throws. Check runs first, so that a parse that
 * breaks the wasm never takes the check's answer with it.
 */
export const checked = (engine: Engine, files: Files, main: string, nginx: string): Checked => {
  const answer = engine.check(files, main, nginx)
  let topLevel: string[] = []
  try {
    topLevel = topLevelOf(engine, files, main, nginx)
  } catch {
    // The names are only a help to show the answer: without them, the answer is still the answer.
  }
  return { ...answer, topLevel }
}
