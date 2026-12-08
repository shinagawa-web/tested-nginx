import ssg from '@hono/vite-ssg'
import honox from 'honox/vite'
import { defineConfig } from 'vite'

const base = (process.env.BASE_PATH ?? '/').replace(/\/?$/, '/')

export default defineConfig({
  define: { __BASE_PATH__: JSON.stringify(base) },
  plugins: [honox(), ssg({ entry: './app/server.ts' })],
})
