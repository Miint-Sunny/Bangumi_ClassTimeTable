/**
 * 账号与同步:登录、续期、拉取合并、写回,以及追番记录的所有改动入口。不依赖 React,界面只订阅 get()。
 *
 *  - 一次登录是一个会话(session)。断开、换号就换会话,旧会话还在路上的请求返回后一律作废,
 *    不再写本机记录、不再发请求、不会把账号写回来。
 *  - 本机记录记着属于哪个账号(tracking.owner)。连接另一个账号时,原来的记录收起来放着,
 *    不合并、不写回新账号;原账号再连接时取出来接着用。
 *  - 改动先进该账号的写回队列(outbox.ts)。同步 = 拉取 → 逐项比较谁新(reconcile.ts)→ 该写的写回去。
 *    修改后 5 分钟内直接写回;超过 5 分钟的(断网或退出登录期间修改)先拉取,比较后再决定。
 *  - 取消追番记录在 tracking.cancelled:bgm 上的内容不变就保持取消,在 bgm 上重新标记后恢复。
 */
import type { BgmAccount, CollectMemo, Tracking, WatchStatus } from '../types'
import { clearAccountCaches, fetchEpisodes, fetchRow, lastPull, legacyPull, loadAccount, patchMemo, pullCollections, rememberRow, saveAccount, type RemotePull } from './bgm'
import { refreshIfNeeded } from './oauth'
import { Outbox, adoptLegacyQueue, type PushPatch, type PushSummary } from './outbox'
import { BgmAuthError } from './p1'
import { FIELDS, Ledger, NO_PROBE, STATUS_TO_TYPE, choose, localRow, reconcile, type Conflict, type Field, type Probe } from './reconcile'
import { swapTracking, type LocalStore } from './store'

export interface SyncState extends PushSummary {
  account: BgmAccount | null
  busy: boolean
  at?: number // 上次同步完成的时刻
  pushed?: number // 上次同步写回了几条
  partial?: boolean // 收藏太多,没读全
  conflicts: Conflict[] // 无法判断新旧,等待用户选择
  error?: { kind: 'login' | 'room' | 'expired' | 'invalid' | 'sync'; detail?: string } // room:原账号的记录收不起来
}

/** 原来的记录收不起来(浏览器存储满),不能换账号 */
export class NoRoom extends Error {}

const POLL = 30 * 60_000
/** 修改后在此时间内直接写回,不先拉取:刚完成的修改可以视为最新 */
const FRESH = 5 * 60_000
/** 一次同步最多单独查询的条目数,避免短时间内向 bgm 发送过多请求 */
const MAX_PROBES = 30
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

interface Session {
  box: Outbox
  syncing: Promise<void> | null
  refreshing: Promise<BgmAccount | null> | null
  probe: Probe & { of: number } // of = 查询结果对应的拉取(RemotePull.at)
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
    this.state = { account, busy: false, waiting: 0, failed: [], conflicts: [] }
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
    const { username } = account
    const s: Session = {
      box: new Outbox(username, (id, state, sent) => this.session === s && this.confirmed(username, id, state, sent)),
      syncing: null,
      refreshing: null,
      probe: { ...NO_PROBE, of: 0 },
    }
    this.session = s
    this.state = { account, busy: false, conflicts: [], ...s.box.summary() }
    // 旧版本没有保存基准,以它最后一次拉取的内容代替
    const old = legacyPull(username)
    if (old) {
      const ledger = new Ledger(username)
      for (const [id, row] of Object.entries(old)) if (!ledger.has(Number(id))) for (const f of FIELDS) ledger.agree(Number(id), f, row[f])
      ledger.save()
    }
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

  /** 断开:本机追番记录保留(连同改动时间,再连接时逐项比较),写回队列和这个账号的缓存清掉 */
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
    this.set({ account: null, busy: false, waiting: 0, failed: [], conflicts: [], at: undefined, pushed: undefined, partial: undefined, error: undefined })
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

  /** 拉取、比较、写回。force = 用户点的:重试被拒的、不用缓存。 */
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
      const remote = await pullCollections(acc, force ? 'full' : this.stale(s) ? 'fresh' : 'cached', alive, (r) => s.box.overlayAcks(r))
      await this.probe(s, acc, remote, alive)
      if (!alive()) return
      this.apply(s, acc.username, remote)
      const pushed = await s.box.drain(acc.token, alive, force)
      if (alive()) this.set({ at: Date.now(), pushed, partial: remote.partial, error: undefined })
    } catch (e) {
      if (alive()) this.failed(e)
    } finally {
      if (alive()) this.set({ busy: false, ...s.box.summary() })
    }
  }

  /** 队列中是否有超过 5 分钟的修改;期间 bgm 上的内容可能也有变化 */
  private stale(s: Session): boolean {
    const { edited } = this.local.get().tracking
    return s.box.waiting().some((id) => Math.min(Date.now(), ...Object.values(edited[id] ?? {})) < Date.now() - FRESH)
  }

  /** 对有分歧的条目单独查询单集标记时间,以及缺少的收藏是否已删除。查询失败时按未知处理。 */
  private async probe(s: Session, acc: BgmAccount, remote: RemotePull, alive: () => boolean) {
    if (s.probe.of !== remote.at) s.probe = { epAt: {}, gone: new Set(), of: remote.at }
    const { needEpAt, needGone } = reconcile(this.local.get().tracking, remote, new Ledger(acc.username), s.probe, Date.now())
    const ask = async (ids: number[], fn: (id: number) => Promise<void>) => {
      for (const id of ids.slice(0, MAX_PROBES)) {
        if (!alive()) return
        try {
          await fn(id)
        } catch (e) {
          if (e instanceof BgmAuthError) throw e
        }
        await pause(120)
      }
    }
    await ask(needEpAt, async (id) => {
      s.probe.epAt[id] = 0
      s.probe.epAt[id] = 1000 * Math.max(0, ...(await fetchEpisodes(acc.token, id)).map((r) => r.updated_at ?? 0))
    })
    await ask(needGone, async (id) => {
      const row = await fetchRow(acc, id)
      if (!row) return void s.probe.gone.add(id)
      remote.rows[id] = row
      if (alive()) rememberRow(acc.username, id, row)
    })
  }

  /** 逐项比较,结果写进本机记录和写回队列 */
  private apply(s: Session, username: string, remote: RemotePull) {
    this.local.pull()
    const ledger = new Ledger(username)
    const { tracking, pushes, conflicts } = reconcile(this.local.get().tracking, remote, ledger, s.probe, Date.now())
    ledger.save()
    this.local.update({ tracking: { ...tracking, owner: username } })
    s.box.settle(pushes, (id) => !!tracking.cancelled[id]) // 取消追番前改的评分、标签照发
    this.set({ conflicts, ...s.box.summary() })
  }

  /** 一条写回成功后更新基准;期间本机没有再次修改的项,清除修改时间 */
  private confirmed(username: string, id: number, state: PushPatch, sent: PushPatch) {
    const ledger = new Ledger(username)
    for (const f of FIELDS) if (state[f] !== undefined) ledger.agree(id, f, state[f]!)
    ledger.wrote(id, Date.now())
    ledger.save()
    this.local.pull()
    const t = this.local.get().tracking
    const mine = localRow(t, id)
    const same = (f: Field, v: unknown) => JSON.stringify(mine[f]) === JSON.stringify(v)
    const edited = { ...t.edited[id] }
    for (const f of FIELDS) if (sent[f] !== undefined && (same(f, sent[f]) || same(f, state[f]))) delete edited[f]
    const more = state.ep !== undefined && state.ep !== sent.ep && same('ep', sent.ep) // bgm 上的进度更大,本机改为相同的值
    const was = t.cancelled[id] && ledger.whole(id)
    this.local.update({
      tracking: {
        ...t,
        watched: more ? put(t.watched, id, state.ep) : t.watched,
        edited: put(t.edited, id, Object.keys(edited).length ? edited : undefined),
        cancelled: was ? put(t.cancelled, id, { ...t.cancelled[id], was }) : t.cancelled, // 本站写回造成的变化不视为在 bgm 上重新标记
      },
    })
  }

  /** 应用用户对一项冲突的选择 */
  resolve(c: Conflict, side: 'local' | 'remote') {
    this.settle([c], side)
  }
  /** 全部待选择的项按同一边处理 */
  resolveAll(side: 'local' | 'remote') {
    this.settle(this.state.conflicts, side)
  }
  private settle(list: Conflict[], side: 'local' | 'remote') {
    const s = this.session
    const username = this.state.account?.username
    const remote = username && lastPull(username)
    if (!s || !remote) return
    const ledger = new Ledger(username)
    const now = Date.now()
    this.local.update({ tracking: list.reduce((t, c) => choose(t, c, side, remote, ledger, now), this.local.get().tracking) })
    ledger.save()
    this.apply(s, username, remote)
    this.schedule()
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
      if (this.stale(s)) return await this.sync()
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

  /** 修改本机记录,并记录各项的修改时间,供 reconcile 判断新旧。fields = 本次修改的项 */
  private edit(id: number, fields: Field[], fn: (t: Tracking) => Partial<Tracking>) {
    const prev = this.local.get().tracking
    const now = Date.now()
    const edited = put(prev.edited, id, { ...prev.edited[id], ...Object.fromEntries(fields.map((f) => [f, now])) })
    this.local.update({ tracking: { ...prev, edited, ...fn({ ...prev, edited }) } })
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
    if (!s) return this.cancel(id)
    this.edit(id, ['type'], (t) => ({ status: put(t.status, id, s), cancelled: put(t.cancelled, id, undefined) }))
    this.push(id, { type: STATUS_TO_TYPE[s] })
  }

  /** 取消追番。bgm API 不能删除收藏,因此记录当时的内容,同步时据此保持取消;尚未写回的状态修改同时撤回。 */
  private cancel(id: number) {
    const { owner } = this.local.get().tracking
    const pull = this.session && owner ? lastPull(owner) : null
    const ledger = owner ? new Ledger(owner) : null
    const row = pull?.rows[id]
    const absent = pull ? !row && !pull.partial : !!ledger?.ids().length && !ledger.has(id) // bgm 上没有这条收藏,不需要取消记录
    const was = row ? Ledger.whole(id, row) : ledger?.whole(id)
    this.edit(id, [], (t) => {
      const { type: _, ...rest } = t.edited[id] ?? {}
      return {
        status: put(t.status, id, undefined),
        edited: put(t.edited, id, Object.keys(rest).length ? rest : undefined),
        cancelled: put(t.cancelled, id, absent ? undefined : { at: Date.now(), was }),
      }
    })
    if (!this.session) return
    this.session.box.cancelStatus(id)
    this.set(this.session.box.summary())
  }

  setWatched = (id: number, ep: number) => {
    this.edit(id, ['ep'], (t) => ({ watched: put(t.watched, id, ep) }))
    this.push(id, { ep })
  }
  /** 0 = 清除评分 */
  setRate = (id: number, rate: number) => {
    this.edit(id, ['rate'], (t) => ({ rates: put(t.rates, id, rate || undefined) }))
    this.push(id, { rate })
  }
  /** patch 只含改过的字段,空值 = 清空 */
  setMemo = (id: number, patch: CollectMemo) => {
    this.edit(id, Object.keys(patch) as Field[], (t) => ({ memos: put(t.memos, id, patchMemo(t.memos[id], patch)) }))
    this.push(id, patch)
  }
}

function put<V>(m: Record<number, V>, id: number, v: V | undefined): Record<number, V> {
  const out = { ...m }
  if (v === undefined) delete out[id]
  else out[id] = v
  return out
}
