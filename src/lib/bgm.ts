/**
 * Bangumi 账号(个人令牌)登录与追番双向同步。
 *
 * 令牌在 https://next.bgm.tv/demo/access-token 生成,存于独立的 localStorage 键:
 * 备份导出只读 btt:v1,令牌天然不会进备份文件。
 * 将来接 OAuth 一键登录(需注册应用 + Worker 保管 secret)只是替换"取得令牌"这一步,
 * 本文件其余逻辑照用。同步的流程在 sync.ts,这里只有接口和合并规则。
 *
 * 同步语义:
 *  - 应用内改动 → 立即入队,防抖后逐条写回,见 outbox.ts(bgm API 无删除收藏,本地取消追番不回写)
 *  - bgm 侧改动 → 定期拉取合并,以 bgm 为准(队列里还没推出去的条目除外)
 *  - 首次连接 → 双向合并:状态本机优先、进度取较大值,差异推回 bgm
 *  - bgm 的"搁置"课表不建模:按未追显示,本地进度保留
 */
import type { BgmAccount, CollectMemo, Tracking, WatchStatus } from '../types'
import { clearCacheKey, readCache, updateCache, writeCache } from './api'
import type { PushPatch } from './outbox'
import { isoDate, p1, v0, withP1Fallback } from './p1'
import { saveItem } from './storage'
import { unescapeHtml } from './text'

const ACC_KEY = 'btt:bgm'
/** 每种状态最多读 4000 部,再多就在界面上说明没读全 */
const MAX_ROWS = 4000
const DAY_MS = 86400_000

export const STATUS_TO_TYPE: Record<WatchStatus, number> = { wish: 1, done: 2, watching: 3, dropped: 5 }
const TYPE_TO_STATUS: Record<number, WatchStatus> = { 1: 'wish', 2: 'done', 3: 'watching', 5: 'dropped' }

export function loadAccount(): BgmAccount | null {
  try {
    return JSON.parse(localStorage.getItem(ACC_KEY) ?? 'null')
  } catch {
    return null
  }
}

export function saveAccount(a: BgmAccount | null) {
  if (a) saveItem(ACC_KEY, JSON.stringify(a))
  else localStorage.removeItem(ACC_KEY)
}


type Identity = Pick<BgmAccount, 'username' | 'nickname' | 'avatar'>
const toIdentity = (u: any): Identity => ({ username: u.username, nickname: u.nickname || u.username, avatar: u.avatar?.small })

/**
 * 校验令牌并取回身份:GET /v0/me;v0 不可用就问 p1 /me(同一套个人令牌)。
 * 401/403 两条路都判令牌无效;镜像站没有 p1 转发时维持 v0 的原始错误(5xx → 设置页提示接口不可用)。
 */
export async function verifyToken(token: string): Promise<Identity> {
  const ask = async (resp: Response) => {
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
    return toIdentity(await resp.json())
  }
  return withP1Fallback(
    async () => ask(await v0(token, '/v0/me')),
    async () => ask(await p1(token, '/me')),
  )
}

export interface RemotePull {
  status: Record<number, WatchStatus>
  watched: Record<number, number>
  rates: Record<number, number>
  memos: Record<number, CollectMemo>
  onHold: number[]
  at: number // 开始拉取的时刻
  fullAt: number // 上次把「看过」从头读到尾的时刻
  partial: boolean // 某种状态超过 MAX_ROWS,没读全
}

const pullKey = (username: string) => `bgm:pull:${username}`
const libKey = (username: string) => `bgm:lib2:${username}` // lib2:加了封面字段,旧缓存作废
const timelineKey = (username: string) => `bgm:tl:${username}`

/** 上次拉到的收藏(写回成功的改动已经补进去),不论多旧 */
export const lastPull = (username: string): RemotePull | null => {
  const v = readCache<RemotePull>(pullKey(username), Infinity)
  return v?.fullAt ? v : null // 旧版缓存只读到 2024-09,作废
}

/** bgm 上这部现在是哪种收藏(4 = 搁置);没收藏或没拉过返回 undefined */
export function remoteType(username: string, id: number): number | undefined {
  const r = lastPull(username)
  if (!r) return undefined
  return r.status[id] ? STATUS_TO_TYPE[r.status[id]] : r.onHold.includes(id) ? 4 : undefined
}

/** 把一条改动应用到拉取结果上 */
export function applyPatch(r: RemotePull, id: number, p: PushPatch) {
  if (p.type !== undefined && TYPE_TO_STATUS[p.type]) {
    r.status[id] = TYPE_TO_STATUS[p.type]
    r.onHold = r.onHold.filter((x) => x !== id)
  }
  if (p.ep !== undefined) setOrDrop(r.watched, id, p.ep)
  if (p.rate !== undefined) setOrDrop(r.rates, id, p.rate)
  if (p.tags || p.comment !== undefined || p.private !== undefined) {
    const memo = patchMemo(r.memos[id], p)
    if (memo) r.memos[id] = memo
    else delete r.memos[id]
  }
}

/** 写回成功的内容补进拉取缓存:一小时内再合并时,缓存里就是 bgm 的现状,不会把刚改的盖回去 */
export function confirmPushed(username: string, id: number, sent: PushPatch) {
  updateCache<RemotePull>(pullKey(username), (r) => {
    applyPatch(r, id, sent)
    return r
  })
  updateCache<Library>(libKey(username), (lib) => {
    const it = lib.items.find((x) => x.id === id)
    if (it) {
      if (sent.type !== undefined) it.type = sent.type as LibItem['type']
      if (sent.rate !== undefined) it.rate = sent.rate
      if (sent.ep !== undefined) it.ep = sent.ep
    }
    return lib
  })
}

const setOrDrop = (m: Record<number, number>, id: number, v: number) => {
  if (v > 0) m[id] = v
  else delete m[id]
}

/** 只改给了的字段;改完什么都不剩返回 undefined */
export function patchMemo(memo: CollectMemo | undefined, patch: CollectMemo): CollectMemo | undefined {
  const m = { ...memo }
  if (patch.tags) m.tags = patch.tags
  if (patch.comment !== undefined) m.comment = patch.comment
  if (patch.private !== undefined) m.private = patch.private
  if (!m.tags?.length) delete m.tags
  if (!m.comment) delete m.comment
  if (!m.private) delete m.private
  return Object.keys(m).length ? m : undefined
}

/**
 * 拉取自己的动画收藏(带 Authorization 可含私有条目),缓存 1 小时;v0 不可用时改走 p1。
 * alive 返回 false 表示已经断开或换号:不再翻页,抛错作废。settle 在写缓存之前补正拉取期间送到的改动。
 */
export async function pullCollections(acc: BgmAccount, force: boolean, alive: () => boolean, settle: (r: RemotePull) => void): Promise<RemotePull> {
  const key = pullKey(acc.username)
  if (!force) {
    const hit = readCache<RemotePull>(key, 3600_000)
    if (hit?.fullAt) return hit
  }
  // 「看过」可达上千部:每天从头读一遍,其余时候只读上次拉取以后动过的
  const last = force ? null : lastPull(acc.username)
  const prev = last && Date.now() - last.fullAt < DAY_MS ? last : null
  const u = encodeURIComponent(acc.username)
  const check = () => {
    if (!alive()) throw new Error('stale session')
  }
  const out = await withP1Fallback(
    () => collectRemote((type, offset) => v0(acc.token, `/v0/users/${u}/collections?subject_type=2&type=${type}&limit=50&offset=${offset}`), 50, rowV0, prev, check),
    () => collectRemote((type, offset) => p1(acc.token, `/collections/subjects?subjectType=2&type=${type}&limit=100&offset=${offset}`), 100, rowP1, prev, check),
  )
  check()
  settle(out)
  writeCache(key, out)
  return out
}

/** 一条收藏记录的统一视图(v0 与 p1 字段名不同,p1 的进度/私有在 interest 里) */
interface RemoteRow {
  id: number
  ep: number
  rate: number
  tags: string[]
  comment: string
  private: boolean
  at: string
}
const rowV0 = (c: any): RemoteRow => ({
  id: c.subject_id,
  ep: c.ep_status ?? 0,
  rate: c.rate ?? 0,
  tags: Array.isArray(c.tags) ? c.tags : [],
  comment: c.comment ?? '',
  private: !!c.private,
  at: String(c.updated_at ?? ''),
})
const rowP1 = (s: any): RemoteRow => {
  const c = s.interest ?? {}
  return {
    id: s.id,
    ep: c.epStatus ?? 0,
    rate: c.rate ?? 0,
    tags: Array.isArray(c.tags) ? c.tags : [],
    comment: c.comment ?? '',
    private: !!c.private,
    at: isoDate(c.updatedAt),
  }
}

type Pager = (type: number, offset: number) => Promise<Response>

/** 两代接口都按更新时间从新到旧排;只改评分时新版站点不更新这个时间,所以仍要每天读一次全部 */
async function collectRemote(page: Pager, size: number, row: (raw: any) => RemoteRow, prev: RemotePull | null, check: () => void): Promise<RemotePull> {
  const at = Date.now()
  const out: RemotePull = { status: {}, watched: {}, rates: {}, memos: {}, onHold: [], at, fullAt: prev?.fullAt ?? at, partial: false }
  if (prev) {
    out.partial = prev.partial
    for (const id of Object.keys(prev.status).map(Number)) {
      if (prev.status[id] !== 'done') continue
      out.status[id] = 'done'
      if (prev.watched[id]) out.watched[id] = prev.watched[id]
      if (prev.rates[id]) out.rates[id] = prev.rates[id]
      if (prev.memos[id]) out.memos[id] = prev.memos[id]
    }
  }
  const since = prev ? isoDate((prev.at - 2 * DAY_MS) / 1000) : '' // 日期粒度,多读两天
  for (const type of [2, 3, 1, 5, 4]) {
    for (let offset = 0; ; offset += size) {
      if (offset >= MAX_ROWS) {
        out.partial = true
        break
      }
      check()
      const resp = await page(type, offset)
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const data = await resp.json()
      const rows: RemoteRow[] = (data.data ?? []).map(row)
      for (const c of rows) {
        if (type === 4) {
          delete out.status[c.id]
          out.onHold.push(c.id)
        } else out.status[c.id] = TYPE_TO_STATUS[type]
        setOrDrop(out.watched, c.id, c.ep)
        setOrDrop(out.rates, c.id, c.rate)
        const memo = patchMemo(undefined, c)
        if (memo) out.memos[c.id] = memo
        else delete out.memos[c.id]
      }
      if (!rows.length || offset + size >= (data.total ?? 0)) break
      if (type === 2 && since && rows.every((c) => c.at && c.at.slice(0, 10) < since)) break
    }
  }
  return out
}

/** 断开或换号:这个账号留在浏览器里的收藏、时间线缓存全部清掉(可能含私密条目);还在路上的也作废 */
export function clearAccountCaches(username: string) {
  for (const k of [pullKey(username), libKey(username), timelineKey(username)]) {
    inflight.delete(k)
    clearCacheKey(k)
  }
}

const inflight = new Map<string, Promise<unknown>>()
/**
 * 统计页的长拉取。普通读取合用正在进行的那一次;手动刷新开新的,旧的到下一页就停、不写缓存 ——
 * 不然离开页面后才返回的旧结果会盖掉新结果。
 */
function exclusive<T>(key: string, force: boolean, run: (check: () => void) => Promise<T>): Promise<T> {
  const cur = inflight.get(key)
  if (cur && !force) return cur as Promise<T>
  const mine: Promise<T> = Promise.resolve()
    .then(() =>
      run(() => {
        if (inflight.get(key) !== mine) throw new Error('superseded')
      }),
    )
    .finally(() => {
      if (inflight.get(key) === mine) inflight.delete(key)
    })
  inflight.set(key, mine)
  return mine
}

/**
 * 云端状态合并进本机。
 * 首次连接:状态本机优先、进度取较大值,差异作为 pushes 返回(推回 bgm)。
 * 此后:bgm 为准;进度只在云端 > 0 时覆盖,避免"看过但 bgm 未记集数"这类条目把本机进度抹掉。
 * remote 要先叠上还没送到的改动(Outbox.overlayPending),否则旧值会盖掉它们。
 */
export function mergeRemote(
  local: Tracking,
  remote: RemotePull,
  firstMerge: boolean,
): { tracking: Tracking; pushes: Record<number, PushPatch> } {
  const status = { ...local.status }
  const watched = { ...local.watched }
  const rates = { ...local.rates }
  const memos = { ...local.memos }
  const pushes: Record<number, PushPatch> = {}

  const ids = new Set<number>(Object.keys(remote.status).map(Number))
  if (firstMerge) for (const k of Object.keys(local.status)) ids.add(Number(k))

  for (const id of ids) {
    const rs = remote.status[id]
    const rw = remote.watched[id] ?? 0
    const rr = remote.rates[id] ?? 0
    const rm = remote.memos[id]
    if (firstMerge) {
      const ls = local.status[id]
      const merged = ls ?? rs
      const mw = Math.max(local.watched[id] ?? 0, rw)
      const mr = local.rates[id] ?? rr // 评分:本机优先
      const lm = local.memos[id] ?? {} // 标签/吐槽/可见性:本机填过的字段优先,没填过的留 bgm 的
      const mm = patchMemo(rm, lm)
      if (merged) status[id] = merged
      if (mw > 0) watched[id] = mw
      if (mr > 0) rates[id] = mr
      if (mm) memos[id] = mm
      // 本机「在看」、bgm「搁置」时 rs 为空,同样按本机的推回去
      const push: PushPatch = {}
      if (merged !== rs) push.type = STATUS_TO_TYPE[merged]
      if (mw > rw) push.ep = mw
      if (mr > 0 && mr !== rr) push.rate = mr
      if (lm.tags && lm.tags.join(' ') !== (rm?.tags ?? []).join(' ')) push.tags = lm.tags
      if (lm.comment && lm.comment !== rm?.comment) push.comment = lm.comment
      if (lm.private && !rm?.private) push.private = true
      if (merged && Object.keys(push).length) pushes[id] = push
    } else {
      if (rs) status[id] = rs
      if (rw > 0) watched[id] = rw
      if (rr > 0) rates[id] = rr
      if (rs) {
        if (rm) memos[id] = rm
        else delete memos[id] // bgm 为准:云端清空了就清空
      }
    }
  }
  // 搁置:课表按未追显示(进度/评分保留)。首次合并时本机有状态的以本机为准,上面已处理。
  for (const id of remote.onHold) {
    if (firstMerge && local.status[id]) continue
    delete status[id]
    if (remote.rates[id]) rates[id] = remote.rates[id]
    if (remote.memos[id]) memos[id] = remote.memos[id]
  }
  return { tracking: { ...local, status, watched, rates, memos }, pushes }
}

// ── 统计页:全量收藏(五种状态、全历史,缓存 24h) ─────────────────────

export interface LibItem {
  id: number
  type: 1 | 2 | 3 | 4 | 5 // bgm 收藏类型:1 想看 2 看过 3 在看 4 搁置 5 抛弃
  rate: number // 0 = 未评分
  ep: number // 看到第几集
  at: string // 收藏更新日 YYYY-MM-DD
  name: string
  nameCn: string
  date: string | null // 首播日
  eps: number
  score: number // 站均分
  total: number // 站内收藏人数(冷门指数用)
  image: string // 封面(r/200)
  tags: string[] // 条目热门标签(已剔除年份/形态等噪音)
}
export interface Library {
  items: LibItem[]
  fetchedAt: number
  partial: boolean // 某种状态超过 MAX_ROWS,没读全
}

const TAG_NOISE = new Set([
  'TV', 'TVA', 'WEB', 'OVA', 'OAD', '动画', '日本', '日本动画', 'anime', 'Anime', '原创', '漫改',
  '漫画改', '漫画改编', '轻改', '轻小说改', '轻小说改编', '小说改', '小说改编', '游戏改', '游戏改编',
  '续作', '第二季', '第三季', '第四季', '剧场版', '电影', '新番', '完结', '连载中',
])

export async function pullLibrary(acc: BgmAccount, force = false): Promise<Library> {
  const key = libKey(acc.username)
  if (!force) {
    const hit = readCache<Library>(key, 86400_000)
    if (hit) return hit
  }
  const u = encodeURIComponent(acc.username)
  return exclusive(key, force, async (check) => {
    const lib = await withP1Fallback(
      () => collectLibrary((type, offset) => v0(acc.token, `/v0/users/${u}/collections?subject_type=2&type=${type}&limit=50&offset=${offset}`), 50, libV0, check),
      () => collectLibrary((type, offset) => p1(acc.token, `/collections/subjects?subjectType=2&type=${type}&limit=100&offset=${offset}`), 100, libP1, check),
    )
    check()
    writeCache(key, lib)
    return lib
  })
}

const cleanTags = (names: string[]) => names.filter((n) => n && !/^\d{4}$/.test(n) && !TAG_NOISE.has(n)).slice(0, 6)
const tagNames = (tags: unknown) => (Array.isArray(tags) ? tags : []).map((t: any) => String(t?.name ?? ''))

const libV0 = (c: any, type: LibItem['type']): LibItem => {
  const s = c.subject ?? {}
  return {
    id: c.subject_id,
    type,
    rate: c.rate ?? 0,
    ep: c.ep_status ?? 0,
    at: String(c.updated_at ?? '').slice(0, 10),
    name: unescapeHtml(s.name ?? ''),
    nameCn: unescapeHtml(s.name_cn || s.name || ''),
    date: s.date ?? null,
    eps: s.eps ?? 0,
    score: s.score ?? 0,
    total: s.collection_total ?? 0,
    image: s.images?.medium ?? s.images?.common ?? '',
    tags: cleanTags(tagNames(s.tags)),
  }
}
/** p1 的完整 Subject:首播在 airtime.date,收藏人数要把 collection 的五档加起来 */
const libP1 = (s: any, type: LibItem['type']): LibItem => {
  const c = s.interest ?? {}
  const col: Record<string, unknown> = s.collection ?? {}
  return {
    id: s.id,
    type,
    rate: c.rate ?? 0,
    ep: c.epStatus ?? 0,
    at: isoDate(c.updatedAt),
    name: unescapeHtml(s.name ?? ''),
    nameCn: unescapeHtml(s.nameCN || s.name || ''),
    date: s.airtime?.date || null,
    eps: s.eps ?? 0,
    score: s.rating?.score ?? 0,
    total: Object.values(col).reduce<number>((a, b) => a + (Number(b) || 0), 0),
    image: s.images?.medium ?? s.images?.common ?? '',
    tags: cleanTags(tagNames(s.tags)),
  }
}

async function collectLibrary(page: Pager, size: number, row: (raw: any, type: LibItem['type']) => LibItem, check: () => void): Promise<Library> {
  const items: LibItem[] = []
  let partial = false
  for (const type of [2, 3, 1, 4, 5] as const) {
    for (let offset = 0; ; offset += size) {
      if (offset >= MAX_ROWS) {
        partial = true
        break
      }
      check()
      const resp = await page(type, offset)
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const data = await resp.json()
      const rows: any[] = data.data ?? []
      for (const raw of rows) items.push(row(raw, type))
      if (rows.length === 0 || offset + size >= (data.total ?? 0)) break
    }
  }
  return { items, fetchedAt: Date.now(), partial }
}

// ── 统计页:时间胶囊(bgm 新版 p1 公开时间线,经同源 /api/timeline 转发) ────

export type CapsuleKind = 'wish' | 'done' | 'watching' | 'hold' | 'drop' | 'progress' | 'ep'
export interface CapsuleEvent {
  id: number
  at: number // ms
  kind: CapsuleKind
  subject: { id: number; name: string; nameCn: string }
  ep?: number // ep:看过第几话;progress:看到第几话
  epsTotal?: number
  rate?: number
  comment?: string
}

// p1 时间线 cat=3(收藏)的 type → 动作;cat=4(进度)type 0 = 批量进度,2 = 单集
const CAP_KIND: Record<number, CapsuleKind> = { 2: 'wish', 6: 'done', 10: 'watching', 13: 'hold', 14: 'drop' }

const capSubject = (s: any): CapsuleEvent['subject'] => ({ id: s.id, name: unescapeHtml(s.name ?? ''), nameCn: unescapeHtml(s.nameCN || s.name || '') })

/** 最近的动画相关动作;until = 上一页最后一条的 id(翻页)。GitHub Pages 镜像没有代理,会抛错,调用方静默。 */
export async function fetchTimeline(username: string, until?: number, limit = 20): Promise<{ events: CapsuleEvent[]; lastId: number | null }> {
  const q = new URLSearchParams({ user: username, limit: String(limit) })
  if (until) q.set('until', String(until))
  const resp = await fetch(`${import.meta.env.BASE_URL}api/timeline?${q}`, { headers: { Accept: 'application/json' } })
  if (!resp.ok) throw new Error(`timeline HTTP ${resp.status}`)
  const rows: any[] = await resp.json()
  if (!Array.isArray(rows)) throw new Error('timeline: bad payload')
  const events: CapsuleEvent[] = []
  for (const r of rows) {
    const at = (r.createdAt ?? 0) * 1000
    const memo = r.memo ?? {}
    if (r.cat === 3 && Array.isArray(memo.subject)) {
      const kind = CAP_KIND[r.type]
      for (const m of memo.subject) {
        const s = m.subject ?? {}
        if (!kind || s.type !== 2) continue
        events.push({
          id: r.id, at, kind,
          subject: capSubject(s),
          rate: m.rate || undefined,
          comment: m.comment || undefined,
        })
      }
    } else if (r.cat === 4 && memo.progress) {
      const p = memo.progress
      if (p.batch?.subject?.type === 2) {
        const s = p.batch.subject
        events.push({
          id: r.id, at, kind: 'progress',
          subject: capSubject(s),
          ep: Number(p.batch.epsUpdate) || undefined,
          epsTotal: Number(p.batch.epsTotal) || undefined,
        })
      } else if (p.single?.subject?.type === 2) {
        const s = p.single.subject
        events.push({
          id: r.id, at, kind: 'ep',
          subject: capSubject(s),
          ep: Number(p.single.episode?.sort) || undefined,
        })
      }
    }
  }
  return { events, lastId: rows.length ? rows[rows.length - 1].id : null }
}

/** 时间胶囊的一页:整页都是书籍、游戏时自动往前翻,最多五页;到底了 lastId 为 null */
export async function fetchCapsule(username: string, until?: number): Promise<{ events: CapsuleEvent[]; lastId: number | null }> {
  let page = await fetchTimeline(username, until)
  for (let i = 0; i < 4 && !page.events.length && page.lastId !== null && page.lastId !== until; i++) {
    until = page.lastId
    page = await fetchTimeline(username, until)
  }
  return page.lastId === until ? { ...page, lastId: null } : page // 游标不动了
}

/** 全量时间线(观看节奏用):按 until 翻页,翻到 400 天前或 40 页封顶;缓存 6 小时 */
export async function fetchAllTimeline(username: string, force = false): Promise<CapsuleEvent[]> {
  const key = timelineKey(username)
  if (!force) {
    const hit = readCache<CapsuleEvent[]>(key, 6 * 3600_000)
    if (hit) return hit
  }
  return exclusive(key, force, async (check) => {
    const all: CapsuleEvent[] = []
    const floor = Date.now() - 400 * DAY_MS
    let until: number | undefined
    for (let page = 0; page < 40; page++) {
      check()
      const { events, lastId } = await fetchTimeline(username, until, 30)
      all.push(...events)
      if (lastId === null || lastId === until) break
      const oldest = all[all.length - 1]
      if (oldest && oldest.at < floor) break
      until = lastId
    }
    check()
    writeCache(key, all)
    return all
  })
}
