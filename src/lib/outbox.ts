/**
 * 写回队列:应用内的改动先落进 localStorage,再逐条写到 bgm,断网、刷新都不丢。
 *
 *  - 只有 bgm 明确拒绝(4xx)才算失败:记下原因、留在队列里,等用户再改、点立即同步,或一天后再试。
 *    断网、超时、5xx、限流都只是「还没送到」,不计次数。
 *  - 队列里留着的条目,合并时一律跳过(见 mergeRemote 的 queued),旧值盖不回来。
 *  - 确认按内容比对:发送期间又改过的字段留着继续发。
 */
import type { BgmAccount } from '../types'
import { confirmPushed, remoteType } from './bgm'
import { BgmAuthError, JSON_HDR, V0Down, p1, v0, withP1Fallback } from './p1'
import { saveItem } from './storage'

const QUEUE_KEY = 'btt:bgm:queue'
const DAY_MS = 86400_000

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
const FIELDS = ['type', 'ep', 'rate', 'tags', 'comment', 'private'] as const

let unsaved: Queue | null = null // 存储写不进去时退到内存,至少本次打开期间还能送出去

function loadQueue(): Queue {
  if (unsaved) return structuredClone(unsaved)
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}
const saveQueue = (q: Queue) => {
  unsaved = saveItem(QUEUE_KEY, JSON.stringify(q)) ? null : q
}
const hasWork = (it: QueueItem) => FIELDS.some((f) => it[f] !== undefined)

export function enqueuePush(id: number, patch: PushPatch, cur?: number) {
  const q = loadQueue()
  const { error, errorAt, ...old } = q[id] ?? {}
  q[id] = { ...old, ...patch, cur: patch.type ?? cur ?? old.cur }
  saveQueue(q)
}

/**
 * 本机取消追番:撤回还没送出去的状态改动。
 * bgm 上本来就没有这条收藏的,整条撤掉;有的只撤状态,评分、标签等改动照发。
 */
export function cancelStatus(username: string, id: number) {
  const q = loadQueue()
  const it = q[id]
  if (!it) return
  const remote = remoteType(username, id)
  delete it.type
  it.cur = remote
  if (remote === undefined || !hasWork(it)) delete q[id]
  saveQueue(q)
}

export const queuedIds = (): Set<number> => new Set(Object.keys(loadQueue()).map(Number))

export function clearQueue() {
  unsaved = null
  try {
    localStorage.removeItem(QUEUE_KEY)
  } catch {}
}

export interface PushSummary {
  waiting: number // 还没送到,会自动再试
  failed: { id: number; reason: string }[] // bgm 拒绝
}
export function pushSummary(): PushSummary {
  const all = Object.entries(loadQueue())
  const failed = all.filter(([, it]) => it.error !== undefined).map(([id, it]) => ({ id: Number(id), reason: it.error! }))
  return { waiting: all.length - failed.length, failed }
}

// ── 发送 ──────────────────────────────────────────────────────────

/** bgm 明确拒绝了这条改动,原样重发也没用 */
class PushRejected extends Error {}
/** 失败原因:bgm 的章节列表比要写的进度短,后面跟实际集数 */
export const SHORT_EPS = 'eps:'

async function ensureOk(resp: Response) {
  if (resp.ok) return
  const why = await resp.json().then((b) => b.description || b.message || b.title, () => '')
  const msg = `HTTP ${resp.status}${why ? ` ${why}` : ''}`
  const later = resp.status >= 500 || resp.status === 408 || resp.status === 429
  throw later ? new Error(msg) : new PushRejected(msg)
}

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

interface EpRow {
  episode: { id: number; type: number; sort: number }
  type: number // 0 = 没标记
}

/**
 * 进度 = bgm 上已标记的章节数。加:从头补标没看的本篇;减:从后往前取消。
 * 已经跳着标过的章节不动,总数对得上就行。
 */
async function pushProgress(token: string, id: number, want: number) {
  await withP1Fallback(
    async () => {
      const path = `/v0/users/-/collections/${id}/episodes`
      const rows: EpRow[] = []
      for (;;) {
        const resp = await v0(token, `${path}?limit=1000&offset=${rows.length}`)
        await ensureOk(resp)
        const page = await resp.json()
        rows.push(...(page.data ?? []))
        if (!page.data?.length || rows.length >= (page.total ?? 0)) break
      }
      const main = (r: EpRow) => r.episode.type === 0
      const marked = rows.filter((r) => r.type !== 0)
      const more = want - marked.length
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
      if (picked.length < more) throw new PushRejected(`${SHORT_EPS}${marked.length + picked.length}`)
    },
    async () => ensureOk(await p1(token, `/collections/subjects/${id}`, { method: 'PATCH', headers: JSON_HDR, body: JSON.stringify({ epStatus: want }) })),
  )
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** 送到了:从队列里划掉这几个字段(期间又改过的留着),并补进拉取缓存 */
function confirm(username: string, id: number, sent: PushPatch) {
  confirmPushed(username, id, sent)
  const q = loadQueue()
  const it = q[id]
  if (!it) return
  for (const f of FIELDS) if (sent[f] !== undefined && same(it[f], sent[f])) delete it[f]
  if (!hasWork(it)) delete q[id]
  saveQueue(q)
}

async function pushOne(acc: BgmAccount, id: number, it: QueueItem) {
  const { cur, error, errorAt, ep, ...fields } = it
  // bgm 上的状态和本机不一样(或还不知道)时带上状态,免得改到一条不存在的收藏
  if (fields.type === undefined && cur !== undefined && remoteType(acc.username, id) !== cur) fields.type = cur
  if (Object.keys(fields).length) {
    await pushFields(acc.token, id, fields)
    confirm(acc.username, id, fields)
  }
  if (ep === undefined) return
  try {
    await pushProgress(acc.token, id, ep)
  } catch (e) {
    // 收藏刚在 bgm 上被删掉:先建回来再写进度
    if (!(e instanceof PushRejected) || cur === undefined || !/add subject to your collection|not collected/.test(e.message)) throw e
    await pushFields(acc.token, id, { type: cur })
    await pushProgress(acc.token, id, ep)
  }
  confirm(acc.username, id, { ep })
}

let running: Promise<number> | null = null

/**
 * 逐条写回,直到队列里没有可发的(期间新加的也一并送走)。返回送到的条数。
 * 同一时刻只有一轮在跑,后来的调用等同一轮的结果。令牌失效时抛 BgmAuthError。
 */
export function drainQueue(acc: BgmAccount, retryFailed = false): Promise<number> {
  if (running) return retryFailed ? running.then(() => drainQueue(acc, true)) : running
  running = drainAll(acc, retryFailed).finally(() => {
    running = null
  })
  return running
}

async function drainAll(acc: BgmAccount, retryFailed: boolean): Promise<number> {
  const tried = new Set<string>() // 本轮没送到的内容不再原地重发
  let pushed = 0
  let misses = 0
  while (misses < 2) {
    const next = Object.entries(loadQueue()).find(
      ([id, it]) =>
        !tried.has(id + JSON.stringify(it)) &&
        (it.error === undefined || (retryFailed && !tried.has(id)) || Date.now() - it.errorAt! > DAY_MS),
    )
    if (!next) break
    const [key, it] = next
    try {
      await pushOne(acc, Number(key), it)
      pushed++
      misses = 0
    } catch (e) {
      if (e instanceof BgmAuthError) throw e
      const q = loadQueue()
      const now = q[key]
      if (e instanceof PushRejected) {
        tried.add(key)
        // 期间又改过的,按新内容重新来,不沿用这次的失败
        if (now && FIELDS.every((f) => now[f] === undefined || same(now[f], it[f]))) {
          q[key] = { ...now, error: e.message, errorAt: Date.now() }
          saveQueue(q)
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
