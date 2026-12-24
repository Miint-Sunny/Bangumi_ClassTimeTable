import { displayName, t } from './i18n'
import type { Show, Tracking } from '../types'
import { epCountable, occurrencesBetween, totalEps } from './schedule'
import { DAY_MS } from './time'

/** 不知道总集数的,先导出这么多次 */
const OPEN_ENDED = 13

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '')
const text = (s: string) => s.replace(/([,;\\])/g, '\\$1').replace(/\r?\n/g, '\\n')

/**
 * 只导出自己在追(想看+在看)的番的更新日历 —— 同类 ICS 项目都是全量导出。
 * 每次放出一个事件,和课表上看到的一一对应:停播、改期、整批上架都不会被排成每周一次。
 */
export function buildIcs(shows: Show[], tracking: Tracking, now: number): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//bangumi-timetable//CN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${text(t('我的番组课表'))}`]
  for (const show of shows) {
    const st = tracking.status[show.id]
    if (st !== 'wish' && st !== 'watching') continue
    const all = occurrencesBetween(show, now, now + 366 * DAY_MS)
    for (const o of totalEps(show) || show.end ? all : all.slice(0, OPEN_ENDED)) {
      const ep = !epCountable(show, o.t) ? '' : ` ${o.epEnd > o.ep ? t('第 {a}-{b} 集', { a: o.ep, b: o.epEnd }) : t('第 {n} 集', { n: o.ep })}`
      lines.push(
        'BEGIN:VEVENT',
        `UID:btt-${show.id}-${o.ep}@bangumi-timetable`,
        `DTSTAMP:${stamp(now)}`,
        `DTSTART:${stamp(o.t)}`,
        'DURATION:PT30M',
        `SUMMARY:${text(displayName(show) + ep)}`,
        `DESCRIPTION:https://bgm.tv/subject/${show.id}`,
        'END:VEVENT',
      )
    }
  }
  lines.push('END:VCALENDAR')
  return lines.join('\r\n')
}

export function downloadIcs(content: string) {
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'bangumi-timetable.ics'
  a.click()
  URL.revokeObjectURL(url)
}
