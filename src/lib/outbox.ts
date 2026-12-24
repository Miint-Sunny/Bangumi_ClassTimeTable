/**
 * 写回队列:应用内的改动先落进 localStorage,再逐条写到 bgm,断网、刷新都不丢。
 *
 *  - 只有 bgm 明确拒绝(4xx)才算失败:记下原因、留在队列里,等用户再改、点立即同步,或一天后再试。
 *    断网、超时、5xx、限流都只是「还没送到」,不计次数。
 *  - 写回内容以比较结果为准(settle):bgm 较新的,以及需要用户选择的,从队列中移除。
 *  - 确认按内容比对:发送期间又改过的字段留着继续发。
 *  - 每个账号一份队列。换号、断开以后,旧账号还在路上的发送到此为止(alive)。
 *  - 送到的改动记下时刻(acks):比它更早开始的拉取可能还是旧值,由 overlayAcks 补正,跨标签页同样有效。
 */
import { applyPatch, confirmPushed, fetchEpisodes, lastPull, remoteType, type EpRow, type RemotePull } from './bgm'
import { BgmAuthError, JSON_HDR, Rejected, V0Down, ensureOk, p1, v0, withP1Fallback } from './p1'
import { FIELDS } from './reconcile'
import { saveItem } from './storage'

const LEGACY_KEY = 'btt:bgm:queue' // 旧版所有账号共用一份
const DAY_MS = 86400_000
const ACK_KEEP = 3600_000 // 一次拉取不会超过这么久

export interface PushPatch {
  type?: number // 只在状态变了时带:bgm 每收到一次就发一条「在看 XX」的动态
  ep?: number
  rate?: number // 0 = 清除评分
  tags?: string[]
  comment?: string // '' = 清空吐槽
  private?: boolean
}
interface QueueItem extends PushPatch {
  cur?: number // 改动时本机的收藏状态;bgm 上还没有这条收藏时用它新建
  error?: string // bgm 拒绝的原因
  errorAt?: number
}
type Queue = Record<string, QueueItem>
interface Ack {
  id: number
  at: number
  sent: PushPatch
}
interface Box {
  items: Queue
  acks: Ack[]
}
const hasWork = (it: QueueItem) => FIELDS.some((f) => it[f] !== undefined)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export interface PushSummary {
  waiting: number // 还没送到,会自动再试
  failed: { id: number; reason: string }[] // bgm 拒绝
}

/** 旧版的共用队列归当时登录着的账号 */
export function adoptLegacyQueue(username: string) {
  try {
    const items: Queue = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? 'null')
    if (items) new Outbox(username).adopt(items)
    localStorage.removeItem(LEGACY_KEY)
  } catch {}
}

// ── 发送 ──────────────────────────────────────────────────────────

/** 失败原因:bgm 的章节列表比要写的进度短,后面跟实际集数 */
export const SHORT_EPS = 'eps:'

/** 状态、评分、标签、吐槽、可见性。进度不能走这里:v0 的 ep_status 只收书籍,带上就整条退回。 */
async function pushFields(token: string, id: number, f: PushPatch) {
  const body = JSON.stringify(f)
  await withP1Fallback(
    async () => ensureOk(await v0(token, `/v0/users/-/collections/${id}`, { method: 'POST', headers: JSON_HDR, body })),
    async () => {
      // p1 不收带空格的标签,按空白拆开
      const tags = f.tags?.flatMap((t) => t.split(/\s+/)).filter(Boolean)
      await ensureOk(await p1(token, `/collections/subjects/${id}`, { method: 'PUT', headers: JSON_HDR, body: tags ? JSON.stringify({ ...f, tags }) : body }))
    },
  )
}

/**
 * 进度 = bgm 上已标记的章节数。加:从头补标没看的本篇;减:从后往前取消。
 * 已经跳着标过的章节不动,总数对得上就行。返回写完以后 bgm 上实际是几集。
 * seen = 上次看到 bgm 上是几集;对不上说明那边也动过,这时取大的,不把那边新标的取消掉。
 */
async function pushProgress(token: string, id: number, want: number, seen: number | undefined): Promise<number> {
  return withP1Fallback(
    async () => {
      const path = `/v0/users/-/collections/${id}/episodes`
      const rows = await fetchEpisodes(token, id)
      const main = (r: EpRow) => r.episode.type === 0
      const marked = rows.filter((r) => r.type !== 0)
      const more = want - marked.length
      if (more < 0 && seen !== undefined && marked.length !== seen) return marked.length
      const picked =
        more > 0
          ? rows.filter((r) => main(r) && r.type === 0).sort((a, b) => a.episode.sort - b.episode.sort).slice(0, more)
          : marked.sort((a, b) => Number(main(b)) - Number(main(a)) || b.episode.sort - a.episode.sort).slice(0, -more)
      if (picked.length) {
        const body = JSON.stringify({ episode_id: picked.map((r) => r.episode.id), type: more > 0 ? 2 : 0 })
        const resp = await v0(token, path, { method: 'PATCH', headers: JSON_HDR, body })
        // 直连不通时走的同源转发可能不收 PATCH:这一条改走 p1
        if (resp.status === 405) throw new V0Down('HTTP 405')
        await ensureOk(resp)
      }
      return marked.length + Math.sign(more) * picked.length
    },
    async () => {
      await ensureOk(await p1(token, `/collections/subjects/${id}`, { method: 'PATCH', headers: JSON_HDR, body: JSON.stringify({ epStatus: want }) }))
      return want
    },
  )
}

export class Outbox {
  private key: string
  private tail: Promise<unknown> = Promise.resolve()
  private unsaved: Box | null = null // 存储写不进去时退到内存,至少本次打开期间还能送出去

  /** onConfirm:bgm 上已经是 state;sent 是为此发出去的(进度可能因为那边更多而不一样) */
  constructor(
    private username: string,
    private onConfirm: (id: number, state: PushPatch, sent: PushPatch) => void = () => {},
  ) {
    this.key = `btt:bgm:box:${username}`
  }

  private load(): Box {
    if (this.unsaved) return structuredClone(this.unsaved)
    try {
      const b = JSON.parse(localStorage.getItem(this.key) ?? 'null')
      return { items: b?.items ?? {}, acks: b?.acks ?? [] }
    } catch {
      return { items: {}, acks: [] }
    }
  }
  private save(b: Box) {
    this.unsaved = saveItem(this.key, JSON.stringify(b)) ? null : b
  }

  adopt(items: Queue) {
    const b = this.load()
    this.save({ ...b, items: { ...items, ...b.items } })
  }

  /** cur = 本机现在的收藏状态 */
  enqueue(id: number, patch: PushPatch, cur?: number) {
    const b = this.load()
    const { error, errorAt, ...old } = b.items[id] ?? {}
    b.items[id] = { ...old, ...patch, cur: patch.type ?? cur ?? old.cur }
    this.save(b)
  }

  /**
   * 本机取消追番:撤回还没送出去的状态改动。
   * bgm 上本来就没有这条收藏的,整条撤掉;有的只撤状态,评分、标签等改动照发。
   */
  cancelStatus(id: number) {
    const b = this.load()
    const it = b.items[id]
    if (!it) return
    const remote = remoteType(this.username, id)
    delete it.type
    it.cur = remote // 搁置、看过等原样留着
    if (remote === undefined || !hasWork(it)) delete b.items[id]
    this.save(b)
  }

  clear() {
    this.unsaved = null
    try {
      localStorage.removeItem(this.key)
    } catch {}
  }

  summary(): PushSummary {
    const all = Object.entries(this.load().items)
    const failed = all.filter(([, it]) => it.error !== undefined).map(([id, it]) => ({ id: Number(id), reason: it.error! }))
    return { waiting: all.length - failed.length, failed }
  }

  /** 拉取期间送到的改动补进拉取结果 */
  overlayAcks(r: RemotePull) {
    for (const a of this.load().acks) if (a.at >= r.at) applyPatch(r, a.id, a.sent)
  }

  /** 等待写回的条目,不含被 bgm 拒绝的 */
  waiting = (): number[] => Object.entries(this.load().items).filter(([, it]) => it.error === undefined).map(([id]) => Number(id))

  /** 使队列与比较结果一致:没有写回内容的条目移除。内容不变的条目保留失败记录,避免重复发送。 */
  settle(want: Map<number, { patch: PushPatch; cur: number }>, keep: (id: number) => boolean) {
    const b = this.load()
    for (const key of Object.keys(b.items)) if (!want.has(Number(key)) && !keep(Number(key))) delete b.items[key]
    for (const [id, { patch, cur }] of want) {
      const old = b.items[id]
      const unchanged = old && FIELDS.every((f) => same(old[f], patch[f]))
      b.items[id] = unchanged ? { ...old, cur } : { ...patch, cur }
    }
    this.save(b)
  }

  /** 送到了:从队列里划掉这几个字段(期间又改过的留着),并补进拉取缓存 */
  private confirm(id: number, state: PushPatch, sent = state) {
    confirmPushed(this.username, id, state)
    const b = this.load()
    const now = Date.now()
    b.acks = [...b.acks.filter((a) => now - a.at < ACK_KEEP), { id, at: now, sent: state }]
    const it = b.items[id]
    if (it) {
      for (const f of FIELDS) if (sent[f] !== undefined && same(it[f], sent[f])) delete it[f]
      if (!hasWork(it)) delete b.items[id]
    }
    this.save(b)
    this.onConfirm(id, state, sent)
  }

  private async pushOne(token: string, id: number, it: QueueItem, alive: () => boolean) {
    const { cur, error, errorAt, ep, ...fields } = it
    // bgm 上的状态和本机不一样(或还不知道)时带上状态,免得改到一条不存在的收藏
    if (fields.type === undefined && cur !== undefined && remoteType(this.username, id) !== cur) fields.type = cur
    if (Object.keys(fields).length) {
      await pushFields(token, id, fields)
      if (!alive()) return
      this.confirm(id, fields)
    }
    if (ep === undefined) return
    const seen = lastPull(this.username)?.rows[id]?.ep
    let got: number
    try {
      got = await pushProgress(token, id, ep, seen)
    } catch (e) {
      // 收藏刚在 bgm 上被删掉:先建回来再写进度
      if (!(e instanceof Rejected) || cur === undefined || !/add subject to your collection|not collected/.test(e.message)) throw e
      await pushFields(token, id, { type: cur })
      got = await pushProgress(token, id, ep, undefined)
    }
    if (!alive()) return
    if (got >= ep) return this.confirm(id, { ep: got }, { ep })
    this.confirm(id, { ep: got }) // 能标的都标上了,差的那几集 bgm 没登记
    throw new Rejected(`${SHORT_EPS}${got}`)
  }

  /**
   * 逐条写回,直到队列里没有可发的(期间新加的也一并送走),返回送到的条数。
   * 几个标签页开着时排队进行,不会同一条各发一次。令牌失效时抛 BgmAuthError。
   */
  drain(token: string, alive: () => boolean, retryFailed = false): Promise<number> {
    const run = () => this.drainAll(token, alive, retryFailed)
    const round = this.tail.then(() => (navigator.locks ? navigator.locks.request(this.key, run) : run()))
    this.tail = round.catch(() => {})
    return round
  }

  private async drainAll(token: string, alive: () => boolean, retryFailed: boolean): Promise<number> {
    const tried = new Set<string>() // 本轮没送到的内容不再原地重发
    let pushed = 0
    let misses = 0
    while (misses < 2 && alive()) {
      const next = Object.entries(this.load().items).find(
        ([id, it]) =>
          !tried.has(id + JSON.stringify(it)) &&
          (it.error === undefined || (retryFailed && !tried.has(id)) || Date.now() - it.errorAt! > DAY_MS),
      )
      if (!next) break
      const [key, it] = next
      try {
        await this.pushOne(token, Number(key), it, alive)
        pushed++
        misses = 0
      } catch (e) {
        if (e instanceof BgmAuthError) throw e
        if (!alive()) break
        const b = this.load()
        const now = b.items[key]
        if (e instanceof Rejected) {
          tried.add(key)
          // 期间又改过的,按新内容重新来,不沿用这次的失败
          if (now && FIELDS.every((f) => now[f] === undefined || same(now[f], it[f]))) {
            b.items[key] = { ...now, error: e.message, errorAt: Date.now() }
            this.save(b)
          }
        } else {
          misses++ // 连着两条都送不出去,多半是断网或 bgm 整个不通,剩下的下次再说
          if (now) tried.add(key + JSON.stringify(now))
        }
      }
      await new Promise((r) => setTimeout(r, 250)) // 写接口逐条慢速,不冲 API
    }
    return pushed
  }
}
