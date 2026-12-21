// The sample configurations of test/fixtures/config-check (see its README.md), read as the config check page
// (#207) would get them: the numbered folders as nginx -T prints them, the files of paste/ as they are. For Node
// only: the tests of the config check and the samples page of the dev server (app/dev/config-check.tsx).
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

// import.meta.url is not a file URL in jsdom.
export const samplesDir = join(import.meta.dirname, '../test/fixtures/config-check')

/** The numbered folders, in order. */
export const folderSamples = () =>
  readdirSync(samplesDir)
    .filter((x) => /^\d/.test(x))
    .sort()

/** The files of paste/, in order. */
export const pasteSamples = () => readdirSync(join(samplesDir, 'paste')).sort()

/**
 * A folder sample as nginx -T prints it: each file of /etc/nginx after its "# configuration file" line,
 * nginx.conf first.
 */
export const dumpOf = (sample: string) => {
  const base = join(samplesDir, sample, 'nginx')
  const files = readdirSync(base, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => relative(base, join(d.parentPath, d.name)))
    .sort((a, b) => (a === 'nginx.conf' ? -1 : b === 'nginx.conf' ? 1 : a < b ? -1 : 1))
  return files.map((f) => `# configuration file /etc/nginx/${f}:\n${readFileSync(join(base, f), 'utf8')}`).join('\n')
}

/** A file of paste/, as it is. */
export const pasteFile = (name: string) => readFileSync(join(samplesDir, 'paste', name), 'utf8')
