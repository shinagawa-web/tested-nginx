import ssg from '@hono/vite-ssg'
import tailwindcss from '@tailwindcss/vite'
import honox from 'honox/vite'
import client from 'honox/vite/client'
import { defineConfig } from 'vite'

const base = (process.env.BASE_PATH ?? '/').replace(/\/?$/, '/')

// npm run build runs this twice: --mode client bundles app/client.ts, the islands and app/style.css into
// dist/static with a manifest, then the default mode renders every page into dist and points the
// <script> and the stylesheet <link> at those files.
export default defineConfig(({ mode }) => {
  const shared = { base, define: { __BASE_PATH__: JSON.stringify(base) }, optimizeDeps: { exclude: ['@shinagawa-web/twinx-engine'] } }
  if (mode === 'client')
    return {
      ...shared,
      plugins: [client({ input: ['/app/client.ts', '/app/style.css'] }), tailwindcss()],
      oxc: { jsx: { importSource: 'hono/jsx/dom' } },
    }
  // tailwindcss() here is for the dev server, which serves app/style.css itself; the SSG build only links the built file.
  return { ...shared, build: { emptyOutDir: false }, plugins: [honox(), tailwindcss(), ssg({ entry: './app/server.ts' })] }
})
