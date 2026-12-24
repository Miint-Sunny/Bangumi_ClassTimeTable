import type { AirSlot, Settings, Show } from '../types'
import { seasonLabel, t } from './i18n'

export const JST = 'Asia/Tokyo'
export const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone

export const displayTz = (s: Settings) => (s.tzMode === 'jst' ? JST : LOCAL_TZ)

export const WEEKDAY_CN = ['', '一', '二', '三', '四', '五', '六', '日']
export const DAY_MS = 86400_000

export interface ZParts {
  y: number
  mo: number
  d: number
  hh: number
  mm: number
  wd: number // ISO 1..7
}

const WD: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }
const fmtCache = new Map<string, Intl.DateTimeFormat>()

function zoneFmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      weekday: 'short',
    })
    fmtCache.set(tz, f)
  }
  return f
}

export function partsInZone(t: number, tz: string): ZParts {
  const parts: Record<string, string> = {}
  for (const p of zoneFmt(tz).formatToParts(new Date(t))) parts[p.type] = p.value
  return {
    y: +parts.year,
    mo: +parts.month,
    d: +parts.day,
    hh: +parts.hour,
    mm: +parts.minute,
    wd: WD[parts.weekday],
  }
}

export const pad = (n: number) => String(n).padStart(2, '0')

/**
 * 深夜表记的"参照现在":日期要到凌晨 cutoff 点才翻页。
 * 所有"今天是哪天 / 本周是哪周"的归属判断都应使用它,
 * 否则 0:00~cutoff 之间当前时刻(24+ 表记)会落在"昨天"列里。
 */
export const lateNightRef = (now: number, settings: Settings) => now - settings.lateNightCutoff * 3600_000

/**
 * 近期实播时刻作为格位依据:取 epDates 末三集里"一周内相位"的众数代表。
 * bangumi-data 的 begin 时刻可能是占位值(如光美 01:00 JST,真实 08:30),
 * 有逐集实播记录时应以实播为准;取众数防一次性特番时刻带偏,平手取最新。
 */
function recentEpSlotBase(show: Show, ref?: number): number | undefined {
  const m = show.airFix?.epDates
  if (!m) return undefined
  const ts = Object.keys(m)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b)
    .slice(-3)
    .map((ep) => Date.parse(m[String(ep)]))
    .filter((t) => !Number.isNaN(t))
    // 时效窗:季初的世界首映/先行特映(如盗掘王 6/13 提前 3.5 周)不该在
    // 正式周更开始后仍决定格位;只信参考时刻前 35 天(5 个周周期,容得下
    // 维基漏记)到后 14 天(已公布的未来场次是最新鲜的相位信号)内的实播。
    // 归档季不传 ref:静态数据的末三集相位就是终局相位。
    .filter((t) => ref === undefined || (t >= ref - 35 * DAY_MS && t <= ref + 14 * DAY_MS))
  if (!ts.length) return undefined
  const week = 7 * DAY_MS
  const phase = (t: number) => ((t % week) + week) % week
  let best: number | undefined
  let bestVotes = 0
  for (const t of ts) {
    const votes = ts.filter((u) => phase(u) === phase(t)).length
    if (votes > bestVotes || (votes === bestVotes && (best === undefined || t > best))) {
      best = t
      bestVotes = votes
    }
  }
  return best
}

/** 计算某番在展示时区下的课表格位置(近期实播 > 锚点校正 > broadcast 锚点 > begin)。
 *  ref = 时效参考时刻(通常传 now),过滤掉过期的先行记录;归档季不传。 */
export function slotFor(show: Show, settings: Settings, ref?: number): AirSlot {
  const tz = displayTz(settings)
  const anchorT = show.airFix?.anchorAt ? Date.parse(show.airFix.anchorAt) : NaN
  const slotBase =
    recentEpSlotBase(show, ref) ?? (Number.isNaN(anchorT) ? (show.broadcastAt ?? show.begin) : anchorT)
  if (slotBase && show.periodDays === 7) {
    const p = partsInZone(slotBase, tz)
    let day = p.wd
    let minutes = p.hh * 60 + p.mm
    if (p.hh < settings.lateNightCutoff) {
      minutes += 1440
      day = day === 1 ? 7 : day - 1
    }
    return {
      show,
      day,
      minutes,
      label: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`,
      known: true,
    }
  }
  // 无精确时间:退回 calendar API 的 JST 周几(本地模式下可能偏一天,但无从校正)
  return { show, day: show.airWeekdayJst ?? 0, minutes: -1, label: '未定', known: false }
}

/** 展示时区下今日 0 点的时刻 */
export function startOfDayInstant(now: number, tz: string): number {
  const p = partsInZone(now, tz)
  const d = new Date(now)
  return now - (p.hh * 60 + p.mm) * 60_000 - d.getSeconds() * 1000 - d.getMilliseconds()
}

/** 展示时区下本周起点(周起始日 0 点)的时刻 */
export function startOfWeekInstant(now: number, tz: string, weekStart: 1 | 7): number {
  const p = partsInZone(now, tz)
  const diff = weekStart === 1 ? p.wd - 1 : p.wd % 7
  return startOfDayInstant(now, tz) - diff * DAY_MS
}

/** "3 小时后" / "昨天" 之类的相对时间 */
export function relTime(at: number, now: number): string {
  const diff = at - now
  const abs = Math.abs(diff)
  const later = diff >= 0
  if (abs < 60_000) return later ? t('1 分钟内') : t('刚刚')
  if (abs < 3600_000) return t(later ? '{n} 分钟后' : '{n} 分钟前', { n: Math.round(abs / 60_000) })
  if (abs < DAY_MS) return t(later ? '{n} 小时后' : '{n} 小时前', { n: Math.round(abs / 3600_000) })
  return t(later ? '{n} 天后' : '{n} 天前', { n: Math.round(abs / DAY_MS) })
}

/** 当前季度,如 { yyyymm: '202607', label: '2026年7月' } */
export function currentSeason(now: number) {
  const p = partsInZone(now, JST)
  const startMonth = Math.floor((p.mo - 1) / 3) * 3 + 1
  return { yyyymm: `${p.y}${pad(startMonth)}`, label: seasonLabel(p.y, startMonth) }
}

/** 下一季的 yyyymm */
export function nextSeason(now: number): string {
  const s = currentSeason(now).yyyymm
  const mo = +s.slice(4) + 3
  return mo > 12 ? `${+s.slice(0, 4) + 1}01` : `${s.slice(0, 4)}${pad(mo)}`
}

/** 当季季度起点(JST 当季首月 1 日 0 点)的时刻 */
export function seasonStartInstant(now: number): number {
  const p = partsInZone(now, JST)
  const startMonth = Math.floor((p.mo - 1) / 3) * 3 + 1
  return Date.UTC(p.y, startMonth - 1, 1) - 9 * 3600_000
}

/**
 * 上季续播:开播早于所选季度起点 20 天以上(留出提前首播的容差)。
 * 无精确开播时间的按新番处理。
 */
export function isCarryOver(show: Show, seasonStart: number): boolean {
  if (!show.begin) return false
  return show.begin < seasonStart - 20 * DAY_MS
}

export function dayOrder(weekStart: 1 | 7): number[] {
  return weekStart === 1 ? [1, 2, 3, 4, 5, 6, 7] : [7, 1, 2, 3, 4, 5, 6]
}
