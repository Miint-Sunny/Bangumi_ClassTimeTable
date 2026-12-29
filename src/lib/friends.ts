/**
 * 好友的公开收藏。取数只有 pull 一处(v0 不可用时改走 p1),三种用法各取所需:
 *  - 课表的好友进度:只要在看,缓存 1 小时
 *  - 讨论会的好友想看:只要想看(已有完整缓存时直接使用),缓存 24 小时
 *  - 统计页的重合度:全部状态,缓存 24 小时
 */

import { clearCacheKey, readCache, writeCache } from './api'
import type { LibItem } from './bgm'
import { p1, v0, withP1Fallback } from './p1'
import { pearson } from './stats'

/** 每种状态最多读这么多部 */
const MAX_ROWS = 1000

/** 读不到好友的收藏;private = 用户不存在或收藏不公开,重试没有用 */
export class FriendError extends Error {
  constructor(readonly kind: 'private' | 'network') {
    super(kind)
  }
}

/** 界面文字的词条,由调用方过 t() */
export const friendErrorText = (kind: FriendError['kind']) => (kind === 'private' ? '用户不存在或收藏未公开' : '无法加载')

interface Row {
  id: number
  type: number
  rate: number
  ep: number
  at?: string
}

async function pull(username: string, types: number[]): Promise<{ rows: Row[]; partial: boolean }> {
  const u = encodeURIComponent(username)
  try {
    return await withP1Fallback(
      () =>
        collect(types, (type, offset) => v0(null, `/v0/users/${u}/collections?subject_type=2&type=${type}&limit=50&offset=${offset}`), 50, (c) => ({
          id: c.subject_id, rate: c.rate ?? 0, ep: c.ep_status ?? 0, at: c.updated_at,
        })),
      () =>
        collect(types, (type, offset) => p1(null, `/users/${u}/collections/subjects?subjectType=2&type=${type}&limit=100&offset=${offset}`), 100, (s) => ({
          id: s.id, rate: s.interest?.rate ?? 0, ep: s.interest?.epStatus ?? 0,
          at: s.interest?.updatedAt ? new Date(s.interest.updatedAt * 1000).toISOString() : undefined,
        })),
    )
  } catch (e) {
    throw e instanceof FriendError ? e : new FriendError('network')
  }
}

type Pager = (type: number, offset: number) => Promise<Response>

async function collect(types: number[], page: Pager, size: number, row: (raw: any) => Omit<Row, 'type'>) {
  const rows: Row[] = []
  let partial = false
  for (const type of types) {
    for (let offset = 0; ; offset += size) {
      if (offset >= MAX_ROWS) {
        partial = true
        break
      }
      const r = await page(type, offset)
      if (r.status === 404 || r.status === 403) throw new FriendError('private')
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const d = await r.json()
      const data: any[] = d.data ?? []
      for (const raw of data) rows.push({ ...row(raw), type })
      if (!data.length || offset + size >= (d.total ?? 0)) break
    }
  }
  return { rows, partial }
}

export interface FriendWatching {
  subjectId: number
  ep: number
  updatedAt?: string
}

export async function fetchFriendWatching(username: string): Promise<FriendWatching[]> {
  const key = `friend:${username}`
  const hit = readCache<FriendWatching[]>(key, 3600_000)
  if (hit) return hit
  const { rows } = await pull(username, [3])
  const out = rows.map((r) => ({ subjectId: r.id, ep: r.ep, updatedAt: r.at }))
  writeCache(key, out)
  return out
}

const wishKey = (username: string) => `friendwish:${username}`

export async function fetchFriendWish(username: string): Promise<number[]> {
  const key = wishKey(username)
  const hit = readCache<number[]>(key, 86400_000)
  if (hit) return hit
  const full = readCache<FriendLib>(`friendlib2:${username}`, 86400_000)
  if (full) return full.items.filter((it) => it.type === 1).map((it) => it.id)
  const { rows } = await pull(username, [1])
  const out = rows.map((r) => r.id)
  writeCache(key, out)
  return out
}

export interface FriendLib {
  items: { id: number; type: number; rate: number }[]
  fetchedAt: number
  partial?: boolean // 收藏太多,每种状态只读了前 MAX_ROWS 部
}

export async function fetchFriendLibrary(username: string): Promise<FriendLib> {
  const key = `friendlib2:${username}` // 2:旧版会把读不到的存成空收藏
  const hit = readCache<FriendLib>(key, 86400_000)
  if (hit) return hit
  const { rows, partial } = await pull(username, [2, 3, 5, 4, 1])
  const lib: FriendLib = { items: rows.map(({ id, type, rate }) => ({ id, type, rate })), fetchedAt: Date.now(), partial }
  writeCache(key, lib)
  clearCacheKey(wishKey(username)) // 完整收藏更新成功后清掉旧的想看缓存,避免讨论会读到过期数据
  return lib
}

export interface Overlap {
  username: string
  common: number // 双方都收藏过的
  commonDone: number // 双方都看过的
  ratedBoth: number
  corr: number | null // 评分相关系数(≥5 部共同打分才算)
  theirs: number
  partial: boolean
}

export function overlap(mine: LibItem[] | ReadonlyMap<number, LibItem>, theirs: FriendLib, username: string): Overlap {
  const my = mine instanceof Map ? mine : new Map((mine as LibItem[]).map((i) => [i.id, i]))
  let common = 0
  let commonDone = 0
  const xs: number[] = []
  const ys: number[] = []
  for (const t of theirs.items) {
    const m = my.get(t.id)
    if (!m) continue
    common++
    if (m.type === 2 && t.type === 2) commonDone++
    if (m.rate > 0 && t.rate > 0) {
      xs.push(m.rate)
      ys.push(t.rate)
    }
  }
  return { username, common, commonDone, ratedBoth: xs.length, corr: xs.length >= 5 ? pearson(xs, ys) : null, theirs: theirs.items.length, partial: !!theirs.partial }
}
