import 'hono'

declare module 'hono' {
  interface ContextRenderer {
    (content: unknown, props: { lang: 'en' | 'ja'; title: string; other: string; current: string }): Response | Promise<Response>
  }
}
