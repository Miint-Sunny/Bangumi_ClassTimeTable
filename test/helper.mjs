/** 用 Vite 自己的模块加载器直接跑 src 里的 TS,不引测试框架 */
import { after } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' })
after(() => vite.close())

export const load = (path) => vite.ssrLoadModule(path)
/** 重新求值整个模块图:模块里的会话内状态(通道冷却、进行中的同步)回到初始 */
export const fresh = (path) => {
  vite.moduleGraph.invalidateAll()
  return vite.ssrLoadModule(path)
}
export const at = (iso) => Date.parse(iso)

/**
 * 调整源码中的两类等待,其余定时器不受影响:
 * 写回和单独查询之间的 250 ms、120 ms 间隔只用于限制请求频率,缩短为 1 ms;
 * 60 秒以上的定时器(测试自行决定写回时机,不等防抖)不阻止进程退出。
 */
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms, ...args) => {
  const t = realTimeout(fn, ms === 250 || ms === 120 ? 1 : ms, ...args)
  return ms >= 60_000 ? t.unref() : t
}
