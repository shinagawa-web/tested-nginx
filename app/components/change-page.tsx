import type { Child } from 'hono/jsx'
import { type Change, type Exchange, type Lang, findChange, kindOf } from '../../src/data'
import { conn, makeText, vis } from '../../src/text'
import { changeUrl } from '../../src/urls'
import { Fmt } from './fmt'
import { KindTag } from './kind-tag'

type Props = { L: Lang; change: Change }
type RequestBlocks = NonNullable<Exchange['blocks']>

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
          <p class="small">{c.test.kind !== 'start' ? t.goalold : kindOf(c) === 'removed' ? t.goalstart : t.goalwarn}</p>
          <pre class="diff">
            {f.diff.split('\n').map((l, i) => (
              <>
                {i > 0 ? '\n' : ''}
                <span class={l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : ''}>{l}</span>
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
    <div class="rl">
      <span class="rt">{vis(l.text)}</span>
      {l.note ? <span class="rn">{l.note[L]}</span> : ''}
    </div>
  )
  const blocks = (bs: RequestBlocks) => (
    <div class="rq">
      {bs.map((b) =>
        b.times > 1 ? (
          <div class="rp">
            <div class="rh">{t.exrep(b.lines.length, b.times)}</div>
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
    cls: string,
    text = conn(s.result) && s.result.type === 'closed' ? t.closed : vis(s.shown),
  ) => (
    <div class={cls}>
      <h4>{heading}</h4>
      <pre>{text}</pre>
      {s.log ? (
        <>
          <h4>{t.exlog}</h4>
          <pre>{s.log.length ? s.log.join('\n') : t.exlognone}</pre>
        </>
      ) : (
        ''
      )}
    </div>
  )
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
            <div class="sides">
              {side(t.oldr(c.panel_note ? rg(c.before.from, c.before.to) : shownRange(c.before)), c.before, 'side')}
              {side(t.newr(c.panel_note ? rg(c.after.from, c.after.to) : shownRange(c.after)), c.after, 'side after')}
            </div>
            {c.panel_note ? (
              <p class="small">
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
          <div class="sides">
            {side(t.oldr(shownRange(c.before)), c.before, 'side', c.before.then ?? '')}
            {side(t.newr(shownRange(c.after)), c.after, 'side after', c.after.then ?? '')}
          </div>,
        )}
      </>
    ) : (
      ''
    )
  return (
    <section class="ex">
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

// t.docs puts the list of links into a sentence. The sentence is built around this marker and cut there,
// so that the links can be elements.
const DOCS_MARK = '\u0000'

export const ChangePage = ({ L, change: c }: Props) => {
  const { t, title, condAll, outcome, rg, messages } = makeText(L)
  const msgs = messages(c)
  const start = c.test.kind === 'start'
  const warns = msgs.some((m) => m.side === 'after')
  const [docsBefore, docsAfter] = t.docs(DOCS_MARK).split(DOCS_MARK)
  return (
    <>
      <h1>
        <Fmt text={title(c)} />
      </h1>
      {kindOf(c) === 'added' && !warns ? (
        ''
      ) : (
        <dl class="facts">
          <dt>{t.condl}</dt>
          <dd>
            <Fmt text={condAll(c)} />
          </dd>
          <dt>{t.whatl}</dt>
          <dd>
            <Fmt text={outcome(c)} />
          </dd>
        </dl>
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
          {docsBefore}
          {c.docs.map((d, i) => (
            <>
              {i > 0 ? t.list : ''}
              <a href={d.url}>
                <code class="nw">{d.name}</code>
              </a>
            </>
          ))}
          {docsAfter}
        </p>
      ) : (
        ''
      )}
      <dl class="facts">
        <dt>{t.kindh}</dt>
        <dd>
          <KindTag L={L} change={c} />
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
      </dl>
      {start ? '' : <ExchangeBlock L={L} change={c} />}
      <FixSection L={L} change={c} />
      {start && !(c.fix && 'diff' in c.fix) ? <ExchangeBlock L={L} change={c} /> : ''}
      {warns ? (
        <>
          <h2>{t.msgsh}</h2>
          <ul class="plain">
            {msgs.map((m) => (
              <li>
                <code>
                  [{m.level}] {m.text}
                </code>{' '}
                <span class="small">{m.side === 'after' ? t.mafter : t.mbefore}</span>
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
          <blockquote>
            <code>{c.changes.version}</code> {c.changes.type}: {c.changes.text}
          </blockquote>
          <p class="small" style="margin-top:6px">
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
