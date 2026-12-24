import type { AirSlot, Settings, Show } from '../types'
import { seasonLabel, t } from './i18n'
import { regularTime } from './schedule'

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

/** 目标时区里某日某点的时刻。d、hh 可以越界(次月、前一天),按日历进位;夏令时切换日同样准。 */
export function zonedInstant(y: number, mo: number, d: number, hh: number, tz: string): number {
  const wall = Date.UTC(y, mo - 1, d, hh)
  const offset = (t: number) => {
    const p = partsInZone(t, tz)
    return Date.UTC(p.y, p.mo - 1, p.d, p.hh, p.mm) - t
  }
  return wall - offset(wall - offset(wall))
}

/** 一个放送日:深夜表记下,凌晨 cutoff 点前算前一天,分钟数可以 ≥ 1440(25:30 → 1530) */
export interface AirDay {
  y: number
  mo: number
  d: number
  wd: number // ISO 1..7
  minutes: number
}

/** 某个时刻属于哪个放送日。所有视图、"今天"、"本周"都用它,不各自加减小时。 */
export function airDay(t: number, settings: Settings): AirDay {
  const p = partsInZone(t, displayTz(settings))
  const minutes = p.hh * 60 + p.mm
  if (p.hh >= settings.lateNightCutoff) return { y: p.y, mo: p.mo, d: p.d, wd: p.wd, minutes }
  return { ...addDays(p, -1), minutes: minutes + 1440 }
}

/** 日历日加减,和时区、夏令时无关 */
export function addDays(day: { y: number; mo: number; d: number }, n: number): AirDay {
  const u = new Date(Date.UTC(day.y, day.mo - 1, day.d + n))
  return { y: u.getUTCFullYear(), mo: u.getUTCMonth() + 1, d: u.getUTCDate(), wd: u.getUTCDay() || 7, minutes: 0 }
}
export const dayNumber = (day: { y: number; mo: number; d: number }) => Date.UTC(day.y, day.mo - 1, day.d) / DAY_MS

/** 放送日的起点(cutoff 点)。止点 = 下一天的起点 - 1。 */
export const airDayStart = (day: { y: number; mo: number; d: number }, settings: Settings): number =>
  zonedInstant(day.y, day.mo, day.d, settings.lateNightCutoff, displayTz(settings))

/** t 所在那一周的第一天 */
export function weekStartDay(t: number, settings: Settings): AirDay {
  const day = airDay(t, settings)
  return addDays(day, -(settings.weekStart === 1 ? day.wd - 1 : day.wd % 7))
}

/** 分钟数 → "22:00" / "25:30" */
export const hhmm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`

/** 这部番的常规档位:周几几点(规则见 schedule.ts)。某一周实际什么时候播,用 occurrencesBetween。 */
export function slotFor(show: Show, settings: Settings, now: number): AirSlot {
  const at = show.periodDays === 7 ? regularTime(show, now) : null
  // 无精确时间:退回来源标的星期(日本时间;没有时刻,换不成本地日期)
  if (at === null) return { show, day: show.airWeekdayJst ?? 0, minutes: -1, label: '未定', known: false }
  const { wd, minutes } = airDay(at, settings)
  return { show, day: wd, minutes, label: hhmm(minutes), known: true }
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

/** YYYY-MM-DD 是星期几(ISO 1..7) */
export const isoWeekday = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7
}

/** YYYY-MM-DD → "10/3" */
export const md = (iso: string) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`
