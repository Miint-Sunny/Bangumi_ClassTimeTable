/**
 * 讨论会讨论哪一季、名单有哪些。
 * 名单不随开播而减少,也不随换季消失:1 月番的讨论会在 1 月里照样能开。
 */
import type { Settings, Show } from '../types'
import { daysToPremiere } from './airings'
import type { BdBundle } from './bangumiData'
import { t, wdFull } from './i18n'
import { airDateJst, buildUpcoming, type EnhanceData } from './merge'
import { loadHostRoom } from './roomStore'
import { seasonStartOf } from './seasons'
import { currentSeason, DAY_MS, isoWeekday, md, nextSeason } from './time'

export interface SeasonSource {
  bd: BdBundle
  enh: EnhanceData
}

export interface DiscussShow extends Show {
  /** 先行放出的日期。部分番剧提前几天至几周放出第一话,按它排序会打乱讨论顺序,所以 firstAirDate 用正式放送的日期 */
  early?: string
}
export interface Lineup {
  season: string // yyyymm
  shows: DiscussShow[]
}

function byOfficialDate(s: Show): DiscussShow {
  const official = s.begin && airDateJst(s.begin)
  return official && s.firstAirDate && s.firstAirDate < official ? { ...s, firstAirDate: official, early: s.firstAirDate } : s
}

/** 某一季的全部新番,包括已经开播的 */
export function seasonLineup(src: SeasonSource, season: string): Lineup | null {
  // buildUpcoming 按"此刻"取下一季并去掉已开播的;把此刻拨到收录范围(季度起点前 14 天)之前,就是完整的一季
  const up = buildUpcoming(src.bd, src.enh, seasonStartOf(season) - 14 * DAY_MS - 1)
  return up && { season, shows: up.shows.map(byOfficialDate) }
}

const EARLY_DAYS = 30 // 开季头一个月仍在讨论这一季,即使下一季已经收录了几部

/** 该讨论哪一季:有开着的房间就是那一季;开季头一个月是当季;之后优先下一季 */
export function pickDiscussion(src: SeasonSource, now: number): Lineup | null {
  const cur = currentSeason(now).yyyymm
  const next = nextSeason(now)
  const early = now < seasonStartOf(cur) + EARLY_DAYS * DAY_MS
  const order = early ? [cur, next] : [next, cur]
  order.sort((a, b) => Number(!!loadHostRoom(b)) - Number(!!loadHostRoom(a)))
  for (const s of order) {
    const up = seasonLineup(src, s)
    if (up) return up
  }
  return null
}

/** 距名单里下一部开播的天数。与名单显示的日期一致,不计先行放出 */
export const daysToNext = (shows: Show[], settings: Settings, now: number): number | null =>
  daysToPremiere(shows.map((s) => ({ ...s, airFix: undefined })), settings, now)

/** 首播日一行:"10/3 周六",深夜档标"深夜";没有日期写"日期待定" */
export const premiereText = (s: Pick<Show, 'firstAirDate' | 'airHint'>): string =>
  s.firstAirDate ? `${md(s.firstAirDate)} ${wdFull(isoWeekday(s.firstAirDate))}${s.airHint?.includes('深夜') ? ` ${t('深夜')}` : ''}` : t('日期待定')
