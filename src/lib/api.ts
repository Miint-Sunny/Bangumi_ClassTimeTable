/**
 * Bangumi 官方 API(api.bgm.tv)封装。
 *
 * 礼貌原则:所有响应裁剪后缓存进 localStorage 并带 TTL,
 * 正常使用一天只会真正打到 API 几次,不给 bgm.tv 添负担。
 */

import { clearDataFiles } from './dataFile'
import { p1, v0, withP1Fallback } from './p1'
import { unescapeHtml } from './text'
import { CACHE_PREFIX, clearCaches, saveItem } from './storage'

const API = 'https://api.bgm.tv'
/** 同源转发前缀:生产由 worker.js 的 /api/bgm/* 承担,开发期由 vite proxy 承担;GitHub Pages 镜像没有 */
const PROXY = `${import.meta.env.BASE_URL}api/bgm`

let proxyMissing = false // 镜像站:代理路径落到静态 404/SPA 页,本次会话不再试
let preferProxy = false // 代理成功过一次后本次会话直接走代理,免得每次先撞一下直连

/** 读请求的时限:上游卡住时尽快换下一条路。写请求不设,免得已经写进去了又当失败重发。 */
export const timed = (init: RequestInit | undefined, ms: number): RequestInit | undefined =>
  (init?.method ?? 'GET') === 'GET' ? { ...init, signal: AbortSignal.timeout?.(ms) } : init

/**
 * 请求 api.bgm.tv:直连优先,浏览器层失败(CORS、断网、超时)才转同源代理。
 * 2026-09 bgm 的 /v0 曾对一切跨站 Origin 请求回 502,浏览器直连全挂而 Worker 侧请求不带 Origin 不受影响;
 * 代理只透传 Authorization,不落日志(见 worker/worker.js relay)。
 */
export async function bgmFetch(path: string, init?: RequestInit): Promise<Response> {
  if (preferProxy) {
    const r = await viaProxy(path, init)
    if (r) return r
    preferProxy = false
  }
  try {
    return await fetch(API + path, timed(init, 8000))
  } catch (e) {
    if (proxyMissing) throw e
    const r = await viaProxy(path, init)
    if (!r) throw e
    preferProxy = true
    return r
  }
}

async function viaProxy(path: string, init?: RequestInit): Promise<Response | null> {
  try {
    const resp = await fetch(PROXY + path, timed(init, 12000))
    if (!resp.headers.get('X-Bgm-Proxy')) {
      if (resp.status < 500) proxyMissing = true // 不是我们的代理在回话(镜像站的静态 404 / index.html)
      return null
    }
    return resp
  } catch {
    return null
  }
}

interface CacheEntry<T> {
  t: number
  v: T
}

export function readCache<T>(key: string, ttlMs: number): T | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key)
    if (!raw) return null
    const e = JSON.parse(raw) as CacheEntry<T>
    if (Date.now() - e.t > ttlMs) return null
    return e.v
  } catch {
    return null
  }
}

export function writeCache<T>(key: string, v: T) {
  saveItem(CACHE_PREFIX + key, JSON.stringify({ t: Date.now(), v }))
}

/** 就地改缓存内容,不刷新它的拉取时间;没有缓存就什么也不做 */
export function updateCache<T>(key: string, fn: (v: T) => T) {
  try {
    const e = JSON.parse(localStorage.getItem(CACHE_PREFIX + key) ?? 'null') as CacheEntry<T> | null
    if (e) saveItem(CACHE_PREFIX + key, JSON.stringify({ t: e.t, v: fn(e.v) }))
  } catch {}
}

export function clearApiCache() {
  clearCaches()
  return clearDataFiles()
}

export function clearCacheKey(key: string) {
  try {
    localStorage.removeItem(CACHE_PREFIX + key)
  } catch {}
}

async function cachedJson<T>(key: string, path: string, ttlMs: number, trim: (raw: any) => T): Promise<T> {
  const hit = readCache<T>(key, ttlMs)
  if (hit !== null) return hit
  const resp = await bgmFetch(path)
  if (!resp.ok) throw new Error(`${API}${path} → HTTP ${resp.status}`)
  const v = trim(await resp.json())
  writeCache(key, v)
  return v
}

/**
 * 封面图片的地址和可选宽度,由浏览器按显示宽度(sizes)和屏幕密度选一张。
 * sizes 不要写 auto:图片移出页面时 Chrome 会重新选图,切换一次视图就把整张课表的封面按 400 宽再下载一遍。
 * bgm 的旧接口给 150 像素宽的地址(/pic/cover/c/),新接口给 400 或 800 的(/r/400/pic/cover/l/),后半段路径相同。
 */
export function coverSrc(url: string, sizes: string) {
  const file = /\/pic\/cover\/\w\/(.+)/.exec(url)?.[1]
  if (!file) return { src: url }
  const at = (w: number) => `https://lain.bgm.tv/${w === 150 ? 'pic/cover/c' : `r/${w}/pic/cover/l`}/${file}`
  return { sizes, srcSet: [100, 150, 200, 400].map((w) => `${at(w)} ${w}w`).join(), src: at(200) }
}

/** bgm 接口给的封面还是 http 地址,页面是 https,逐张都会触发混合内容警告 */
const cover = (images: any): string | undefined => (images?.common || images?.medium)?.replace(/^http:/, 'https:')

/**
 * 总集数只认条目填写的话数:章节表条数(total_episodes)混着 SP;
 * 超过两年量的是还在涨的长寿番(航海王 1155),拿它当总数会被判成已完结。
 */
export const realEps = (n: unknown): number | undefined => (typeof n === 'number' && n > 0 && n <= 104 ? n : undefined)

// ── calendar:每周放送表(裁剪后缓存 6 小时) ──────────────────────────

export interface CalItem {
  id: number
  name: string
  nameCn: string
  weekday: number // ISO 1..7
  score?: number
  rank?: number
  total?: number // 评分人数
  doing?: number
  image?: string
}

export function fetchCalendar(): Promise<CalItem[]> {
  return cachedJson('calendar', '/calendar', 6 * 3600_000, (raw: any[]) => {
    const list = raw.flatMap((day) =>
      (day.items ?? []).map((it: any) => ({
        id: it.id,
        name: unescapeHtml(it.name),
        nameCn: unescapeHtml(it.name_cn || it.name),
        weekday: day.weekday.id,
        score: it.rating?.score || undefined,
        rank: it.rank || undefined,
        total: it.rating?.total || undefined,
        doing: it.collection?.doing,
        image: cover(it.images),
      })),
    )
    // 接口偶尔应答成功却是空的:当失败处理,不写缓存,也不拿它替换已经排好的课表
    if (!list.length) throw new Error('empty calendar')
    return list
  })
}

// ── subject 详情:集数/简介/封面(缓存 7 天,懒加载) ──────────────────

export interface SubjectInfo {
  id: number
  eps?: number
  summary?: string
  image?: string
  score?: number
  rank?: number
  ratingTotal?: number
  hotTags?: string[] // 大家打得最多的标签,收藏面板的"常用标签"推荐
  wish?: number // 想看人数(前瞻页"期待度")
  doing?: number // 在看人数
}

const topTags = (tags: unknown): string[] | undefined =>
  Array.isArray(tags)
    ? tags
        .slice()
        .sort((a: any, b: any) => (b.count ?? 0) - (a.count ?? 0))
        .slice(0, 12)
        .map((t: any) => t.name)
    : undefined

/** v0 和 p1 的条目只差 collection 的键:v0 是名称,p1 是收藏类型编号(1 想看 … 3 在看) */
const trimSubject = (raw: any, wish: string, doing: string): SubjectInfo => ({
  id: raw.id,
  eps: realEps(raw.eps),
  summary: unescapeHtml(raw.summary || undefined),
  image: cover(raw.images),
  score: raw.rating?.score || undefined,
  rank: raw.rating?.rank || undefined,
  ratingTotal: raw.rating?.total || undefined,
  hotTags: topTags(raw.tags),
  wish: raw.collection?.[wish] ?? undefined,
  doing: raw.collection?.[doing] ?? undefined,
})

const okJson = async (resp: Response) => {
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
  return resp.json()
}

const subjectKey = (id: number) => `subject3:${id}`
export const cachedSubject = (id: number) => readCache<SubjectInfo>(subjectKey(id), 7 * 86400_000)

interface SubjectFull {
  info: SubjectInfo
  infobox: { key: string; value: unknown }[]
}
const loading = new Map<number, Promise<SubjectFull>>()

/**
 * 向接口取一次条目,详情和制作信息(infobox)都在里面:v0 不可用时改走 p1(同源转发)。
 * 讨论会同时要这两样,正在取的就共用同一个请求;详情顺手写进缓存。
 */
export function loadSubject(id: number): Promise<SubjectFull> {
  const running = loading.get(id)
  if (running) return running
  const p = withP1Fallback<SubjectFull>(
    async () => {
      const raw = await okJson(await v0(null, `/v0/subjects/${id}`))
      return { info: trimSubject(raw, 'wish', 'doing'), infobox: raw.infobox ?? [] }
    },
    async () => {
      const raw = await okJson(await p1(null, `/subjects/${id}`))
      // p1 的 infobox 是 { key, values: [{ v }] },换成 v0 的 { key, value }
      return { info: trimSubject(raw, '1', '3'), infobox: (raw.infobox ?? []).map((x: any) => ({ key: x.key, value: x.values })) }
    },
  )
    .then((full) => {
      writeCache(subjectKey(id), full.info)
      return full
    })
    .finally(() => loading.delete(id))
  loading.set(id, p)
  return p
}

/** 条目详情。缓存键带版本号:3 = 总集数改用条目话数,旧缓存作废。 */
export const fetchSubject = async (id: number): Promise<SubjectInfo> => cachedSubject(id) ?? (await loadSubject(id)).info

/**
 * 逐条补取条目详情。本机缓存中有的直接使用;要向 bgm 请求的,每条之间等 120 毫秒,最多 max 条。
 * alive 返回 false 后不再取下一条;已经取到的仍交给 use。tried 记下取过的条目。
 */
export async function fillSubjects(items: { id: number }[], alive: () => boolean, use: (info: SubjectInfo, id: number) => void, tried?: Set<number>, max = Infinity) {
  let asked = 0
  for (const { id } of items) {
    const hit = cachedSubject(id)
    if (!hit && ++asked > max) continue
    tried?.add(id)
    try {
      use(hit ?? (await fetchSubject(id)), id)
    } catch {}
    if (!alive()) return
    if (!hit) {
      await new Promise((done) => setTimeout(done, 120))
      if (!alive()) return
    }
  }
}
