/**
 * 统计页的"魔怔"区块:观看节奏(GitHub 贡献图式日历 + 周几×小时)、口味逆风盘、弃番解剖、
 * 追新 vs 补番、冷门指数、口味演变、制作/声优榜、好友重合度。全部纯 HTML/CSS 图表。
 */

import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'
import { coverSrc } from '../lib/api'
import type { CapsuleEvent, LibItem } from '../lib/bgm'
import { computeRhythm } from '../lib/rhythm'
import { TYPE_ORDER, TYPE_VAR, type Catchup, type Deviation, type Drops, type Obscure, type Taste } from '../lib/stats'
import { aggregateStaff, cachedStaff, loadStaffBatch, staffMinutes, type StaffInfo, type StaffRanks } from '../lib/staff'
import { FriendError, fetchFriendLibrary, friendErrorText, overlap, type FriendLib, type Overlap } from '../lib/friends'
import { t, wdFull, wdShort } from '../lib/i18n'

const fmt1 = (n: number | null) => (n === null ? '–' : n.toFixed(1))
const pct = (n: number | null) => (n === null ? '–' : `${Math.round(n * 100)}%`)
const level = (n: number, max: number) => (n <= 0 ? 0 : n <= max * 0.25 ? 1 : n <= max * 0.5 ? 2 : n <= max * 0.75 ? 3 : 4)

/**
 * 元素的内容宽度,随尺寸变化更新;0 = 还没量到。图表在数据到达后才挂载,
 * 所以用回调 ref:元素出现时才开始量,用普通 ref 会错过。
 */
function useWidth() {
  const [el, ref] = useState<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    if (!el) return
    const calc = () => setWidth(el.clientWidth)
    calc()
    const ro = new ResizeObserver(calc)
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return [ref, width] as const
}

/** 让热力格随容器宽度伸缩:cols 列 + 左侧标签 + 间隙 刚好铺满,夹在 [min, max] 之间 */
const cellSize = (width: number, cols: number, labelW: number, min: number, max: number) =>
  width ? Math.max(min, Math.min(max, Math.floor((width - labelW - (cols - 1) * 3) / cols))) : max

/**
 * 柱图下的横轴。每根柱子对应一格,格宽不超过 max(与柱子的最大宽度一致,否则标签逐格偏移)。
 * 放不下时改用 short(空字符串表示这一格不标),仍放不下再隔几个标一个。
 */
export function XAxis({ labels, short = labels, max = 48, every = 1 }: { labels: string[]; short?: string[]; max?: number; every?: number }) {
  const [ref, width] = useWidth()
  const slot = width ? Math.min(max, (width - 30) / labels.length - 2) : max // 30 = 纵轴刻度占的左边距
  const fits = (s: string) => s.length * 5.6 <= slot // 10px 数字的字宽,估计值
  const list = labels.every(fits) ? labels : short
  // 相邻两个标签起点的距离要容得下最长的标签,另留 4px
  const marked = list.flatMap((s, i) => (s ? [i] : []))
  const gap = marked.length > 1 ? (marked[1] - marked[0]) * (slot + 2) : Infinity
  const need = Math.max(0, ...list.map((s) => s.length * 5.6 + 4))
  const step = Math.max(every, Math.ceil(need / gap))
  const shown = new Set(marked.filter((_, i) => i % step === 0))
  return (
    <div className="st-xaxis" ref={ref}>
      {list.map((s, i) => (
        <span key={i}>{shown.has(i) ? s : ''}</span>
      ))}
    </div>
  )
}

export interface BarTipState<K extends string | number = string | number> {
  key: K
  left?: number
  right?: number
}
export type BarTipAction<K extends string | number = string | number> =
  | { type: 'focus'; key: K; left?: number; right?: number }
  | { type: 'blur'; key: K }
  | { type: 'escape' }

/** 按柱形在图表中的左右位置贴边定位提示框，避免窄屏或右半区溢出 */
export function barTipPos(el: { offsetLeft: number; offsetWidth: number; parentElement: { clientWidth: number } | null }): { left?: number; right?: number } {
  const wrap = el.parentElement
  if (!wrap) return { left: 0 }
  if (el.offsetLeft + el.offsetWidth / 2 > wrap.clientWidth / 2)
    return { right: Math.max(0, wrap.clientWidth - el.offsetLeft - el.offsetWidth) }
  return { left: el.offsetLeft }
}

export function barTipReducer<K extends string | number>(state: BarTipState<K> | null, action: BarTipAction<K>): BarTipState<K> | null {
  if (action.type === 'focus') return { key: action.key, left: action.left, right: action.right }
  if (action.type === 'blur') return state?.key === action.key ? null : state
  return null
}

function useBarTip<K extends string | number>() {
  const [tip, dispatch] = useReducer(barTipReducer<K>, null)
  const propsOf = (key: K) => ({
    onFocus: (e: FocusEvent<HTMLElement>) => dispatch({ type: 'focus', key, ...barTipPos(e.currentTarget) }),
    onBlur: () => dispatch({ type: 'blur', key }),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key === 'Escape' && tip) {
        e.preventDefault()
        e.stopPropagation()
        dispatch({ type: 'escape' })
      }
    },
  })
  const style = tip ? (tip.right !== undefined ? { right: tip.right } : { left: tip.left }) : undefined
  return { tip, propsOf, style }
}

/** 直方图和横轴标签。hours:24 小时分布,柱顶不标数 */
export function Histogram({ bars, max, hours }: { bars: { x: ReactNode; n: number; title: string; peak?: boolean }[]; max: number; hours?: boolean }) {
  const { tip, propsOf, style } = useBarTip<number>()
  const active = tip ? bars[tip.key] : null
  return (
    <div className={hours ? 'st-histwrap hours' : 'st-histwrap'}>
      <div className="st-hist">
        {bars.map((b, i) => (
          <div key={i} className={b.peak ? 'b peak' : 'b'} style={{ height: `${(b.n / max) * 100}%` }} title={b.title} tabIndex={0} role="img" aria-label={b.title} {...propsOf(i)}>
            {!hours && b.n > 0 && <span className="v">{b.n}</span>}
          </div>
        ))}
        {active && (
          <div className="st-tip" style={style}>
            <div className="tt">{active.title}</div>
          </div>
        )}
      </div>
      <div className="st-hist-x">
        {bars.map((b, i) => (
          <span key={i}>{b.x}</span>
        ))}
      </div>
    </div>
  )
}

function Kpi({ n, l, s }: { n: string; l: string; s?: string }) {
  return (
    <div className="st-kpi">
      <div className="n">{n}</div>
      <div className="l">
        {l}
        {s ? <span className="s"> · {s}</span> : null}
      </div>
    </div>
  )
}

/** bgm 主页同款封面墙:封面 + 标题两行 + 右上角角标 */
export function CoverGrid({ items, badge }: { items: LibItem[]; badge: (it: LibItem) => string }) {
  return (
    <div className="st-covers">
      {items.map((it) => (
        <a key={it.id} className="st-cover" href={`https://bgm.tv/subject/${it.id}`} target="_blank" rel="noreferrer" title={`${it.nameCn}${it.name && it.name !== it.nameCn ? ` / ${it.name}` : ''}`}>
          <span className="img">
            {it.image ? <img loading="lazy" alt="" {...coverSrc(it.image, '120px')} /> : <span className="ph">{it.nameCn.slice(0, 1)}</span>}
            <span className="badge">{badge(it)}</span>
          </span>
          <span className="t">{it.nameCn}</span>
        </a>
      ))}
    </div>
  )
}

// ── 观看节奏 ──────────────────────────────────────────────────────────

export function RhythmSection({ events, loading, now }: { events: CapsuleEvent[]; loading: boolean; now: number }) {
  const r = useMemo(() => computeRhythm(events, now), [events, now])
  const [calRef, calW] = useWidth()
  const [whRef, whW] = useWidth()
  const cols = Math.ceil(r.days.length / 7)
  const calCell = cellSize(calW, cols, 24, 9, 14)
  const whCell = cellSize(whW, 24, 38, 9, 15)
  if (loading && !events.length) return <div className="st-empty">{t('正在加载观看记录…')}</div>
  if (!events.length) return <div className="st-empty">{t('暂无记录')}</div>
  const max = Math.max(1, ...r.days.map((d) => d.n))
  // 月份标签:某周(列)里出现了 1 号,就在该列标月份
  const monthAt: Record<number, string> = {}
  r.days.forEach((d, i) => {
    if (d.date.endsWith('-01')) monthAt[Math.floor(i / 7)] = String(+d.date.slice(5, 7))
  })
  const whMax = Math.max(1, ...r.weekHour.flat())
  const hours = Array.from({ length: 24 }, (_, h) => r.weekHour.reduce((a, row) => a + row[h], 0))
  const peakMax = Math.max(0, ...hours)
  const hMax = Math.max(1, peakMax)
  const peak = peakMax > 0 ? hours.indexOf(peakMax) : -1
  const gapText = r.medianGapH === null ? '–' : r.medianGapH >= 48 ? t('{n} 天', { n: (r.medianGapH / 24).toFixed(1) }) : t('{n} 小时', { n: r.medianGapH.toFixed(1) })
  return (
    <>
      <div className="st-kpis grid">
        <Kpi n={r.total.toLocaleString()} l={t('记录总数')} s={t('活跃 {n} 天', { n: r.activeDays })} />
        <Kpi n={pct(r.nightRatio)} l={t('深夜观看占比')} s={t('0:00～5:00')} />
        <Kpi n={gapText} l={t('每话观看间隔')} s={t('同一番剧相邻两话的间隔中位数')} />
        <Kpi n={String(r.streakWeeks)} l={t('连续追番周数')} />
        <Kpi n={r.longest ? t('{n} 天', { n: r.longest.days }) : '–'} l={t('最长追番时间')} s={r.longest?.name} />
        <Kpi n={r.busiest ? String(r.busiest.n) : '–'} l={t('单日最多记录')} s={r.busiest?.date} />
      </div>

      <div
        className="hm-scroll"
        ref={calRef}
        tabIndex={0}
        role="region"
        aria-label={t('最近一年观看记录，共 {n} 次，活跃 {d} 天', { n: r.total, d: r.activeDays })}
        style={{ '--hm': `${calCell}px` } as React.CSSProperties}
      >
        <div className="hm-wrap">
          <div className="hm-months" style={{ gridTemplateColumns: `repeat(${cols}, var(--hm))` }}>
            {Array.from({ length: cols }, (_, c) => (
              <span key={c}>{monthAt[c] ? t('{m}月', { m: monthAt[c] }) : ''}</span>
            ))}
          </div>
          <div className="hm-body">
            <div className="hm-wd">
              {Array.from({ length: 7 }, (_, i) => (
                <span key={i}>{i % 2 === 0 ? wdShort(i + 1) : ''}</span>
              ))}
            </div>
            <div className="hm-cal" style={{ gridTemplateColumns: `repeat(${cols}, var(--hm))` }}>
              {r.days.map((d) => (
                <span key={d.date} className={`hm-c l${level(d.n, max)}`} style={{ gridRow: d.wd + 1 }} title={`${d.date} · ${t('{n} 次', { n: d.n })}`} />
              ))}
            </div>
          </div>
          <div className="hm-legend">
            <span>{t('少')}</span>
            {[0, 1, 2, 3, 4].map((l) => (
              <i key={l} className={`hm-c l${l}`} />
            ))}
            <span>{t('多')}</span>
          </div>
        </div>
      </div>

      <div className="st-two">
        <div>
          <div className="st-sub">{t('星期与时段分布')}</div>
          <div
            className="hm-scroll"
            ref={whRef}
            tabIndex={0}
            role="region"
            aria-label={peak >= 0 ? t('星期与时段分布，高峰时段 {h}:00', { h: peak }) : t('星期与时段分布')}
            style={{ '--hm': `${whCell}px` } as React.CSSProperties}
          >
            <div className="wh-wrap">
              <div className="wh-hours">
                <span />
                {Array.from({ length: 24 }, (_, h) => (
                  <span key={h}>{h % 6 === 0 ? h : ''}</span>
                ))}
              </div>
              {r.weekHour.map((row, wd) => (
                <div key={wd} className="wh-row">
                  <span className="wh-wd">{wdFull(wd + 1)}</span>
                  {row.map((n, h) => (
                    <i key={h} className={`hm-c l${level(n, whMax)}`} title={`${wdFull(wd + 1)} ${h}:00 · ${t('{n} 次', { n })}`} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
        <div>
          <div className="st-sub">
            {t('时段分布')}
            {peak >= 0 && <span className="hint">{t('高峰时段 {h}:00', { h: peak })}</span>}
          </div>
          <Histogram hours max={hMax} bars={hours.map((n, h) => ({ x: h % 6 === 0 ? h : '', n, title: `${h}:00 · ${t('{n} 次', { n })}`, peak: peak >= 0 && h === peak }))} />
        </div>
      </div>
    </>
  )
}

// ── 口味逆风盘 ────────────────────────────────────────────────────────

export function DeviationSection({ d }: { d: Deviation }) {
  if (!d.n) return <div className="st-empty">{t('暂无数据')}</div>
  const max = Math.max(1, ...d.hist)
  const labels = ['≤-4', '-3', '-2', '-1', '0', '+1', '+2', '+3', '≥+4']
  const badge = (it: LibItem) => `${it.rate} / ${it.score.toFixed(1)}`
  return (
    <>
      <div className="st-kpis">
        <Kpi n={d.picky === null ? '–' : (d.picky > 0 ? '+' : '') + d.picky.toFixed(2)} l={t('平均评分差')} s={t('我的评分减去全站平均分')} />
        <Kpi n={d.corr === null ? '–' : d.corr.toFixed(2)} l={t('与全站评分的相关系数')} />
        <Kpi n={String(d.n)} l={t('参与对比的番剧')} />
      </div>
      <Histogram max={max} bars={d.hist.map((n, i) => ({ x: labels[i], n, title: `${labels[i]} · ${n}` }))} />
      {d.hidden.length > 0 && (
        <>
          <div className="st-sub">{t('评分高于全站的番剧（我的评分 ≥ 8，相差 ≥ 1.5）')}</div>
          <CoverGrid items={d.hidden} badge={badge} />
        </>
      )}
      {d.contrarian.length > 0 && (
        <>
          <div className="st-sub">{t('评分低于全站的番剧（我的评分 ≤ 5，相差 ≥ 2）')}</div>
          <CoverGrid items={d.contrarian} badge={badge} />
        </>
      )}
    </>
  )
}

// ── 弃番解剖 ─────────────────────────────────────────────────────────

export function DropsSection({ d }: { d: Drops }) {
  if (!d.n) return <div className="st-empty">{t('暂无抛弃的番剧')}</div>
  const max = Math.max(1, ...d.hist)
  return (
    <>
      <div className="st-kpis">
        <Kpi n={String(d.n)} l={t('抛弃数量')} />
        <Kpi n={d.avgEp === null ? '–' : t('第 {n} 话', { n: d.avgEp.toFixed(1) })} l={t('平均抛弃进度')} />
        {d.byLength.map((l) => (
          <Kpi key={l.label} n={pct(l.rate)} l={t('{len} 话番剧的完成率', { len: l.label })} s={t('{n} 部', { n: l.n })} />
        ))}
      </div>
      <div className="st-sub">{t('抛弃时的进度分布')}</div>
      <Histogram max={max} bars={d.hist.slice(1).map((n, i) => ({ x: i === 12 ? '13+' : i + 1, n, title: `${i + 1} · ${n}` }))} />
      {d.byTag.length > 0 && (
        <>
          <div className="st-sub">{t('抛弃率最高的题材（至少 4 部）')}</div>
          <div className="st-tags">
            {d.byTag.map((tg) => (
              <div key={tg.name} className="row">
                <span className="name">{tg.name}</span>
                <span className="track">
                  <span className="bar" style={{ width: `${tg.rate * 100}%`, background: 'var(--st-drop)' }} />
                </span>
                <span className="n">{Math.round(tg.rate * 100)}%</span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  )
}

// ── 追新 vs 补番 ──────────────────────────────────────────────────────

export function CatchupSection({ c }: { c: Catchup }) {
  const { tip, propsOf, style } = useBarTip<number>()
  if (!c.n) return <div className="st-empty">{t('暂无数据')}</div>
  const max = Math.max(1, ...c.debt.map((d) => d.total))
  const active = tip ? c.debt.find((d) => d.y === tip.key) : null
  return (
    <>
      <div className="st-kpis">
        <Kpi n={pct(c.inSeasonRate)} l={t('当季观看率')} s={t('开播后 120 天内看完')} />
        <Kpi n={c.avgLagDays === null ? '–' : t('{n} 天', { n: Math.round(c.avgLagDays) })} l={t('平均看完用时')} s={t('从开播到看完，按收藏更新时间估算')} />
      </div>
      {c.debt.length > 0 && (
        <>
          <div className="st-sub">{t('各年看完的番剧中往年番剧的数量')}</div>
          <div className="st-chart">
            <div className="st-bars small">
              {c.debt.map((d) => {
                const desc = `${d.y} · ${t('看完 {n} 部，其中往年番剧 {m} 部', { n: d.total, m: d.backlog })}`
                return (
                  <div key={d.y} className={tip?.key === d.y ? 'st-bar hov' : 'st-bar'} title={desc} tabIndex={0} role="img" aria-label={desc} {...propsOf(d.y)}>
                    <div className="st-seg" style={{ height: `${((d.total - d.backlog) / max) * 100}%`, background: 'var(--st-done)' }} />
                    {d.backlog > 0 && <div className="st-seg" style={{ height: `${(d.backlog / max) * 100}%`, background: 'var(--st-hold)' }} />}
                  </div>
                )
              })}
              {active && (
                <div className="st-tip" style={style}>
                  <div className="tt">
                    {active.y} · {t('看完 {n} 部，其中往年番剧 {m} 部', { n: active.total, m: active.backlog })}
                  </div>
                </div>
              )}
            </div>
            <XAxis labels={c.debt.map((d) => String(d.y))} />
            <div className="st-legend">
              <span>
                <i style={{ background: 'var(--st-done)' }} />
                {t('当年新番')}
              </span>
              <span>
                <i style={{ background: 'var(--st-hold)' }} />
                {t('往年番剧')}
              </span>
            </div>
          </div>
        </>
      )}
    </>
  )
}

// ── 冷门指数 ─────────────────────────────────────────────────────────

export function ObscureSection({ o }: { o: Obscure }) {
  if (o.medianTotal === null) return <div className="st-empty">{t('暂无数据')}</div>
  return (
    <>
      <div className="st-kpis">
        <Kpi n={o.medianTotal.toLocaleString()} l={t('看过番剧的收藏人数中位数')} />
      </div>
      <div className="st-sub">{t('收藏人数最少的番剧')}</div>
      <CoverGrid items={o.list} badge={(it) => t('{n} 人', { n: it.total.toLocaleString() })} />
    </>
  )
}

// ── 口味演变 ─────────────────────────────────────────────────────────

const TASTE_COLORS = [...TYPE_ORDER.map((ty) => TYPE_VAR[ty]), 'var(--text-subtle)']

export function TasteSection({ ts }: { ts: Taste }) {
  const { tip, propsOf, style } = useBarTip<number>()
  if (!ts.rows.length) return <div className="st-empty">{t('暂无数据')}</div>
  const names = [...ts.tags, t('其他')]
  const active = tip ? ts.rows.find((r) => r.y === tip.key) : null
  return (
    <div className="st-chart">
      <div className="st-bars small pct">
        {ts.rows.map((r) => {
          const desc = `${r.y} · ${names.map((n, i) => `${n} ${Math.round((r.counts[i] / r.total) * 100)}%`).join(' · ')}`
          return (
            <div key={r.y} className={tip?.key === r.y ? 'st-bar hov' : 'st-bar'} title={desc} tabIndex={0} role="img" aria-label={desc} {...propsOf(r.y)}>
              {r.counts.map((n, i) => n > 0 && <div key={i} className="st-seg" style={{ height: `${(n / r.total) * 100}%`, background: TASTE_COLORS[i] }} />)}
            </div>
          )
        })}
        {active && (
          <div className="st-tip" style={style}>
            <div className="tt">{active.y}</div>
            {names.map(
              (n, i) =>
                active.counts[i] > 0 && (
                  <div key={n}>
                    <i style={{ background: TASTE_COLORS[i] }} />
                    {n} {Math.round((active.counts[i] / active.total) * 100)}%
                  </div>
                ),
            )}
          </div>
        )}
      </div>
      <XAxis labels={ts.rows.map((r) => String(r.y))} max={40} />
      <div className="st-legend">
        {names.map((n, i) => (
          <span key={n}>
            <i style={{ background: TASTE_COLORS[i] }} />
            {n}
          </span>
        ))}
      </div>
    </div>
  )
}

// ── 制作 / 声优榜(按需拉取)────────────────────────────────────────────

export function StaffSection({ items }: { items: LibItem[] }) {
  const targets = useMemo(
    () => items.filter((it) => it.type === 2 || it.type === 3).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')).slice(0, 300),
    [items],
  )
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [fetched, setFetched] = useState<Map<number, StaffInfo>>(() => new Map())
  const [failed, setFailed] = useState<Set<number>>(() => new Set())
  const cached = useMemo(() => {
    const m = new Map<number, StaffInfo>()
    for (const it of targets) {
      const hit = cachedStaff(it.id)
      if (hit) m.set(it.id, hit)
    }
    return m
  }, [targets])
  const got = useMemo(() => {
    if (!fetched.size) return cached
    if (!cached.size) return fetched
    const m = new Map(cached)
    for (const [id, info] of fetched) m.set(id, info)
    return m
  }, [cached, fetched])
  const ranks = useMemo(() => (got.size ? aggregateStaff(items, got) : null), [items, got]) // 收藏刷新后按新的算
  const todo = useMemo(() => targets.filter((it) => !got.has(it.id) || failed.has(it.id)), [targets, got, failed])
  const minutes = useMemo(() => (!progress && todo.length ? staffMinutes(todo.map((it) => it.id)) : 0), [progress, todo])
  const alive = useRef(true)
  const abortRef = useRef<AbortController | null>(null)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      abortRef.current?.abort()
    }
  }, [])
  const run = async (list: LibItem[]) => {
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    setFailed(new Set())
    setProgress({ done: 0, total: list.length })
    const res = await loadStaffBatch(
      list.map((it) => it.id),
      {
        alive: () => alive.current && !ac.signal.aborted,
        initial: got,
        signal: ac.signal,
        onProgress: (done, total) => setProgress({ done, total }),
        onBatch: (all) => setFetched(all),
      },
    )
    if (!alive.current || ac.signal.aborted) return
    setFailed(res.missed)
    setFetched(res.got)
    setProgress(null)
  }
  if (!targets.length) return <div className="st-empty">{t('暂无数据')}</div>
  const col = (title: string, rows: StaffRanks['studios'], link?: (id?: number) => string | undefined) => (
    <div className="st-rank">
      <div className="st-sub">{title}</div>
      {rows.length ? (
        rows.map((r, i) => (
          <div key={r.name} className="row">
            <span className="i">{i + 1}</span>
            {link?.(r.id) ? (
              <a className="name" href={link(r.id)} target="_blank" rel="noreferrer">
                {r.name}
              </a>
            ) : (
              <span className="name">{r.name}</span>
            )}
            <span className="n">{t('{n} 部', { n: r.n })}</span>
            <span className="avg">{r.avg === null ? '' : fmt1(r.avg)}</span>
          </div>
        ))
      ) : (
        <div className="st-empty">{t('暂无数据')}</div>
      )}
    </div>
  )
  return (
    <>
      {!progress && !failed.size && todo.length > 0 && (
        <div className="st-notice-row set-note">
          <span>
            {minutes
              ? t('将从 Bangumi 加载 {n} 部番剧的制作和角色信息，预计需要约 {m} 分钟，结果缓存 30 天', { n: todo.length, m: minutes })
              : t('将从 Bangumi 加载 {n} 部番剧的制作和角色信息，预计不到 1 分钟，结果缓存 30 天', { n: todo.length })}
          </span>
          <button className="iconbtn accent" onClick={() => run(todo)}>
            {t('开始统计')}
          </button>
        </div>
      )}
      {progress && progress.done < progress.total && <div className="st-note">{t('已加载 {a}/{b}', { a: progress.done, b: progress.total })}</div>}
      {failed.size > 0 && (
        <div className="st-notice-row set-note">
          <span>{t('{n} 部番剧的信息无法加载，以下结果不包含这些番剧', { n: failed.size })}</span>
          <button className="iconbtn" onClick={() => run(todo)}>
            {t('重试')}
          </button>
        </div>
      )}
      {ranks && (
        <div className="st-three">
          {col(t('制作公司'), ranks.studios)}
          {col(t('导演'), ranks.directors)}
          {col(t('声优（主角、配角）'), ranks.actors, (id) => (id ? `https://bgm.tv/person/${id}` : undefined))}
        </div>
      )}
      {ranks && <div className="st-note">{t('最右列为我对这些番剧的平均评分')}</div>}
    </>
  )
}

// ── 好友重合度 ───────────────────────────────────────────────────────

export function FriendsSection({ items, friends }: { items: LibItem[]; friends: string[] }) {
  const [res, setRes] = useState<Record<string, FriendLib | 'loading' | FriendError['kind']>>({}) // 存原始收藏,重合度按我当前的收藏现算
  const myIndex = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const cacheRef = useRef<{ index: Map<number, LibItem>; map: Map<string, { lib: FriendLib; out: Overlap }> }>({ index: myIndex, map: new Map() })
  const overlaps = useMemo(() => {
    if (cacheRef.current.index !== myIndex) cacheRef.current = { index: myIndex, map: new Map() }
    const cache = cacheRef.current.map
    const next: Record<string, Overlap> = {}
    for (const u of friends) {
      const r = res[u]
      if (!r || typeof r !== 'object') continue
      const hit = cache.get(u)
      if (hit && hit.lib === r) {
        next[u] = hit.out
      } else {
        const out = overlap(myIndex, r, u)
        cache.set(u, { lib: r, out })
        next[u] = out
      }
    }
    return next
  }, [myIndex, friends, res])
  if (!friends.length) return <div className="st-empty">{t('在“设置 > 好友”中添加好友后，可计算评分相似度')}</div>
  const calc = async (u: string) => {
    setRes((r) => ({ ...r, [u]: 'loading' }))
    try {
      const lib = await fetchFriendLibrary(u)
      setRes((r) => ({ ...r, [u]: lib }))
    } catch (e) {
      setRes((r) => ({ ...r, [u]: e instanceof FriendError ? e.kind : 'network' }))
    }
  }
  return (
    <table className="st-table">
      <thead>
        <tr>
          <th>{t('好友')}</th>
          <th className="num">{t('共同收藏')}</th>
          <th className="num">{t('共同看过')}</th>
          <th className="num">{t('评分相似度')}</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {friends.map((u) => {
          const r = res[u]
          const o: Overlap | null = overlaps[u] ?? null
          return (
            <tr key={u}>
              <td>
                <a href={`https://bgm.tv/user/${u}`} target="_blank" rel="noreferrer">
                  {u}
                </a>
              </td>
              <td className="num">{o ? o.common : '–'}</td>
              <td className="num">{o ? o.commonDone : '–'}</td>
              <td className="num" title={o ? t('共同评分 {n} 部', { n: o.ratedBoth }) : ''}>
                {o ? (o.corr === null ? t('样本不足') : o.corr.toFixed(2)) : '–'}
              </td>
              <td>
                {o ? (
                  o.partial && <span className="st-note">{t('对方收藏较多，每种状态只统计最近 1000 部')}</span>
                ) : (
                  <>
                    {(r === 'private' || r === 'network') && <span className="st-note">{t(friendErrorText(r))} </span>}
                    <button className="iconbtn" disabled={r === 'loading'} onClick={() => calc(u)}>
                      {r === 'loading' ? '…' : r ? t('重试') : t('计算')}
                    </button>
                  </>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
