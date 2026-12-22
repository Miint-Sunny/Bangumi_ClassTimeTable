/** 用 Vite 自己的模块加载器直接跑 src 里的 TS,不引测试框架 */
import { after } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' })
after(() => vite.close())

export const load = (path) => vite.ssrLoadModule(path)
export const at = (iso) => Date.parse(iso)
