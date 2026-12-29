/**
 * bgm 两代接口的切换层。
 *  - v0(api.bgm.tv):正牌开放接口,课表/收藏/统计原本全靠它(经 bgmFetch:直连优先,CORS 失败转 /api/bgm 同源转发)。
 *  - p1(next.bgm.tv):新版站点自用接口,接受同一套个人令牌,但没开 CORS,只能经本站 Worker 同源转发(/api/p1/*)。
 * 2026-09 v0 后端整体 502 时,登录/同步/统计全部改走 p1;v0 一恢复自动切回。
 *
 * 规则:v0 回 5xx 或浏览器层失败 → 记为"v0 不可用"10 分钟,期间直接走 p1,不再每次先撞一下;
 *       p1 转发不存在(GitHub Pages 镜像)或也不通 → 维持 v0 的原始错误,下次照样先试 v0。
 */
import { bgmFetch, timed } from './api'

/** 401/403:令牌无效或已吊销,上层据此置 invalid 而非无限重试 */
export class BgmAuthError extends Error {}
/** v0 不可用(5xx / 网络层失败),withP1Fallback 据此改走 p1 */
export class V0Down extends Error {}
/** 本站没有 p1 转发(镜像站),或转发本身不通 */
export class P1Unavailable extends Error {}

const COOLDOWN = 10 * 60_000
let v0DownUntil = 0
let lastV0Error = 'v0 unavailable'
function markV0Down(msg: string) {
  v0DownUntil = Date.now() + COOLDOWN
  lastV0Error = msg
}

/** 面向 Bangumi 的全局 GET 并发上限与 429 退避 */
export const MAX_BGM_CONCURRENT = 3
const MAX_429_RETRIES = 2
let inFlight = 0
let retryPauseUntil = 0
const waitQueue: (() => void)[] = []

/** 解析 HTTP 429 的 Retry-After(秒数或 HTTP 日期);缺失或无效时回退到默认等待 */
export function parseRetryAfter(resp: Response, fallback = 1000): number {
  const raw = resp.headers.get('Retry-After')?.trim()
  if (!raw) return fallback
  const sec = Number(raw)
  if (Number.isFinite(sec) && sec > 0) return Math.min(sec * 1000, 60_000)
  const dateMs = Date.parse(raw)
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now()
    if (delta > 0) return Math.min(delta, 60_000)
  }
  return fallback
}

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  if (signal?.aborted) return Promise.reject(signal.reason ?? new Error('aborted'))
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal!.reason ?? new Error('aborted'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function acquireSlot(signal?: AbortSignal): Promise<() => void> {
  while (inFlight >= MAX_BGM_CONCURRENT) {
    if (signal?.aborted) throw signal.reason ?? new Error('aborted')
    await new Promise<void>((resolve, reject) => {
      const wake = () => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }
      const onAbort = () => {
        const i = waitQueue.indexOf(wake)
        if (i >= 0) waitQueue.splice(i, 1)
        reject(signal!.reason ?? new Error('aborted'))
      }
      waitQueue.push(wake)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
    if (signal?.aborted) {
      if (inFlight < MAX_BGM_CONCURRENT) waitQueue.shift()?.()
      throw signal.reason ?? new Error('aborted')
    }
  }
  inFlight++
  let released = false
  return () => {
    if (released) return
    released = true
    inFlight--
    waitQueue.shift()?.()
  }
}

/** 限制对 Bangumi 的同时 GET 请求不超过 3 个;遇到 429 时按 Retry-After 等待后重试 */
export async function bgmGet(run: () => Promise<Response>, signal?: AbortSignal): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    while (Date.now() < retryPauseUntil) {
      await waitMs(retryPauseUntil - Date.now(), signal)
    }
    const release = await acquireSlot(signal)
    let resp: Response
    try {
      if (Date.now() < retryPauseUntil) {
        release()
        continue
      }
      resp = await run()
    } finally {
      release()
    }
    if (resp.status !== 429 || attempt >= MAX_429_RETRIES) return resp
    const delay = parseRetryAfter(resp)
    retryPauseUntil = Math.max(retryPauseUntil, Date.now() + delay)
    await waitMs(delay, signal)
  }
}

const isGet = (init?: RequestInit) => (init?.method ?? 'GET').toUpperCase() === 'GET'

/** v0 请求。token 为 null 时是公开接口(好友收藏),401/403 不当作令牌失效。 */
export async function v0(token: string | null, path: string, init?: RequestInit): Promise<Response> {
  const { signal, ...rest } = init ?? {}
  const run = async () => {
    let resp: Response
    try {
      resp = await bgmFetch(path, {
        ...rest,
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(rest.headers ?? {}) },
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      markV0Down(msg)
      throw new V0Down(msg)
    }
    if (token && (resp.status === 401 || resp.status === 403)) throw new BgmAuthError(`HTTP ${resp.status}`)
    if (resp.status >= 500) {
      markV0Down(`HTTP ${resp.status}`)
      throw new V0Down(`HTTP ${resp.status}`)
    }
    return resp
  }
  return isGet(init) ? bgmGet(run, signal ?? undefined) : run()
}

/** p1 请求(经 /api/p1 同源转发)。回包没有 X-Bgm-Proxy 说明不是我们的转发在回话(镜像站的静态 404)。 */
export async function p1(token: string | null, path: string, init?: RequestInit): Promise<Response> {
  const { signal, ...rest } = init ?? {}
  const run = async () => {
    let resp: Response
    try {
      const headers = { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(rest.headers ?? {}) }
      resp = await fetch(`${import.meta.env.BASE_URL}api/p1${path}`, timed({ ...rest, headers }, 12000))
    } catch (e) {
      throw new P1Unavailable(e instanceof Error ? e.message : String(e))
    }
    if (!resp.headers.get('X-Bgm-Proxy')) throw new P1Unavailable('no relay')
    if (token && (resp.status === 401 || resp.status === 403)) throw new BgmAuthError(`HTTP ${resp.status}`)
    return resp
  }
  return isGet(init) ? bgmGet(run, signal ?? undefined) : run()
}

export interface CollectPagesOpts<T, R> {
  types: readonly T[]
  size: number
  maxRows: number
  page: (type: T, offset: number, signal: AbortSignal) => Promise<Response>
  map: (raw: any, type: T) => R
  check?: () => void
  onResponse?: (resp: Response) => void
  sequentialType?: (type: T) => boolean
  stopAfterPage?: (type: T, rows: R[]) => boolean
}

/**
 * 分页拉取多类收藏:先取各类型第 1 页获取总数,其余页按最多 3 路并发拉取,按原类型顺序与页序合并。
 * 任一页出错或 check() 抛错时立即停止调度后续页并原样抛出错误,绝不把残缺结果当作完整结果返回。
 */
export async function collectPages<T, R>(opts: CollectPagesOpts<T, R>): Promise<{ rows: R[]; partial: boolean }> {
  const { types, size, maxRows, page, map, check, onResponse, sequentialType, stopAfterPage } = opts
  const ac = new AbortController()
  let firstErr: unknown = null
  let hasErr = false
  const fail = (e: unknown) => {
    if (!hasErr) {
      hasErr = true
      firstErr = e
      ac.abort(e)
    }
  }

  const pagesByType = new Map<T, Map<number, R[]>>()
  const exceeded = new Set<T>()
  const hadEmpty = new Set<T>()
  for (const type of types) pagesByType.set(type, new Map())

  const fetchOne = async (type: T, offset: number) => {
    if (hasErr) return null
    check?.()
    const resp = await page(type, offset, ac.signal)
    if (hasErr) return null
    onResponse?.(resp)
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
    const data = await resp.json()
    const raw: any[] = data.data ?? []
    const rows = raw.map((item) => map(item, type))
    pagesByType.get(type)!.set(offset, rows)
    if (!rows.length) hadEmpty.add(type)
    return { rows, total: Number(data.total ?? 0) }
  }

  type Task = () => Promise<void>
  const queue: Task[] = []
  let active = 0
  let resolveDone!: () => void
  const done = new Promise<void>((r) => (resolveDone = r))

  const pump = () => {
    while (!hasErr && active < MAX_BGM_CONCURRENT && queue.length > 0) {
      const task = queue.shift()!
      active++
      Promise.resolve()
        .then(task)
        .catch(fail)
        .finally(() => {
          active--
          if (hasErr && active === 0) resolveDone()
          else if (!hasErr && active === 0 && queue.length === 0) resolveDone()
          else pump()
        })
    }
    if (active === 0 && (hasErr || queue.length === 0)) resolveDone()
  }

  const enqueue = (task: Task) => {
    if (hasErr) return
    queue.push(task)
    pump()
  }

  for (const type of types) {
    if (sequentialType?.(type)) {
      queue.push(async () => {
        for (let offset = 0; ; offset += size) {
          if (hasErr) return
          if (offset >= maxRows) {
            exceeded.add(type)
            return
          }
          const res = await fetchOne(type, offset)
          if (!res) return
          if (!res.rows.length || offset + size >= res.total) return
          if (stopAfterPage?.(type, res.rows)) return
        }
      })
    } else {
      queue.push(async () => {
        const res = await fetchOne(type, 0)
        if (!res || hasErr) return
        if (!res.rows.length || size >= res.total) return
        if (res.total > maxRows) exceeded.add(type)
        const cap = Math.min(res.total, maxRows)
        for (let offset = size; offset < cap; offset += size) {
          enqueue(async () => {
            await fetchOne(type, offset)
          })
        }
      })
    }
  }

  pump()
  await done
  if (hasErr) throw firstErr

  const rows: R[] = []
  let partial = false
  for (const type of types) {
    const slots = pagesByType.get(type)!
    const offsets = [...slots.keys()].sort((a, b) => a - b)
    for (const off of offsets) {
      const pageRows = slots.get(off)!
      if (!pageRows.length) break
      for (const r of pageRows) rows.push(r)
    }
    if (exceeded.has(type) && !hadEmpty.has(type)) partial = true
  }
  return { rows, partial }
}

/** 先走 v0(冷却期内跳过),v0 不可用再走 p1;p1 也没有就把 v0 的错误原样抛回。 */
export async function withP1Fallback<T>(viaV0: () => Promise<T>, viaP1: () => Promise<T>): Promise<T> {
  let v0Err: V0Down | undefined
  try {
    if (Date.now() < v0DownUntil) throw new V0Down(lastV0Error)
    return await viaV0()
  } catch (e) {
    if (!(e instanceof V0Down)) throw e
    v0Err = e
  }
  try {
    return await viaP1()
  } catch (e) {
    if (e instanceof P1Unavailable) {
      v0DownUntil = 0 // 没有别的路可走,冷却只会让唯一的接口白等十分钟
      throw new Error(v0Err?.message ?? lastV0Error)
    }
    throw e
  }
}

/** p1 的 updatedAt 是秒级时间戳 → YYYY-MM-DD */
export const isoDate = (sec: unknown): string =>
  typeof sec === 'number' && sec > 0 ? new Date(sec * 1000).toISOString().slice(0, 10) : ''

export const JSON_HDR = { 'Content-Type': 'application/json' }

/** bgm 明确拒绝(4xx),原样重发也没用 */
export class Rejected extends Error {}

/** 不成功就抛错:明确拒绝的抛 Rejected,限流、超时、服务故障抛普通错误 */
export async function ensureOk(resp: Response) {
  if (resp.ok) return
  const why = await resp.json().then((b) => b.description || b.message || b.title, () => '')
  const msg = `HTTP ${resp.status}${why ? ` ${why}` : ''}`
  const later = resp.status >= 500 || resp.status === 408 || resp.status === 429
  throw later ? new Error(msg) : new Rejected(msg)
}
