import { createApp } from 'honox/server'

const app = createApp({
  trailingSlash: true,
  init: (app) => {
    if (!import.meta.env.DEV) return
    const dev = async (req: Request) => (await import('./dev/config-check')).default.fetch(req)
    app.get('/dev/*', (c) => dev(c.req.raw))
    app.get('/ja/dev/*', (c) => dev(c.req.raw))
  },
})

export default app
