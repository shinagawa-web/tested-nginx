// A page of the dev server only: every sample of test/fixtures/config-check, with the answer the config check page
// (#207) shows for it, so that each state can be seen without pasting the samples one by one; then every case of
// the start tests (tests/*.toml), with what real nginx -t said for it at the version (data/results), to see how
// the answer changes between versions. app/server.ts mounts it only when import.meta.env.DEV is true, so the
// static build has no such page.
// The answers are the real engine's, in Node, at each request, shown by the same CheckAnswer as on the page.
import type { Context } from 'hono'
import { Hono } from 'hono'
import { checkView } from '../../src/check-view'
import { filesOf } from '../../src/config-check'
import { dumpOf, folderSamples, pasteFile, pasteSamples } from '../../src/config-samples'
import type { Lang, StartRun } from '../../src/data'
import { startCases } from '../../src/data'
import { checkByEngine } from '../../src/engine-node'
import { configCheckProps } from '../../src/island-props'
import { url } from '../../src/urls'
import { CheckAnswer } from '../components/check-answer'
import renderer from '../routes/_renderer'

const PATH = 'dev/config-check/'
const words = {
  en: {
    h1: 'Samples of the config check',
    line: 'Dev server only. What the config check page answers for each sample made to show its kinds of answer, and for each configuration this site ran on real nginx, next to what nginx -t said.',
    all: 'All',
    samples: 'Samples of each kind of answer (test/fixtures/config-check):',
    allSamples: 'All samples',
    start: 'Configurations run on real nginx, with what nginx -t said (tests/*.toml):',
    allStart: 'All configurations run on nginx',
    ran: (tag: string) => `Real nginx ${tag}, nginx -t:`,
    noRun: (v: string) => `No result of real nginx -t for ${v}.`,
  },
  ja: {
    h1: '設定チェックの見本',
    line: '開発用サーバーだけのページです。答えの種類を一通り見るための見本と、このサイトが本物の nginx で動かした設定について、設定チェックのページが出す答えを出します。nginx で動かした設定には、nginx -t の結果を並べます。',
    all: 'すべて',
    samples: '答えの種類を一通り見るための見本（test/fixtures/config-check）：',
    allSamples: '見本すべて',
    start: '本物の nginx で動かした設定（nginx -t の結果つき、tests/*.toml）：',
    allStart: 'nginx で動かした設定すべて',
    ran: (tag: string) => `実際の nginx ${tag} の nginx -t：`,
    noRun: (v: string) => `${v} の実際の nginx -t の結果はありません。`,
  },
}

type Read = ReturnType<typeof filesOf>
type Item = { name: string; read: () => Read; runs?: Record<string, StartRun> }

// The samples as they would be pasted: the folders as nginx -T output, then the files of paste/.
const samples = (): Item[] => [
  ...folderSamples().map((name) => ({ name, read: () => filesOf(dumpOf(name)) })),
  ...pasteSamples().map((name) => ({ name: `paste/${name}`, read: () => filesOf(pasteFile(name)) })),
]

// The cases of the start tests, as the runner gives them to nginx (runner/run.py, write_case): the config as
// /etc/nginx/nginx.conf, the main file, and each file the test or the case names as /etc/nginx/<name>. The
// certificates the runner makes are not given; the browser cannot read them either.
const ETC = '/etc/nginx/'
const START = 'start'
const starts = (): Item[] => {
  const all = startCases()
  const many = (test: string) => all.filter((c) => c.test === test).length > 1
  return all.map((c) => ({
    name: `${START}/${c.test}${many(c.test) ? `/${c.case}` : ''}`,
    read: () => ({
      files: {
        [`${ETC}nginx.conf`]: c.config,
        ...Object.fromEntries(Object.entries(c.files).map(([f, text]) => [ETC + f, text])),
      },
      main: `${ETC}nginx.conf`,
    }),
    runs: c.runs,
  }))
}

// What real nginx -t said for a start case at the minor, with its output as it was, log timestamps and all; or
// a line that there is no such result.
const Run = ({ run, nginx, L }: { run?: StartRun; nginx: string; L: Lang }) =>
  run ? (
    <div class="nginx-run" data-result={run.result}>
      <p>
        {words[L].ran(run.tag)} <code>{run.result}</code>
        {run.exit === undefined ? '' : ` (exit ${run.exit})`}
      </p>
      <pre>{run.output}</pre>
    </div>
  ) : (
    <p class="nginx-run" data-result="none">
      {words[L].noRun(nginx)}
    </p>
  )

// What the page's island shows for the files at the version, as the island gets them: nothing for an empty text,
// the answer, or a check that could not run. The state is shown next to the sample's name; for a start case,
// what real nginx -t said comes before the answer.
const Sample = ({ name, read: readOf, runs, nginx, L }: Item & { nginx: string; L: Lang }) => {
  const { t } = configCheckProps(L)
  const read = readOf()
  let state: string
  let body = null
  if (!read) state = 'empty'
  else
    try {
      const answer = checkByEngine({ ...read, nginx })
      const view = checkView(answer, answer.topLevel)
      state = view.state
      body = <CheckAnswer view={view} nginx={nginx} t={t} />
    } catch {
      state = 'failed'
      body = <p>{t.failed}</p>
    }
  return (
    <section class="sample" data-sample={name} data-state={state}>
      <h2>
        {name} <span class="text-sm font-normal text-muted-foreground">{state}</span>
      </h2>
      {runs && <Run run={runs[nginx]} nginx={nginx} L={L} />}
      {body}
    </section>
  )
}

// One sample at a time, chosen by ?s= (its name as listed), all the samples of a group with ?s=samples or
// ?s=start, or everything with ?s=all. The first sample when none or an unknown one is asked for.
const ALL = 'all'
const SAMPLES = 'samples'

const page = (L: Lang) => (c: Context) => {
  const { versions, nginx: first } = configCheckProps(L)
  const asked = c.req.query('v')
  const nginx = asked && versions.includes(asked) ? asked : first
  const groups = { [SAMPLES]: samples(), [START]: starts() }
  const all = [...groups[SAMPLES], ...groups[START]]
  const askedSample = c.req.query('s') ?? ''
  const pick = [ALL, SAMPLES, START].includes(askedSample) || all.some((x) => x.name === askedSample) ? askedSample : all[0].name
  const shown = pick === ALL ? all : pick === SAMPLES || pick === START ? groups[pick] : all.filter((x) => x.name === pick)
  const at = (lang: Lang, v: string, s = pick) => `${url(lang, PATH)}?v=${v}&s=${encodeURIComponent(s)}`
  const other: Lang = L === 'ja' ? 'en' : 'ja'
  const link = 'aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:no-underline'
  const to = (s: string, text: string) => (
    <a class={link} href={at(L, nginx, s)} aria-current={s === pick ? 'page' : undefined}>
      {text}
    </a>
  )
  // A row of links for each group, labelled, with a link to all of its samples; a start case's link leaves out
  // the start/ its row's label says.
  const row = (group: typeof SAMPLES | typeof START, label: string, allOf: string) => (
    <p class="flex flex-wrap gap-x-3 text-sm text-muted-foreground" data-picker={group}>
      <span class="font-semibold text-foreground">{label}</span>
      {groups[group].map((x) => to(x.name, group === START ? x.name.slice(START.length + 1) : x.name))}
      {to(group, allOf)}
    </p>
  )
  return c.render(
    <>
      <h1>{words[L].h1}</h1>
      <p>{words[L].line}</p>
      <p class="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
        {versions.map((v) => (
          <a class={link} href={at(L, v)} aria-current={v === nginx ? 'page' : undefined}>
            {v}
          </a>
        ))}
      </p>
      <p class="flex gap-x-3 text-sm text-muted-foreground">
        {(['en', 'ja'] as const).map((lang) => (
          <a class={link} href={at(lang, nginx)} aria-current={lang === L ? 'page' : undefined}>
            {lang === 'ja' ? '日本語' : 'English'}
          </a>
        ))}
      </p>
      {row(SAMPLES, words[L].samples, words[L].allSamples)}
      {row(START, words[L].start, words[L].allStart)}
      <p class="text-sm text-muted-foreground">{to(ALL, words[L].all)}</p>
      {shown.map((s) => (
        <Sample {...s} nginx={nginx} L={L} />
      ))}
    </>,
    { lang: L, title: `${words[L].h1} | tested-nginx`, other: at(other, nginx), current: 'config-check' },
  )
}

// The paths are whole and without the base path, as the routes of app/routes are: app/server.ts hands this app
// the request as it came.
export default new Hono().use(renderer).get(`/${PATH}`, page('en')).get(`/ja/${PATH}`, page('ja'))
