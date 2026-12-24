import { useMemo, useState } from 'react'
import type { FriendsMap, Settings, Show, Tracking } from '../types'
import { addDays, airDay, dayNumber, dayOrder } from '../lib/time'
import { airings, firstAirDay } from '../lib/airings'
import { epCountable, epLabel, hasTime, type Occurrence } from '../lib/schedule'
import { isTracked } from '../lib/progress'
import { displayName, t, wdFull } from '../lib/i18n'
import { MiniCard, epMark, epShort, moodOf } from './ShowCard'

export interface MonthCursor {
  y: number
  mo: number
}

interface Props {
  shows: Show[]
  tracking: Tracking
  settings: Settings
  now: number
  seasonStart: number
  archive?: boolean // 历史季度:不做已播灰显
  cursor: MonthCursor // 由 App 持有,工具条和键盘都能翻页
  onJumpDay?: (offset: number) => void // 点日期进日课表;归档季和前瞻没有日课表
  phone: boolean
  friendsMap: FriendsMap
  onOpen: (id: number) => void
}

interface Entry {
  show: Show
  occ: Occurrence
  minutes: number
  aired: boolean
}

interface Cell {
  y: number
  mo: number
  d: number
  out: boolean
  entries: Entry[]
  isToday: boolean
}

/** 手机每格放几张封面;放不下的不展开时,总数看右上角,全部内容点日期进当天看 */
const TILES = 4
const LINES = 8 // 桌面每格写几部的片名,其余的点进当天看

/** 月课表:桌面每部番剧一行片名,手机用封面 */
export default function MonthView({ shows, tracking, settings, now, archive, cursor, onJumpDay, phone, onOpen }: Props) {
  const today = airDay(now, settings) // 凌晨播的归前一天,与周、日课表同一套日界
  const [grown, setGrown] = useState<Set<string>>(new Set())

  const { cells, headWds } = useMemo(() => {
    const headWds = dayOrder(settings.weekStart)
    const first = addDays({ ...cursor, d: 1 }, 0)
    const lead = (first.wd - headWds[0] + 7) % 7
    const days = new Date(Date.UTC(cursor.y, cursor.mo, 0)).getUTCDate()

    const buckets = new Map<string, Entry[]>()
    const put = (key: string, e: Entry) => buckets.set(key, [...(buckets.get(key) ?? []), e])
    for (const a of airings(shows, first, days, settings, now)) put(keyOf(a.day), { show: a.show, occ: a.occ, minutes: a.day.minutes, aired: !archive && a.aired })
    // 只知道首播日、没有时刻的(yuc 有而 bangumi-data 没收录),放在首播那天
    for (const s of shows) {
      const d = hasTime(s) ? null : firstAirDay(s, settings)
      if (d) put(keyOf(d), { show: s, occ: { ep: 1, epEnd: 1, t: Date.UTC(d.y, d.mo - 1, d.d, 3) }, minutes: -1, aired: !archive && !s.upcoming && dayNumber(d) < dayNumber(today) })
    }

    const cells: Cell[] = []
    for (let i = -lead; i < days || cells.length % 7 !== 0; i++) {
      const { y, mo, d } = addDays(first, i)
      const out = mo !== cursor.mo
      const entries = out ? [] : (buckets.get(keyOf({ y, mo, d })) ?? []).sort((a, b) => a.minutes - b.minutes || a.show.id - b.show.id)
      cells.push({ y, mo, d, out, entries, isToday: y === today.y && mo === today.mo && d === today.d })
    }
    return { cells, headWds }
  }, [cursor, shows, settings, now, today.y, today.mo, today.d, archive])

  // 日期 → 相对今天的偏移(与日课表同一套深夜日界)
  const offsetOf = (c: Cell) => dayNumber(c) - dayNumber(today)

  const grow = (k: string) => setGrown((g) => new Set(g).add(k))

  /** 月课表按每一话算:这一话播了没看是深色,看过的变浅 */
  const monthMood = (e: Entry) => {
    const m = moodOf(e.show, tracking, now, e.aired)
    if (tracking.status[e.show.id] !== 'watching') return m
    return !e.aired ? 'next' : (tracking.watched[e.show.id] ?? 0) >= e.occ.epEnd ? 'seen' : 'todo'
  }

  /** 每部一行片名,在追的有底色;写不下的按在看人数留下前几部,仍按时刻排 */
  const names = (c: Cell) => {
    let shown = c.entries
    if (shown.length > LINES + 1 && !grown.has(keyOf(c))) {
      const pop = (e: Entry) => (isTracked(tracking, e.show.id) ? Infinity : tracking.status[e.show.id] === 'dropped' ? -1 : (e.show.watchers ?? 0))
      const keep = new Set([...shown].sort((a, b) => pop(b) - pop(a)).slice(0, LINES))
      shown = shown.filter((e) => keep.has(e))
    }
    const rest = c.entries.length - shown.length
    return (
      <>
        {shown.map((e) => (
          <button
            key={`${e.show.id}-${e.occ.ep}`}
            className={`mg-entry${e.aired ? ' aired' : ''} m-${monthMood(e)}`}
            title={`${displayName(e.show)} ${epShort(e.show, e.occ)}`}
            onClick={() => onOpen(e.show.id)}
          >
            <span className="nm">{displayName(e.show)}</span>
            <span className="ep">{epMark(e.show, e.occ) ? t(epMark(e.show, e.occ) === 'final' ? '完结' : '首播') : epCountable(e.show, e.occ.t) ? epLabel(e.occ) : ''}</span>
          </button>
        ))}
        {rest > 0 && (
          <button className="mg-rest" onClick={() => (onJumpDay ? onJumpDay(offsetOf(c)) : grow(keyOf(c)))}>
            {t('其余 {n} 部', { n: rest })}
          </button>
        )}
      </>
    )
  }

  /** 手机格子窄,用封面;在追的排在前面 */
  const covers = (c: Cell) => {
    const mine = c.entries.filter((e) => isTracked(tracking, e.show.id))
    const rest = c.entries.filter((e) => !isTracked(tracking, e.show.id))
    const wall = [...mine, ...rest]
    let shown = wall
    const full = !!onJumpDay // 点得进当天时,封面占满格子,不再留"展开"按钮
    if (wall.length > TILES && !grown.has(keyOf(c))) {
      // 留下在看人数最多的几部,再按时刻排回去
      const pop = (e: Entry) => (isTracked(tracking, e.show.id) ? Infinity : (e.show.watchers ?? 0))
      const keep = new Set([...wall].sort((a, b) => pop(b) - pop(a)).slice(0, full ? TILES : TILES - 1))
      shown = wall.filter((e) => keep.has(e))
    }
    return (
      shown.length > 0 && (
        <div className="mini-wall">
          {shown.map((e) => (
            <MiniCard
              key={`${e.show.id}-${e.occ.ep}`}
              show={e.show}
              tracking={tracking}
              hint={epShort(e.show, e.occ)}
              mark={epMark(e.show, e.occ)}
              dim={e.aired}
              onOpen={onOpen}
            />
          ))}
          {!full && wall.length > shown.length && (
            <button className="mini-more" title={t('展开')} onClick={() => grow(keyOf(c))}>
              +{wall.length - shown.length}
            </button>
          )}
        </div>
      )
    )
  }

  return (
    <div>
      <div className="month-grid">
        {headWds.map((wd) => (
          <div key={wd} className="mg-head">
            {wdFull(wd)}
          </div>
        ))}
        {cells.map((c) => (
          <div key={keyOf(c)} className={`mg-cell${c.out ? ' out' : ''}${c.isToday ? ' today' : ''}`}>
            <div className="date">
              {onJumpDay && !c.out ? (
                <button className="mg-day" title={t('查看当天')} onClick={() => onJumpDay(offsetOf(c))}>
                  {c.d}
                </button>
              ) : (
                <span className="mg-day">{c.d}</span>
              )}
              {c.isToday && !phone ? <span className="today-mark">{t('今天')}</span> : null}
              {c.entries.length > 0 && <span className="mg-n">{c.entries.length}</span>}
            </div>
            {!c.out && (phone ? covers(c) : names(c))}
          </div>
        ))}
      </div>
    </div>
  )
}

const keyOf = (c: { y: number; mo: number; d: number }) => `${c.y}-${c.mo}-${c.d}`
