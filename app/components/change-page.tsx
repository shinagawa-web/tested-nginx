import type { Child } from 'hono/jsx'
import { type Change, type Exchange, type Lang, findChange, kindOf } from '../../src/data'
import { conn, makeText, vis } from '../../src/text'
import { changeUrl } from '../../src/urls'
import { Facts } from './facts'
import { Fmt } from './fmt'
import { KindTag } from './kind-tag'

type Props = { L: Lang; change: Change }
type RequestBlocks = NonNullable<Exchange['blocks']>

// The note beside a request line and the "repeated" heading: small grey sans-serif text that is not copied.
const aside = 'font-sans text-xs text-muted-foreground select-none'
// The old and the new answer side by side, each heading left of its box; stacked on narrow screens.
const sides = 'grid grid-cols-[max-content_minmax(0,1fr)] items-start gap-x-4 gap-y-3 narrow:grid-cols-[minmax(0,1fr)]'

// How to keep the old behavior, or why there is no way to. Not shown for an added change.
const FixSection = ({ L, change: c }: Props) => {
  if (kindOf(c) === 'added') return null
  const { t } = makeText(L)
  const f = c.fix
  return (
    <>
      <h2>{t.fixh}</h2>
      {f && 'diff' in f ? (
        <>
          <p class="text-sm text-muted-foreground">
            {c.test.kind !== 'start' ? t.goalold : kindOf(c) === 'removed' ? t.goalstart : t.goalwarn}
          </p>
          <pre>
            {f.diff.split('\n').map((l, i) => (
              <>
                {i > 0 ? '\n' : ''}
                <span class={l[0] === '+' ? 'font-semibold text-added' : l[0] === '-' ? 'text-removed' : ''}>{l}</span>
              </>
            ))}
          </pre>
        </>
      ) : (
        <p>{f && 'none' in f ? t.fixnone : t.fixtodo}</p>
      )}
    </>
  )
}

// The config, what was sent, and what the old and new versions answered.
const ExchangeBlock = ({ L, change: c }: Props) => {
  const { t, rg, shownRange } = makeText(L)
  const x = c.exchange
  const part = (heading: string, body: Child) => (
    <>
      <h3>{heading}</h3>
      {body}
    </>
  )
  const line = (l: RequestBlocks[number]['lines'][number]) => (
    <div class="flex min-h-[1.6em] flex-wrap items-baseline gap-x-3">
      <span class="wrap-anywhere whitespace-pre-wrap">{vis(l.text)}</span>
      {l.note ? <span class={aside}>{l.note[L]}</span> : ''}
    </div>
  )
  const blocks = (bs: RequestBlocks) => (
    <div class="rounded-md bg-background px-4 py-3 font-mono text-sm leading-[1.6]">
      {bs.map((b) =>
        b.times > 1 ? (
          <div class="my-2 border-l-2 border-border pl-3">
            <div class={`${aside} mb-1`}>{t.exrep(b.lines.length, b.times)}</div>
            {b.lines.map(line)}
          </div>
        ) : (
          b.lines.map(line)
        ),
      )}
    </div>
  )
  const sent =
    x.request != null
      ? part(x.repeat ? t.exreqn(x.repeat) : t.exreq, x.blocks ? blocks(x.blocks) : <pre>{vis(x.request)}</pre>)
      : x.client != null
        ? part(t.excli, <pre>{x.client}</pre>)
        : ''
  const side = (
    heading: string,
    s: Change['before'],
    after: boolean,
    text = conn(s.result) && s.result.type === 'closed' ? t.closed : vis(s.shown),
  ) => {
    // The new version's headings are darker than the old version's.
    const h4 = `pt-3 text-sm font-medium whitespace-nowrap narrow:pt-0 ${after ? 'text-foreground' : 'text-muted-foreground'}`
    return (
      <div class="contents">
        <h4 class={h4}>{heading}</h4>
        <pre>{text}</pre>
        {s.log ? (
          <>
            <h4 class={h4}>{t.exlog}</h4>
            <pre>{s.log.length ? s.log.join('\n') : t.exlognone}</pre>
          </>
        ) : (
          ''
        )}
      </div>
    )
  }
  const backend = x.backend != null ? part(t.exbe, <pre>{vis(x.backend)}</pre>) : ''
  const answered =
    c.test.kind === 'start'
      ? ''
      : part(
          x.observe === 'backend-request' || x.observe === 'backend-close'
            ? t.exberq
            : c.test.kind === 'tls'
              ? t.exres
              : x.repeat
                ? t.exrespn(x.repeat)
                : x.last
                  ? t.exrespn(x.last)
                  : t.exresp,
          <>
            <div class={sides}>
              {side(t.oldr(c.panel_note ? rg(c.before.from, c.before.to) : shownRange(c.before)), c.before, false)}
              {side(t.newr(c.panel_note ? rg(c.after.from, c.after.to) : shownRange(c.after)), c.after, true)}
            </div>
            {c.panel_note ? (
              <p class="text-sm text-muted-foreground">
                <Fmt text={c.panel_note[L]} />
              </p>
            ) : (
              ''
            )}
          </>,
        )
  const then =
    x.then != null ? (
      <>
        {part(t.exthen, <pre>{vis(x.then)}</pre>)}
        {part(
          t.exthenresp,
          <div class={sides}>
            {side(t.oldr(shownRange(c.before)), c.before, false, c.before.then ?? '')}
            {side(t.newr(shownRange(c.after)), c.after, true, c.after.then ?? '')}
          </div>,
        )}
      </>
    ) : (
      ''
    )
  return (
    <section class="mt-10 rounded-lg bg-muted px-6 pt-2 pb-6 narrow:px-4 narrow:pb-4 [&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:text-muted-foreground [&_pre]:bg-background">
      {part(t.excfg, <pre>{x.config}</pre>)}
      {sent}
      {backend}
      {answered}
      {then}
    </section>
  )
}

// Links to the other changes of the same behavior, as rows of the facts list.
const Steps = ({ L, change: c }: Props) => {
  if (!c.steps.length) return null
  const { t, outcome } = makeText(L)
  return (
    <>
      <dt>{t.steps}</dt>
      <dd>
        {c.steps
          .flatMap((id) => findChange(id) ?? [])
          .map((o, i) => (
            <>
              {i > 0 ? <br /> : ''}
              <a href={changeUrl(L, o.id)}>
                <code>{o.release ?? o.since}</code> <Fmt text={outcome(o)} />
              </a>
            </>
          ))}
      </dd>
    </>
  )
}

export const ChangePage = ({ L, change: c }: Props) => {
  const { t, title, condAll, outcome, rg, messages } = makeText(L)
  const msgs = messages(c)
  const start = c.test.kind === 'start'
  const warns = msgs.some((m) => m.side === 'after')
  return (
    <>
      <h1>
        <Fmt text={title(c)} />
      </h1>
      {kindOf(c) === 'added' && !warns ? (
        ''
      ) : (
        <Facts>
          <dt>{t.condl}</dt>
          <dd>
            <Fmt text={condAll(c)} />
          </dd>
          <dt>{t.whatl}</dt>
          <dd>
            <Fmt text={outcome(c)} />
          </dd>
        </Facts>
      )}
      {c.summary ? (
        <p>
          <Fmt text={c.summary[L]} />
        </p>
      ) : (
        ''
      )}
      {c.docs ? (
        <p>
          {t.docs.before}
          {c.docs.map((d, i) => (
            <>
              {i > 0 ? t.list : ''}
              <a href={d.url}>
                <code class="whitespace-nowrap narrow:whitespace-normal">{d.name}</code>
              </a>
            </>
          ))}
          {t.docs.after}
        </p>
      ) : (
        ''
      )}
      <Facts>
        <dt>{t.kindh}</dt>
        <dd>
          <KindTag kind={kindOf(c)} label={t.kinds[kindOf(c)]} />
        </dd>
        <dt>{t.changed}</dt>
        <dd>
          <code>{c.release ?? c.since}</code>
        </dd>
        <dt>{t.oldb}</dt>
        <dd>
          <code>{rg(c.before.from, c.before.to)}</code>
        </dd>
        <dt>{t.newb}</dt>
        <dd>
          <code>{rg(c.after.from, c.after.to)}</code>
        </dd>
        <Steps L={L} change={c} />
      </Facts>
      {start ? '' : <ExchangeBlock L={L} change={c} />}
      <FixSection L={L} change={c} />
      {start && !(c.fix && 'diff' in c.fix) ? <ExchangeBlock L={L} change={c} /> : ''}
      {warns ? (
        <>
          <h2>{t.msgsh}</h2>
          <ul class="mt-2 list-disc pl-[1.1em]">
            {msgs.map((m) => (
              <li class="mb-2">
                <code>
                  [{m.level}] {m.text}
                </code>{' '}
                <span class="text-sm text-muted-foreground">{m.side === 'after' ? t.mafter : t.mbefore}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        ''
      )}
      <h2>{t.log}</h2>
      {c.changes ? (
        <>
          <blockquote class="rounded-md bg-muted px-4 py-3 text-foreground [&_code]:bg-background">
            <code>{c.changes.version}</code> {c.changes.type}: {c.changes.text}
          </blockquote>
          <p class="mt-1.5 text-sm text-muted-foreground">
            <a href="https://nginx.org/en/CHANGES">nginx.org/en/CHANGES</a>
          </p>
        </>
      ) : c.commit ? (
        <p>
          {t.nologc}
          <a href={`https://github.com/nginx/nginx/commit/${c.commit}`}>{c.commitTitle ?? ''}</a> <code>{c.commit}</code>
        </p>
      ) : (
        <p>{t.nolog}</p>
      )}
    </>
  )
}
