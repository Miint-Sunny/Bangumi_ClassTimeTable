/* 番组课表 Service Worker:离线也能打开课表,在线永远拿最新。
   · /api/、/oauth/:完全不碰。讨论会房间每几秒轮询一次,登录和同步带着个人令牌,
     这些响应被缓存就会出现"票慢一拍、房间关了还显示开着、换号后看到上一个人的数据"。
   · /assets/:文件名带内容哈希,内容不会变 → 缓存优先。
   · 其余(页面、每日数据):网络优先,3 秒没回来或断网才用缓存。
   · 页面只有一个,一律存成不带参数的首页:登录回调的网址里有一次性授权码,不能留在缓存里。 */
const CACHE = 'btt-v3'
const SLOW_MS = 3000

self.addEventListener('install', (e) => {
  self.skipWaiting()
  e.waitUntil(precache().catch(() => {})) // 装不全也不妨碍使用,之后在线打开会补上
})
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      // 只清自己的旧版本:镜像站和同一域名下的其他应用共用一处缓存。
      // btt-static-v1 是 v1.8 及更早版本的缓存,里面有接口响应和带授权码的网址,必须删除
      .then((keys) => Promise.all(keys.filter((k) => /^btt-(static-)?v\d+$/.test(k) && k !== CACHE).map((k) => caches.delete(k))))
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

/** 首次打开时页面已经载入完,之后才装上这里:把首页、它引用的脚本样式和课表数据补存一份,马上断网也打得开 */
async function precache() {
  const cache = await caches.open(CACHE)
  const home = self.registration.scope
  const page = await fetch(home)
  if (!page.ok) return
  const html = await page.clone().text()
  await cache.put(home, page)
  const files = [...html.matchAll(/(?:src|href)="(\.?\/?assets\/[^"]+)"/g)].map((m) => m[1])
  await Promise.all([...files, 'data/live.json', 'data/enhance.json', 'data/seasons.json'].map((f) => cache.add(new URL(f, home).href).catch(() => {})))
}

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
  const key = e.request.mode === 'navigate' ? self.registration.scope : e.request
  const net = fetch(e.request).then((r) => {
    if (r.ok) e.waitUntil(cache.put(key, r.clone()).catch(() => {}))
    return r
  })
  e.waitUntil(net.catch(() => {}))
  const hit = await cache.match(key)
  if (!hit) return net.catch(() => offline())
  const slow = new Promise((ok) => setTimeout(() => ok(hit), SLOW_MS))
  return Promise.race([net.catch(() => hit), slow])
}

const offline = () => new Response('离线且无缓存', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
