/**
 * 观看节奏:由时间线事件折成 GitHub 贡献图式的日历、周几×小时热力、深夜党指数、
 * 一集平均耗时、连续追番周数、最长追番。纯函数。
 */

import type { CapsuleEvent } from './bgm'
import { median } from './stats'

const DAY = 86400_000
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export interface Rhythm {
  days: { date: string; n: number; wd: number }[] // 最近 53 周,周一对齐,到今天为止
  weekHour: number[][] // 7(周一→周日)× 24
  nightRatio: number | null // 0–5 点动作占比
  medianGapH: number | null // 同一部相邻两话的中位间隔(小时);集号不相邻的不算
  streakWeeks: number // 截至本周连续有记录的周数
  longest: { id: number; name: string; days: number } | null
  busiest: { date: string; n: number } | null
  total: number
  activeDays: number
}

export function computeRhythm(all: CapsuleEvent[], now: number): Rhythm {
  const end = new Date(now)
  end.setHours(0, 0, 0, 0)
  const start = new Date(end)
  start.setDate(start.getDate() - 370)
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7)) // 回退到周一
  const events = all.filter((e) => e.at >= start.getTime()) // 数字和格子用同一段时间

  const counts = new Map<string, number>()
  const weekHour = Array.from({ length: 7 }, () => Array(24).fill(0) as number[])
  let night = 0
  const perSubject = new Map<number, { at: number; ep?: number }[]>()
  for (const e of events) {
    const d = new Date(e.at)
    const k = ymd(d)
    counts.set(k, (counts.get(k) ?? 0) + 1)
    weekHour[(d.getDay() + 6) % 7][d.getHours()] += 1
    if (d.getHours() < 5) night += 1
    if (e.kind === 'progress' || e.kind === 'ep') perSubject.set(e.subject.id, [...(perSubject.get(e.subject.id) ?? []), { at: e.at, ep: e.ep }])
  }

  const days: Rhythm['days'] = []
  for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const k = ymd(d)
    days.push({ date: k, n: counts.get(k) ?? 0, wd: (d.getDay() + 6) % 7 })
  }

  const gaps: number[] = []
  for (const arr of perSubject.values()) {
    arr.sort((a, b) => a.at - b.at)
    for (let i = 1; i < arr.length; i++) {
      const [a, b] = [arr[i - 1], arr[i]]
      const g = b.at - a.at
      if (!a.ep || !b.ep || b.ep - a.ep !== 1) continue // 一次补十集的,看不出每一集花了多久
      if (g > 10 * 60_000 && g < 60 * DAY) gaps.push(g) // 十分钟内的连点与两个月以上的断档不算
    }
  }
  const gap = median(gaps)

  const weekOf = (t: number) => Math.floor((t - start.getTime()) / (7 * DAY))
  const weeks = new Set(events.map((e) => weekOf(e.at)))
  let streak = 0
  for (let w = weekOf(end.getTime()); w >= 0 && weeks.has(w); w--) streak++

  let longest: Rhythm['longest'] = null
  for (const [id, arr] of perSubject) {
    if (arr.length < 2) continue
    const span = (arr[arr.length - 1].at - arr[0].at) / DAY
    if (!longest || span > longest.days) {
      const ev = events.find((e) => e.subject.id === id)!
      longest = { id, name: ev.subject.nameCn || ev.subject.name, days: Math.round(span) }
    }
  }
  let busiest: Rhythm['busiest'] = null
  for (const d of days) if (d.n > 0 && (!busiest || d.n > busiest.n)) busiest = { date: d.date, n: d.n }

  return {
    days,
    weekHour,
    nightRatio: events.length ? night / events.length : null,
    medianGapH: gap === null ? null : gap / 3600_000,
    streakWeeks: streak,
    longest,
    busiest,
    total: events.length,
    activeDays: counts.size,
  }
}
