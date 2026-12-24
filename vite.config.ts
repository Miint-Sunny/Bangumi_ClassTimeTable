import { readFileSync } from 'node:fs'
import { defineConfig, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8'))

// 同源转发:去掉浏览器带上的 Origin/Referer(bgm 对跨站 Origin 会 502),回包打上代理标记供前端识别
const relay: ProxyOptions['configure'] = (proxy) => {
  proxy.on('proxyReq', (proxyReq) => {
    proxyReq.removeHeader('origin')
    proxyReq.removeHeader('referer')
  })
  proxy.on('proxyRes', (proxyRes) => {
    proxyRes.headers['x-bgm-proxy'] = '1'
  })
}

const ROOM_TARGET = process.env.ROOM_TARGET ?? 'http://localhost:8787'

// base './' 让构建产物可以部署在任意路径(GitHub Pages 子路径或本地 file://)
export default defineConfig({
  plugins: [react()],
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  // 开发期把 /api/timeline 转到 bgm p1、/api/bgm/* 转到 api.bgm.tv、/api/p1/me 转到 next.bgm.tv
  // (生产由 worker/worker.js 的同源代理承担)
  server: {
    proxy: {
      '/api/bgm': {
        target: 'https://api.bgm.tv',
        changeOrigin: true,
        headers: { 'User-Agent': 'Miint-Sunny/Bangumi_ClassTimeTable (dev)' },
        rewrite: (p: string) => p.replace(/^\/api\/bgm/, ''),
        configure: relay,
      },
      // 房间要有 Durable Object:先 npm run build,再另开一个终端跑 npx wrangler dev --local(默认 8787 端口)
      '/api/room': {
        target: ROOM_TARGET,
        headers: { Origin: ROOM_TARGET }, // worker 只认同源页面
        changeOrigin: true,
        ws: true,
      },
      '/api/p1': {
        target: 'https://next.bgm.tv',
        changeOrigin: true,
        headers: { 'User-Agent': 'Miint-Sunny/Bangumi_ClassTimeTable (dev)' },
        rewrite: (p: string) => p.replace(/^\/api\/p1/, '/p1'),
        configure: relay,
      },
      '/api/timeline': {
        target: 'https://next.bgm.tv',
        changeOrigin: true,
        headers: { 'User-Agent': 'Miint-Sunny/Bangumi_ClassTimeTable (dev)' },
        rewrite: (p: string) => {
          const u = new URL(p, 'http://x')
          const user = u.searchParams.get('user') ?? ''
          u.searchParams.delete('user')
          return `/p1/users/${user}/timeline${u.search}`
        },
      },
    },
  },
})
