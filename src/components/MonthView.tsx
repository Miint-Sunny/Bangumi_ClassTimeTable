import { useMemo, useState } from 'react'
import type { FriendsMap, Settings, Show, Tracking } from '../types'
import { DAY_MS, dayOrder, displayTz, lateNightRef, partsInZone, slotFor, startOfDayInstant } from '../lib/time'
import { epCountable, epLabel, occurrencesBetween, type Occurrence } from '../lib/schedule'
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
export default function MonthView({ shows, tracking, settings, now, archive, cursor, resetTo, onCursor, onJumpDay, phone, onOpen }: Props) {
  const tz = displayTz(settings)
  const cutoff = settings.lateNightCutoff * 3600_000 // 凌晨播的归前一天,与日视图同一套日界
  const nowP = partsInZone(now - cutoff, tz)
  const [grown, setGrown] = useState<Set<string>>(new Set())
  const tiles = phone ? TILES.phone : TILES.desktop

  const nav = (delta: number) => {
    const idx = cursor.y * 12 + (cursor.mo - 1) + delta
    onCursor({ y: Math.floor(idx / 12), mo: (idx % 12) + 1 })
  }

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

  // 日期 → 相对今天的偏移(与日视图同一套深夜日界)
  const todayStart = startOfDayInstant(lateNightRef(now, settings), tz)
  const offsetOf = (c: Cell) => {
    const p = partsInZone(todayStart + 12 * 3600_000, tz)
    return Math.round((Date.UTC(c.y, c.mo - 1, c.d) - Date.UTC(p.y, p.mo - 1, p.d)) / DAY_MS)
  }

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
              {t(archive ? '回到季首月' : '回到本月')}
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
