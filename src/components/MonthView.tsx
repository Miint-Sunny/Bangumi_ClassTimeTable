import { useMemo, useState } from 'react'
import type { FriendsMap, Settings, Show, Tracking } from '../types'
import { DAY_MS, dayOrder, displayTz, lateNightRef, partsInZone, slotFor, startOfDayInstant } from '../lib/time'
import { epCountable, epLabel, occurrencesBetween, type Occurrence } from '../lib/schedule'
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
  const tz = displayTz(settings)
  const cutoff = settings.lateNightCutoff * 3600_000 // 凌晨播的归前一天,与日课表同一套日界
  const nowP = partsInZone(now - cutoff, tz)
  const [grown, setGrown] = useState<Set<string>>(new Set())

  const { cells, headWds } = useMemo(() => {
    const { y, mo } = cursor
    const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate()
    const headWds = dayOrder(settings.weekStart)

    // 该月 1 号是周几(取当天正午的 instant 在展示时区下的周几,避开时区日界)
    const firstWd = partsInZone(Date.UTC(y, mo - 1, 1, 12), tz).wd
    const lead = (firstWd - headWds[0] + 7) % 7
    const cells: Cell[] = []

    const push = (cy: number, cmo: number, cd: number, out: boolean) => {
      cells.push({
        y: cy,
        mo: cmo,
        d: cd,
        out,
        entries: [],
        isToday: cy === nowP.y && cmo === nowP.mo && cd === nowP.d,
      })
    }

    // 前导:上个月
    const prevIdx = cursor.y * 12 + (cursor.mo - 1) - 1
    const py = Math.floor(prevIdx / 12)
    const pmo = (prevIdx % 12) + 1
    const prevDays = new Date(Date.UTC(py, pmo, 0)).getUTCDate()
    for (let i = lead - 1; i >= 0; i--) push(py, pmo, prevDays - i, true)
    // 本月
    for (let d = 1; d <= daysInMonth; d++) push(y, mo, d, false)
    // 补尾到整周
    const nextIdx = cursor.y * 12 + (cursor.mo - 1) + 1
    const ny = Math.floor(nextIdx / 12)
    const nmo = (nextIdx % 12) + 1
    let nd = 1
    while (cells.length % 7 !== 0) push(ny, nmo, nd++, true)

    // 整月放送一次性取出,按展示时区的日期分桶(±36h 余量吞掉时区日界)
    const first = cells[0]
    const last = cells[cells.length - 1]
    const lo = Date.UTC(first.y, first.mo - 1, first.d, 12) - 36 * 3600_000
    const hi = Date.UTC(last.y, last.mo - 1, last.d, 12) + 36 * 3600_000
    const buckets = new Map<string, Entry[]>()
    const put = (key: string, e: Entry) => buckets.set(key, [...(buckets.get(key) ?? []), e])
    for (const s of shows) {
      const minutes = slotFor(s, settings, archive ? undefined : now).minutes
      for (const occ of occurrencesBetween(s, lo, hi)) {
        const p = partsInZone(occ.t - cutoff, tz)
        put(`${p.y}-${p.mo}-${p.d}`, { show: s, occ, minutes, aired: !archive && occ.t <= now })
      }
      // 下季里只知道首播日、没有时刻的(yuc 有而 bangumi-data 还没收录)
      if (s.upcoming && !s.begin && s.firstAirDate) {
        const [y, mo, d] = s.firstAirDate.split('-').map(Number)
        put(`${y}-${mo}-${d}`, { show: s, occ: { ep: 1, epEnd: 1, t: Date.UTC(y, mo - 1, d, 3) }, minutes, aired: false })
      }
    }
    for (const c of cells) {
      if (!c.out) c.entries = (buckets.get(keyOf(c)) ?? []).sort((a, b) => a.minutes - b.minutes || a.show.id - b.show.id)
    }
    return { cells, headWds }
  }, [cursor, shows, settings, tz, now, nowP.y, nowP.mo, nowP.d, archive, cutoff])

  // 日期 → 相对今天的偏移(与日课表同一套深夜日界)
  const todayStart = startOfDayInstant(lateNightRef(now, settings), tz)
  const offsetOf = (c: Cell) => {
    const p = partsInZone(todayStart + 12 * 3600_000, tz)
    return Math.round((Date.UTC(c.y, c.mo - 1, c.d) - Date.UTC(p.y, p.mo - 1, p.d)) / DAY_MS)
  }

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
