/**
 * 判断同一部番在本机和 bgm 上的记录哪一方较新。纯函数,不访问网络。
 *
 * 状态、进度、评分、标签、吐槽、私密六项分别比较。每个账号保存一份“上次双方一致时的内容”(基准),
 * 本机修改时间另存于 Tracking.edited:
 *  - 只有一方与基准不同:该方较新。
 *  - 双方都与基准不同:bgm 的时间晚于本机修改时间时,bgm 较新;否则无法判断,
 *    进度取较大值,标签合并,私密取“私密”,状态、评分、吐槽由用户选择,选择前双方内容都不改变。
 *  - 没有基准(首次连接、旧版数据、导入的备份):只有一方有内容时使用该方,双方都有时按上一条处理。
 *
 * bgm 的更新时间只能证明在该时刻修改过,不能证明此后没有修改。本站写回也会更新这个时间,
 * 因此它必须同时晚于本机修改时间和上次写回时间,才能作为 bgm 较新的依据。
 */
import type { CollectMemo, Tracking, WatchStatus } from '../types'
import type { PushPatch } from './outbox'
import { saveItem } from './storage'

export const FIELDS = ['type', 'ep', 'rate', 'tags', 'comment', 'private'] as const
export type Field = (typeof FIELDS)[number]

/** 一条收藏。type 0 = 没收藏,4 = 搁置(课表按未追显示) */
export interface Row {
  type: number
  ep: number
  rate: number
  tags: string[]
  comment: string
  private: boolean
}
/** bgm 上的一条,at = 收藏的更新时刻(ms,0 = 不知道) */
export type RemoteRow = Row & { at: number }
const NONE: RemoteRow = { type: 0, ep: 0, rate: 0, tags: [], comment: '', private: false, at: 0 }

export const STATUS_TO_TYPE: Record<WatchStatus, number> = { wish: 1, done: 2, watching: 3, dropped: 5 }
export const TYPE_TO_STATUS: Record<number, WatchStatus | undefined> = { 1: 'wish', 2: 'done', 3: 'watching', 5: 'dropped' }

/** 本机时钟与 bgm 可能有误差,相差 5 分钟以内不判断先后(估计值) */
const CLOCK_SLACK = 5 * 60_000
/** v0 接口一次最多接受 10 个标签 */
export const MAX_TAGS = 10

// ── 基准 ────────────────────────────────────────────────────────

/** 53 位散列,只用于判断内容是否变化 */
function hash(s: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57]
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}
const empty = (v: Row[Field]) => !v || (Array.isArray(v) && !v.length)
/** 一项内容的摘要。内容为空时返回空字符串;标签的顺序不影响结果。 */
const digest = (id: number, f: Field, v: Row[Field]): string => (empty(v) ? '' : hash(`${id}:${f}:${JSON.stringify(Array.isArray(v) ? [...v].sort() : v)}`))
const digestAll = (id: number, r: Row) => FIELDS.map((f) => digest(id, f, r[f]))

/** 条目 → [六项的摘要…, 上次写回的时刻]。断开账号后仍需保留基准,所以只存摘要,不存私密内容。 */
type Entries = Record<number, (string | number)[]>

export class Ledger {
  private entries: Entries
  constructor(private username: string) {
    try {
      this.entries = JSON.parse(localStorage.getItem(this.key) ?? '{}') ?? {}
    } catch {
      this.entries = {}
    }
  }
  private get key() {
    return `btt:bgm:base:${this.username}`
  }
  save = () => saveItem(this.key, JSON.stringify(this.entries))
  has = (id: number) => id in this.entries
  ids = () => Object.keys(this.entries).map(Number)
  drop = (id: number) => void delete this.entries[id]
  /** 该项是否与基准相同;没有基准时返回 undefined */
  matches(id: number, f: Field, v: Row[Field]): boolean | undefined {
    const e = this.entries[id]?.[FIELDS.indexOf(f)]
    return e === undefined || e === '?' ? undefined : e === digest(id, f, v)
  }
  agree(id: number, f: Field, v: Row[Field]) {
    const e = (this.entries[id] ??= [...FIELDS.map(() => '?'), 0])
    e[FIELDS.indexOf(f)] = digest(id, f, v)
  }
  wrote(id: number, at: number) {
    if (this.entries[id]) this.entries[id][FIELDS.length] = at
  }
  wroteAt = (id: number) => Number(this.entries[id]?.[FIELDS.length] ?? 0)
  /** 整条收藏的摘要,取消追番时用来记录当时 bgm 的内容;任何一项没有基准时返回 undefined */
  whole(id: number): string | undefined {
    const e = this.entries[id]?.slice(0, FIELDS.length)
    return e && !e.includes('?') ? e.join('.') : undefined
  }
  static whole = (id: number, r: Row) => digestAll(id, r).join('.')
  /** 导入备份后本机内容可能早于基准,原基准不能再用于判断新旧,需要清除 */
  static forget(username: string) {
    localStorage.removeItem(new Ledger(username).key)
  }
}

// ── 本机记录 ←→ Row ─────────────────────────────────────────────

export const localRow = (t: Tracking, id: number): Row => ({
  type: t.status[id] ? STATUS_TO_TYPE[t.status[id]] : 0,
  ep: t.watched[id] ?? 0,
  rate: t.rates[id] ?? 0,
  tags: t.memos[id]?.tags ?? [],
  comment: t.memos[id]?.comment ?? '',
  private: t.memos[id]?.private ?? false,
})

/** 直接修改传入的记录;调用方须先用 copy 复制 */
function writeRow(t: Tracking, id: number, r: Row) {
  const put = <V>(m: Record<number, V>, v: V | undefined) => (v ? (m[id] = v) : delete m[id])
  put(t.status, TYPE_TO_STATUS[r.type])
  put(t.watched, r.ep)
  put(t.rates, r.rate)
  const memo: CollectMemo = {}
  if (r.tags.length) memo.tags = r.tags
  if (r.comment) memo.comment = r.comment
  if (r.private) memo.private = true
  put(t.memos, Object.keys(memo).length ? memo : undefined)
}

const copy = (t: Tracking): Tracking => ({
  ...t,
  status: { ...t.status }, watched: { ...t.watched }, rates: { ...t.rates }, memos: { ...t.memos }, edited: { ...t.edited }, cancelled: { ...t.cancelled },
})

// ── 比较 ────────────────────────────────────────────────────────

export interface Conflict {
  id: number
  field: 'type' | 'rate' | 'tags' | 'comment'
  local: Row[Field]
  remote: Row[Field] // type 为 0 表示 bgm 上的收藏已删除
}

export interface Remote {
  rows: Record<number, RemoteRow>
  partial: boolean // 未完整读取,缺少的条目不能视为已删除
}
/** 出现分歧时才单独查询的信息 */
export interface Probe {
  epAt: Record<number, number> // 单集标记的最近更新时刻(ms);无法查询时为 0
  gone: Set<number> // 单独查询后确认不在收藏中的条目
}
export const NO_PROBE: Probe = { epAt: {}, gone: new Set() }

export interface Outcome {
  tracking: Tracking
  /** 需要写回的内容。cur = 写回时 bgm 上应有的收藏状态 */
  pushes: Map<number, { patch: PushPatch; cur: number }>
  conflicts: Conflict[]
  needEpAt: number[]
  needGone: number[]
}

/** 比较全部条目。会直接修改 ledger,由调用方保存;need* 列出需要单独查询的条目,查询后应再次比较。 */
export function reconcile(tracking: Tracking, remote: Remote, ledger: Ledger, probe: Probe, now: number): Outcome {
  const t = copy(tracking)
  const out: Outcome = { tracking: t, pushes: new Map(), conflicts: [], needEpAt: [], needGone: [] }
  const ids = new Set([...Object.keys(remote.rows), ...Object.keys(t.status), ...Object.keys(t.cancelled)].map(Number).concat(ledger.ids()))
  for (const id of ids) {
    const r = remote.rows[id]
    if (t.cancelled[id] && !t.status[id]) {
      if (!r) {
        if (!remote.partial) delete t.cancelled[id] // bgm 上也已没有这条收藏,取消记录不再需要
        continue
      }
      if (!reopened(t, id, r, ledger)) {
        if (t.cancelled[id].was === undefined) t.cancelled[id] = { ...t.cancelled[id], was: Ledger.whole(id, r) }
        for (const f of FIELDS) ledger.agree(id, f, r[f])
        continue
      }
      delete t.cancelled[id]
      ledger.agree(id, 'type', 0) // 使状态按 bgm 新标记的内容处理
    } else if (t.cancelled[id]) delete t.cancelled[id]
    if (r) compare(out, id, r, ledger, probe, now)
    else missing(out, id, remote.partial, ledger, probe)
  }
  return out
}

/** 取消追番后 bgm 上的内容又有修改,例如重新标记,此时应恢复显示 */
function reopened(t: Tracking, id: number, r: RemoteRow, ledger: Ledger): boolean {
  const { at, was } = t.cancelled[id]
  return (was !== undefined && was !== Ledger.whole(id, r)) || r.at > Math.max(at, ledger.wroteAt(id)) + CLOCK_SLACK
}

function compare(out: Outcome, id: number, r: RemoteRow, ledger: Ledger, probe: Probe, now: number) {
  const t = out.tracking
  const before = localRow(t, id)
  const l = { ...before }
  const edited = { ...t.edited[id] }
  const next: Row = { ...l }
  const patch: PushPatch = {}
  const take = (f: Field, v: Row[Field]) => ((next as any)[f] = v)
  const settled = (f: Field) => {
    ledger.agree(id, f, r[f])
    delete edited[f]
  }

  // 本机没有状态:搁置的条目不显示;状态缺失且没有取消记录的,是在旧版本中取消的
  if (!l.type) {
    if (ledger.matches(id, 'type', r.type) && r.type !== 4) {
      t.cancelled[id] = { at: edited.type ?? now, was: Ledger.whole(id, r) }
      return
    }
    settled('type')
    take('type', r.type)
    l.type = r.type
  }

  for (const f of FIELDS) {
    const [a, b] = [l[f], r[f]]
    if (digest(id, f, a) === digest(id, f, b)) {
      settled(f)
      continue
    }
    const [mine, theirs] = [ledger.matches(id, f, a), ledger.matches(id, f, b)]
    const known = mine !== undefined && theirs !== undefined
    const lNew = known ? !mine : !empty(a) || edited[f] !== undefined
    const rNew = known ? !theirs : !empty(b)
    if (!lNew) {
      take(f, b)
      settled(f)
      continue
    }
    let want = a
    if (rNew) {
      if (f === 'ep' && edited.ep !== undefined && probe.epAt[id] === undefined) out.needEpAt.push(id)
      const at = f === 'ep' ? (probe.epAt[id] ?? 0) : r.at
      if (edited[f] !== undefined && at > Math.max(edited[f]!, ledger.wroteAt(id)) + CLOCK_SLACK) {
        take(f, b)
        settled(f)
        continue
      }
      const both = merged(f, a, b)
      if (both === undefined) {
        out.conflicts.push({ id, field: f as Conflict['field'], local: a, remote: b })
        continue
      }
      want = both
      take(f, want)
      if (digest(id, f, want) === digest(id, f, b)) {
        settled(f)
        continue
      }
    }
    // 没有收藏状态的条目只保存在本机,不在 bgm 上新建收藏
    if (TYPE_TO_STATUS[next.type]) (patch as any)[f] = want
  }

  // 内容没有变化时不写入:LocalStore 按引用判断本页修改过哪些键,多余的写入会覆盖其他标签页的修改
  if (FIELDS.some((f) => next[f] !== before[f])) writeRow(t, id, next)
  if (!Object.keys(edited).length) delete t.edited[id]
  else if (Object.keys(edited).length !== Object.keys(t.edited[id] ?? {}).length) t.edited[id] = edited
  if (Object.keys(patch).length) out.pushes.set(id, { patch, cur: patch.type ?? r.type })
}

/** 无法判断新旧时的合并结果;不能合并的返回 undefined,由用户选择 */
function merged(f: Field, a: Row[Field], b: Row[Field]): Row[Field] | undefined {
  if (f === 'ep') return Math.max(a as number, b as number)
  if (f === 'private') return true
  if (f !== 'tags') return undefined
  const all = [...new Set([...(a as string[]), ...(b as string[])])]
  return all.length <= MAX_TAGS ? all : undefined
}

/** bgm 上没有这一条 */
function missing(out: Outcome, id: number, partial: boolean, ledger: Ledger, probe: Probe) {
  const t = out.tracking
  const l = localRow(t, id)
  if (!ledger.has(id)) {
    // 没有基准:本机新增的收藏,整条写回。未完整读取时 bgm 上可能已有这条收藏,只写回在本机改过状态的
    if (!l.type || (partial && t.edited[id]?.type === undefined)) return
    const patch: PushPatch = {}
    for (const f of FIELDS) if (!empty(l[f])) (patch as any)[f] = l[f]
    out.pushes.set(id, { patch, cur: l.type })
    return
  }
  if (partial) return
  if (!probe.gone.has(id)) return void out.needGone.push(id) // 分页读取期间列表会变化,可能漏读,需要单独查询确认
  const changed = FIELDS.some((f) => ledger.matches(id, f, l[f]) === false)
  if (l.type && changed) return void out.conflicts.push({ id, field: 'type', local: l.type, remote: 0 })
  // bgm 上的收藏已删除:本机同步取消,观看进度保留
  writeRow(t, id, { ...NONE, ep: l.ep })
  delete t.edited[id]
  ledger.drop(id)
}

/** 应用用户的选择。之后需要再次比较,才会产生写回内容。 */
export function choose(tracking: Tracking, c: Conflict, side: 'local' | 'remote', remote: Remote, ledger: Ledger, now: number): Tracking {
  const t = copy(tracking)
  const r = remote.rows[c.id]
  if (!r) {
    if (side === 'remote') {
      writeRow(t, c.id, { ...NONE, ep: localRow(t, c.id).ep })
      delete t.edited[c.id]
    }
    ledger.drop(c.id) // 保留本机时,下次比较会按本机新增的收藏整条写回
    return t
  }
  ledger.agree(c.id, c.field, r[c.field])
  const edited = { ...t.edited[c.id] }
  if (side === 'local') edited[c.field] = now
  else {
    writeRow(t, c.id, { ...localRow(t, c.id), [c.field]: r[c.field] })
    delete edited[c.field]
  }
  t.edited[c.id] = edited
  return t
}
