import { useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react'
import type { FriendsMap, Settings, Show, Tracking } from '../types'
import { addDays, airDay, airDayStart, dayNumber, dayOrder, hhmm, slotFor, weekStartDay } from '../lib/time'
import { airings, firstAirDay } from '../lib/airings'
import { epTime, hasEnded, hasTime, nextEpisode, type Occurrence } from '../lib/schedule'
import { isTracked } from '../lib/progress'
import { t, wdFull } from '../lib/i18n'
import ShowCard, { MiniCard, epMark, epShort } from './ShowCard'

const REL_WEEK: Record<number, string> = { [-1]: '上周', 0: '本周', 1: '下周' }

/**
 * 行怎么分:18 点以后按小时一行,每张卡片自己标时刻;18 点以前并成"白天"一行。
 * 原来是每个不同的分钟占一行(22:00 / 22:15 / 22:25 / 22:30 …),一季五十多行、七成格子是空的,
 * 一周要翻九屏;打开又停在凌晨,今天要看的在好几屏以下。
 */
const DAYTIME_END = 18 * 60
const DAYTIME = -1
const UNKNOWN = 99
const bandOf = (minutes: number) => (minutes < DAYTIME_END ? DAYTIME : Math.floor(minutes / 60))
/** 白天 / 时刻未定这两行,某天超过几部就把没在追的收成封面墙 */
const COMPACT_OVER = 3

interface Props {
  shows: Show[]
  tracking: Tracking
  settings: Settings
  now: number
  seasonStart: number
  archive?: boolean // 历史季度:纯课表,不标已播/停更/现在
  upcoming?: boolean // 下季前瞻:不显示周导航/日期/今天;没有星期的作品单独列在表下
  friendsMap: FriendsMap
  weekOffset: number // 由 App 持有,键盘快捷键可翻页
  onWeekOffset: (o: number) => void
  onOpen: (id: number) => void
  onToggleDense: () => void
}

interface Cell {
  show: Show
  minutes: number // -1 = 时刻未定
  occ: Occurrence | null // 归档、下季不对应具体哪一周,为 null
  aired: boolean
}

export default function WeekView({
  shows,
  tracking,
  settings,
  now,
  seasonStart,
  archive,
  upcoming,
  friendsMap,
  weekOffset,
  onWeekOffset,
  onOpen,
  onToggleDense,
}: Props) {
  const days = useMemo(() => dayOrder(settings.weekStart), [settings.weekStart])
  const isCurrentWeek = weekOffset === 0
  const relWeek = REL_WEEK[weekOffset] // 上周/本周/下周,超出为 undefined
  const live = !archive && !upcoming
  const showToday = live && isCurrentWeek

  const { rows, off, ended, noDay, dayHeads, todayWd, nowEff } = useMemo(() => {
    // 今天、本周、每一次放出,都按同一套放送日算(凌晨 cutoff 前归前一天)
    const today = airDay(now, settings)
    const first = addDays(weekStartDay(now, settings), weekOffset * 7)
    const hi = airDayStart(addDays(first, 7), settings) - 1
    // 站在看的那一周判断有没有完结:翻到下周时,本周播完最终话的就算完结了
    const asOf = weekOffset === 0 ? now : weekOffset > 0 ? airDayStart(first, settings) : hi

    const bands = new Map<number, Map<number, Cell[]>>()
    const off: { show: Show; note: string }[] = [] // 本周没有更新:停更、或看完前要补的完结番
    const ended: Show[] = []
    const noDay: Show[] = [] // 连星期都没有
    const put = (band: number, day: number, cell: Cell) => {
      const row = bands.get(band) ?? new Map<number, Cell[]>()
      row.set(day, [...(row.get(day) ?? []), cell])
      bands.set(band, row)
    }
    const unknown = (show: Show) => {
      const wd = show.airWeekdayJst
      if (wd && wd >= 1 && wd <= 7) put(UNKNOWN, wd, { show, minutes: -1, occ: null, aired: false })
      else noDay.push(show)
    }

    if (live) {
      const seen = new Set<Show>()
      for (const { show, occ, day, aired } of airings(shows, first, 7, settings, now)) {
        seen.add(show)
        put(bandOf(day.minutes), day.wd, { show, minutes: day.minutes, occ, aired })
      }
      for (const show of shows) {
        if (seen.has(show)) continue
        if (!hasTime(show)) {
          const d = firstAirDay(show, settings)
          if (!d || dayNumber(d) <= dayNumber(first) + 6) unknown(show) // 知道哪天首播的,到那一周才列出来
          continue
        }
        if ((epTime(show, 1) ?? 0) > hi) continue // 还没开播,翻到那一周自然会出现
        if (hasEnded(show, asOf)) {
          if (isTracked(tracking, show.id)) off.push({ show, note: t('已完结') })
          else ended.push(show)
          continue
        }
        const nx = nextEpisode(show, hi) // 从看的那一周往后找
        const p = nx && airDay(nx.t, settings)
        off.push({ show, note: p ? t('下次 {d}', { d: `${p.mo}/${p.d}` }) : t('下次时间未定') })
      }
    } else {
      // 归档、下季:放在常规档位;没有每周档位的(一次放完、隔天一集)放在首播那天那个时刻
      for (const show of shows) {
        const slot = slotFor(show, settings, now)
        const at = slot.known ? slot : epTime(show, 1) !== null ? firstAirDay(show, settings) : null
        if (at) put(bandOf(at.minutes), 'wd' in at ? at.wd : at.day, { show, minutes: at.minutes, occ: null, aired: false })
        else unknown(show)
      }
    }

    const rows = [...bands.entries()]
      .sort(([a], [b]) => a - b)
      .map(([band, cells]) => {
        let untrackedMax = 0
        for (const list of cells.values()) {
          list.sort((a, b) => a.minutes - b.minutes || (b.show.watchers ?? 0) - (a.show.watchers ?? 0) || a.show.id - b.show.id)
          untrackedMax = Math.max(untrackedMax, list.filter((c) => !isTracked(tracking, c.show.id)).length)
        }
        const foldable = !upcoming && (band === DAYTIME || band === UNKNOWN) && untrackedMax > COMPACT_OVER
        return { band, cells, foldable }
      })

    const dayHeads = days.map((wd, i) => {
      const p = addDays(first, i)
      return { wd, label: `${p.mo}/${p.d}` }
    })

    ended.sort((a, b) => (b.watchers ?? 0) - (a.watchers ?? 0))
    return { rows, off, ended, noDay, dayHeads, todayWd: today.wd, nowEff: today.minutes }
  }, [shows, tracking, settings, now, days, upcoming, live, weekOffset])

  // "现在"落在哪一行:所在小时那行;那个小时没有番就放到下一行开头,都播完了放最后一行末尾
  const timed = rows.filter((r) => r.band !== UNKNOWN)
  const nowBand = (timed.find((r) => r.band >= bandOf(nowEff)) ?? timed[timed.length - 1])?.band

  // 打开本周时把"现在"滚到视野上部,前后都看得见
  const nowRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!showToday) return
    const mark = nowRef.current
    const box = mark?.closest<HTMLElement>('.view-area')
    if (!mark || !box) return
    const y = mark.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    box.scrollTop = Math.max(0, y - box.clientHeight * 0.38)
  }, [showToday])

  /** 下季卡片上的首播日;和所在列不是同一天(先行放送)时把星期也写上 */
  const premiere = (show: Show, col?: number) => {
    const d = upcoming ? firstAirDay(show, settings) : null
    return d ? `${d.mo}/${d.d}${col && d.wd !== col ? ` ${wdFull(d.wd)}` : ''}` : undefined
  }
  const keyOf = (c: Cell) => `${c.show.id}-${c.occ?.ep ?? ''}`
  const card = (c: Cell, wd: number) => (
    <ShowCard
      key={keyOf(c)}
      show={c.show}
      tracking={tracking}
      now={now}
      seasonStart={seasonStart}
      archive={archive}
      friendsMap={friendsMap}
      when={c.minutes >= 0 ? hhmm(c.minutes) : undefined}
      occ={c.occ}
      aired={c.aired}
      premiere={premiere(c.show, wd)}
      onOpen={onOpen}
    />
  )

  const cellBody = (list: Cell[], band: number, compact: boolean, wd: number): ReactNode => {
    const big = compact ? list.filter((c) => isTracked(tracking, c.show.id)) : list
    const mini = compact ? list.filter((c) => !isTracked(tracking, c.show.id)) : []
    // 撞档:同一时刻有两部以上在追
    const clash = new Map<number, number>()
    for (const c of big) if (c.minutes >= 0 && isTracked(tracking, c.show.id)) clash.set(c.minutes, (clash.get(c.minutes) ?? 0) + 1)
    const out: ReactNode[] = big.map((c) => {
      const n = clash.get(c.minutes) ?? 0
      if (n < 2 || !isTracked(tracking, c.show.id)) return card(c, wd)
      clash.delete(c.minutes) // 一组只标一次
      return (
        <div key={keyOf(c)} className="clash">
          <span className="conflict" title={t('{n} 部撞档', { n })}>
            ⚡<span className="full"> {t('{n} 部撞档', { n })}</span>
            <span className="short">{n}</span>
          </span>
          {card(c, wd)}
        </div>
      )
    })
    if (mini.length > 0)
      out.push(
        <div key="wall" className="mini-wall">
          {mini.map((c) => (
            <MiniCard
              key={keyOf(c)}
              show={c.show}
              tracking={tracking}
              hint={[c.minutes >= 0 ? hhmm(c.minutes) : '', c.occ ? epShort(c.show, c.occ) : ''].filter(Boolean).join(' ')}
              mark={c.occ && epMark(c.show, c.occ)}
              dim={c.aired}
              onOpen={onOpen}
            />
          ))}
        </div>,
      )
    if (showToday && wd === todayWd && band === nowBand) {
      const at = band === bandOf(nowEff) ? big.findIndex((c) => c.minutes > nowEff) : band > bandOf(nowEff) ? 0 : -1
      out.splice(
        at === -1 ? out.length : at,
        0,
        <div key="now" className="now-mark" ref={nowRef} title={t('当前时刻')}>
          {hhmm(nowEff)}
        </div>,
      )
    }
    return out
  }

  return (
    <>
      {live && (
        <div className="month-nav">
          <button className="iconbtn" onClick={() => onWeekOffset(weekOffset - 1)}>
            ‹ {t('上周')}
          </button>
          <span className="m-title">
            {relWeek ? `${t(relWeek)} ` : ''}
            {dayHeads[0]?.label} – {dayHeads[6]?.label}
          </span>
          <button className="iconbtn" onClick={() => onWeekOffset(weekOffset + 1)}>
            {t('下周')} ›
          </button>
          <span className="reset-slot">
            {!isCurrentWeek && (
              <button className="iconbtn" onClick={() => onWeekOffset(0)}>
                {t('回到本周')}
              </button>
            )}
          </span>
        </div>
      )}
      <div className="week-grid" style={{ '--cols': days.map((wd) => (showToday && wd === todayWd ? 'minmax(0, 1.35fr)' : 'minmax(0, 1fr)')).join(' ') } as CSSProperties}>
        <div className="wg-corner" />
        {dayHeads.map((h) => {
          const isToday = showToday && h.wd === todayWd
          return (
            <div key={h.wd} className={`wg-dayhead${isToday ? ' today' : ''}`}>
              <div className="d1">{wdFull(h.wd)}</div>
              {live && (
                <div className="d2">
                  {h.label}
                  {isToday && <span className="today-mark"> · {t('今天')}</span>}
                </div>
              )}
            </div>
          )
        })}

        {rows.map(({ band, cells, foldable }) => {
          const night = band >= 24 && band !== UNKNOWN
          const compact = foldable && !settings.fullRows
          return (
            <div key={band} className="wg-row">
              <div className={`wg-time${night ? ' night' : ''}`}>
                <span className="wg-hh">
                  {band === DAYTIME ? t('白天') : band === UNKNOWN ? t('时刻未定') : `${band}:00`}
                  {foldable && (
                    <button className="wg-fold" onClick={onToggleDense} aria-expanded={!compact}>
                      {t(compact ? '展开' : '收起')}
                    </button>
                  )}
                </span>
              </div>
              {days.map((wd) => (
                <div key={wd} className={`wg-cell${night ? ' night' : ''}${showToday && wd === todayWd ? ' today' : ''}`}>
                  {cellBody(cells.get(wd) ?? [], band, compact, wd)}
                </div>
              ))}
            </div>
          )
        })}
      </div>

      {off.length > 0 && (
        <Extra title={`${t('本周没有更新')} · ${t('{n} 部', { n: off.length })}`} list="week-extra-list">
          {off.map(({ show, note }) => (
            <ShowCard key={show.id} show={show} tracking={tracking} now={now} seasonStart={seasonStart} friendsMap={friendsMap} note={note} onOpen={onOpen} />
          ))}
        </Extra>
      )}
      {ended.length > 0 && (
        <Extra title={`${t('本季已完结')} · ${t('{n} 部', { n: ended.length })}`} list="mini-wall">
          {ended.map((s) => (
            <MiniCard key={s.id} show={s} tracking={tracking} hint={s.score ? `★${s.score.toFixed(1)}` : ''} onOpen={onOpen} />
          ))}
        </Extra>
      )}
      {noDay.length > 0 && (
        <Extra title={t(upcoming ? '日期待定' : '放送时间未知')} list="week-extra-list">
          {noDay.map((s) => (
            <ShowCard key={s.id} show={s} tracking={tracking} now={now} seasonStart={seasonStart} archive={archive} friendsMap={friendsMap} premiere={premiere(s)} onOpen={onOpen} />
          ))}
        </Extra>
      )}
    </>
  )
}

/** 课表下面的附加清单:本周停更 / 已完结 / 日期待定 */
function Extra({ title, list, children }: { title: string; list: 'week-extra-list' | 'mini-wall'; children: ReactNode }) {
  return (
    <div className="week-extra">
      <div className="week-extra-t">{title}</div>
      <div className={list}>{children}</div>
    </div>
  )
}
