/**
 * 制作公司 / 导演 / 声优榜:按需拉每部条目的 infobox(动画制作、导演)与角色表(主角/配角的声优),
 * 官方 API,每部两次请求(条目那次与详情共用),结果裁剪后缓存 30 天(再算零请求)。讨论会页也用它。
 */

import { bgmFetch, loadSubject, readCache, writeCache } from './api'
import { p1 } from './p1'
import { pool } from './pool'
import type { LibItem } from './bgm'

export interface StaffInfo {
  studio: string[]
  director: string[]
  series: string[] // 系列构成
  chara: string[] // 人物设定 / 角色设计
  actors: { id: number; name: string }[]
  noActors?: boolean // 声优接口没读到,不是真的没有
}

function pickInfo(infobox: any[], key: string): string[] {
  const row = infobox.find((x) => x?.key === key)
  if (!row) return []
  const v = row.value
  const list: string[] = typeof v === 'string' ? [v] : Array.isArray(v) ? v.map((o: any) => String(o?.v ?? '')) : []
  return list
    .flatMap((s) => s.split(/[、,，/／]/))
    .map((s) => s.trim())
    .filter(Boolean)
}

type Chara = { main: boolean; actors: { id?: number; name: string }[] }

/**
 * 角色与声优。v0 的这个接口会单独卡死(2026-12 某些条目要等 60 秒才报 504),
 * 所以不经 v0() —— 它失败不代表整个 v0 不可用;两条路都拿不到就返回 null。
 */
async function fetchCharas(id: number): Promise<Chara[] | null> {
  try {
    const r = await bgmFetch(`/v0/subjects/${id}/characters`)
    if (r.ok || r.status === 404) {
      const raw = r.ok ? await r.json() : []
      return (Array.isArray(raw) ? raw : []).map((c: any) => ({
        main: c.relation === '主角' || c.relation === '配角',
        actors: (c.actors ?? []).map((a: any) => ({ id: a?.id, name: a?.name })),
      }))
    }
  } catch {}
  try {
    const r = await p1(null, `/subjects/${id}/characters?limit=100`)
    if (!r.ok) return null
    return ((await r.json()).data ?? []).map((c: any) => ({
      main: c.type === 1 || c.type === 2, // 1 主角 2 配角 3 客串
      actors: (c.casts ?? []).map((k: any) => ({ id: k?.person?.id, name: k?.person?.name })),
    }))
  } catch {
    return null
  }
}

const cacheKey = (id: number) => `staff2:${id}` // staff2:加了系列构成/人物设定,旧缓存作废
const CACHE_TTL = 30 * 86400_000

/** 已缓存的部分不再请求,瞬间完成 */
export const cachedStaff = (id: number) => readCache<StaffInfo>(cacheKey(id), CACHE_TTL)

/** 读这些条目大约要几分钟;0 = 不到 1 分钟。每部按 0.7 秒估算(两次请求加 120 ms 间隔),接口慢时会更久 */
export function staffMinutes(ids: number[]): number {
  const seconds = ids.filter((id) => !cachedStaff(id)).length * 0.7
  return seconds < 60 ? 0 : Math.ceil(seconds / 60)
}

/** onStaff:制作信息先到就先给(声优常慢好几秒),此时 actors 为空 */
export async function fetchStaff(id: number, onStaff?: (info: StaffInfo) => void): Promise<StaffInfo> {
  const hit = cachedStaff(id)
  if (hit) return hit
  const later = fetchCharas(id) // 自己吞掉错误,返回 null
  const { infobox } = await loadSubject(id) // 读不到就抛错,不当成“没有制作信息”
  const base: StaffInfo = {
    studio: pickInfo(infobox, '动画制作'),
    director: pickInfo(infobox, '导演'),
    series: pickInfo(infobox, '系列构成'),
    chara: [...pickInfo(infobox, '人物设定'), ...pickInfo(infobox, '角色设计')],
    actors: [],
  }
  onStaff?.(base)
  const charas = await later
  const actors = new Map<number, string>()
  for (const c of charas ?? []) if (c.main) for (const a of c.actors) if (a?.id && !actors.has(a.id)) actors.set(a.id, a.name)
  const info: StaffInfo = { ...base, actors: [...actors].slice(0, 24).map(([aid, name]) => ({ id: aid, name })) }
  if (!charas) return { ...info, noActors: true } // 声优没拿到就不落 30 天缓存,下次再试
  writeCache(cacheKey(id), info)
  return info
}

export interface StaffBatchOpts {
  alive: () => boolean
  initial?: Map<number, StaffInfo>
  concurrency?: number
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
  onBatch?: (got: Map<number, StaffInfo>) => void
}

export interface StaffBatchResult {
  got: Map<number, StaffInfo>
  missed: Set<number>
}

/**
 * 批量加载制作与声优信息:已缓存的同步读出、不等待 120 ms;未缓存的按最多 3 部并发请求,
 * 每一路在相邻两部之间保留 120 ms 间隔。alive() 返回 false 或 signal 取消后不再开始新的一部。
 */
export async function loadStaffBatch(ids: number[], opts: StaffBatchOpts): Promise<StaffBatchResult> {
  const { alive, onProgress, onBatch, signal } = opts
  const got = new Map(opts.initial)
  const missed = new Set<number>()
  const uncached: number[] = []
  const total = ids.length
  let done = 0

  for (const id of ids) {
    const hit = cachedStaff(id)
    if (hit) {
      got.set(id, hit)
      done++
    } else {
      uncached.push(id)
    }
  }
  if (done > 0 && alive()) {
    onProgress?.(done, total)
    onBatch?.(new Map(got))
  }
  if (!uncached.length || !alive() || signal?.aborted) return { got, missed }

  const ac = new AbortController()
  const onCancel = () => ac.abort()
  if (signal?.aborted) ac.abort()
  else signal?.addEventListener('abort', onCancel, { once: true })

  const sleep120 = () =>
    new Promise<void>((resolve) => {
      if (ac.signal.aborted || !alive()) return resolve()
      const onAbort = () => {
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(() => {
        ac.signal.removeEventListener('abort', onAbort)
        resolve()
      }, 120)
      ac.signal.addEventListener('abort', onAbort, { once: true })
    })

  const limit = Math.min(Math.max(1, opts.concurrency ?? 3), 3)
  let started = 0
  let fetched = 0
  try {
    await pool(
      uncached,
      limit,
      async (id) => {
        if (!alive()) {
          ac.abort()
          return
        }
        started++
        try {
          const info = await fetchStaff(id)
          got.set(id, info)
          if (info.noActors) missed.add(id)
        } catch {
          missed.add(id)
        }
        done++
        fetched++
        if (!alive() || ac.signal.aborted) {
          ac.abort()
          return
        }
        onProgress?.(done, total)
        if (fetched % 10 === 0) onBatch?.(new Map(got))
        if (started < uncached.length) await sleep120()
      },
      ac.signal,
    )
  } finally {
    signal?.removeEventListener('abort', onCancel)
  }
  return { got, missed }
}

export interface StaffRank {
  name: string
  n: number
  avg: number | null // 我给这些作品的平均分
  id?: number
}
export interface StaffRanks {
  studios: StaffRank[]
  directors: StaffRank[]
  actors: StaffRank[]
}

export function aggregateStaff(items: LibItem[], staff: Map<number, StaffInfo>): StaffRanks {
  const rank = (get: (s: StaffInfo) => { name: string; id?: number }[]) => {
    const m = new Map<string, { n: number; rs: number; rn: number; id?: number }>()
    for (const it of items) {
      const s = staff.get(it.id)
      if (!s) continue
      for (const e of get(s)) {
        const r = m.get(e.name) ?? { n: 0, rs: 0, rn: 0, id: e.id }
        r.n += 1
        if (it.rate > 0) {
          r.rs += it.rate
          r.rn += 1
        }
        m.set(e.name, r)
      }
    }
    return [...m.entries()]
      .map(([name, r]) => ({ name, n: r.n, avg: r.rn ? r.rs / r.rn : null, id: r.id }))
      .sort((a, b) => b.n - a.n || (b.avg ?? 0) - (a.avg ?? 0))
      .slice(0, 10)
  }
  return {
    studios: rank((s) => s.studio.map((name) => ({ name }))),
    directors: rank((s) => s.director.map((name) => ({ name }))),
    actors: rank((s) => s.actors),
  }
}
