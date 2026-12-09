# Change page titles

Every change page in `data/changes/<slug>.json` gets a hand-written title in English and Japanese:

```json
"title": {
  "en": "Requests with a header line that has no colon are now rejected with 400",
  "ja": "コロンのないヘッダー行があるリクエストを、400 で断るようになった"
}
```

The title is the h1 of the change page and the text of the change in the change list (`/versions/changes/`) and in the upgrade tables. Under the h1 the page still shows the generated sentence as two lines, Condition (the configuration, request and backend that trigger it) and What changes (before → after). A page without a title falls back to the generated sentence.

## Before writing

Read the page's `summary`, the test in `tests/<slug>.toml` and the results in `data/results/<slug>.json`. Only claim what the data and results show. If the summary and the results disagree, follow the results and report the summary.

## Rules

- ja: one natural sentence a nginx user understands. It says what triggers the change and what now happens, seen from the old version towards the new one. It usually ends with 「〜ようになった」 or 「〜なくなった」.
- en: the same meaning in plain English, usually with "now …" or "no longer …".
- State the trigger precisely: the specific request, backend reply or configuration. Never imply that every configuration using a directive is affected when only a particular request, value or combination is.
- No version numbers in the title. The page shows the versions. The check in `src/data.ts` rejects titles with a version number such as `1.31` or `1.25.3`. Protocol versions are not nginx versions and are allowed: write `HTTP/1.0`, `HTTP/1.1` or `TLSv1.3` when the trigger depends on them.
- Keep it short: aim for 45 Japanese characters or fewer; about 60 is the hard limit. English may be longer but stays one sentence.
- Put directives, variables, headers and other literal text in backticks, as in the rest of the data.
- Do not repeat the generated outcome mechanically (`status 200 → status 400`). Say what it means for the user ("rejected with 400").
- Changes where a directive or variable becomes accepted: 「`least_time` が使えるようになった」 / "`least_time` can now be used". Name the context when it is part of the trigger (`stream`, `upstream`, inside a `location`).

## Two-step pages

When a test changes in more than one version, each change has its own page and lists the others under "Other changes to the same behavior". Each title describes the most recent change of its own page, from its old behavior to its new one, not the whole path. If the new behavior returns to an earlier one, the title may say so (「再び起動しなくなった」 / "again no longer starts").

## Examples

- 「コロンのないヘッダー行があるリクエストを、400 で断るようになった」 / "Requests with a header line that has no colon are now rejected with 400"
- 「`index` の変数が途中で変わると、古い値でなく今の値でファイルを選ぶようになった」 / "When a variable in `index` changes during the request, `index` now picks the file by its current value, not the old one"
- 「`Cookie: a; a=1` のように名前のないクッキーがあっても、`$cookie_a` が値を返すようになった」 / "`$cookie_a` now returns the value even when a cookie without a name comes first, as in `Cookie: a; a=1`"
- 「`server` 直下の `location $変数` が、変数の値で一致を判定するようになった」 / "`location $variable` directly in `server` now matches by the value of the variable"

The pages with the newest `since` already have titles and serve as further models.
