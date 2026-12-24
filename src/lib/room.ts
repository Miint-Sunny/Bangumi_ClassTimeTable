/**
 * 讨论会房间的客户端:后端是 worker.js 里的 Room Durable Object(/api/room/*)。
 * 主持人开房得房间码 + hostKey(只存本机);参与者用昵称进房,拿到 mid + token,同一台设备凭它重进。
 * 状态靠 WebSocket 推送,连不上时退回轮询;写入一律走 HTTP,由 Outbox 排队、重试。
 * GitHub Pages 镜像没有 Worker,请求会落到静态 404 页 → 抛 RoomError('no room service')。
 */
import type { Show } from '../types'
import type { HostRoom, Seat } from './roomStore'

export type Vote = 'wish' | 'maybe' | 'skip'
export const VOTES: Vote[] = ['wish', 'maybe', 'skip']
export const VOTE_LABEL: Record<Vote, string> = { wish: '想看', maybe: '观望', skip: '跳过' }

export interface RoomState {
  code: string
  season: string
  rev: number // 每次改动加一
  at: number // 服务端生成这份状态的时刻,严格递增;在线名单变化时只有它变
  current: number | null
  order: number[]
  tally: Record<string, Record<Vote, string[]>>
  host: string
  members: string[] // 进过房间的所有人
  online: string[]
  createdAt: number
  updatedAt: number
}

/** 房间里存的作品资料:参与者的手机只靠它显示 */
export type RoomShow = Pick<Show, 'id' | 'nameCn' | 'nameJp' | 'nameHant' | 'nameEn' | 'image' | 'firstAirDate' | 'airHint' | 'web' | 'sourceType' | 'wish'>

export class RoomError extends Error {
  constructor(
    public status: number,
    message: string,
    public data: Record<string, unknown> = {},
  ) {
    super(message)
  }
}
/** 重试也没用的错误:房间没了、凭据不对、参数不对 */
const isFatal = (e: unknown) => e instanceof RoomError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429

const BASE = `${import.meta.env.BASE_URL}api/room`
const TIMEOUT_MS = 8000

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let resp: Response
  try {
    resp = await fetch(BASE + path, {
      ...init,
      signal: AbortSignal.timeout?.(TIMEOUT_MS),
      headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    })
  } catch (e) {
    throw new RoomError(0, e instanceof Error ? e.message : String(e))
  }
  if (!(resp.headers.get('Content-Type') ?? '').includes('json')) throw new RoomError(resp.status, resp.status >= 500 ? `HTTP ${resp.status}` : 'no room service')
  const data = await resp.json().catch(() => null)
  if (!resp.ok) throw new RoomError(resp.status, String(data?.error ?? `HTTP ${resp.status}`), data ?? {})
  if (!data) throw new RoomError(0, 'incomplete response') // 传输中断,只收到一部分:当作网络错误重试,不能当成空状态
  return data as T
}
const post = <T>(path: string, body: unknown, hostKey?: string) =>
  call<T>(path, { method: 'POST', body: JSON.stringify(body), headers: hostKey ? { 'X-Host-Key': hostKey } : {} })

const toRoomShow = (s: Show): RoomShow => ({
  id: s.id,
  nameCn: s.nameCn,
  nameJp: s.nameJp,
  nameHant: s.nameHant,
  nameEn: s.nameEn,
  image: s.image,
  firstAirDate: s.firstAirDate,
  airHint: s.airHint,
  web: s.web,
  sourceType: s.sourceType,
  wish: s.wish,
})

export const createRoom = (season: string, shows: Show[], nick: string, votes: Record<number, Vote>) =>
  post<{ code: string; hostKey: string; state: RoomState }>('', { season, nick, votes, order: shows.map((s) => s.id), shows: shows.map(toRoomShow) })
export const roomState = (code: string, mid = '') => call<RoomState>(`/${code}`, { headers: mid ? { 'X-Room-Mid': mid } : {} })
export const roomShows = async (code: string) => (await call<{ shows: RoomShow[] }>(`/${code}/shows`)).shows
export async function joinRoom(code: string, who: { nick: string; takeover?: boolean } | Seat): Promise<{ seat: Seat; state: RoomState }> {
  const { mid, token, nick, ...state } = await post<Seat & RoomState>(`/${code}/join`, { v: 2, ...who }) // v:区别于改版前的页面
  return { seat: { mid, token, nick }, state }
}
/** v 为 null 表示撤回 */
export const voteRoom = (code: string, me: Pick<Seat, 'mid' | 'token'>, id: number, v: Vote | null, seq: number) =>
  post<RoomState>(`/${code}/vote`, { mid: me.mid, token: me.token, id, v, seq })
export const setCurrent = (code: string, hostKey: string, id: number | null, order: number[], seq: number) =>
  post<RoomState>(`/${code}/current`, { id, order, seq }, hostKey)
export const closeRoom = (code: string, hostKey: string) => post<{ ok: true }>(`/${code}/close`, {}, hostKey)
/** 主持人也是房间里的一名成员 */
export const hostSeat = (r: HostRoom): Seat => ({ mid: 'host', token: r.hostKey, nick: r.nick })

// ── 写入:按键排队,一次只发一个 ─────────────────────────────────────

let lastSeq = 0
/** 递增序号:服务端据此丢掉晚到的旧请求 */
const nextSeq = () => (lastSeq = Math.max(lastSeq + 1, Date.now()))
const RETRY_MS = [1000, 2000, 4000, 8000]

/**
 * 每个键只留最后一次的意图(翻到哪部、某部投什么)。失败就过一会儿再发,期间改了主意发新的;
 * 一次只有一个请求在路上,顺序不会乱。
 */
export class Outbox<V> {
  readonly pending = new Map<string, V>()
  private busy = false
  private stopped = false
  private wake: (() => void) | null = null
  /** 连续失败次数;> 0 时界面提示"尚未送达" */
  fails = 0

  constructor(
    private send: (key: string, v: V, seq: number) => Promise<void>,
    private onChange: () => void = () => {},
    private onFatal: (key: string, e: RoomError) => void = () => {},
  ) {}

  set(key: string, v: V) {
    this.pending.delete(key) // 重新放到队尾
    this.pending.set(key, v)
    this.onChange()
    void this.run()
  }

  /** 网络恢复:不等退避,马上再试 */
  kick() {
    this.wake?.()
  }

  stop() {
    this.stopped = true
    this.pending.clear()
    this.kick()
  }

  private async run() {
    if (this.busy) return
    this.busy = true
    while (!this.stopped && this.pending.size) {
      const [key, v] = this.pending.entries().next().value as [string, V]
      try {
        await this.send(key, v, nextSeq())
        this.fails = 0
        if (this.pending.get(key) === v) this.pending.delete(key)
      } catch (e) {
        if (this.stopped) break
        if (isFatal(e)) {
          this.fails = 0
          if (this.pending.get(key) === v) this.pending.delete(key)
          this.onFatal(key, e as RoomError)
        } else {
          this.fails++
          this.onChange()
          await this.sleep(RETRY_MS[Math.min(this.fails, RETRY_MS.length) - 1])
        }
      }
      if (!this.stopped) this.onChange()
    }
    this.busy = false
  }

  private sleep(ms: number) {
    return new Promise<void>((done) => {
      const id = setTimeout(done, ms)
      this.wake = () => {
        clearTimeout(id)
        done()
      }
    }).finally(() => (this.wake = null))
  }
}

// ── 状态:WebSocket 推送,连不上退回轮询 ─────────────────────────────

const GONE = 4404 // 与 worker.js 的 CLOSE_ROOM_GONE 一致
const PING_MS = 30_000
const PONG_MS = 6000
const POLL_MS = 4000
const RECONNECT_MS = [1000, 2000, 5000, 10_000, 20_000, 30_000]

export type LinkStatus = 'connecting' | 'on' | 'off' // on = 收得到最新状态(推送或轮询);off = 网络断开

export class RoomLink {
  state: RoomState | null = null
  status: LinkStatus = 'connecting'
  private ws: WebSocket | null = null
  private tries = 0
  private stopped = false
  private waiting = false // 发了 ping 还没等到回音
  private timers: { retry?: number; poll?: number; ping?: number; pong?: number } = {}

  constructor(
    private code: string,
    private seat: Seat | null,
    private on: { change: () => void; gone: () => void },
  ) {}

  start() {
    window.addEventListener('online', this.kick)
    window.addEventListener('offline', this.cut)
    window.addEventListener('pageshow', this.kick)
    document.addEventListener('visibilitychange', this.kick)
    this.connect()
  }

  stop() {
    this.stopped = true
    window.removeEventListener('online', this.kick)
    window.removeEventListener('offline', this.cut)
    window.removeEventListener('pageshow', this.kick)
    document.removeEventListener('visibilitychange', this.kick)
    for (const id of Object.values(this.timers)) clearTimeout(id)
    this.drop()
  }

  /** 收下一份状态:HTTP 回包、推送、轮询都从这里进,旧的不要 */
  push(s: RoomState) {
    const cur = this.state
    if (this.stopped || (cur && (s.rev < cur.rev || (s.rev === cur.rev && s.at < cur.at)))) return
    this.state = s
    this.on.change()
  }

  /** 系统报告断网:不等探测超时,马上说明 */
  private cut = () => {
    this.lost()
    this.setStatus('off')
  }

  /** 有请求发不出去:顺便看看连接还在不在 */
  probe() {
    if (!this.stopped) this.ping()
  }

  /** 回到前台或网络恢复:手机锁屏后连接常常已经断了却没有通知,先探一下 */
  private kick = () => {
    if (this.stopped || document.visibilityState === 'hidden') return
    if (this.ws?.readyState === 1) this.ping()
    else if (this.ws?.readyState !== 0) {
      this.tries = 0
      this.connect()
    }
  }

  private connect() {
    clearTimeout(this.timers.retry)
    this.drop()
    const url = new URL(`${BASE}/${this.code}/ws`, location.href)
    url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:'
    let ws: WebSocket
    try {
      ws = new WebSocket(url)
    } catch {
      return this.lost()
    }
    this.ws = ws
    this.timers.pong = window.setTimeout(() => this.lost(), PONG_MS)
    let live = false
    ws.onopen = () => {
      if (this.seat) ws.send(JSON.stringify({ mid: this.seat.mid, token: this.seat.token }))
    }
    ws.onmessage = (e) => {
      if (this.ws !== ws) return
      clearTimeout(this.timers.pong)
      this.waiting = false
      if (e.data === 'pong') return
      if (!live) {
        live = true
        this.tries = 0
        this.setStatus('on')
        clearTimeout(this.timers.poll)
        this.timers.poll = undefined
        this.schedulePing()
      }
      this.push(JSON.parse(e.data) as RoomState)
    }
    ws.onclose = (e) => {
      if (this.ws !== ws) return
      if (e.code === GONE) this.end()
      else this.lost()
    }
  }

  private schedulePing() {
    clearTimeout(this.timers.ping)
    this.timers.ping = window.setTimeout(() => this.ping(), PING_MS)
  }

  private ping() {
    if (this.ws?.readyState !== 1 || this.waiting) return
    this.waiting = true
    this.ws.send('ping')
    this.timers.pong = window.setTimeout(() => this.lost(), PONG_MS)
    this.schedulePing()
  }

  /** 推送断了:先用轮询顶上,同时按退避重连 */
  private lost() {
    if (this.stopped) return
    this.drop()
    clearTimeout(this.timers.retry)
    this.timers.retry = window.setTimeout(() => this.connect(), RECONNECT_MS[Math.min(this.tries++, RECONNECT_MS.length - 1)])
    if (!this.timers.poll) void this.poll()
  }

  private async poll() {
    this.timers.poll = window.setTimeout(() => void this.poll(), POLL_MS)
    if (document.visibilityState === 'hidden') return
    try {
      const s = await roomState(this.code, this.seat?.mid)
      if (this.stopped) return
      this.setStatus('on')
      this.push(s)
    } catch (e) {
      if (this.stopped) return
      if (e instanceof RoomError && e.status === 404) this.end()
      else if (this.ws?.readyState !== 1) this.setStatus('off')
    }
  }

  private setStatus(s: LinkStatus) {
    if (this.status === s) return
    this.status = s
    this.on.change()
  }

  private end() {
    this.stop()
    this.on.gone()
  }

  private drop() {
    clearTimeout(this.timers.ping)
    clearTimeout(this.timers.pong)
    this.waiting = false
    const ws = this.ws
    this.ws = null
    if (ws && ws.readyState < 2) ws.close()
  }
}
