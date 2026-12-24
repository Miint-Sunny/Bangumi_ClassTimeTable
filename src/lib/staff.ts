/**
 * 制作公司 / 导演 / 声优榜:按需拉每部条目的 infobox(动画制作、导演)与角色表(主角/配角的声优),
 * 官方 API,每部两次请求,结果裁剪后缓存 30 天(再算零请求)。讨论会页也用它。
 */

import { bgmFetch, readCache, writeCache } from './api'
import { p1, v0, withP1Fallback } from './p1'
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

const okJson = async (r: Response) => {
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.json()
}

/** 制作信息:条目的 infobox。读不到就抛错,不当成「没有制作信息」。 */
const fetchInfobox = (id: number) =>
  withP1Fallback(
    async () => (await okJson(await v0(null, `/v0/subjects/${id}`))).infobox ?? [],
    async () =>
      // p1 的 infobox 是 { key, values: [{ v }] },pickInfo 认 value 数组里的 v
      ((await okJson(await p1(null, `/subjects/${id}`))).infobox ?? []).map((x: any) => ({ key: x.key, value: x.values })),
  )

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

/** onStaff:制作信息先到就先给(声优常慢好几秒),此时 actors 为空 */
export async function fetchStaff(id: number, onStaff?: (info: StaffInfo) => void): Promise<StaffInfo> {
  const key = `staff2:${id}` // staff2:加了系列构成/人物设定,旧缓存作废
  const hit = readCache<StaffInfo>(key, 30 * 86400_000)
  if (hit) return hit
  const later = fetchCharas(id) // 自己吞掉错误,返回 null
  const infobox = await fetchInfobox(id)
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
  writeCache(key, info)
  return info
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
