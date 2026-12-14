import type { Lang } from '../data'
import { en, type Strings } from './en'
import { ja } from './ja'

export type { Strings }

export const strings: Record<Lang, Strings> = { en, ja }
