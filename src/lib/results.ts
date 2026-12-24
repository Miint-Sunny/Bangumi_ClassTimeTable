/**
 * 讨论会的投票结果:由一间房的票生成结果榜;主持人本机留一份,房间关闭或到期后仍能查看。
 * 键名不用 btt:discuss: 开头:那一类会写进备份文件,而结果里有其他人的昵称。
 */
import type { Show } from '../types'
import { buildBoard, type Board, type VoteNames } from './consensus'
import type { RoomState } from './room'

export interface SavedResult {
  code: string
  at: number // 最后一次投票或翻页的时刻
  order: number[]
  tally: RoomState['tally']
}

export const NO_VOTES: VoteNames = { wish: [], maybe: [], skip: [] }

/** 名单里已经没有的作品(数据更新后被移除)仍要列出,用编号代替片名 */
export function resultBoard(r: Pick<RoomState, 'order' | 'tally'>, find: (id: number) => Show | undefined): Board {
  const list = r.order.map((id) => find(id) ?? { id, nameCn: `#${id}`, nameJp: `#${id}`, periodDays: 7, sites: [], fromCalendar: false })
  return buildBoard(list, (id) => r.tally[String(id)] ?? NO_VOTES)
}

const MAX_KEPT = 10 // 每季最多留这么多场,超出时去掉最早的
const keyOf = (season: string) => `btt:room:result:${season}`

export function loadResults(season: string): SavedResult[] {
  try {
    const list = JSON.parse(localStorage.getItem(keyOf(season)) ?? '[]')
    return Array.isArray(list) ? list.filter((r) => r?.code && Array.isArray(r.order) && r.tally) : []
  } catch {
    return []
  }
}

/**
 * 房间每次有变化都保存,不等关房:主持人可能没有关房就离开,房间 24 小时后自动删除。
 * 一票都没有的不留。返回最新的列表。
 */
export function saveResult(state: RoomState): SavedResult[] {
  const { code, order, tally, updatedAt } = state
  const kept = loadResults(state.season).filter((r) => r.code !== code)
  const list = Object.keys(tally).length ? [{ code, at: updatedAt, order, tally }, ...kept].slice(0, MAX_KEPT) : kept
  try {
    localStorage.setItem(keyOf(state.season), JSON.stringify(list))
  } catch {}
  return list
}
