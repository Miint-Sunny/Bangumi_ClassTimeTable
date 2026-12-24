/**
 * 账号与同步:登录、续期、拉取合并、写回,以及追番记录的所有改动入口。不依赖 React,界面只订阅 get()。
 *
 *  - 一次登录是一个会话(session)。断开、换号就换会话,旧会话还在路上的请求返回后一律作废,
 *    不再写本机记录、不再发请求、不会把账号写回来。
 *  - 本机记录记着属于哪个账号(tracking.owner)。连接另一个账号时,原来的记录收起来放着,
 *    不合并、不写回新账号;原账号再连接时取出来接着用。
 *  - 改动先进该账号的写回队列(outbox.ts);合并时按「全部送到以后」的样子合,规则见 bgm.ts。
 */
import type { BgmAccount, CollectMemo, Tracking, WatchStatus } from '../types'
import { STATUS_TO_TYPE, clearAccountCaches, loadAccount, mergeRemote, patchMemo, pullCollections, saveAccount } from './bgm'
import { refreshIfNeeded } from './oauth'
import { Outbox, adoptLegacyQueue, type PushPatch, type PushSummary } from './outbox'
import { BgmAuthError } from './p1'
import { swapTracking, type LocalStore } from './store'

export interface SyncState extends PushSummary {
  account: BgmAccount | null
  busy: boolean
  at?: number // 上次同步完成的时刻
  pushed?: number // 上次同步写回了几条
  partial?: boolean // 收藏太多,没读全
  error?: { kind: 'login' | 'room' | 'expired' | 'invalid' | 'sync'; detail?: string } // room:原账号的记录收不起来
}

/** 原来的记录收不起来(浏览器存储满),不能换账号 */
export class NoRoom extends Error {}

const POLL = 30 * 60_000
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

interface Session {
  box: Outbox
  syncing: Promise<void> | null
  refreshing: Promise<BgmAccount | null> | null
}

export class SyncEngine {
  private state: SyncState
  private session: Session | null = null
  private subs = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private triedAt = 0

  constructor(
    private local: LocalStore,
    /** 用户在本页改了记录(同步拉下来的、别的标签页改的不算) */
    private onEdit: (prev: Tracking, next: Tracking) => void = () => {},
    private debounce = 1500,
  ) {
    const account = loadAccount()
    this.state = { account, busy: false, waiting: 0, failed: [] }
    if (!account) return
    adoptLegacyQueue(account.username)
    // 旧版没有记归属:已经合并过的,就是当前账号的
    if (account.mergedOnce && !local.get().tracking.owner) local.update({ tracking: { ...local.get().tracking, owner: account.username } })
    this.open(account)
  }

  get = () => this.state
  subscribe = (fn: () => void) => {
    this.subs.add(fn)
    return () => void this.subs.delete(fn)
  }
  private set(patch: Partial<SyncState>) {
    this.state = { ...this.state, ...patch }
    for (const fn of this.subs) fn()
  }

  // ── 会话 ──────────────────────────────────────────────────────

  private open(account: BgmAccount) {
    this.session = { box: new Outbox(account.username), syncing: null, refreshing: null }
    this.state = { account, busy: false, ...this.session.box.summary() }
  }

  /** 身份已经核实过的账号。原主人的记录收不起来时抛 NoRoom,什么都不变。 */
  login(account: BgmAccount) {
    this.claim(account.username)
    const old = this.state.account
    if (old && old.username !== account.username) clearAccountCaches(old.username) // 失效后直接换号,没点断开
    clearTimeout(this.timer)
    this.open(account)
    saveAccount(account)
    this.set({})
    return this.sync()
  }

  /** 断开:本机追番记录保留,还没送出去的改动和这个账号的缓存清掉 */
  logout() {
    const { account } = this.state
    if (account) clearAccountCaches(account.username)
    this.session?.box.clear()
    this.end()
    saveAccount(null)
  }
  private end() {
    clearTimeout(this.timer)
    this.session = null
    this.set({ account: null, busy: false, waiting: 0, failed: [], at: undefined, pushed: undefined, partial: undefined, error: undefined })
  }

  loginFailed(e: unknown) {
    this.set({ error: e instanceof NoRoom ? { kind: 'room' } : { kind: 'login', detail: message(e) } })
  }

  /** 本机记录如果属于别人,收起来,换上这个账号自己的 */
  private claim(username: string) {
    const { tracking } = this.local.get()
    if (!tracking.owner || tracking.owner === username) return
    const mine = swapTracking(tracking, username)
    if (!mine) throw new NoRoom()
    this.local.update({ tracking: mine })
  }

  /** 账号信息有变(续期、标记失效):写存储。别的标签页已经断开或换号的,不把旧账号写回去。 */
  private keep(account: BgmAccount) {
    const disk = loadAccount()
    if (disk?.username === account.username) saveAccount(account)
    this.set({ account })
  }

  private lost(kind: 'expired' | 'invalid') {
    const { account } = this.state
    if (account) this.keep({ ...account, invalid: true, refreshToken: undefined }) // 续期令牌也被拒了,不用再拿它试
    this.set({ error: { kind } })
  }

  /** 能用的账号;OAuth 令牌到期前静默续期。已失效返回 null,续期服务不通时抛错。 */
  private async usable(s: Session): Promise<BgmAccount | null> {
    // 续期令牌可能只能用一次:本页合成一次,别的标签页正在续的等它续完、直接用新的
    s.refreshing ??= (async () => {
      const go = async () => {
        const mine = this.state.account
        const disk = loadAccount()
        const acc = disk && mine && disk.username === mine.username && (disk.expiresAt ?? 0) > (mine.expiresAt ?? 0) ? disk : mine
        if (!acc || (acc.invalid && !acc.refreshToken)) return null
        const fresh = await refreshIfNeeded(acc)
        if (this.session !== s) return null
        if (!fresh) this.lost('expired')
        else if (fresh !== mine) this.keep({ ...fresh, invalid: fresh === acc ? acc.invalid : undefined })
        return this.state.account?.invalid ? null : this.state.account
      }
      const needs = this.state.account?.kind === 'oauth'
      return needs && navigator.locks ? navigator.locks.request('btt:refresh', go) : go()
    })().finally(() => {
      s.refreshing = null
    })
    const acc = await s.refreshing
    return this.session === s ? acc : null
  }

  // ── 同步 ──────────────────────────────────────────────────────

  /** 先推后拉再合并。force = 用户点的:重试被拒的、不用缓存。 */
  sync(force = false): Promise<void> {
    const s = this.session
    if (!s) return Promise.resolve()
    s.syncing ??= this.run(s, force).finally(() => {
      s.syncing = null
    })
    return s.syncing
  }

  private async run(s: Session, force: boolean) {
    const alive = () => this.session === s
    this.triedAt = Date.now()
    this.set({ busy: true })
    try {
      const acc = await this.usable(s)
      if (!acc) return
      this.claim(acc.username) // 登录期间导入了别人的备份
      const first = !acc.mergedOnce
      let pushed = first ? 0 : await s.box.drain(acc.token, alive, force)
      if (!alive()) return
      const remote = await pullCollections(acc, force, alive, (r) => s.box.overlayAcks(r))
      if (!alive()) return
      const { tracking, pushes } = mergeRemote(this.local.get().tracking, s.box.overlayPending(remote), first)
      this.local.update({ tracking: { ...tracking, owner: acc.username } })
      for (const [id, p] of Object.entries(pushes)) s.box.enqueue(Number(id), p, STATUS_TO_TYPE[tracking.status[Number(id)]])
      if (first) {
        this.keep({ ...this.state.account!, mergedOnce: true })
        pushed = await s.box.drain(acc.token, alive)
      }
      if (alive()) this.set({ at: Date.now(), pushed, partial: remote.partial, error: undefined })
    } catch (e) {
      if (alive()) this.failed(e)
    } finally {
      if (alive()) this.set({ busy: false, ...s.box.summary() })
    }
  }

  private failed(e: unknown) {
    if (e instanceof BgmAuthError) this.lost('invalid')
    else this.set({ error: e instanceof NoRoom ? { kind: 'room' } : { kind: 'sync', detail: message(e) } })
  }

  /** 改动后攒 1.5 秒再写回 */
  private schedule() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), this.debounce)
  }
  async flush() {
    const s = this.session
    if (!s) return
    try {
      const acc = await this.usable(s)
      if (acc) await s.box.drain(acc.token, () => this.session === s)
    } catch (e) {
      if (this.session === s && e instanceof BgmAuthError) this.lost('invalid') // 没连上的留在队列里,显示为待写回
    }
    if (this.session === s) this.set(s.box.summary())
  }

  /**
   * 打开时同步一次;页面摆在前台时每半小时一次,放在后台不拉,切回来再补;断网恢复后立即补一次。
   * 顺带跟随别的标签页:它们改了记录就跟上,它们断开、换号,这一页的会话也跟着结束。
   */
  start(): () => void {
    void this.sync()
    const poll = () => {
      if (!document.hidden && Date.now() - this.triedAt >= POLL) void this.sync()
    }
    const online = () => void this.sync()
    const storage = (e: StorageEvent) => {
      if (e.key === 'btt:v1') this.local.pull()
      if (e.key === 'btt:bgm') this.follow()
    }
    const id = setInterval(poll, 5 * 60_000)
    document.addEventListener('visibilitychange', poll)
    window.addEventListener('online', online)
    window.addEventListener('storage', storage)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', poll)
      window.removeEventListener('online', online)
      window.removeEventListener('storage', storage)
    }
  }

  /** 别的标签页动了账号。拉取由那一页做,这里不重复请求。 */
  follow() {
    const disk = loadAccount()
    if (!disk) {
      if (this.session) this.end()
    } else if (disk.username === this.state.account?.username && this.session) this.set({ account: disk, error: disk.invalid ? this.state.error : undefined })
    else {
      clearTimeout(this.timer)
      this.open(disk)
      this.set({})
    }
  }

  // ── 改动入口 ──────────────────────────────────────────────────

  private edit(fn: (t: Tracking) => Partial<Tracking>) {
    const prev = this.local.get().tracking
    this.local.update({ tracking: { ...prev, ...fn(prev) } })
    this.onEdit(prev, this.local.get().tracking)
  }
  /** 进度、评分、标签都挂在收藏上:没收藏的只存本机,不替用户在 bgm 上新建一条。令牌已失效时也只存本机。 */
  private push(id: number, patch: PushPatch) {
    const cur = this.local.get().tracking.status[id]
    if (!this.session || !cur || this.state.account?.invalid) return
    this.session.box.enqueue(id, patch, STATUS_TO_TYPE[cur])
    this.set(this.session.box.summary())
    this.schedule()
  }

  setStatus = (id: number, s: WatchStatus | null) => {
    this.edit((t) => ({ status: put(t.status, id, s ?? undefined) }))
    if (s) this.push(id, { type: STATUS_TO_TYPE[s] })
    // bgm API 无"删除收藏",本地取消追番不回写;还没送出去的那次改动撤回
    else if (this.session) {
      this.session.box.cancelStatus(id)
      this.set(this.session.box.summary())
    }
  }
  setWatched = (id: number, ep: number) => {
    this.edit((t) => ({ watched: put(t.watched, id, ep) }))
    this.push(id, { ep })
  }
  /** 0 = 清除评分 */
  setRate = (id: number, rate: number) => {
    this.edit((t) => ({ rates: put(t.rates, id, rate || undefined) }))
    this.push(id, { rate })
  }
  /** patch 只含改过的字段,空值 = 清空 */
  setMemo = (id: number, patch: CollectMemo) => {
    this.edit((t) => ({ memos: put(t.memos, id, patchMemo(t.memos[id], patch)) }))
    this.push(id, patch)
  }
}

function put<V>(m: Record<number, V>, id: number, v: V | undefined): Record<number, V> {
  const out = { ...m }
  if (v === undefined) delete out[id]
  else out[id] = v
  return out
}
