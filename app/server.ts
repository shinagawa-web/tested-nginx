import { createApp } from 'honox/server'

const app = createApp({
  trailingSlash: true,
  // The pages of app/dev, such as the samples of the config check, are for the dev server only. The SSG build
  // loads this file with import.meta.env.DEV false, so it has no such route and renders no such page; nor does
  // it load app/dev.
  init: (app) => {
    if (!import.meta.env.DEV) return
    const dev = async (req: Request) => (await import('./dev/config-check')).default.fetch(req)
    app.get('/dev/*', (c) => dev(c.req.raw))
    app.get('/ja/dev/*', (c) => dev(c.req.raw))
  },
})

export default app
