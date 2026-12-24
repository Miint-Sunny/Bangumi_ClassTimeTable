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

/** 测试里自己决定什么时候写回,攒批的定时器不该拖着进程不退出 */
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms, ...args) => {
  const t = realTimeout(fn, ms, ...args)
  return ms >= 60_000 ? t.unref() : t
}
