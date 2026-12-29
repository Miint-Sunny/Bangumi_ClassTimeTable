import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { AirFix, CollectMemo, FriendsMap, Settings, Show, Tracking, WatchStatus } from '../types'
import type { SubjectInfo } from '../lib/api'
import { airedEps, behindCount, continuity, isTracked } from '../lib/progress'
import { nextEpisode } from '../lib/schedule'
import { MIN_VOTES, fmtVotes, weightedScore } from '../lib/score'
import { DAY_MS, addDays, airDay, dayOrder, hhmm, relTime, slotFor } from '../lib/time'
import { airings, clashes } from '../lib/airings'
import { displayName, monthTitle, t, wdFull, wdShort } from '../lib/i18n'
import { DetailBody } from './DetailModal'
import { Cover, epMark, epShort } from './ShowCard'

const MIN_WIDTH = 240 // 拖到这以下松手 = 收起
const MAX_WIDTH = 900
const GAP = 26 // 和课表之间的距离,与 .panel-slot > .side-panel 的 margin-left 一致
const SLIDE = 240 // 与 .panel-slot 的过渡时长一致
const AUTO = 'clamp(264px, 20.83vw, 320px)' // 没拖动过时,宽度随窗口走

interface Props {
  open?: boolean
  openShow: Show | null
  shows: Show[]
  carried: Show[] // 前两季还没看完的,只进补番清单
  tracking: Tracking
  settings: Settings
  now: number
  seasonStart: number
  archive: boolean
  friendsMap: FriendsMap
  hasLocalOverride: boolean
  width: number
  onResizeEnd: (w: number | null) => void // null = 收起
  onTag: (tag: string) => void
  onOpen: (id: number) => void
  onSetStatus: (id: number, s: WatchStatus | null) => void
  onSetWatched: (id: number, n: number) => void
  onSetRate: (id: number, rate: number) => void
  onSetMemo: (id: number, memo: CollectMemo) => void
  stored: boolean
  onSetOverride: (id: number, fix: AirFix | null) => void
  onSubjectInfo: (info: SubjectInfo) => void
  onClose: () => void
}

/** 宽屏右侧常驻面板:选中番剧时是详情,空闲时是追番速览;左缘手柄可拖宽,拖到最小即收起 */
export default function SidePanel(props: Props) {
  const { width, onResizeEnd, open = true } = props
  const last = useRef(props.openShow)
  if (open) last.current = props.openShow
  const openShow = open ? props.openShow : last.current // 收起途中仍是原来的内容,不闪回列表
  const [kept, setKept] = useState(open)
  useEffect(() => {
    if (open) return setKept(true)
    const id = setTimeout(() => setKept(false), SLIDE)
    return () => clearTimeout(id)
  }, [open])
  const ref = useRef<HTMLElement>(null)
  const [dragW, setDragW] = useState<number | null>(null)
  const [liveW, setLiveW] = useState<number>(() => width || 300)

  useEffect(() => {
    if (!open || !ref.current) return
    const sync = () => {
      const w = Math.round(ref.current?.getBoundingClientRect().width ?? 0)
      if (w > 0) setLiveW(w)
    }
    sync()
    if (typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(sync)
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [open, width])

  const onGripKeyDown = (e: ReactKeyboardEvent) => {
    const cur = Math.round(ref.current?.getBoundingClientRect().width || width || liveW)
    const step = e.shiftKey ? 80 : 24
    let next: number | null = null
    if (e.key === 'ArrowLeft') next = Math.min(MAX_WIDTH, cur + step)
    else if (e.key === 'ArrowRight') next = Math.max(MIN_WIDTH, cur - step)
    else if (e.key === 'Home') next = MIN_WIDTH
    else if (e.key === 'End') next = MAX_WIDTH
    else if (e.key === 'Enter' || e.key === ' ') {
      const presets = [320, 560, 720]
      next = presets.find((p) => p > cur + 16) ?? presets[0]
    }
    if (next === null) return
    e.preventDefault()
    e.stopPropagation()
    onResizeEnd(next)
  }

  const onGripDown = (e: ReactPointerEvent) => {
    e.preventDefault()
    const right = ref.current?.getBoundingClientRect().right ?? e.clientX + width
    const id = e.pointerId // 只认这一根手指
    const move = (ev: PointerEvent) => ev.pointerId === id && setDragW(Math.min(MAX_WIDTH, Math.max(140, right - ev.clientX)))
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      setDragW(null)
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return
      stop()
      const w = right - ev.clientX
      onResizeEnd(w < MIN_WIDTH ? null : Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w))))
    }
    const cancel = (ev: PointerEvent) => ev.pointerId === id && stop() // 手势被系统打断:不改宽度
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
  }

  // 换一部番、关掉详情:从头看起
  useLayoutEffect(() => {
    ref.current?.scrollTo(0, 0)
  }, [openShow?.id])

  const willCollapse = dragW !== null && dragW < MIN_WIDTH
  const nowWidth = Math.round(dragW ?? (width || liveW))

  const grip = (
    <div
      className="panel-grip"
      tabIndex={0}
      role="separator"
      aria-orientation="vertical"
      aria-label={t('调整侧栏宽度')}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
      aria-valuenow={Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, nowWidth))}
      onPointerDown={onGripDown}
      onKeyDown={onGripKeyDown}
      title={t('拖动可调整宽度，拖至最窄时收起')}
    />
  )
  const body = (
    <aside
      ref={ref}
      className={`side-panel${openShow ? ' has-detail' : ''}${willCollapse ? ' will-collapse' : ''}`}
      aria-label={openShow ? t('番剧详情') : t('追番速览')}
      style={{ width: dragW ?? (width || AUTO) }} // width 为 0 = 没拖动过
    >
      {openShow ? (
        <DetailBody key={openShow.id} {...props} show={openShow} />
      ) : (
        <DashBody {...props} />
      )}
    </aside>
  )
  return (
    <div className={`panel-slot${dragW !== null ? ' dragging' : ''}`} style={{ width: open ? `calc(${dragW ?? width ? `${dragW ?? width}px` : AUTO} + ${GAP}px)` : 0 }} {...({ inert: open ? undefined : '' } as object)}>
      {open && grip}
      {(open || kept) && body}
    </div>
  )
}

// ── 追番速览(无选中时的默认内容) ────────────────────────────────

function DashBody(props: Props) {
  const { shows, tracking, now, archive, settings, onOpen, onSetWatched, friendsMap } = props
  const preview = !!shows[0]?.upcoming // 下季前瞻
  const tracked = shows.filter((s) => {
    const st = tracking.status[s.id]
    return st === 'watching' || st === 'wish'
  })

  // 撞档:当季看接下来两周实际会不会同时放出;下季还没开播,按常规档位预告
  const conflicts = (() => {
    if (archive) return []
    if (!preview) return clashes(tracked, settings, now)
    const map = new Map<string, { day: number; minutes: number; shows: Show[] }>()
    for (const s of tracked) {
      const slot = slotFor(s, settings, now)
      if (!slot.known) continue
      const k = `${slot.day}:${slot.minutes}`
      const g = map.get(k) ?? { day: slot.day, minutes: slot.minutes, shows: [] }
      g.shows.push(s)
      map.set(k, g)
    }
    return [...map.values()].filter((g) => g.shows.length >= 2).sort((a, b) => a.day - b.day || a.minutes - b.minutes)
  })()

  // 共同追番:我在追 × 好友公开在看
  const mutual = (() => {
    const byFriend = new Map<string, Show[]>()
    for (const s of tracked) {
      const m = friendsMap.get(s.id)
      if (!m) continue
      for (const user of m.keys()) {
        const list = byFriend.get(user) ?? []
        list.push(s)
        byFriend.set(user, list)
      }
    }
    return [...byFriend.entries()].sort((a, b) => b[1].length - a[1].length)
  })()

  // 不再按条数截断:清单在限高滚动区里完整可见(欠得多的番不会凭空消失)
  // 正在点「+1 / 补齐」时顺序先不动:一换位,连点的第二下就落到另一部上了
  const [held, setHeld] = useState<number[] | null>(null)
  const release = useRef(0)
  useEffect(() => () => window.clearTimeout(release.current), [])
  const behindList = [...shows, ...props.carried]
    .map((s) => ({ s, behind: behindCount(s, tracking, now) }))
    .filter((x) => x.behind > 0 || held?.includes(x.s.id))
    .sort((a, b) => (held ? held.indexOf(a.s.id) - held.indexOf(b.s.id) : b.behind - a.behind))
  const idle = tracked.length === 0 && behindList.length === 0 // 没在追的,也没有上一季欠下的
  const bump = (id: number, ep: number) => {
    setHeld(behindList.map((x) => x.s.id))
    window.clearTimeout(release.current)
    release.current = window.setTimeout(() => setHeld(null), 2500)
    onSetWatched(id, ep)
  }

  const upcoming = tracked
    .map((s) => ({ s, nx: nextEpisode(s, now) }))
    .filter((x): x is { s: Show; nx: NonNullable<ReturnType<typeof nextEpisode>> } => x.nx !== null)
    .sort((a, b) => a.nx.t - b.nx.t)

  // 好友动态:公开收藏里最近有进度变化的本季番
  const friendFeed = (() => {
    const items: { user: string; show: Show; ep: number; at: number }[] = []
    for (const show of shows) {
      const m = friendsMap.get(show.id)
      if (!m) continue
      for (const [user, st] of m) {
        const at = st.updatedAt ? Date.parse(st.updatedAt) : NaN
        if (!Number.isNaN(at)) items.push({ user, show, ep: st.ep, at })
      }
    }
    return items.sort((a, b) => b.at - a.at).slice(0, 8)
  })()

  // "周四 22:56":比"1 天后"明确
  const fmtWd = (at: number) => {
    const day = airDay(at, settings)
    return `${at - now > 7 * DAY_MS ? `${day.mo}/${day.d}` : wdFull(day.wd)} ${hhmm(day.minutes)}`
  }

  const openLink = (id: number) => (e: MouseEvent) => {
    e.preventDefault()
    onOpen(id)
  }

  return (
    <div className={`dash${idle ? '' : ' quad'}`}>
      {idle ? (
        <>
          <div className="dash-hint">
            {t('点击课表中的番剧可查看详情。')}
            <br />
            {t('将番剧标为“在看”或“想看”后，此处显示未观看的话数和更新日程。')}
          </div>
          {preview ? (
            <MostWanted {...props} />
          ) : (
            <>
              {!archive && <TodayList {...props} />}
              <TopRated {...props} openLink={openLink} />
            </>
          )}
        </>
      ) : (
        <>
          <div className={`dm-sec cap sec-backlog`}>
            <div className="sec-t">
              {behindList.some((x) => x.behind > 0) ? t('未观看 {n} 话', { n: behindList.reduce((a, x) => a + x.behind, 0) }) : t('未观看')}
            </div>
            {behindList.length === 0 ? (
              <div className="dash-hint">{t('暂无未观看的番剧')}</div>
            ) : (
              <div className="sec-body">
                {behindList.map(({ s, behind }) => {
                  const watched = tracking.watched[s.id] ?? 0
                  const aired = airedEps(s, now)
                  return (
                    <div key={s.id} className="dash-row todo-row">
                      <a href="#" className="nm two" onClick={openLink(s.id)} title={displayName(s)}>
                        <Cover show={s} />
                        <span>
                          <b>{displayName(s)}</b>
                          <i>{behind === 0 ? t('已看至第 {n} 话', { n: watched }) : behind > 1 ? t('第 {a}～{b} 话', { a: watched + 1, b: aired ?? watched + 1 }) : t('第 {n} 话', { n: watched + 1 })}</i>
                        </span>
                      </a>
                      <button className="mini" title={t('将第 {n} 话标为已看', { n: watched + 1 })} aria-label={t('将第 {n} 话标为已看', { n: watched + 1 })} disabled={behind === 0} onClick={() => bump(s.id, watched + 1)}>
                        +1
                      </button>
                      {behind > 1 && aired ? (
                        <button className="all" title={t('将第 {a}～{b} 话标为已看', { a: watched + 1, b: aired })} onClick={() => bump(s.id, aired)}>
                          {t('补齐')}
                        </button>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {!archive && upcoming.length > 0 && (
            <div className={`dm-sec cap sec-sched`}>
              <div className="sec-t">
                {t('更新日程')}
              </div>
              <div className="sec-body">
                {upcoming.map(({ s, nx }, i) => {
                  const [day, hm] = fmtWd(nx.t).split(' ')
                  const same = i > 0 && fmtWd(upcoming[i - 1].nx.t).split(' ')[0] === day
                  return (
                    <div key={s.id} className={`dash-row sched-row${same ? ' same' : ''}`}>
                      <span className="wd">{same ? '' : day}</span>
                      <span className="when" title={relTime(nx.t, now)}>
                        {hm}
                      </span>
                      <a href="#" className="nm" onClick={openLink(s.id)} title={displayName(s)}>
                        {displayName(s)}
                      </a>
                      {epShort(s, nx) ? <span className="nx">{epShort(s, nx)}</span> : null}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </>
      )}

      {!archive && conflicts.length > 0 && (
        <div className="dm-sec sec-conflicts">
          <div className="sec-t">{t('时间冲突')}</div>
          {conflicts.map((c) => (
            <div key={`${c.day}:${c.minutes}`} className="conflict-group">
              <div className="cg-when">
                {wdFull(c.day)} {hhmm(c.minutes)}
              </div>
              {c.shows.map((s) => {
                const behind = behindCount(s, tracking, now)
                const fr = friendsMap.get(s.id)?.size ?? 0
                return (
                  <div key={s.id} className="dash-row">
                    <a href="#" className="nm" onClick={openLink(s.id)} title={displayName(s)}>
                      {displayName(s)}
                    </a>
                    {s.score ? <span className="score">★{s.score.toFixed(1)}</span> : null}
                    {fr > 0 ? <span className="user">{t('好友 {n}', { n: fr })}</span> : null}
                    {behind > 0 ? <span className="behind">-{behind}</span> : null}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      )}

      {mutual.length > 0 && (
        <div className="dm-sec sec-span">
          <div className="sec-t">{t('共同追番')}</div>
          {mutual.map(([user, list]) => (
            <div key={user} className="mutual-row">
              <span className="user">{user}</span>
              <span className="mutual-shows">
                {list.slice(0, 4).map((s, i) => (
                  <span key={s.id}>
                    {i > 0 ? '、' : ''}
                    <a href="#" onClick={openLink(s.id)}>
                      {displayName(s)}
                    </a>
                  </span>
                ))}
                {list.length > 4 ? t('等 {n} 部', { n: list.length }) : ''}
              </span>
            </div>
          ))}
        </div>
      )}

      {friendFeed.length > 0 && (
        <div className="dm-sec sec-span">
          <div className="sec-t">{t('好友动态')}</div>
          {friendFeed.map((f) => (
            <div key={`${f.user}-${f.show.id}`} className="dash-row">
              <span className="user">{f.user}</span>
              <a href="#" className="nm" onClick={openLink(f.show.id)} title={displayName(f.show)}>
                {displayName(f.show)}
              </a>
              <span className="ep">{t('已看至第 {n} 话', { n: f.ep })}</span>
              <span className="ago">{relTime(f.at, now)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** 今天更新:还没有追番记录时最有用的一块 */
function TodayList({ shows, settings, now, onOpen }: Props) {
  const list = airings(shows, airDay(now, settings), 1, settings, now)
  if (list.length === 0) return null
  return (
    <div className="dm-sec">
      <div className="sec-t">
        {t('今日更新')} · {t('{n} 部', { n: list.length })}
      </div>
      {list.map(({ show: s, occ: o, day, aired }) => {
        const mark = epMark(s, o)
        return (
          <button key={`${s.id}-${o.ep}`} className={`today-row${aired ? ' past' : ''}`} onClick={() => onOpen(s.id)}>
            <span className="when">{hhmm(day.minutes)}</span>
            <Cover show={s} />
            <span className="nm">{displayName(s)}</span>
            <span className={mark ? `mark ${mark}` : 'ep'}>{mark ? t(mark === 'final' ? '完结' : '首播') : epShort(s, o)}</span>
          </button>
        )
      })}
    </div>
  )
}

/** 下季最受期待:按 bgm 想看人数排 */
function MostWanted({ shows, onOpen }: Props) {
  const top = shows
    .filter((s) => s.wish)
    .sort((a, b) => (b.wish ?? 0) - (a.wish ?? 0))
    .slice(0, 12)
  if (top.length === 0) return null
  return (
    <div className="dm-sec">
      <div className="sec-t">{t('想看人数排行')}</div>
      {top.map((s) => (
        <button key={s.id} className="today-row" onClick={() => onOpen(s.id)}>
          <Cover show={s} />
          <span className="nm">{displayName(s)}</span>
          <span className="ep">{t('{n} 人想看', { n: s.wish! })}</span>
        </button>
      ))}
    </div>
  )
}

function TopRated(props: Props & { openLink: (id: number) => (e: MouseEvent) => void }) {
  // 按评分人数加权排序(小样本向均值收缩),不足 10 人评分的暂不入榜
  // 当季只排本季新番:长寿番常年霸榜,放进来就看不出这季有什么好看的
  const top = [...props.shows]
    .filter((s) => s.score && (s.ratingTotal === undefined || s.ratingTotal >= MIN_VOTES))
    .filter((s) => props.archive || (s.begin !== undefined && s.begin <= props.now && continuity(s, props.seasonStart) === 'new'))
    .map((s) => ({ s, w: weightedScore(s.score, s.ratingTotal)! }))
    .sort((a, b) => b.w - a.w)
    .slice(0, 6)
  if (top.length === 0) return null
  return (
    <div className="dm-sec">
      <div className="sec-t" title={t('按评分人数加权排序')}>
        {t(props.archive ? '该季评分排行' : '本季新番评分排行')}
      </div>
      {top.map(({ s, w }) => (
        <div key={s.id} className="dash-row">
          <span className="score" title={t('加权评分 {n}', { n: w.toFixed(2) })}>
            ★{s.score!.toFixed(1)}
          </span>
          <a href="#" className="nm" onClick={props.openLink(s.id)}>
            {displayName(s)}
          </a>
          {s.ratingTotal ? <span className="votes">{t('{n} 人', { n: fmtVotes(s.ratingTotal) })}</span> : null}
        </div>
      ))}
    </div>
  )
}

type MiniCalProps = Pick<Props, 'shows' | 'tracking' | 'settings' | 'now'> & {
  selected?: number // 日课表选中的日期,相对今天的天数;周课表不传
  onJumpDay: (offset: number) => void
}

/** 迷你月历:追番的更新日打点,点日期进当天的日课表 */
export function MiniCal({ shows, tracking, settings, now, selected, onJumpDay }: MiniCalProps) {
  const p = airDay(now, settings) // "今天"与跳转偏移和日课表同一套日界
  const daysInMonth = new Date(Date.UTC(p.y, p.mo, 0)).getUTCDate()
  const firstOffset = -(p.d - 1) // 本月 1 号相对今天的偏移
  const headWds = dayOrder(settings.weekStart)
  const first = addDays(p, firstOffset)
  const lead = (first.wd - headWds[0] + 7) % 7

  // 追番更新日打点
  const tracked = shows.filter((s) => isTracked(tracking, s.id))
  const dots = new Set(airings(tracked, first, daysInMonth, settings, now).map((a) => a.day.d))

  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)]
  while (cells.length % 7 !== 0) cells.push(null)

  return (
    <div className="dm-sec sec-minical">
      <div className="sec-t">
        {monthTitle(p.y, p.mo)} {t('· 点击日期查看当天')}
      </div>
      <div className="minical">
        {headWds.map((wd) => (
          <span key={`h${wd}`} className="mc-head">
            {wdShort(wd)}
          </span>
        ))}
        {cells.map((d, i) => {
          if (d === null) return <span key={`e${i}`} className="mc-cell empty" />
          const offset = firstOffset + (d - 1)
          return (
            <button
              key={d}
              className={`mc-cell${offset === 0 ? ' today' : ''}${offset === selected ? ' sel' : ''}`}
              title={dots.has(d) ? t('{mo}月{d}日有追番更新', { mo: p.mo, d }) : undefined}
              onClick={() => onJumpDay(offset)}
            >
              {d}
              {dots.has(d) ? <i className="dot" /> : null}
            </button>
          )
        })}
      </div>
      <div className="mc-legend">
        <i className="dot" /> {t('追番更新日 · 描边：今天')}
        {selected !== undefined ? t(' · 填充：选中日期') : ''}
      </div>
    </div>
  )
}
