import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

export const samplesDir = join(import.meta.dirname, '../test/fixtures/config-check')

export const folderSamples = () =>
  readdirSync(samplesDir)
    .filter((x) => /^\d/.test(x))
    .sort()

export const pasteSamples = () => readdirSync(join(samplesDir, 'paste')).sort()

export const dumpOf = (sample: string) => {
  const base = join(samplesDir, sample, 'nginx')
  const files = readdirSync(base, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => relative(base, join(d.parentPath, d.name)))
    .sort((a, b) => (a === 'nginx.conf' ? -1 : b === 'nginx.conf' ? 1 : a < b ? -1 : 1))
  return files.map((f) => `# configuration file /etc/nginx/${f}:\n${readFileSync(join(base, f), 'utf8')}`).join('\n')
}

export const pasteFile = (name: string) => readFileSync(join(samplesDir, 'paste', name), 'utf8')
