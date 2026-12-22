import ssg from '@hono/vite-ssg'
import tailwindcss from '@tailwindcss/vite'
import honox from 'honox/vite'
import client from 'honox/vite/client'
import { defineConfig } from 'vite'

const base = (process.env.BASE_PATH ?? '/').replace(/\/?$/, '/')

export default defineConfig(({ mode }) => {
  const shared = { base, define: { __BASE_PATH__: JSON.stringify(base) }, optimizeDeps: { exclude: ['@shinagawa-web/twinx-engine'] } }
  if (mode === 'client')
    return {
      ...shared,
      plugins: [client({ input: ['/app/client.ts', '/app/style.css'] }), tailwindcss()],
      oxc: { jsx: { importSource: 'hono/jsx/dom' } },
    }
  return { ...shared, build: { emptyOutDir: false }, plugins: [honox(), tailwindcss(), ssg({ entry: './app/server.ts' })] }
})
