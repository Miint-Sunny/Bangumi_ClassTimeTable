/**
 * 周课表与日课表共用的计算:把番剧分到各放送时刻、各天。
 * 只算不画,文字由组件按界面语言生成。
 */
import type { Settings, Show, Tracking } from '../types'
import { addDays, airDay, airDayStart, dayNumber, dayOrder, slotFor, weekStartDay } from './time'
import { airings, firstAirDay } from './airings'
import { epTime, hasEnded, hasTime, nextEpisode, type Occurrence } from './schedule'
import { isTracked } from './progress'

/** 放送时间未定那一行的行号:排在所有时刻之后 */
export const UNKNOWN = 9999

export interface Cell {
  show: Show
  minutes: number // 当日分钟数,凌晨归前一天时可超过 1440;-1 = 时间未定
  occ: Occurrence | null // 历史季度、下季不对应具体哪一周,为 null
  aired: boolean
  from?: number // 时间未定、但知道首播日的:这一天(dayNumber)之前的日课表不列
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
  upcoming?: boolean // 下季前瞻:同上
  weekOffset: number
}

/**
 * 所看那一周的七天。"今天"和"本周"按放送日算(airDay):凌晨截止时间之前仍算前一天、上一周。
 */
export function weekDays(now: number, settings: Settings, weekOffset: number) {
  const first = addDays(weekStartDay(now, settings), weekOffset * 7)
  const heads = dayOrder(settings.weekStart).map((wd, i) => {
    const day = addDays(first, i)
    return { wd, label: `${day.mo}/${day.d}`, n: dayNumber(day) }
  })
  return { first, heads, todayWd: airDay(now, settings).wd }
}

export function buildWeek({ shows, tracking, settings, now, archive, upcoming, weekOffset }: WeekOptions) {
  const live = !archive && !upcoming
  const { first, heads: dayHeads, todayWd } = weekDays(now, settings, weekOffset)
  const hi = airDayStart(addDays(first, 7), settings) - 1
  // 站在看的那一周判断有没有完结:翻到下周时,本周播完最终话的就算完结了
  const asOf = weekOffset === 0 ? now : weekOffset > 0 ? airDayStart(first, settings) : hi
  const nowEff = airDay(now, settings).minutes // 当前时刻在时间轴上的位置

  const bands = new Map<number, Map<number, Cell[]>>()
  const off: OffShow[] = [] // 停更,以及在追但已完结的
  const ended: Show[] = []
  const noDay: Show[] = [] // 连星期都没有的
  const put = (band: number, day: number, cell: Cell) => {
    const row = bands.get(band) ?? new Map<number, Cell[]>()
    row.set(day, [...(row.get(day) ?? []), cell])
    bands.set(band, row)
  }
  const unknown = (show: Show) => {
    const wd = show.airWeekdayJst
    const d = firstAirDay(show, settings)
    if (wd && wd >= 1 && wd <= 7) put(UNKNOWN, wd, { show, minutes: -1, occ: null, aired: false, ...(live && d ? { from: dayNumber(d) } : null) })
    else noDay.push(show)
  }

  if (live) {
    // 每一次放出各占一格:一周放两次的两格都有,改档、先行的那一周按实际时刻落格
    const seen = new Set<Show>()
    for (const { show, occ, day, aired } of airings(shows, first, 7, settings, now)) {
      seen.add(show)
      put(day.minutes, day.wd, { show, minutes: day.minutes, occ, aired })
    }
    for (const show of shows) {
      if (seen.has(show)) continue
      if (!hasTime(show)) {
        const d = firstAirDay(show, settings)
        if (!d || dayNumber(d) <= dayHeads[6].n) unknown(show) // 知道哪天首播的,到那一周才列出来
        continue
      }
      if ((epTime(show, 1) ?? 0) > hi) continue // 还没开播,翻到那一周自然会出现
      if (hasEnded(show, asOf)) {
        if (isTracked(tracking, show.id)) off.push({ show, ended: true, next: null })
        else ended.push(show)
        continue
      }
      const nx = nextEpisode(show, hi) // 从看的那一周往后找
      const p = nx && airDay(nx.t, settings)
      off.push({ show, ended: false, next: p ? { mo: p.mo, d: p.d } : null })
    }
  } else {
    // 历史季度、下季:放在常规档位;没有每周档位的(一次放完、隔天一集)放在首播那天那个时刻
    for (const show of shows) {
      const slot = slotFor(show, settings, now)
      if (slot.known) {
        put(slot.minutes, slot.day, { show, minutes: slot.minutes, occ: null, aired: false })
        continue
      }
      const at = epTime(show, 1) !== null ? firstAirDay(show, settings) : null
      if (at) put(at.minutes, at.wd, { show, minutes: at.minutes, occ: null, aired: false })
      else unknown(show)
    }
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
