// Builds the site from a base git ref and from the working tree, and compares the HTML of every page.
// Used to show that a refactoring leaves the pages as they were (#238).
//
//   npm run compare-pages               compares with origin/main
//   npm run compare-pages -- <ref>      compares with another commit, branch or tag
//   npm run compare-pages -- --ignore-space-between-tags [<ref>]
//                                       ignores text made only of whitespace between two tags, outside
//                                       <pre> and <textarea> (see html-space.ts). For a change that moves
//                                       markup from template strings to JSX, which leaves out the newlines
//                                       and indentation between blocks. The flag and the ref go in any order.
//
// Exits with 1 when a page differs, is missing or is new. The base is built in a temporary git worktree
// with its own npm ci, so a change of dependencies is built as it was at the base.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { removeSpaceBetweenTags } from './html-space.ts'

const IGNORE_SPACE = '--ignore-space-between-tags'
const args = process.argv.slice(2)
const ignoreSpace = args.includes(IGNORE_SPACE)
const refs = args.filter((a) => a !== IGNORE_SPACE)
const unknown = refs.find((a) => a.startsWith('-'))
if (unknown || refs.length > 1) {
  console.error(`Usage: npm run compare-pages -- [${IGNORE_SPACE}] [<ref>]`)
  process.exit(2)
}
const ref = refs[0] ?? 'origin/main'
const env = { ...process.env, BASE_PATH: '/tested-nginx/' }
const sh = (cmd: string, args: string[], cwd: string) => execFileSync(cmd, args, { cwd, env, stdio: ['ignore', 'ignore', 'inherit'] })

// The bundles' file names carry a content hash, which changes whenever the client code does.
const withoutHash = (html: string) => html.replace(/(\/static\/[\w-]+?)-[\w-]{8}(\.(?:js|css|wasm))/g, '$1$2')
const normalize = (html: string) => (ignoreSpace ? removeSpaceBetweenTags(withoutHash(html)) : withoutHash(html))

const pages = (dist: string) =>
  new Map(
    readdirSync(dist, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.html'))
      .map((f) => [f, normalize(readFileSync(join(dist, f), 'utf8'))]),
  )

const firstDifference = (a: string, b: string) => {
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  const around = (s: string) => JSON.stringify(s.slice(Math.max(0, i - 80), i + 80))
  return `  at character ${i}\n  - ${around(a)}\n  + ${around(b)}`
}

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
const commit = execFileSync('git', ['rev-parse', '--short', `${ref}^{commit}`], { cwd: root, encoding: 'utf8' }).trim()
const tree = mkdtempSync(join(tmpdir(), 'compare-pages-'))
let worktree = false
try {
  console.error(`Building ${ref} (${commit}) in ${tree}`)
  sh('git', ['worktree', 'add', '--detach', tree, commit], root)
  worktree = true
  sh('npm', ['ci', '--no-audit', '--no-fund'], tree)
  sh('npm', ['run', 'build'], tree)
  console.error('Building the working tree')
  sh('npm', ['run', 'build'], root)

  const before = pages(join(tree, 'dist'))
  const after = pages(join(root, 'dist'))
  const missing = [...before.keys()].filter((f) => !after.has(f)).sort()
  const added = [...after.keys()].filter((f) => !before.has(f)).sort()
  const changed = [...before.keys()].filter((f) => after.has(f) && after.get(f) !== before.get(f)).sort()

  for (const f of missing) console.log(`missing: ${f}`)
  for (const f of added) console.log(`new: ${f}`)
  for (const f of changed) console.log(`differs: ${f}\n${firstDifference(before.get(f)!, after.get(f)!)}`)
  const same = before.size - missing.length - changed.length
  console.log(
    `${same} of ${before.size} pages of ${ref} (${commit}) are the same${ignoreSpace ? ' (whitespace between tags ignored)' : ''}; ${changed.length} differ, ${missing.length} missing, ${added.length} new.`,
  )
  process.exitCode = missing.length || added.length || changed.length ? 1 : 0
} finally {
  if (worktree) sh('git', ['worktree', 'remove', '--force', tree], root)
  rmSync(tree, { recursive: true, force: true })
}
