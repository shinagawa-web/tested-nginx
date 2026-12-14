import type { Lang } from './data'

const BASE = __BASE_PATH__

export const url = (L: Lang, path: string) => `${BASE}${L === 'ja' ? 'ja/' : ''}${path}`
export const versionsUrl = (L: Lang, path: string) => url(L, `versions/${path}`)
export const changeUrl = (L: Lang, id: string) => versionsUrl(L, `${id}/`)
export const upgradeUrl = (L: Lang, a: string, b: string) => versionsUrl(L, `${a}-to-${b}/`)
