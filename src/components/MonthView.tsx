import { useMemo, useState } from 'react'
import type { FriendsMap, Settings, Show, Tracking } from '../types'
import { addDays, airDay, dayNumber, dayOrder } from '../lib/time'
import { airings, firstAirDay } from '../lib/airings'
import { epCountable, epLabel, hasTime, type Occurrence } from '../lib/schedule'
import { isTracked } from '../lib/progress'
import { displayName, monthTitle, t, wdFull } from '../lib/i18n'
import { MiniCard, epMark, epShort } from './ShowCard'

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
  cursor: MonthCursor // 由 App 持有,键盘快捷键可翻页
  resetTo: MonthCursor // "回到本月/季首月"的目标
  resetLabel: string
  onCursor: (c: MonthCursor) => void
  onJumpDay?: (offset: number) => void // 点日期跳日视图;归档季没有日视图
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

/** 每格先放几张封面(桌面三排、手机两排),放不下的收进 +N,点开就地展开 */
const TILES = { desktop: 12, phone: 4 }

/** 月视图:封面月历。在追的写出集数和片名,其余是封面墙,整个月一屏看完 */
export default function MonthView({ shows, tracking, settings, now, archive, cursor, resetTo, resetLabel, onCursor, onJumpDay, phone, onOpen }: Props) {
  const today = airDay(now, settings) // 凌晨播的归前一天,与周、日视图同一套日界
  const [grown, setGrown] = useState<Set<string>>(new Set())
  const tiles = phone ? TILES.phone : TILES.desktop

  const nav = (delta: number) => {
    const idx = cursor.y * 12 + (cursor.mo - 1) + delta
    onCursor({ y: Math.floor(idx / 12), mo: (idx % 12) + 1 })
  }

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

  // 日期 → 相对今天的偏移(与日视图同一套深夜日界)
  const offsetOf = (c: Cell) => dayNumber(c) - dayNumber(today)

  const grow = (k: string) => setGrown((g) => new Set(g).add(k))

  const body = (c: Cell) => {
    const mine = c.entries.filter((e) => isTracked(tracking, e.show.id))
    const rest = c.entries.filter((e) => !isTracked(tracking, e.show.id))
    const wall = phone ? [...mine, ...rest] : rest // 手机格子窄,在追的也用封面,排在前面
    let shown = wall
    if (wall.length > tiles && !grown.has(keyOf(c))) {
      // 留下在看人数最多的几部,再按时刻排回去
      const pop = (e: Entry) => (isTracked(tracking, e.show.id) ? Infinity : (e.show.watchers ?? 0))
      const keep = new Set([...wall].sort((a, b) => pop(b) - pop(a)).slice(0, tiles - 1))
      shown = wall.filter((e) => keep.has(e))
    }
    return (
      <>
        {!phone &&
          mine.map((e) => (
            <button
              key={`${e.show.id}-${e.occ.ep}`}
              className={`mg-entry st-${tracking.status[e.show.id]}${e.aired ? ' aired' : ''}`}
              title={`${displayName(e.show)} ${epShort(e.show, e.occ)}`}
              onClick={() => onOpen(e.show.id)}
            >
              {epCountable(e.show, e.occ.t) && <span className="ep">{epLabel(e.occ)}</span>}
              <span className="nm">{displayName(e.show)}</span>
            </button>
          ))}
        {shown.length > 0 && (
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
            {wall.length > shown.length && (
              <button className="mini-more" title={t('展开')} onClick={() => grow(keyOf(c))}>
                +{wall.length - shown.length}
              </button>
            )}
          </div>
        )}
      </>
    )
  }

  return (
    <div>
      <div className="month-nav">
        <button className="iconbtn" onClick={() => nav(-1)}>
          ‹ {t('上月')}
        </button>
        <span className="m-title">{monthTitle(cursor.y, cursor.mo)}</span>
        <button className="iconbtn" onClick={() => nav(1)}>
          {t('下月')} ›
        </button>
        <span className="reset-slot">
          {(cursor.y !== resetTo.y || cursor.mo !== resetTo.mo) && (
            <button className="iconbtn" onClick={() => onCursor(resetTo)}>
              {resetLabel}
            </button>
          )}
        </span>
      </div>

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
                <button className="mg-day" title={t('看这一天')} onClick={() => onJumpDay(offsetOf(c))}>
                  {c.d}
                </button>
              ) : (
                <span className="mg-day">{c.d}</span>
              )}
              {c.isToday && !phone ? <span className="today-mark">{t('今天')}</span> : null}
              {c.entries.length > 0 && <span className="mg-n">{c.entries.length}</span>}
            </div>
            {!c.out && body(c)}
          </div>
        ))}
      </div>
    </div>
  )
}

const keyOf = (c: { y: number; mo: number; d: number }) => `${c.y}-${c.mo}-${c.d}`
