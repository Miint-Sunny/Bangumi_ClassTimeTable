import { Fragment, useMemo } from 'react'
import type { FriendsMap, Settings, Show, Tracking } from '../types'
import { addDays, airDay, dayNumber, hhmm, relTime } from '../lib/time'
import { airings, firstAirDay } from '../lib/airings'
import { epCountable, hasTime } from '../lib/schedule'
import { fmtMDW, t } from '../lib/i18n'
import ShowCard from './ShowCard'

interface Props {
  shows: Show[]
  tracking: Tracking
  settings: Settings
  now: number
  seasonStart: number
  archive?: boolean // 归档季不提供日视图,App 层已拦截
  friendsMap: FriendsMap
  dayOffset: number // 由 App 持有,迷你月历可跳转
  onDayOffset: (o: number) => void
  onOpen: (id: number) => void
}

interface Cell {
  show: Show
  ep: number
  epEnd: number
  t: number
  aired: boolean
}

const REL_DAY: Record<number, string> = { [-2]: '前天', [-1]: '昨天', 0: '今天', 1: '明天', 2: '后天' }

/** 日视图:与周视图同构的单日时间轴(时间列 + 加宽卡片列) */
export default function DayView({
  shows,
  tracking,
  settings,
  now,
  seasonStart,
  friendsMap,
  dayOffset,
  onDayOffset,
  onOpen,
}: Props) {
  const isToday = dayOffset === 0
  const relLabel = REL_DAY[dayOffset]

  const { rows, cells, unknown, dateLabel, nowEff, nowInDay } = useMemo(() => {
    const today = airDay(now, settings) // 凌晨 cutoff 前仍算前一天
    const day = addDays(today, dayOffset)
    const cells = new Map<number, Cell[]>()
    for (const a of airings(shows, day, 1, settings, now)) {
      const list = cells.get(a.day.minutes) ?? []
      list.push({ show: a.show, ep: a.occ.ep, epEnd: a.occ.epEnd, t: a.occ.t, aired: a.aired })
      cells.set(a.day.minutes, list)
    }
    return {
      rows: [...cells.keys()].sort((a, b) => a - b),
      cells,
      // 什么时刻都不知道的,按来源标的星期(日本时间)列出来,和周视图放在同一天
      unknown: shows.filter((s) => {
        const first = hasTime(s) || s.airWeekdayJst !== day.wd ? null : firstAirDay(s, settings)
        return !hasTime(s) && s.airWeekdayJst === day.wd && (!first || dayNumber(first) <= dayNumber(day))
      }),
      dateLabel: fmtMDW(day.mo, day.d, day.wd),
      nowEff: today.minutes,
      nowInDay: dayNumber(day) === dayNumber(today),
    }
  }, [shows, now, dayOffset, settings])

  const nowIdx = (() => {
    const i = rows.findIndex((m) => m > nowEff)
    return i === -1 ? rows.length : i
  })()

  const nowRow = (
    <>
      <div className="wg-now-time" title={t('当前时刻')}>
        {hhmm(nowEff)}
      </div>
      <div className="wg-now" />
    </>
  )

  const occText = (c: Cell) => {
    const ep = c.epEnd > c.ep ? t('第 {a}-{b} 集', { a: c.ep, b: c.epEnd }) : t('第 {n} 集', { n: c.ep })
    return epCountable(c.show, c.t) ? `${ep} · ${relTime(c.t, now)}` : relTime(c.t, now)
  }

  return (
    <div className="day-axis">
      <div className="month-nav">
        <button className="iconbtn" onClick={() => onDayOffset(dayOffset - 1)}>
          ‹ {t('前一天')}
        </button>
        <span className="m-title">{relLabel ? `${t(relLabel)} · ${dateLabel}` : dateLabel}</span>
        <button className="iconbtn" onClick={() => onDayOffset(dayOffset + 1)}>
          {t('后一天')} ›
        </button>
        <span className="reset-slot">
          {!isToday && (
            <button className="iconbtn" onClick={() => onDayOffset(0)}>
              {t('回到今天')}
            </button>
          )}
        </span>
      </div>

      <div className="week-grid day-grid">
        {rows.length === 0 && unknown.length === 0 && (
          <>
            <div className="wg-time">—</div>
            <div className="wg-cell">
              <div className="day-empty">{t('这一天没有更新。')}</div>
            </div>
          </>
        )}

        {rows.map((m, i) => {
          const night = m >= 1440 || m < 360
          const list = cells.get(m) ?? []
          return (
            <Fragment key={m}>
              {nowInDay && i === nowIdx && nowRow}
              <div className={`wg-time${night ? ' night' : ''}`}>{hhmm(m)}</div>
              <div className={`wg-cell${night ? ' night' : ''}`}>
                {list.map((c) => (
                  <ShowCard
                    key={`${c.show.id}-${c.ep}`}
                    show={c.show}
                    tracking={tracking}
                    now={now}
                    seasonStart={seasonStart}
                    friendsMap={friendsMap}
                    wide
                    occText={occText(c)}
                    occ={c}
                    aired={c.aired}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            </Fragment>
          )
        })}
        {nowInDay && rows.length > 0 && nowIdx === rows.length && nowRow}

        {unknown.length > 0 && (
          <>
            <div className="wg-time" title={t('未提供精确时间')}>
              {t('未定')}
            </div>
            <div className="wg-cell">
              {unknown.map((s) => (
                <ShowCard
                  key={s.id}
                  show={s}
                  tracking={tracking}
                  now={now}
                  seasonStart={seasonStart}
                  friendsMap={friendsMap}
                  wide
                  onOpen={onOpen}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
