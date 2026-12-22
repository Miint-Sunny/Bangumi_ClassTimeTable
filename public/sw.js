/* 番组课表 Service Worker:离线也能打开课表,在线永远拿最新。
   · /api/、/oauth/:完全不碰。讨论会房间每几秒轮询一次,登录和同步带着个人令牌,
     这些响应被缓存就会出现"票慢一拍、房间关了还显示开着、换号后看到上一个人的数据"。
   · /assets/:文件名带内容哈希,内容不会变 → 缓存优先。
   · 其余(页面、每日数据):网络优先,3 秒没回来或断网才用缓存。 */
const CACHE = 'btt-v2'
const SLOW_MS = 3000

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  const path = url.pathname.slice(new URL(self.registration.scope).pathname.length - 1) // 镜像站部署在子目录
  if (path.startsWith('/api/') || path.startsWith('/oauth/')) return
  e.respondWith(path.startsWith('/assets/') ? assetFirst(e) : networkFirst(e))
})

async function assetFirst(e) {
  const cache = await caches.open(CACHE)
  const hit = await cache.match(e.request)
  if (hit) return hit
  const r = await fetch(e.request)
  if (r.ok) e.waitUntil(keep(cache, e.request, r.clone()).catch(() => {})) // 存不进去(空间满)也不耽误这次加载
  return r
}

/** 每次发版都会多一批旧脚本:只留最近两三版 */
async function keep(cache, req, resp) {
  await cache.put(req, resp)
  const assets = (await cache.keys()).filter((k) => new URL(k.url).pathname.includes('/assets/'))
  await Promise.all(assets.slice(0, -24).map((k) => cache.delete(k)))
}

async function networkFirst(e) {
  const cache = await caches.open(CACHE)
  const net = fetch(e.request).then((r) => {
    if (r.ok) e.waitUntil(cache.put(e.request, r.clone()).catch(() => {}))
    return r
  })
  e.waitUntil(net.catch(() => {}))
  const hit = await cache.match(e.request)
  if (!hit) return net.catch(() => offline())
  const slow = new Promise((ok) => setTimeout(() => ok(hit), SLOW_MS))
  return Promise.race([net.catch(() => hit), slow])
}

const offline = () => new Response('离线且无缓存', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
