/**
 * 放送日程:「第 N 集什么时候播」只在这里回答。周 / 日 / 月视图、详情、欠集、撞档、导出的日历都用它。
 *
 * 一集的时刻按顺序取:
 *   1. 逐集记录(airFix.epDates,bgm.wiki 每日同步或人工校正)
 *   2. 推算:整批先行 / 锚点周更 / 首播 + 每周一集
 *   3. 推算再按「当前规律」修正(见 ruleOf)
 *
 * 逐集记录只收与「首播 + 每周一集」相差 30 分钟以上的集,相符的不写。所以没有记录有两种可能:
 * 与推算相符,或来源漏记。夹在记录中间的缺口按相符算;最后一条记录以后多半是来源不再更新
 * (2026-12 的数据里,仍在播而记录中断的番几乎都是这样),跟随中断前多数一致的规律。
 */

import type { Show } from '../types'
import { DAY_MS } from './time'

/** 一次放出:ep..epEnd 集于 t 时刻(整批先行时 epEnd > ep) */
export interface Occurrence {
  ep: number
  epEnd: number
  t: number
}

/** 规律按最近几话的多数定;相差这么多以内算同一时刻 */
const WINDOW = 5
const SAME_MS = 30 * 60_000

const parseAt = (iso: string | undefined): number | null => {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isNaN(t) ? null : t
}

/**
 * 线性推导的相位对齐:begin 定集数,broadcast 锚点定"周几几点"。
 * 长篇换档后 bangumi-data 会更新 broadcast(柯南 begin=1996 年周一档,
 * 锚点=2009 年周六 18:00),把 begin 相位的推导时刻平移到锚点相位的最近时刻。
 */
const alignPhase = (t: number, anchor: number, period: number) => t + wrap(anchor - t, period)
/** 折到 (-period/2, period/2] */
function wrap(d: number, period: number): number {
  const m = ((d % period) + period) % period
  return m <= period / 2 ? m : m - period
}

class Plan {
  /**
   * 0 = 只放一次:bangumi-data 的 P0D(特别篇、整季同时上架),所有集都在首播那一刻。
   * "首播 + (N-1) × 周期"永远停在原地,按集往后推没有尽头,所以集数未知时按 1 集算(见 total)。
   */
  readonly period: number
  readonly exact = new Map<number, number>()
  readonly recorded: number[] // 有记录的集号,升序
  readonly total: number | undefined
  /** 分段推算:从 from 集起,第 from 集在 at,此后每周期一集 */
  private readonly segs: { from: number; at: number }[] = []
  private readonly advance: { eps: number; at: number } | null
  private readonly pad: number // 实际集号与推算集号最多差几个周期
  readonly shift: number = 0 // 当前规律相对推算的偏移,用在最后一条记录以后

  constructor(private readonly s: Show) {
    const f = s.airFix
    this.period = Math.max(0, s.periodDays) * DAY_MS
    for (const [k, iso] of Object.entries(f?.epDates ?? {})) {
      const t = parseAt(iso)
      if (Number(k) > 0 && t !== null) this.exact.set(Number(k), t)
    }
    this.recorded = [...this.exact.keys()].sort((a, b) => a - b)

    const scheduled = this.recorded.at(-1) ?? 0
    // 已经排出比总集数更靠后的集,说明条目写的话数过时了(《罗梅莉亚战记》写 12 集却排到 14),
    // 当作不知道 —— 不然最后几集会从课表上消失,前面某集还被误标成最终话。
    this.total = f?.eps || (s.epsTotal && s.epsTotal >= scheduled ? s.epsTotal : this.period ? undefined : Math.max(1, scheduled))

    const at = parseAt(f?.advanceAt) ?? s.begin ?? null
    this.advance = f?.advanceEps && at !== null ? { eps: f.advanceEps, at } : null
    if (s.begin) this.segs.push({ from: 1, at: s.begin })
    const anchor = parseAt(f?.anchorAt)
    if (f?.anchorEp != null && anchor !== null) this.segs.push({ from: f.anchorEp, at: anchor })
    if (!this.segs.length) this.fromRecords()

    let off = 0
    for (const [ep, t] of this.exact) off = Math.max(off, Math.abs(t - (this.guess(ep) ?? t)))
    this.pad = this.period ? Math.ceil(off / this.period) + 2 : 0
    if (this.period) this.shift = this.ruleOf()
  }

  /** 没有首播时刻,但最近两条记录正好隔着周期:从它们往后推 */
  private fromRecords() {
    const [a, b] = this.recorded.slice(-2)
    if (b === undefined || !this.period) return
    const gap = this.exact.get(b)! - this.exact.get(a)!
    if (Math.abs(gap - (b - a) * this.period) <= SAME_MS) this.segs.push({ from: b, at: this.exact.get(b)! })
  }

  /** 推算的时刻,不看逐集记录 */
  private guess(ep: number): number | null {
    if (this.advance && ep <= this.advance.eps) return this.advance.at
    const seg = this.segs.filter((x) => ep >= x.from).pop()
    if (!seg) return null
    const { broadcastAt } = this.s
    const t = seg.at + (ep - seg.from) * this.period
    if (broadcastAt === undefined || seg.at !== this.s.begin) return t
    return this.period ? alignPhase(t, broadcastAt, this.period) : broadcastAt
  }

  /**
   * from 之后没有记录的一串集往后推几个周期:停播一周后,下一集不会和上一集撞在一起。
   * 推算(加上 shift)比上一集还早、或离得不到半个周期,就往后挪整数个周期。
   */
  private push(from: number, fromAt: number, shift: number): number {
    const next = this.guess(from + 1)
    if (next === null) return 0
    return Math.max(0, Math.ceil((fromAt + this.period / 2 - next - shift) / this.period)) * this.period
  }

  /** ep 之前最近一条有记录的集,没有返回 0 */
  private before(ep: number): number {
    let prev = 0
    for (const x of this.recorded) if (x < ep) prev = x
    return prev
  }

  time(ep: number): number | null {
    const known = this.exact.get(ep)
    if (known !== undefined) return known
    const g = this.guess(ep)
    if (g === null || !this.period || (this.advance && ep <= this.advance.eps)) return g
    const prev = this.before(ep)
    const shift = ep > (this.recorded.at(-1) ?? 0) ? this.shift : 0
    return g + shift + (prev ? this.push(prev, this.exact.get(prev)!, shift) : 0)
  }

  /** 最后一条记录往前五话,多数一致的偏移。只有一条记录说明不了规律变了(提前上架、特别时段),仍按推算。 */
  private ruleOf(): number {
    const last = this.recorded.at(-1) ?? 0
    const votes: { off: number; recorded: boolean }[] = []
    for (let ep = Math.max(1, (this.advance?.eps ?? 0) + 1, last - WINDOW + 1); ep <= last; ep++) {
      const [t, g] = [this.time(ep), this.guess(ep)]
      if (t !== null && g !== null) votes.push({ off: t - g, recorded: this.exact.has(ep) })
    }
    // 先看「周几几点」:停播几周只改日期,不改时段
    const near = (a: number, b: number) => Math.abs(wrap(a - b, this.period)) <= SAME_MS
    const group = votes.map((v) => votes.filter((u) => near(u.off, v.off))).sort((a, b) => b.length - a.length)[0]
    if (!group || group.length * 2 <= votes.length) return 0
    // 再在里面取最常见的偏移,次数一样取最近的
    let best = 0
    let most = 0
    for (const v of group) {
      const n = group.filter((u) => Math.abs(u.off - v.off) <= SAME_MS).length
      if (n >= most) [best, most] = [v.off, n]
    }
    const seen = group.filter((u) => u.recorded && Math.abs(u.off - best) <= SAME_MS).length
    return Math.abs(best) <= SAME_MS || seen < 2 ? 0 : best
  }

  /**
   * 常规档位:按当前规律,离 now 最近的一次会在什么时候;已经播完的取播完那时。没有规律返回 null。
   * 要落在那段日子附近,换算成当地几点才对(夏令时;老番首播那年的时区也可能和现在不同)。
   */
  regular(now: number): number | null {
    const g = this.guess(Math.max(this.recorded.at(-1) ?? 1, (this.advance?.eps ?? 0) + 1, this.segs.at(-1)?.from ?? 1))
    if (g === null || !this.period) return g
    const last = this.total ? this.time(this.total) : this.s.end
    const near = last && last < now ? last : Math.max(now, this.time(1) ?? now)
    const at = g + this.shift
    return at + Math.round((near - at) / this.period) * this.period
  }

  hasTime = () => this.exact.size > 0 || this.segs.length > 0 || this.advance !== null

  /** 排不排这一集:不超过总集数;标了完结日的,不排到完结以后 */
  has(ep: number): boolean {
    if (this.total && ep > this.total) return false
    if (this.exact.has(ep) || !this.s.end || !this.period) return true
    const limit = this.s.end + this.period / 2
    const last = this.recorded.at(-1) ?? 0
    // 逐集记录排到了完结日以后:完结日不可信,听总集数的;总集数也没有,就只认记录,不无限往后推
    if (last && this.exact.get(last)! > limit) return !!this.total || ep < last
    // 总集数已知时,停播顺延出来的最后几集仍然算数
    return (this.time(ep) ?? Infinity) <= limit || (!!this.total && (this.guess(ep) ?? Infinity) <= limit)
  }

  /** 时刻 t 前后可能涉及的集号范围 */
  range(lo: number, hi: number): [number, number] {
    const known = [this.advance?.eps ?? 0, this.recorded.at(-1) ?? 0]
    if (!this.period) return [1, Math.max(this.total ?? 1, ...known)]
    const at = (t: number) => this.segs.map((x) => x.from + Math.floor((t - x.at) / this.period))
    const end = Math.max(...known, ...at(hi).map((n) => n + this.pad))
    const start = Math.min(...known, ...at(lo).map((n) => n - this.pad))
    return [Math.max(1, start), Math.min(end, this.total ?? Infinity)]
  }
}

const plans = new WeakMap<Show, Plan>()
function planOf(s: Show): Plan {
  let p = plans.get(s)
  if (!p) plans.set(s, (p = new Plan(s)))
  return p
}

/** 总集数(校正优先);不知道返回 undefined。只放一次又不知道集数的按 1 集。 */
export const totalEps = (s: Show): number | undefined => planOf(s).total

/** 第 ep 集的播出时刻;无法推导返回 null */
export const epTime = (s: Show, ep: number): number | null => planOf(s).time(ep)

/** 常规档位所在的时刻,只有「周几几点」有意义;不知道返回 null */
export const regularTime = (s: Show, now: number): number | null => planOf(s).regular(now)

/** 有没有任何一集知道时刻 */
export const hasTime = (s: Show): boolean => planOf(s).hasTime()

/**
 * 集号可信:开播 400 天以上又不知总集数的长篇,按周数折算出的"第 2987 集"不算数。
 * 有逐集记录或锚点的例外;只写了备注、链接的校正不算依据。
 */
export function epCountable(s: Show, at: number): boolean {
  const p = planOf(s)
  return !s.begin || !!p.total || at - s.begin <= 400 * DAY_MS || p.recorded.length > 0 || (s.airFix?.anchorEp != null && !!s.airFix.anchorAt)
}

/** 已播到的最大集号(0 = 还没开播);没有任何规则、或集号不可信返回 undefined */
export function airedCount(s: Show, now: number): number | undefined {
  const p = planOf(s)
  if (!p.hasTime() || !epCountable(s, now)) return undefined
  for (let ep = p.range(now, now)[1]; ep > 0; ep--) {
    const t = p.time(ep)
    if (t !== null && t <= now && p.has(ep)) return ep
  }
  return 0
}

/** now 之后的下一次放出(含整批);完结或无法推导返回 null。长寿番的集号只是推算,显示前先问 epCountable。 */
export function nextEpisode(s: Show, now: number): Occurrence | null {
  const p = planOf(s)
  const [from, to] = p.range(now, now)
  let best: Occurrence | null = null
  for (let ep = from; ep <= Math.max(to, 1) + 1; ep++) {
    const t = p.time(ep)
    if (t !== null && t > now && p.has(ep) && (!best || t < best.t)) best = { ep, epEnd: ep, t }
  }
  while (best && p.has(best.epEnd + 1) && p.time(best.epEnd + 1) === best.t) best.epEnd++
  return best
}

/** [lo, hi] 时间窗内的所有放出,按时刻排序;同刻连续集合并为单条 */
export function occurrencesBetween(s: Show, lo: number, hi: number): Occurrence[] {
  const p = planOf(s)
  const raw: Occurrence[] = []
  const [from, to] = p.range(lo, hi)
  for (let ep = from; ep <= to; ep++) {
    const t = p.time(ep)
    if (t !== null && t >= lo && t <= hi && p.has(ep)) raw.push({ ep, epEnd: ep, t })
  }
  raw.sort((a, b) => a.t - b.t || a.ep - b.ep)
  const out: Occurrence[] = []
  for (const r of raw) {
    const last = out.at(-1)
    if (last && last.t === r.t && r.ep === last.epEnd + 1) last.epEnd = r.ep
    else out.push(r)
  }
  return out
}

/** 已完结:最后一集已播。不知道总集数的看完结日;都没有的不算完结。 */
export function hasEnded(s: Show, now: number): boolean {
  const p = planOf(s)
  if (p.total) {
    let ep = p.total
    while (ep > 1 && !p.has(ep)) ep-- // 完结日比总集数先到
    const t = p.time(ep)
    if (t !== null) return t < now
  }
  return !!s.end && s.end < now && nextEpisode(s, now) === null
}

/** 集数标签:"03" 或 "01-06" */
export function epLabel(o: Occurrence): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return o.epEnd > o.ep ? `${p(o.ep)}-${p(o.epEnd)}` : p(o.ep)
}
