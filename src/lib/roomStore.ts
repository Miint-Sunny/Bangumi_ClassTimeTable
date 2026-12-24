/** 讨论会房间在本机的记录:主持人的房间、参与者的座位和昵称,以及邀请链接的写法 */

export interface HostRoom {
  code: string
  hostKey: string
  season: string
  nick: string // 开房时定下的名字,之后切换语言或登录都不变
}
export interface Seat {
  mid: string
  token: string
  nick: string
}

/** 参与者打开的链接:同站 #join/房间码 */
export const joinUrl = (code: string) => `${location.origin}${location.pathname}#join/${code}`
/** 地址里的房间码;不是有效的邀请链接时为空 */
export const joinCodeOf = (hash: string) => /^#join\/([A-Za-z0-9]{6})$/.exec(hash)?.[1]?.toUpperCase() ?? ''

const read = <T>(key: string): T | null => {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}
const write = (key: string, v: unknown) => {
  try {
    if (v === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(v))
  } catch {}
}

const hostKeyOf = (season: string) => `btt:room:host:${season}`
export const loadHostRoom = (season: string): HostRoom | null => {
  const r = read<HostRoom>(hostKeyOf(season))
  return r?.code && r.hostKey ? { ...r, nick: r.nick ?? '' } : null // 改版前的记录没有 nick
}
export const saveHostRoom = (season: string, room: HostRoom | null) => write(hostKeyOf(season), room)

/** 只记最近一间:同一时间不会在两间房里 */
const SEAT = 'btt:room:seat'
export const loadSeat = (code: string): Seat | null => {
  const s = read<Seat & { code: string }>(SEAT)
  return s?.code === code && s.mid && s.token ? { mid: s.mid, token: s.token, nick: s.nick } : null
}
export const saveSeat = (code: string, seat: Seat | null) => write(SEAT, seat && { code, ...seat })

const NICK = 'btt:room:nick'
export const loadNick = (): string => {
  try {
    return localStorage.getItem(NICK) ?? ''
  } catch {
    return ''
  }
}
export const saveNick = (nick: string) => {
  try {
    localStorage.setItem(NICK, nick)
  } catch {}
}
