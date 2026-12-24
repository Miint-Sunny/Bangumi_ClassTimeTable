/**
 * 讨论会讨论哪一季、名单有哪些。
 * 名单不随开播而减少,也不随换季消失:1 月番的讨论会在 1 月里照样能开。
 */
import type { Show } from '../types'
import type { BdBundle } from './bangumiData'
import { buildUpcoming, type EnhanceData, type Upcoming } from './merge'
import { loadHostRoom } from './roomStore'
import { seasonStartOf } from './seasons'
import { currentSeason, DAY_MS, JST, nextSeason, partsInZone } from './time'

export interface SeasonSource {
  bd: BdBundle
  enh: EnhanceData
}

/** 某一季的全部新番,包括已经开播的 */
export function seasonLineup(src: SeasonSource, season: string): Upcoming | null {
  // buildUpcoming 按"此刻"取下一季并去掉已开播的;把此刻拨到收录范围(季度起点前 14 天)之前,就是完整的一季
  return buildUpcoming(src.bd, src.enh, seasonStartOf(season) - 14 * DAY_MS - 1)
}

const EARLY_DAYS = 30 // 开季头一个月仍在讨论这一季,即使下一季已经收录了几部

/** 该讨论哪一季:有开着的房间就是那一季;开季头一个月是当季;之后优先下一季 */
export function pickDiscussion(src: SeasonSource, now: number): Upcoming | null {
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

/** 距名单里最早一部开播还有几天(按日本日期);已经有开播的就不再倒计时 */
export function daysToFirst(shows: Show[], now: number): number | null {
  const first = shows.reduce<string | null>((m, s) => (s.firstAirDate && (!m || s.firstAirDate < m) ? s.firstAirDate : m), null)
  if (!first) return null
  const p = partsInZone(now, JST)
  const days = Math.round((Date.parse(`${first}T00:00:00Z`) - Date.UTC(p.y, p.mo - 1, p.d)) / DAY_MS)
  return days > 0 ? days : null
}
