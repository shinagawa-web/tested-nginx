import type { Child } from 'hono/jsx'

export const Facts = ({ children }: { children: Child }) => (
  <dl class="mt-6 mb-4 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2 rounded-lg bg-muted px-6 py-4 narrow:grid-cols-[minmax(0,1fr)] narrow:p-4 [&_a_code]:bg-transparent [&_code]:bg-background [&_code]:whitespace-normal [&_code]:wrap-anywhere [&_dt]:text-sm [&_dt]:text-muted-foreground [&_ol]:list-decimal [&_ol]:pl-[1.2em]">
    {children}
  </dl>
)
