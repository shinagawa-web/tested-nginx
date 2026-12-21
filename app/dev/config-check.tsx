// A page of the dev server only: every sample of test/fixtures/config-check, with the answer the config check page
// (#207) shows for it, so that each state can be seen without pasting the samples one by one. app/server.ts
// mounts it only when import.meta.env.DEV is true, so the static build has no such page.
// The answers are the real engine's, in Node, at each request, shown by the same CheckAnswer as on the page.
import type { Context } from 'hono'
import { Hono } from 'hono'
import { checkView } from '../../src/check-view'
import { filesOf } from '../../src/config-check'
import { dumpOf, folderSamples, pasteFile, pasteSamples } from '../../src/config-samples'
import type { Lang } from '../../src/data'
import { checkByEngine } from '../../src/engine-node'
import { configCheckProps } from '../../src/island-props'
import { url } from '../../src/urls'
import { CheckAnswer } from '../components/check-answer'
import renderer from '../routes/_renderer'

const PATH = 'dev/config-check/'
const words = {
  en: {
    h1: 'Samples of the config check',
    line: 'Dev server only. Each sample of test/fixtures/config-check, as the config check page answers it.',
  },
  ja: {
    h1: '設定チェックの見本',
    line: '開発用サーバーだけのページです。test/fixtures/config-check の見本ごとに、設定チェックのページが出す答えです。',
  },
}

// The text of each sample as it would be pasted: the folders as nginx -T output, then the files of paste/.
const samples = () => [
  ...folderSamples().map((name) => ({ name, text: dumpOf(name) })),
  ...pasteSamples().map((name) => ({ name: `paste/${name}`, text: pasteFile(name) })),
]

// What the page's island shows for the text at the version, as the island gets it: nothing for an empty text,
// the answer, or a check that could not run. The state is shown next to the sample's name.
const Sample = ({ name, text, nginx, L }: { name: string; text: string; nginx: string; L: Lang }) => {
  const { t } = configCheckProps(L)
  const read = filesOf(text)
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
      {body}
    </section>
  )
}

const page = (L: Lang) => (c: Context) => {
  const { versions, nginx: first } = configCheckProps(L)
  const asked = c.req.query('v')
  const nginx = asked && versions.includes(asked) ? asked : first
  const at = (lang: Lang, v: string) => `${url(lang, PATH)}?v=${v}`
  const other: Lang = L === 'ja' ? 'en' : 'ja'
  const link = 'aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:no-underline'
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
      {samples().map((s) => (
        <Sample {...s} nginx={nginx} L={L} />
      ))}
    </>,
    { lang: L, title: `${words[L].h1} | tested-nginx`, other: at(other, nginx), current: 'config-check' },
  )
}

// The paths are whole and without the base path, as the routes of app/routes are: app/server.ts hands this app
// the request as it came.
export default new Hono().use(renderer).get(`/${PATH}`, page('en')).get(`/ja/${PATH}`, page('ja'))
