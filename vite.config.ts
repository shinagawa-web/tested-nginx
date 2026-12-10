import ssg from '@hono/vite-ssg'
import honox from 'honox/vite'
import client from 'honox/vite/client'
import { defineConfig } from 'vite'

const base = (process.env.BASE_PATH ?? '/').replace(/\/?$/, '/')

// npm run build runs this twice: --mode client bundles app/client.ts and the islands into dist/static
// with a manifest, then the default mode renders every page into dist and points <Script> at that bundle.
export default defineConfig(({ mode }) => {
  const shared = { base, define: { __BASE_PATH__: JSON.stringify(base) }, optimizeDeps: { exclude: ['@shinagawa-web/twinx-engine'] } }
  if (mode === 'client') return { ...shared, plugins: [client()], oxc: { jsx: { importSource: 'hono/jsx/dom' } } }
  return { ...shared, build: { emptyOutDir: false }, plugins: [honox(), ssg({ entry: './app/server.ts' })] }
})
