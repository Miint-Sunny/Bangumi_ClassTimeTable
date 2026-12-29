/**
 * Bangumi 收藏的读取与合并规则。流程(登录、续期、何时同步)在 sync.ts,写回在 outbox.ts。
 *
 * 令牌来自个人令牌(https://next.bgm.tv/demo/access-token)或一键登录(oauth.ts),
 * 存于独立的 localStorage 键,不进备份文件。
 *
 * 同步语义:
 *  - 应用内改动 → 立即入队,防抖后逐条写回(bgm API 无删除收藏,本地取消追番不回写,只记下来不再加回)
 *  - bgm 侧改动 → 定期拉取,逐项和本机比较,保留较新的一方(reconcile.ts)
 *  - bgm 的"搁置"课表不建模:按未追显示,本地进度保留
 */
import type { BgmAccount, CollectMemo, WatchStatus } from '../types'
import { clearCacheKey, readCache, updateCache, writeCache } from './api'
import type { PushPatch } from './outbox'
import { MAX_TAGS, STATUS_TO_TYPE, type RemoteRow, type Row } from './reconcile'
import { ensureOk, isoDate, p1, v0, withP1Fallback } from './p1'
import { pool } from './pool'
import { saveItem } from './storage'
import { unescapeHtml } from './text'

const ACC_KEY = 'btt:bgm'
/** 每种状态最多读 4000 部,再多就在界面上说明没读全 */
const MAX_ROWS = 4000
const DAY_MS = 86400_000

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
  rows: Record<number, RemoteRow>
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
  return v?.rows ? v : null
}

/** 旧版留下的拉取缓存,只剩「上次和 bgm 一致时是什么样」这一个用处 */
export function legacyPull(username: string): Record<number, Row> | null {
  const v = readCache<any>(pullKey(username), Infinity)
  if (!v?.status) return null
  const rows: Record<number, Row> = {}
  const add = (id: number, type: number) =>
    (rows[id] = { type, ep: v.watched?.[id] ?? 0, rate: v.rates?.[id] ?? 0, tags: v.memos?.[id]?.tags ?? [], comment: v.memos?.[id]?.comment ?? '', private: !!v.memos?.[id]?.private })
  for (const [id, st] of Object.entries(v.status)) add(Number(id), STATUS_TO_TYPE[st as WatchStatus])
  for (const id of v.onHold ?? []) add(id, 4)
  return rows
}

/** bgm 上这部现在是哪种收藏(4 = 搁置);没收藏或没拉过返回 undefined */
export const remoteType = (username: string, id: number): number | undefined => lastPull(username)?.rows[id]?.type

/** 把一条改动应用到拉取结果上 */
export function applyPatch(r: RemotePull, id: number, p: PushPatch) {
  const row = (r.rows[id] ??= { type: 0, ep: 0, rate: 0, tags: [], comment: '', private: false, at: 0 })
  Object.assign(row, p)
  if (!row.type) delete r.rows[id] // 不知道状态,不算一条收藏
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

/** 评价表单与原记录相比改了哪些字段。bgm 网页不限制标签数,已有的可能超过上限,因此只在改过标签时检查。 */
export function memoEdits(base: CollectMemo | undefined, form: Required<CollectMemo>): { patch: CollectMemo; overTags: boolean } {
  const patch: CollectMemo = {}
  if (form.tags.join(' ') !== (base?.tags ?? []).join(' ')) patch.tags = form.tags
  if (form.comment !== (base?.comment ?? '')) patch.comment = form.comment
  if (form.private !== (base?.private ?? false)) patch.private = form.private
  return { patch, overTags: (patch.tags?.length ?? 0) > MAX_TAGS }
}

/**
 * 拉取自己的动画收藏(带 Authorization 可含私有条目);v0 不可用时改走 p1。
 * how:cached = 一小时内拉过就用缓存;fresh = 重新拉;full = 重新拉,连「看过」也从头读。
 * alive 返回 false 表示已经断开或换号:不再翻页,抛错作废。settle 在写缓存之前补正拉取期间送到的改动。
 */
export async function pullCollections(acc: BgmAccount, how: 'cached' | 'fresh' | 'full', alive: () => boolean, settle: (r: RemotePull) => void): Promise<RemotePull> {
  const key = pullKey(acc.username)
  if (how === 'cached') {
    const hit = readCache<RemotePull>(key, 3600_000)
    if (hit?.rows) return hit
  }
  // 「看过」可达上千部:每天从头读一遍,其余时候只读上次拉取以后动过的
  const last = how === 'full' ? null : lastPull(acc.username)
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

type Fetched = Omit<RemoteRow, 'type'> & { id: number }
/** v0 与 p1 字段名不同,p1 的进度/私有在 interest 里 */
const rowV0 = (c: any): Fetched => ({
  id: c.subject_id,
  ep: c.ep_status ?? 0,
  rate: c.rate ?? 0,
  tags: Array.isArray(c.tags) ? c.tags : [],
  comment: c.comment ?? '',
  private: !!c.private,
  at: Date.parse(c.updated_at) || 0,
})
const rowP1 = (s: any): Fetched => {
  const c = s.interest ?? {}
  return {
    id: s.id,
    ep: c.epStatus ?? 0,
    rate: c.rate ?? 0,
    tags: Array.isArray(c.tags) ? c.tags : [],
    comment: c.comment ?? '',
    private: !!c.private,
    at: (c.updatedAt ?? 0) * 1000,
  }
}

type Pager = (type: number, offset: number) => Promise<Response>

/** 两代接口都按更新时间从新到旧排;只改评分时新版站点不更新这个时间,所以仍要每天读一次全部 */
async function collectRemote(page: Pager, size: number, row: (raw: any) => Fetched, prev: RemotePull | null, check: () => void): Promise<RemotePull> {
  const at = Date.now()
  const out: RemotePull = { rows: {}, at, fullAt: prev?.fullAt ?? at, partial: prev?.partial ?? false }
  for (const [id, r] of Object.entries(prev?.rows ?? {})) if (r.type === 2) out.rows[Number(id)] = r
  const since = prev ? prev.at - DAY_MS : 0 // 本机时钟可能不准,多读一天
  const fetchPage = async (type: number, offset: number) => {
    check()
    const resp = await page(type, offset)
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
    const data = await resp.json()
    return { rows: ((data.data ?? []) as any[]).map(row), total: Number(data.total ?? 0) }
  }
  for (const type of [2, 3, 1, 5, 4]) {
    if (type === 2 && since) {
      for (let offset = 0; ; offset += size) {
        if (offset >= MAX_ROWS) {
          out.partial = true
          break
        }
        const { rows, total } = await fetchPage(type, offset)
        for (const { id, ...r } of rows) out.rows[id] = { ...r, type }
        if (!rows.length || offset + size >= total) break
        if (rows.every((r) => r.at && r.at < since)) break
      }
      continue
    }
    const first = await fetchPage(type, 0)
    for (const { id, ...r } of first.rows) out.rows[id] = { ...r, type }
    if (!first.rows.length || size >= first.total) continue
    const offsets: number[] = []
    for (let offset = size; offset < first.total && offset < MAX_ROWS; offset += size) offsets.push(offset)
    const rest = await pool(offsets, 3, (offset) => fetchPage(type, offset))
    let empty = false
    for (const p of rest) {
      if (!p.rows.length) {
        empty = true
        break
      }
      for (const { id, ...r } of p.rows) out.rows[id] = { ...r, type }
    }
    if (!empty && first.total > MAX_ROWS) out.partial = true
  }
  return out
}

/** 把单独问到的一条补进拉取缓存 */
export const rememberRow = (username: string, id: number, row: RemoteRow) =>
  updateCache<RemotePull>(pullKey(username), (r) => ({ ...r, rows: { ...r.rows, [id]: row } }))

/** 单独问一条收藏;不在收藏里返回 null。问不到(断网、v0 不通)抛错。 */
export async function fetchRow(acc: BgmAccount, id: number): Promise<RemoteRow | null> {
  const resp = await v0(acc.token, `/v0/users/${encodeURIComponent(acc.username)}/collections/${id}`)
  if (resp.status === 404) return null
  await ensureOk(resp)
  const c = await resp.json()
  const { id: _, ...row } = rowV0(c)
  return { ...row, type: c.type }
}

export interface EpRow {
  episode: { id: number; type: number; sort: number }
  type: number // 0 = 没标记
  updated_at?: number // 秒;0 = 没有记录
}
/** 这部番的全部章节,连同我的标记 */
export async function fetchEpisodes(token: string, id: number): Promise<EpRow[]> {
  const rows: EpRow[] = []
  for (;;) {
    const resp = await v0(token, `/v0/users/-/collections/${id}/episodes?limit=1000&offset=${rows.length}`)
    await ensureOk(resp)
    const page = await resp.json()
    rows.push(...(page.data ?? []))
    if (!page.data?.length || rows.length >= (page.total ?? 0)) return rows
  }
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
  image: string // 封面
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
  const fetchPage = async (type: LibItem['type'], offset: number) => {
    check()
    const resp = await page(type, offset)
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
    const data = await resp.json()
    return { rows: ((data.data ?? []) as any[]).map((raw) => row(raw, type)), total: Number(data.total ?? 0) }
  }
  for (const type of [2, 3, 1, 4, 5] as const) {
    const first = await fetchPage(type, 0)
    items.push(...first.rows)
    if (!first.rows.length || size >= first.total) continue
    const offsets: number[] = []
    for (let offset = size; offset < first.total && offset < MAX_ROWS; offset += size) offsets.push(offset)
    const rest = await pool(offsets, 3, (offset) => fetchPage(type, offset))
    let empty = false
    for (const p of rest) {
      if (!p.rows.length) {
        empty = true
        break
      }
      items.push(...p.rows)
    }
    if (!empty && first.total > MAX_ROWS) partial = true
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

/** bgm 的时间线接口一次最多取 20 条,超过时返回 400 */
const TIMELINE_PAGE = 20
/** 最近的动画相关动作;until = 上一页最后一条的 id(翻页)。GitHub Pages 镜像没有代理,会抛错,调用方静默。 */
export async function fetchTimeline(username: string, until?: number): Promise<{ events: CapsuleEvent[]; lastId: number | null }> {
  const q = new URLSearchParams({ user: username, limit: String(TIMELINE_PAGE) })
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

/** 全量时间线(观看节奏用):按 until 翻页,翻到 400 天前或 60 页封顶;缓存 6 小时 */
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
    for (let page = 0; page < 60; page++) {
      check()
      const { events, lastId } = await fetchTimeline(username, until)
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
