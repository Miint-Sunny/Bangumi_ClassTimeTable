/**
 * bgm.tv OAuth 令牌代理(Cloudflare Worker,无状态)。
 *
 * 为什么需要它:bgm.tv 的授权码流程强制 client_secret 且不支持 PKCE,
 * secret 不能放进纯静态前端。本 Worker 只做一件事:收到前端送来的
 * 授权码/refresh_token,补上 client_id + client_secret 转发给 bgm.tv,
 * 把响应原样传回。不落任何日志、不存任何令牌,进出都只在内存里。
 *
 * 部署形态(根目录 wrangler.toml):静态站点与本代理同域名,同源无需 CORS。
 * run_worker_first = true:所有请求先到这里,不归下列路由的原样交给静态资源。
 * ALLOWED_ORIGINS 仅在需要放行额外来源时填写。
 *
 * 路由:
 *   *(www.bgmtimetable.com)                   → 301 回裸域,唯一正规入口
 *   POST /oauth/token    { code, redirect_uri }          → 授权码换令牌
 *   POST /oauth/refresh  { refresh_token, redirect_uri } → 续期
 *   GET  /api/timeline?user=&limit=&until=    → 转发 bgm 新版 p1 公开时间线(未开 CORS,统计页"时间胶囊"用)
 *   GET/POST(分集进度另有 PATCH) /api/bgm/<v0 路径|calendar> → 转发 api.bgm.tv(前端直连失败时的同源兜底,透传 Authorization,不缓存私有请求)
 *   GET/PUT/PATCH /api/p1/<白名单路径>          → 转发 next.bgm.tv/p1(v0 故障时登录/同步/统计的替代通道;p1 未开 CORS,接受同一套令牌)
 *   POST /api/room · GET/POST /api/room/<code>… → 讨论会房间(Durable Object,见文件末尾 Room 类)
 *   其余                                       → 静态资源(ASSETS)
 *
 * 配置(见 README.md):
 *   secret  BGM_CLIENT_ID / BGM_CLIENT_SECRET  ← bgm.tv/dev/app 注册所得
 *   var     ALLOWED_ORIGINS                    ← 额外允许的来源,逗号分隔,可空
 */

const CANONICAL_HOST = 'bgmtimetable.com'

const BGM_TOKEN_URL = 'https://bgm.tv/oauth/access_token'
const UA = 'Miint-Sunny/Bangumi_ClassTimeTable (oauth-proxy; https://github.com/Miint-Sunny/Bangumi_ClassTimeTable)'

export default {
  async fetch(req, env) {
    const url = new URL(req.url)

    // www → 裸域 301(保留路径与查询串)。本地 dev / workers.dev 预览不受影响。
    if (url.hostname === `www.${CANONICAL_HOST}`) {
      url.hostname = CANONICAL_HOST
      return Response.redirect(url.toString(), 301)
    }
    if (url.pathname === '/api/timeline') return timelineProxy(url)
    if (url.pathname.startsWith('/api/bgm/')) return relay(req, url, '/api/bgm', 'https://api.bgm.tv', BGM_ROUTES)
    if (url.pathname.startsWith('/api/p1/')) return relay(req, url, '/api/p1', 'https://next.bgm.tv/p1', P1_ROUTES)
    if (url.pathname === '/api/room' || url.pathname.startsWith('/api/room/')) return roomRouter(req, url, env)
    // 非 OAuth 请求原样落回静态资源(run_worker_first 下所有请求都先到这里)
    if (!url.pathname.startsWith('/oauth/')) {
      return env.ASSETS.fetch(req)
    }

    const origin = req.headers.get('Origin') ?? ''
    const allowed = (env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const okOrigin = origin === url.origin || allowed.includes(origin)
    const cors = {
      'Access-Control-Allow-Origin': okOrigin ? origin : 'null',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    }
    const json = (obj, status) =>
      new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
    if (!okOrigin) return json({ error: 'origin not allowed' }, 403)

    const body = await req.json().catch(() => ({}))

    let grant
    if (url.pathname === '/oauth/token') {
      if (!body.code) return json({ error: 'missing code' }, 400)
      grant = { grant_type: 'authorization_code', code: body.code }
    } else if (url.pathname === '/oauth/refresh') {
      if (!body.refresh_token) return json({ error: 'missing refresh_token' }, 400)
      grant = { grant_type: 'refresh_token', refresh_token: body.refresh_token }
    } else {
      return json({ error: 'not found' }, 404)
    }

    const form = new URLSearchParams({
      ...grant,
      client_id: env.BGM_CLIENT_ID,
      client_secret: env.BGM_CLIENT_SECRET,
      redirect_uri: body.redirect_uri ?? '',
    })
    const resp = await fetch(BGM_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
      body: form,
    })
    const text = await resp.text()
    return new Response(text, { status: resp.status, headers: { ...cors, 'Content-Type': 'application/json' } })
  },
}

/**
 * 同源转发(前端直连失败时的兜底):/api/bgm/<path> → api.bgm.tv/<path>,/api/p1/<path> → next.bgm.tv/p1/<path>。
 * 2026-09 bgm 的 /v0 对一切跨站 Origin 请求回 502、随后整个 v0 后端 502;这里的子请求不带 Origin,
 * 而 p1(新版站点自用接口)接受同一套个人令牌但没开 CORS,只能这样转一手。
 * 只服务同源页面(Sec-Fetch-Site / Origin 校验,挡住别站浏览器借用);路径与方法按白名单放行;
 * Authorization 原样透传、绝不缓存;公开 GET 边缘缓存 5 分钟。不落日志、不存令牌,进出都只在内存里。
 * 回包统一带 X-Bgm-Proxy: 1,前端据此区分"转发在回话"与"镜像站的静态 404 页"。
 */
const BGM_ROUTES = [
  [/^\/v0\/users\/-\/collections\/\d{1,9}\/episodes$/, ['GET', 'POST', 'PATCH']], // 分集进度:v0 只有这一条用 PATCH 写
  [/^\/(v0\/[\w\-.%~]+(\/[\w\-.%~]+)*|calendar)$/, ['GET', 'POST']],
]
const P1_ROUTES = [
  [/^\/me$/, ['GET']], // 令牌 → 身份
  [/^\/collections\/subjects$/, ['GET']], // 自己的收藏(含私有、进度)
  [/^\/collections\/subjects\/\d{1,9}$/, ['PUT', 'PATCH']], // 写回:状态/评分/标签/吐槽 · 进度
  [/^\/users\/[A-Za-z0-9_-]{1,32}\/collections\/subjects$/, ['GET']], // 好友公开收藏
  [/^\/subjects\/\d{1,9}$/, ['GET']], // 条目(封面/集数/想看人数/infobox)
  [/^\/subjects\/\d{1,9}\/characters$/, ['GET']], // 角色与声优
]

/** 只服务本站页面:浏览器跨站请求必带 Sec-Fetch-Site: cross-site 或异源 Origin */
function isSameOrigin(req, url) {
  const site = req.headers.get('Sec-Fetch-Site')
  const origin = req.headers.get('Origin')
  return !(site && site !== 'same-origin' && site !== 'none') && !(origin && origin !== url.origin)
}

async function relay(req, url, prefix, upstream, routes) {
  const tag = { 'X-Bgm-Proxy': '1' }
  const json = (obj, status) =>
    new Response(JSON.stringify(obj), { status, headers: { ...tag, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
  if (!isSameOrigin(req, url)) return json({ error: 'same-origin only' }, 403)
  const path = url.pathname.slice(prefix.length)
  const route = routes.find(([re]) => re.test(path))
  if (!route || path.includes('..')) return json({ error: 'bad path' }, 400)
  if (!route[1].includes(req.method)) return json({ error: `${route[1].join('/')} only` }, 405)
  const headers = { 'User-Agent': UA, Accept: 'application/json' }
  const auth = req.headers.get('Authorization')
  if (auth) headers.Authorization = auth
  const ct = req.headers.get('Content-Type')
  if (ct) headers['Content-Type'] = ct
  const cacheable = req.method === 'GET' && !auth
  const init = { method: req.method, headers }
  if (req.method !== 'GET') init.body = await req.text()
  if (cacheable) init.cf = { cacheTtl: 300, cacheEverything: true }
  else init.cache = 'no-store'
  const resp = await fetch(`${upstream}${path}${url.search}`, init)
  const cacheHdr = cacheable ? 'public, max-age=300' : 'no-store'
  if (resp.status === 204 || resp.status === 304) return new Response(null, { status: resp.status, headers: { ...tag, 'Cache-Control': 'no-store' } })
  const upstreamCt = resp.headers.get('Content-Type') ?? ''
  if (!upstreamCt.includes('json')) return json({ error: 'upstream', status: resp.status }, resp.status >= 400 ? resp.status : 502)
  return new Response(resp.body, { status: resp.status, headers: { ...tag, 'Content-Type': 'application/json', 'Cache-Control': cacheHdr } })
}

/** bgm 新版 p1 的公开时间线没开 CORS,同源转一手;参数白名单校验,边缘缓存 2 分钟。 */
async function timelineProxy(url) {
  const user = url.searchParams.get('user') ?? ''
  const until = url.searchParams.get('until') ?? ''
  const limit = Math.min(20, Math.max(1, Number(url.searchParams.get('limit')) || 20)) // 上游一次最多 20 条,超过时返回 400
  const bad = (msg) => new Response(JSON.stringify({ error: msg }), { status: 400, headers: { 'Content-Type': 'application/json' } })
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(user)) return bad('bad user')
  if (until && !/^\d{1,12}$/.test(until)) return bad('bad until')
  const upstream = `https://next.bgm.tv/p1/users/${user}/timeline?limit=${limit}${until ? `&until=${until}` : ''}`
  const resp = await fetch(upstream, { headers: { 'User-Agent': UA, Accept: 'application/json' }, cf: { cacheTtl: 120, cacheEverything: true } })
  return new Response(resp.body, {
    status: resp.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=120' },
  })
}

// ── 讨论会房间:主持人开房得房间码,参与者用昵称进房投票,不要账号 ──────────────
//
//   POST /api/room                { season, order:[id…], shows:[…], nick, votes } → { code, hostKey, state }
//   GET  /api/room/{code}         X-Room-Mid(可空,用来算在线) → 房间状态(见 view())
//   GET  /api/room/{code}/shows   → 开房时存下的作品资料,参与者的手机靠它显示,不依赖各自的数据包
//   GET  /api/room/{code}/ws      → WebSocket:有变化就推整份状态;断线时客户端退回 GET 轮询
//   POST /api/room/{code}/join    { v: 2, nick } 或 { mid, token }(原设备重进) → { mid, token, nick, ...状态 }
//   POST /api/room/{code}/vote    { mid, token, id, v: wish|maybe|skip|null, seq }(null = 撤回)→ 状态
//   POST /api/room/{code}/current X-Host-Key { id, order?, seq }          → 状态
//   POST /api/room/{code}/close   X-Host-Key                              → 立即销毁
//
// 身份是进房时发的 mid + token,昵称只用来显示,房间内不重复。主持人也是一名成员(mid = host,凭据即 hostKey)。
// 旧页面的普通成员仍可按昵称加入和投票。主持人按昵称投票时还须提供 X-Host-Key。
// seq 由各端递增:网络差时先发的请求可能后到,序号不比上一次大的一律不生效。
// 推送用休眠模式(acceptWebSocket):没有消息时对象休眠,连接不断,也不计时长。
// 限制:昵称 1~16 字、同时在线 ≤ 60 人、作品 ≤ 300 部、每个网络每小时最多开 20 间;24 小时无活动自动销毁。

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const randomCode = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')
const roomJson = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

const MAX_CREATE_BYTES = 400_000 // 300 部作品的资料约 150 KB

async function roomRouter(req, url, env) {
  if (!isSameOrigin(req, url)) return roomJson({ error: 'same-origin only' }, 403)
  if (!env.ROOM) return roomJson({ error: 'rooms not enabled' }, 501)
  const room = (name) => env.ROOM.get(env.ROOM.idFromName(name))
  // 浏览器发 POST 和 WebSocket 一定带 Origin,没有的是脚本
  const fromPage = req.headers.get('Origin') === url.origin

  if (url.pathname === '/api/room') {
    if (req.method !== 'POST') return roomJson({ error: 'POST only' }, 405)
    if (!fromPage) return roomJson({ error: 'same-origin only' }, 403)
    const text = await req.text()
    if (text.length > MAX_CREATE_BYTES) return roomJson({ error: 'too large' }, 413)
    const ip = req.headers.get('CF-Connecting-IP')
    if (ip && !(await room(`quota:${ip}`).fetch('https://room/quota', { method: 'POST' })).ok) return roomJson({ error: 'too many rooms' }, 429)
    // 挑一个未被占用的房间码(DO 按名字寻址,存在与否问 DO 自己)
    for (let i = 0; i < 5; i++) {
      const code = randomCode(6)
      const resp = await room(code).fetch('https://room/create', { method: 'POST', headers: { 'X-Room-Code': code }, body: text })
      if (resp.status !== 409) return resp
    }
    return roomJson({ error: 'try again' }, 503)
  }

  const m = /^\/api\/room\/([A-Z2-9]{6})(?:\/(current|vote|join|close|shows|ws))?$/.exec(url.pathname)
  if (!m) return roomJson({ error: 'bad path' }, 400)
  const sub = m[2] ?? 'state'
  if (sub === 'ws') {
    if (req.headers.get('Upgrade') !== 'websocket') return roomJson({ error: 'websocket only' }, 426)
    if (!fromPage) return roomJson({ error: 'same-origin only' }, 403)
    return room(m[1]).fetch('https://room/ws', { headers: { Upgrade: 'websocket' } })
  }
  if (sub === 'state' || sub === 'shows') {
    if (req.method !== 'GET') return roomJson({ error: 'GET only' }, 405)
    return room(m[1]).fetch(`https://room/${sub}`, { headers: { 'X-Room-Mid': req.headers.get('X-Room-Mid') ?? '' } })
  }
  if (req.method !== 'POST') return roomJson({ error: 'POST only' }, 405)
  if (!fromPage) return roomJson({ error: 'same-origin only' }, 403)
  return room(m[1]).fetch(`https://room/${sub}`, { method: 'POST', headers: { 'X-Host-Key': req.headers.get('X-Host-Key') ?? '' }, body: await req.text() })
}

const ROOM_TTL_MS = 24 * 3600_000
const QUOTA_MS = 3600_000
const MAX_ROOMS_PER_HOUR = 20
const MAX_ONLINE = 60
const MAX_MEMBERS = 300 // 含已离开的:没投过票的先清掉,投过票的要留着算结果
const MAX_SHOWS = 300
const PING_STALE_MS = 95_000 // 客户端每 30 秒发一次 ping,三次没到就当作已离开
const HOST = 'host'
const VOTE_VALUES = new Set(['wish', 'maybe', 'skip'])
const CLOSE_ROOM_GONE = 4404 // 房间已关闭或到期,与 src/lib/room.ts 一致

const LEGACY_HOST = '主持人'

const cleanNick = (v) => (typeof v === 'string' ? [...v.replace(/\s+/g, ' ').trim()].slice(0, 16).join('') : '')
const nickKey = (nick) => nick.normalize('NFKC').toLowerCase()
const cleanOrder = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => Number.isInteger(x) && x > 0))].slice(0, MAX_SHOWS) : [])
const isSeq = (v) => Number.isSafeInteger(v) && v > 0

/** 只留参与者手机上会显示的几项 */
function cleanShow(s) {
  if (!s || !Number.isInteger(s.id) || s.id <= 0) return null
  const out = { id: s.id }
  for (const k of ['nameCn', 'nameJp', 'nameHant', 'nameEn', 'firstAirDate', 'airHint', 'sourceType']) if (typeof s[k] === 'string' && s[k]) out[k] = s[k].slice(0, 200)
  if (typeof s.image === 'string' && /^https:\/\//.test(s.image)) out.image = s.image.slice(0, 300)
  if (typeof s.wish === 'number' && Number.isFinite(s.wish)) out.wish = s.wish
  if (s.web === true) out.web = true
  return out
}

/** 改版前的房间以昵称为身份:{ hostKey, members: { 昵称: 时刻 }, votes: { 作品: { 昵称: 票 } } } */
function upgradeRoom({ hostKey, ...old }) {
  const members = { [HOST]: { nick: LEGACY_HOST, token: hostKey, legacy: true } }
  const mids = new Map([[LEGACY_HOST, HOST]])
  for (const nick of [...Object.keys(old.members), ...Object.values(old.votes).flatMap((v) => Object.keys(v))]) {
    if (mids.has(nick)) continue
    mids.set(nick, `old${mids.size}`)
    members[mids.get(nick)] = { nick, token: randomCode(24), legacy: true }
  }
  const votes = {}
  for (const [id, byNick] of Object.entries(old.votes)) votes[id] = Object.fromEntries(Object.entries(byNick).map(([nick, v]) => [mids.get(nick), { v, seq: 0 }]))
  return { ...old, members, votes, rev: 0, seq: 0 }
}

export class Room {
  constructor(state) {
    this.state = state
    this.clock = 0
    this.polled = new Map() // 没有 WebSocket、靠轮询的成员:mid → 上次请求时刻;只用来算在线,休眠丢了也无妨
    // ping 由运行时代答,不唤醒对象
    if (globalThis.WebSocketRequestResponsePair) state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async load() {
    const room = await this.state.storage.get('room')
    if (!room) return null
    return room.members[HOST]?.token ? room : upgradeRoom(room)
  }

  /** 每次改动:版本加一、到期时间顺延、推给所有连接 */
  async save(room) {
    room.rev += 1
    room.updatedAt = Date.now()
    await this.state.storage.put('room', room)
    await this.state.storage.setAlarm(room.updatedAt + ROOM_TTL_MS)
    this.broadcast(room)
  }

  async alarm() {
    await this.destroy()
  }

  async destroy() {
    await this.state.storage.deleteAll()
    for (const ws of this.sockets()) {
      try {
        ws.close(CLOSE_ROOM_GONE, 'closed')
      } catch {}
    }
  }

  sockets() {
    return this.state.getWebSockets?.() ?? []
  }

  online(except) {
    const now = Date.now()
    const on = new Set()
    for (const ws of this.sockets()) {
      const at = ws.deserializeAttachment()
      if (ws === except || !at?.mid) continue
      if (now - Math.max(at.at, this.state.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0) < PING_STALE_MS) on.add(at.mid)
    }
    for (const [mid, at] of this.polled) if (now - at < 20_000) on.add(mid)
    return on
  }

  /** 经 HTTP 露面的成员算在线;原本不在线的,告诉其他人 */
  seen(room, mid) {
    const was = this.online().has(mid)
    this.polled.set(mid, Date.now())
    if (!was) this.broadcast(room)
  }

  /** 发给所有人的状态:不带任何凭据;票按作品汇总成 { wish:[昵称…], maybe:[…], skip:[…] } */
  view(room, online = this.online()) {
    const tally = {}
    for (const [id, votes] of Object.entries(room.votes)) {
      const t = { wish: [], maybe: [], skip: [] }
      for (const [mid, { v }] of Object.entries(votes)) if (v && room.members[mid]) t[v].push(room.members[mid].nick)
      if (t.wish.length + t.maybe.length + t.skip.length) tally[id] = t
    }
    const members = Object.entries(room.members)
    // 在线名单变化时 rev 不变。应答和推送可能乱序到达,客户端靠 at 判断同一版本中哪一份较新,因此必须严格递增
    this.clock = Math.max(this.clock + 1, Date.now())
    return {
      code: room.code,
      season: room.season,
      rev: room.rev,
      at: this.clock,
      current: room.current,
      order: room.order,
      tally,
      host: room.members[HOST].nick,
      members: members.map(([, m]) => m.nick),
      online: members.filter(([mid]) => online.has(mid)).map(([, m]) => m.nick),
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
    }
  }

  broadcast(room, except) {
    const sockets = this.sockets()
    if (!sockets.length) return
    const text = JSON.stringify(this.view(room, this.online(except)))
    for (const ws of sockets) {
      if (ws === except) continue
      try {
        ws.send(text)
      } catch {}
    }
  }

  /** 凭据对得上才算本人 */
  member(room, body) {
    const m = typeof body.mid === 'string' && Object.hasOwn(room.members, body.mid) ? room.members[body.mid] : null
    return m && typeof body.token === 'string' && body.token === m.token ? m : null
  }

  async fetch(req) {
    const path = new URL(req.url).pathname
    if (path === '/quota') return this.quota()
    const raw = req.method === 'POST' ? await req.json().catch(() => null) : null
    const body = raw && typeof raw === 'object' ? raw : {}
    const room = await this.load()

    if (path === '/create') return room ? roomJson({ error: 'exists' }, 409) : this.create(req.headers.get('X-Room-Code'), body)
    if (!room) return roomJson({ error: 'no such room' }, 404)

    if (path === '/state') {
      const mid = req.headers.get('X-Room-Mid')
      if (mid && Object.hasOwn(room.members, mid)) this.seen(room, mid)
      return roomJson(this.view(room))
    }
    if (path === '/shows') return roomJson({ shows: (await this.state.storage.get('shows')) ?? [] })
    if (path === '/ws') return this.connect(room)
    if (path === '/join') return this.join(room, body)
    const isHost = req.headers.get('X-Host-Key') === room.members[HOST].token
    if (path === '/vote') return this.vote(room, body, isHost)

    if (!isHost) return roomJson({ error: 'host only' }, 403)
    if (path === '/current') return this.setCurrent(room, body)
    if (path === '/close') {
      await this.destroy()
      return roomJson({ ok: true })
    }
    return roomJson({ error: 'not found' }, 404)
  }

  /** 每个网络一个计数对象,一小时后自动清掉 */
  async quota() {
    const now = Date.now()
    let q = await this.state.storage.get('quota')
    if (!q || q.until <= now) {
      q = { n: 0, until: now + QUOTA_MS }
      await this.state.storage.setAlarm(q.until)
    }
    if (q.n >= MAX_ROOMS_PER_HOUR) return roomJson({ error: 'too many rooms' }, 429)
    await this.state.storage.put('quota', { ...q, n: q.n + 1 })
    return roomJson({ ok: true })
  }

  async create(code, body) {
    const order = cleanOrder(body.order)
    const now = Date.now()
    const hostKey = randomCode(24)
    const room = {
      code,
      season: /^\d{6}$/.test(String(body.season ?? '')) ? String(body.season) : '',
      rev: 0,
      seq: 0,
      current: null,
      order,
      votes: {},
      members: { [HOST]: cleanNick(body.nick) ? { nick: cleanNick(body.nick), token: hostKey } : { nick: LEGACY_HOST, token: hostKey, legacy: true } },
      createdAt: now,
      updatedAt: now,
    }
    // 主持人开房前已经标过的一并带进来,不然自己看是"已选",房间里却没有
    for (const [id, v] of Object.entries(body.votes ?? {})) if (order.includes(+id) && VOTE_VALUES.has(v)) room.votes[+id] = { [HOST]: { v, seq: 0 } }
    const shows = (Array.isArray(body.shows) ? body.shows : []).slice(0, MAX_SHOWS).map(cleanShow).filter(Boolean)
    await this.state.storage.put('shows', shows)
    this.polled.set(HOST, Date.now()) // 主持人的连接稍后才建立,先算作在线
    await this.save(room)
    return roomJson({ code, hostKey, state: this.view(room) }, 201)
  }

  async join(room, body) {
    if (this.member(room, body)) {
      this.seen(room, body.mid)
      return this.welcome(room, body.mid)
    }
    const mid = await this.enter(room, body)
    if (typeof mid !== 'string') return mid
    // 旧页面按昵称加入，只需要房间状态，不返回成员凭据。
    return body.v === undefined ? roomJson(this.view(room)) : this.welcome(room, mid)
  }

  /** 按昵称进房，返回 mid 或错误应答。 */
  async enter(room, body, isHost = false) {
    const nick = cleanNick(body.nick)
    if (!nick) return roomJson({ error: 'nick' }, 400)
    const online = this.online()
    const taken = Object.entries(room.members).find(([, m]) => nickKey(m.nick) === nickKey(nick))
    if (taken) {
      // 换了设备或清过浏览器数据的本人:原来那台不在线、且本人确认过,才接着用原来的名字和票
      const [mid, m] = taken
      const old = body.v === undefined
      if (old && m.legacy && (mid !== HOST || isHost)) return mid
      const free = mid !== HOST && !online.has(mid)
      if (!free || body.takeover !== true) return roomJson({ error: 'nick taken', free }, 409)
      m.token = randomCode(24)
      delete m.legacy
      for (const votes of Object.values(room.votes)) if (votes[mid]) votes[mid].seq = 0 // 序号按设备时钟递增,换设备要重新算
      return this.seat(room, mid)
    }
    if (online.size >= MAX_ONLINE) return roomJson({ error: 'room full' }, 429)
    if (Object.keys(room.members).length >= MAX_MEMBERS) {
      const voted = new Set(Object.values(room.votes).flatMap((v) => Object.keys(v)))
      for (const mid of Object.keys(room.members)) if (mid !== HOST && !online.has(mid) && !voted.has(mid)) delete room.members[mid]
      if (Object.keys(room.members).length >= MAX_MEMBERS) return roomJson({ error: 'room full' }, 429)
    }
    const mid = randomCode(10)
    room.members[mid] = { nick, token: randomCode(24), ...(body.v === undefined ? { legacy: true } : {}) }
    return this.seat(room, mid)
  }

  async seat(room, mid) {
    this.polled.set(mid, Date.now())
    await this.save(room)
    return mid
  }

  welcome(room, mid) {
    const { token, nick } = room.members[mid]
    return roomJson({ ...this.view(room), mid, token, nick })
  }

  async vote(room, body, isHost) {
    if (body.mid === undefined && body.nick) {
      // 旧页面:按昵称找到自己(没有就补报到),再当作最新的一票
      const mid = await this.enter(room, { nick: body.nick }, isHost)
      if (typeof mid !== 'string') return mid
      body = { ...body, mid, seq: (room.votes[body.id]?.[mid]?.seq ?? 0) + 1 }
    } else if (!this.member(room, body)) return roomJson({ error: 'not a member' }, 403)
    const { mid, id, v } = body
    if (!Number.isInteger(id) || id <= 0 || !(v === null || VOTE_VALUES.has(v)) || !isSeq(body.seq)) return roomJson({ error: 'bad vote' }, 400)
    if (!(id in room.votes) && Object.keys(room.votes).length >= MAX_SHOWS) return roomJson({ error: 'too many subjects' }, 429)
    const votes = (room.votes[id] ??= {})
    if (body.seq > (votes[mid]?.seq ?? 0)) {
      votes[mid] = { v, seq: body.seq }
      await this.save(room)
    }
    return roomJson(this.view(room))
  }

  async setCurrent(room, body) {
    if (body.seq === undefined) body = { ...body, seq: room.seq + 1 } // 旧页面
    if (!isSeq(body.seq) || !(body.id === null || (Number.isInteger(body.id) && body.id > 0))) return roomJson({ error: 'bad current' }, 400)
    if (body.seq > room.seq) {
      room.seq = body.seq
      room.current = body.id
      const order = cleanOrder(body.order)
      if (order.length) room.order = order
      await this.save(room)
    }
    return roomJson(this.view(room))
  }

  // ── WebSocket ──

  connect(room) {
    const { 0: client, 1: server } = new WebSocketPair()
    this.state.acceptWebSocket(server)
    server.serializeAttachment({ mid: null, at: Date.now() })
    server.send(JSON.stringify(this.view(room)))
    return new Response(null, { status: 101, webSocket: client })
  }

  /** 唯一一种消息:连上后报身份 { mid, token },用来算在线 */
  async webSocketMessage(ws, text) {
    let body = null
    try {
      body = JSON.parse(text)
    } catch {}
    const room = body && (await this.load())
    if (!room || !this.member(room, body)) return
    const before = this.online()
    ws.serializeAttachment({ mid: body.mid, at: Date.now() })
    this.polled.delete(body.mid)
    if (before.has(body.mid)) ws.send(JSON.stringify(this.view(room)))
    else this.broadcast(room)
  }

  async webSocketClose(ws) {
    const mid = ws.deserializeAttachment()?.mid
    try {
      ws.close()
    } catch {}
    const room = mid && (await this.load())
    if (room) this.broadcast(room, ws)
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws)
  }
}
