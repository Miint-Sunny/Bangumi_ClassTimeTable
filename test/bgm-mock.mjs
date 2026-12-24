/**
 * 模拟的 bgm 接口 + 浏览器存储,同步测试用。规则照官方服务端源码(bangumi/server、bangumi/server-private):
 *  - v0 POST 收藏:非书籍条目带 ep_status 整条退回 400;标签最短两个字;每次带 type 都会发一条时间线
 *  - v0 PATCH 章节:没收藏过退回 400;进度 = 已标记的章节数
 *  - p1 PATCH 进度:直接写 epStatus,同时标记前 N 集
 *  - 收藏和每一集的标记各有更新时间(单集 0 = 没有记录);单独问没收藏的条目退回 404
 */
const json = (body, status = 200, headers = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

const v0Row = (id, r) => ({
  subject_id: id, type: r.type, rate: r.rate, tags: r.tags, comment: r.comment, private: r.private,
  ep_status: r.ep, updated_at: new Date(r.at).toISOString(), subject: { name: `n${id}`, name_cn: '' },
})

export function installBrowser() {
  const data = new Map()
  const store = {
    quota: Infinity,
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem(k, v) {
      const size = [...data].reduce((n, [key, val]) => n + (key === k ? 0 : key.length + val.length), 0)
      if (size + k.length + String(v).length > store.quota) throw new DOMException('quota', 'QuotaExceededError')
      data.set(k, String(v))
    },
    removeItem: (k) => void data.delete(k),
    clear: () => data.clear(),
  }
  // Object.keys(localStorage) 要能列出键
  globalThis.localStorage = new Proxy(store, {
    ownKeys: () => [...data.keys()],
    getOwnPropertyDescriptor: (_, k) => (data.has(k) ? { enumerable: true, configurable: true, value: data.get(k) } : undefined),
    set: (t, k, v) => ((t[k] = v), true),
  })
  return store
}

export class MockBgm {
  users = new Map() // token → { username, items: Map<id, row> }
  episodes = new Map() // 条目 id → 章节 [{ id, type, sort }]
  log = [] // 每个到达服务端的请求 { via, method, path, body, token }
  timeline = [] // v0/p1 发出的「收藏」动态
  offline = false
  v0Status = 0 // 非 0:v0 一律回这个状态码
  relay = true // 同源转发在不在(镜像站没有)
  relayPatch = true // 转发的白名单收不收 PATCH
  gate = null // async (req) => void:在应答前拦住请求

  addUser(token, username) {
    this.users.set(token, { username, items: new Map() })
    return this
  }
  addEpisodes(id, n) {
    this.episodes.set(id, Array.from({ length: n }, (_, i) => ({ id: id * 1000 + i + 1, type: 0, sort: i + 1 })))
    return this
  }
  /** 直接在 bgm 上改一条收藏(相当于用户在 bgm 网站上改);at = 什么时候改的 */
  put(token, id, patch) {
    const items = this.users.get(token).items
    const row = items.get(id) ?? { type: 3, rate: 0, tags: [], comment: '', private: false, ep: 0, marks: new Map(), at: 0 }
    const at = patch.at ?? Date.now()
    const next = { ...row, ...patch, at }
    if (patch.ep !== undefined) next.marks = new Map((this.episodes.get(id) ?? []).slice(0, patch.ep).map((e) => [e.id, row.marks.get(e.id) ?? Math.floor(at / 1000)]))
    items.set(id, next)
    return next
  }
  /** 在 bgm 上删掉一条收藏 */
  remove(token, id) {
    this.users.get(token).items.delete(id)
  }
  row(token, id) {
    return this.users.get(token)?.items.get(id)
  }
  count(method, re) {
    return this.log.filter((r) => r.method === method && re.test(r.path)).length
  }

  install() {
    globalThis.fetch = (url, init) => this.fetch(String(url), init)
    return this
  }

  async fetch(url, init = {}) {
    if (this.offline) throw new TypeError('Failed to fetch')
    const method = init.method ?? 'GET'
    const direct = url.startsWith('https://api.bgm.tv')
    const via = direct ? 'v0' : /^\.?\/api\/bgm/.test(url) ? 'relay' : /^\.?\/api\/p1/.test(url) ? 'p1' : null
    if (!via) return json({ error: 'not found' }, 404)
    if (!direct && !this.relay) return json({ error: 'static 404' }, 404)
    const u = new URL(url.replace(/^https:\/\/api\.bgm\.tv/, '').replace(/^\.?\/api\/(bgm|p1)/, ''), 'http://x')
    const token = /^Bearer (.+)$/.exec(new Headers(init.headers).get('Authorization') ?? '')?.[1] ?? null
    const req = { via, method, path: u.pathname, query: u.searchParams, body: init.body ? JSON.parse(init.body) : undefined, token }
    this.log.push(req)
    const tag = direct ? {} : { 'X-Bgm-Proxy': '1' }
    if (via === 'relay' && method === 'PATCH' && !this.relayPatch) return json({ error: 'GET/POST only' }, 405, tag)
    const resp = via === 'p1' ? this.p1(req, tag) : this.v0(req, tag)
    if (this.gate) await this.gate(req)
    return resp
  }

  v0(req, tag) {
    if (this.v0Status) return json({ title: 'down' }, this.v0Status, tag)
    const user = this.users.get(req.token)
    const fail = (status, description) => json({ title: 'Bad Request', description }, status, tag)
    if (!user) return fail(401, 'token')
    if (req.path === '/v0/me') return json({ username: user.username, nickname: user.username }, 200, tag)
    let m
    if ((m = /^\/v0\/users\/([^/]+)\/collections$/.exec(req.path))) {
      const [type, limit, offset] = ['type', 'limit', 'offset'].map((k) => Number(req.query.get(k)))
      const rows = [...user.items].filter(([, r]) => r.type === type).sort((a, b) => b[1].at - a[1].at)
      return json({
        total: rows.length,
        data: rows.slice(offset, offset + limit).map(([id, r]) => v0Row(id, r)),
      }, 200, tag)
    }
    if ((m = /^\/v0\/users\/([^-/][^/]*)\/collections\/(\d+)$/.exec(req.path)) && req.method === 'GET') {
      const row = user.items.get(+m[2])
      return row ? json(v0Row(+m[2], row), 200, tag) : fail(404, 'subject is not collected by user')
    }
    if ((m = /^\/v0\/users\/-\/collections\/(\d+)$/.exec(req.path)) && req.method === 'POST') {
      const b = req.body
      if ('ep_status' in b) return fail(400, "can't set 'vol_status' or 'ep_status' on non-book subject")
      if (b.tags?.some((t) => [...t].length < 2)) return fail(400, 'tag 最短为两个字')
      if (!user.items.has(+m[1]) && !b.type) return fail(500, 'invalid subject collection type')
      if (b.type) this.timeline.push({ id: +m[1], type: b.type })
      this.put(req.token, +m[1], b)
      return json(null, 204, tag)
    }
    if ((m = /^\/v0\/users\/-\/collections\/(\d+)\/episodes$/.exec(req.path))) {
      const id = +m[1]
      const eps = this.episodes.get(id) ?? []
      const row = user.items.get(id)
      if (req.method === 'GET') {
        const [limit, offset] = [Number(req.query.get('limit') ?? 100), Number(req.query.get('offset') ?? 0)]
        return json({ total: eps.length, data: eps.slice(offset, offset + limit).map((e) => ({ episode: e, type: row?.marks.has(e.id) ? 2 : 0, updated_at: row?.marks.get(e.id) ?? 0 })) }, 200, tag)
      }
      if (!row) return fail(400, 'you need to add subject to your collection first')
      if (!req.body.episode_id?.length) return fail(400, 'episode_id is required')
      for (const e of req.body.episode_id) req.body.type === 0 ? row.marks.delete(e) : row.marks.set(e, Math.floor(Date.now() / 1000))
      row.ep = row.marks.size
      row.at = Date.now()
      return json(null, 204, tag)
    }
    return fail(404, 'no route')
  }

  p1(req, tag) {
    const user = this.users.get(req.token)
    if (!user) return json({ message: 'token' }, 401, tag)
    if (req.path === '/me') return json({ username: user.username, nickname: user.username }, 200, tag)
    if (req.path === '/collections/subjects') {
      const [type, limit, offset] = ['type', 'limit', 'offset'].map((k) => Number(req.query.get(k)))
      const rows = [...user.items].filter(([, r]) => r.type === type).sort((a, b) => b[1].at - a[1].at)
      return json({
        total: rows.length,
        data: rows.slice(offset, offset + limit).map(([id, r]) => ({
          id, name: `n${id}`, interest: { type: r.type, rate: r.rate, tags: r.tags, comment: r.comment, private: r.private, epStatus: r.ep, updatedAt: Math.floor(r.at / 1000) },
        })),
      }, 200, tag)
    }
    const id = +/^\/collections\/subjects\/(\d+)$/.exec(req.path)?.[1]
    const row = user.items.get(id)
    if (req.method === 'PUT') {
      if (!row && !req.body.type) return json({ message: 'type is required on new subject interest' }, 400, tag)
      if (req.body.type && req.body.type !== row?.type) this.timeline.push({ id, type: req.body.type })
      this.put(req.token, id, req.body)
      return json({}, 200, tag)
    }
    if (!row) return json({ message: 'subject not collected' }, 404, tag)
    this.put(req.token, id, { ep: req.body.epStatus })
    return json({}, 200, tag)
  }
}
