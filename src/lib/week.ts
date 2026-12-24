/**
 * 周课表与日课表共用的计算:把番剧分到各放送时刻、各天。
 * 只算不画,文字由组件按界面语言生成。
 */
import type { Settings, Show, Tracking } from '../types'
import { DAY_MS, dayOrder, displayTz, lateNightRef, partsInZone, slotFor, startOfWeekInstant } from './time'
import { epTime, hasEnded, nextEpisode, occurrencesBetween, type Occurrence } from './schedule'
import { isTracked } from './progress'

/** 放送时间未定那一行的行号:排在所有时刻之后 */
export const UNKNOWN = 9999

export interface Cell {
  show: Show
  minutes: number // 当日分钟数,凌晨归前一天时可超过 1440;-1 = 时间未定
  occ: Occurrence | null
  aired: boolean
}

export interface Row {
  minutes: number // 这一行的时刻,或 UNKNOWN
  cells: Map<number, Cell[]> // ISO 周几 → 当天这一时刻的番剧
}

/** 本周没有更新的番剧:已完结,或下次更新在别的周 */
export interface OffShow {
  show: Show
  ended: boolean
  next: { mo: number; d: number } | null // 下次更新的日期;null = 未定
}

export interface WeekOptions {
  shows: Show[]
  tracking: Tracking
  settings: Settings
  now: number
  archive?: boolean // 历史季度:只排星期和时刻,不看具体哪一周
  upcoming?: boolean // 下季前瞻:同上,另外收集连星期都没有的作品
  weekOffset: number
}

/**
 * 所看那一周的七天。"今天"和"本周"按凌晨时段的归属时刻算:
 * 截止时间之前仍算前一天、上一周。
 */
export function weekDays(now: number, settings: Settings, weekOffset: number) {
  const tz = displayTz(settings)
  const ref = lateNightRef(now, settings)
  const start = startOfWeekInstant(ref, tz, settings.weekStart) + weekOffset * 7 * DAY_MS
  const heads = dayOrder(settings.weekStart).map((wd, i) => {
    const p = partsInZone(start + i * DAY_MS + 12 * 3600_000, tz) // 当天正午,避开夏令时边界
    return { wd, label: `${p.mo}/${p.d}` }
  })
  return { start, heads, todayWd: partsInZone(ref, tz).wd }
}

export function buildWeek({ shows, tracking, settings, now, archive, upcoming, weekOffset }: WeekOptions) {
  const tz = displayTz(settings)
  const days = dayOrder(settings.weekStart)
  const live = !archive && !upcoming
  const { start, heads: dayHeads, todayWd } = weekDays(now, settings, weekOffset)
  // 下一周从首日的截止时间算起:周一 1:05 播的记作周日 25:05,属于上一周
  const lo = start + settings.lateNightCutoff * 3600_000
  const hi = lo + 7 * DAY_MS - 1
  // 站在看的那一周判断有没有完结:翻到下周时,本周播完最终话的就算完结了
  const asOf = weekOffset === 0 ? now : weekOffset > 0 ? lo : hi
  // 当前时刻在时间轴上的位置,凌晨折算为 24 时以后
  const nowP = partsInZone(now, tz)
  let nowEff = nowP.hh * 60 + nowP.mm
  if (nowP.hh < settings.lateNightCutoff) nowEff += 1440

  const bands = new Map<number, Map<number, Cell[]>>()
  const off: OffShow[] = [] // 停更,以及在追但已完结的
  const ended: Show[] = []
  const noDay: Show[] = [] // 下季里日期待定的
  const put = (band: number, day: number, cell: Cell) => {
    const row = bands.get(band) ?? new Map<number, Cell[]>()
    row.set(day, [...(row.get(day) ?? []), cell])
    bands.set(band, row)
  }

  for (const show of shows) {
    const slot = slotFor(show, settings, archive ? undefined : now)
    if (!slot.known) {
      if (slot.day >= 1 && slot.day <= 7) put(UNKNOWN, slot.day, { show, minutes: -1, occ: null, aired: false })
      else if (upcoming) noDay.push(show)
      continue
    }
    if (!live) {
      put(slot.minutes, slot.day, { show, minutes: slot.minutes, occ: null, aired: false })
      continue
    }
    const occ = occurrencesBetween(show, lo, hi)[0] ?? null
    if (occ) {
      // 按这一次实际的播出时刻落格,而不是按常规时段:调档、先行的那一周才不会排错
      const di = Math.floor((occ.t - lo) / DAY_MS)
      const at = Math.round((occ.t - (lo + di * DAY_MS)) / 60_000) + settings.lateNightCutoff * 60
      put(at, days[di], { show, minutes: at, occ, aired: occ.t <= now })
      continue
    }
    const first = epTime(show, 1)
    if (first !== null && first > hi) continue // 还没开播,翻到那一周自然会出现
    if (hasEnded(show, asOf)) {
      if (isTracked(tracking, show.id)) off.push({ show, ended: true, next: null })
      else ended.push(show)
      continue
    }
    const nx = nextEpisode(show, Math.max(now, hi))
    const p = nx && partsInZone(nx.t, tz)
    off.push({ show, ended: false, next: p ? { mo: p.mo, d: p.d } : null })
  }

  const rows: Row[] = [...bands.entries()]
    .sort(([a], [b]) => a - b)
    .map(([minutes, cells]) => {
      for (const list of cells.values()) list.sort((a, b) => (b.show.watchers ?? 0) - (a.show.watchers ?? 0) || a.show.id - b.show.id)
      return { minutes, cells }
    })
  ended.sort((a, b) => (b.watchers ?? 0) - (a.watchers ?? 0))

  return { rows, off, ended, noDay, dayHeads, todayWd, nowEff }
}
