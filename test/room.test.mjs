/** 投票房间:服务端的身份、顺序、名额,客户端的排队重试和旧状态 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from './helper.mjs'
import worker, { Room } from '../worker/worker.js'

const { Outbox, RoomError, RoomLink, setCurrent } = await load('/src/lib/room.ts')

const SITE = 'https://bgmtimetable.com'
const socket = (mid) => ({ sent: [], closed: 0, deserializeAttachment: () => ({ mid, at: Date.now() }), send(s) { this.sent.push(JSON.parse(s)) }, close(code) { this.closed = code } })

/** 内存里的 Durable Object 环境 */
function site() {
  const rooms = new Map()
  const open = (name) => {
    if (!rooms.has(name)) {
      const kv = new Map()
      const sockets = []
      const storage = { get: async (k) => structuredClone(kv.get(k)), put: async (k, v) => void kv.set(k, structuredClone(v)), setAlarm: async () => {}, deleteAll: async () => kv.clear() }
      rooms.set(name, { sockets, kv, room: new Room({ storage, getWebSockets: () => sockets, getWebSocketAutoResponseTimestamp: () => null }) })
    }
    return rooms.get(name)
  }
  const env = { ROOM: { idFromName: (n) => n, get: (n) => ({ fetch: (u, i) => open(n).room.fetch(new Request(u, i)) }) } }
  const call = async (path, body, headers = {}) => {
    const init = body === undefined ? { headers } : { method: 'POST', body: JSON.stringify(body), headers: { Origin: SITE, ...headers } }
    const r = await worker.fetch(new Request(SITE + path, init), env)
    return { status: r.status, ...(await r.json()) }
  }
  const create = async (body = {}) => {
    const r = await call('/api/room', { season: '202701', order: [1, 2, 3], nick: '主持人', ...body })
    const at = `/api/room/${r.code}`
    return {
      ...r,
      raw: open(r.code),
      state: () => call(at),
      join: (who) => call(`${at}/join`, { v: 2, ...who }),
      oldJoin: (nick) => call(`${at}/join`, { nick }),
      oldVote: (nick, id, v, hostKey) => call(`${at}/vote`, { nick, id, v }, hostKey ? { 'X-Host-Key': hostKey } : {}),
      oldCurrent: (id) => call(`${at}/current`, { id }, { 'X-Host-Key': r.hostKey }),
      vote: (me, id, v, seq) => call(`${at}/vote`, { mid: me.mid, token: me.token, id, v, seq }),
      current: (id, seq, order) => call(`${at}/current`, { id, seq, order }, { 'X-Host-Key': r.hostKey }),
      close: () => call(`${at}/close`, {}, { 'X-Host-Key': r.hostKey }),
      get: (sub) => call(`${at}/${sub}`),
    }
  }
  return { call, create }
}

test('同名的第二个人进不来,也改不了别人的票', async () => {
  const r = await site().create()
  const a = await r.join({ nick: '小明' })
  await r.vote(a, 1, 'wish', 1)
  assert.deepEqual([(await r.join({ nick: '小明' })).status, (await r.join({ nick: ' 主持人 ' })).status], [409, 409])
  assert.equal((await r.vote({ mid: a.mid, token: '猜的' }, 1, 'skip', 2)).status, 403)
  assert.deepEqual((await r.state()).tally['1'].wish, ['小明'])
})

test('原设备凭凭据重进;换了设备要确认,且原设备不在线', async () => {
  const r = await site().create()
  const a = await r.join({ nick: '小明' })
  await r.vote(a, 1, 'wish', 5_000)
  assert.equal((await r.join({ mid: a.mid, token: a.token, nick: '小明' })).nick, '小明')
  assert.deepEqual(await r.join({ nick: '小明', takeover: true }), { status: 409, error: 'nick taken', free: false }, '还在线')

  r.raw.room.polled.clear() // 原设备离开
  assert.equal((await r.join({ nick: '小明' })).free, true, '不在线也要先确认')
  const b = await r.join({ nick: '小明', takeover: true })
  assert.equal((await r.vote(a, 1, 'skip', 6_000)).status, 403, '旧设备的凭据作废')
  assert.deepEqual((await r.vote(b, 1, 'maybe', 1)).tally['1'], { wish: [], maybe: ['小明'], skip: [] }, '新设备时钟慢也能改票')
})

test('晚到的旧翻页、旧投票不生效;撤回后不再计票', async () => {
  const r = await site().create()
  const a = await r.join({ nick: '小明' })
  await r.current(3, 2)
  assert.equal((await r.current(2, 1)).current, 3)
  await r.vote(a, 1, 'skip', 2)
  assert.deepEqual((await r.vote(a, 1, 'wish', 1)).tally['1'].skip, ['小明'])
  assert.equal((await r.vote(a, 1, null, 3)).tally['1'], undefined)
})

test('改了排序,序号跟着变;版本每次改动都递增', async () => {
  const r = await site().create()
  const s = await r.current(3, 1, [3, 1, 2])
  assert.deepEqual([s.current, s.order], [3, [3, 1, 2]])
  assert.ok((await r.current(1, 2)).rev > s.rev)
  assert.deepEqual((await r.state()).order, [3, 1, 2], '不带顺序时保持不变')
})

test('主持人开房前标过的和作品资料一起进房间', async () => {
  const r = await site().create({ votes: { 1: 'wish', 9: 'wish', 2: '乱写' }, shows: [{ id: 1, nameCn: '甲', image: 'javascript:1', extra: 1 }, { id: 2, nameCn: '乙', image: 'https://x/2.jpg' }] })
  assert.deepEqual((await r.state()).tally, { 1: { wish: ['主持人'], maybe: [], skip: [] } })
  assert.deepEqual((await r.get('shows')).shows, [{ id: 1, nameCn: '甲' }, { id: 2, nameCn: '乙', image: 'https://x/2.jpg' }])
})

test('离开的人不算在线、不占名额;同时在线 60 人封顶', async () => {
  const r = await site().create()
  for (let i = 0; i < 60; i++) await r.join({ nick: `甲${i}` })
  assert.equal((await r.state()).online.length, 60)
  assert.equal((await r.join({ nick: '新来的' })).status, 429)
  r.raw.room.polled.clear()
  assert.deepEqual((await r.state()).online, [])
  assert.equal((await r.join({ nick: '新来的' })).status, 200)
  assert.deepEqual((await r.state()).online, ['新来的'])
})

test('有变化就推给所有连接;关房后断开连接、房间不复存在', async () => {
  const r = await site().create()
  const a = await r.join({ nick: '小明' })
  const ws = socket(a.mid)
  r.raw.sockets.push(ws)
  await r.current(2, 1)
  assert.equal(ws.sent.at(-1).current, 2)
  assert.ok(!JSON.stringify(ws.sent).includes(a.token) && !JSON.stringify(ws.sent).includes(r.hostKey), '推送里不带凭据')
  assert.equal((await r.close()).ok, true)
  assert.deepEqual([ws.closed, (await r.state()).status], [4404, 404])
})

test('只有在线名单变化时,状态的 at 仍然递增', async () => {
  const r = await site().create()
  const a = await r.join({ nick: '小明' })
  const before = await r.state()
  r.raw.sockets.push(socket(a.mid))
  r.raw.room.polled.clear()
  const after = await r.state()
  assert.equal(after.rev, before.rev)
  assert.ok(after.at > before.at)
})

test('离开后凭凭据回来,其他人看到的在线名单跟着更新', async () => {
  const r = await site().create()
  const a = await r.join({ nick: '小明' })
  r.raw.room.polled.clear()
  const ws = socket('host')
  r.raw.sockets.push(ws)
  await r.join({ mid: a.mid, token: a.token })
  assert.deepEqual(ws.sent.at(-1)?.online, ['主持人', '小明'])
})

test('休眠后醒来(内存清空、连接还在):房间照旧,在线的人不变', async () => {
  const r = await site().create()
  const a = await r.join({ nick: '小明' })
  r.raw.sockets.push(socket('host'), socket(a.mid))
  r.raw.room = new Room(r.raw.room.state) // 运行时唤醒对象时会重新构造
  assert.deepEqual((await r.state()).online, ['主持人', '小明'])
  assert.equal((await r.vote(a, 1, 'wish', 1)).status, 200)
  assert.deepEqual(r.raw.sockets[0].sent.at(-1).tally['1'].wish, ['小明'])
})

test('没有来源的脚本开不了房;同一网络每小时限 20 间', async () => {
  const s = site()
  const body = { season: '202701', order: [1], nick: 'h' }
  assert.equal((await s.call('/api/room', body, { Origin: '' })).status, 403)
  const codes = []
  for (let i = 0; i < 21; i++) codes.push((await s.call('/api/room', body, { 'CF-Connecting-IP': '203.0.113.9' })).status)
  assert.deepEqual([codes.filter((c) => c === 201).length, codes[20]], [20, 429])
  assert.equal((await s.call('/api/room', body, { 'CF-Connecting-IP': '203.0.113.10' })).status, 201)
})

async function preV2Room() {
  const r = await site().create()
  const old = { code: r.code, season: '202701', hostKey: r.hostKey, current: 2, order: [1, 2], votes: { 1: { 主持人: 'wish', 小明: 'maybe' } }, members: { 小明: 1, 小红: 2 }, createdAt: 1, updatedAt: 1 }
  r.raw.kv.set('room', old)
  return r
}

for (const [name, create] of [
  ['建房时未填写昵称', () => site().create({ nick: undefined })],
  ['房间由旧格式升级', preV2Room],
]) {
  test(`${name}，仅凭昵称无法取得主持人身份或密钥`, async () => {
    const r = await create()
    r.raw.room.polled.clear()
    const joined = await r.oldJoin(' 主持人 ')
    assert.deepEqual([joined.status, joined.free, joined.mid], [409, false, undefined])
    assert.equal('token' in joined, false)
    assert.ok(!JSON.stringify(joined).includes(r.hostKey))
    assert.equal((await r.join({ nick: '主持人', takeover: true })).status, 409)
  })

  test(`${name}，主持人投票须验证密钥，凭原密钥可以重新进房、翻页和关房`, async () => {
    const r = await create()
    assert.equal((await r.oldVote('主持人', 2, 'skip')).status, 409)
    assert.equal((await r.oldVote('主持人', 2, 'skip', 'invalid')).status, 409)
    assert.equal((await r.state()).tally[2], undefined)
    const host = await r.join({ mid: 'host', token: r.hostKey })
    assert.equal(host.mid, 'host')
    assert.equal((await r.current(1, 1)).current, 1)
    assert.deepEqual((await r.vote(host, 2, 'wish', 1)).tally[2].wish, ['主持人'])
    assert.deepEqual((await r.oldVote('主持人', 2, 'skip', r.hostKey)).tally[2].skip, ['主持人'])
    assert.equal((await r.close()).ok, true)
  })
}

test('旧页面的普通成员可以按昵称加入、投票和改票，重新加入时不会收到密钥', async () => {
  const r = await site().create({ nick: undefined })
  const s = await r.oldJoin('小明')
  assert.deepEqual([s.status, s.members, s.order, s.current], [200, ['主持人', '小明'], [1, 2, 3], null], '回包就是状态')
  await r.oldVote('小明', 1, 'wish')
  assert.deepEqual((await r.oldVote('小明', 1, 'skip')).tally['1'].skip, ['小明'], '能改票')
  const again = await r.oldJoin('小明')
  assert.equal(again.members.length, 2)
  assert.equal('token' in s || 'token' in again, false)
  assert.deepEqual([(await r.oldCurrent(2)).current, (await r.oldCurrent(3)).current], [2, 3])
  assert.equal((await r.oldVote('没报到的', 2, 'wish')).members.length, 3)
})

test('旧页面不能冒用新页面的昵称', async () => {
  const r = await site().create()
  const a = await r.join({ nick: '小红' })
  await r.vote(a, 1, 'wish', 1)
  assert.deepEqual([(await r.oldJoin('小红')).status, (await r.oldVote('小红', 1, 'skip')).status, (await r.oldVote('主持人', 1, 'skip')).status], [409, 409, 409])
  assert.deepEqual((await r.state()).tally['1'], { wish: ['小红'], maybe: [], skip: [] })
})

test('改版前开的房间接着用:人、票、主持权都在', async () => {
  const r = await preV2Room()
  const s = await r.state()
  assert.deepEqual([s.current, s.members, s.tally], [2, ['主持人', '小明', '小红'], { 1: { wish: ['主持人'], maybe: ['小明'], skip: [] } }])
  assert.deepEqual((await r.oldVote('小明', 1, 'skip')).tally['1'].skip, ['小明'])
  const joined = await r.oldJoin('小明')
  assert.deepEqual([joined.status, 'token' in joined], [200, false])
  assert.equal((await r.current(1, 5)).current, 1)
  assert.ok(!JSON.stringify(await r.state()).includes(r.hostKey))
})

test('同源转发:只有分集进度放行 PATCH', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }))
  const patch = async (path) => (await worker.fetch(new Request(`${SITE}/api/bgm${path}`, { method: 'PATCH', body: '{}', headers: { Origin: SITE } }), {})).status
  assert.equal(await patch('/v0/users/-/collections/12/episodes'), 204)
  assert.deepEqual([await patch('/v0/users/-/collections/12'), await patch('/v0/subjects/12')], [405, 405])
})

// ── 客户端 ──

const tick = () => new Promise((r) => setImmediate(r))

test('排队:一次一个请求,同一项只送最后的意图,断网后补上', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const sent = []
  let down = true
  const out = new Outbox(async (key, v, seq) => {
    sent.push([key, v, seq])
    if (down) throw new RoomError(0, 'offline')
  })
  out.set('current', 2)
  out.set('current', 3)
  await tick()
  assert.equal(sent.length, 1, '第一个还没结果,不发第二个')
  out.set('current', 4)
  down = false
  t.mock.timers.tick(1000)
  await tick()
  await tick()
  assert.deepEqual(sent.map((x) => x.slice(0, 2)), [['current', 2], ['current', 4]])
  assert.ok(sent[1][2] > sent[0][2], '序号递增')
  assert.deepEqual([out.pending.size, out.fails], [0, 0])
})

test('应答内容不完整时按网络错误处理,不当成空状态', async (t) => {
  for (const body of ['', '{"code":"ABCDEF","tal']) {
    t.mock.method(globalThis, 'fetch', async () => new Response(body, { headers: { 'Content-Type': 'application/json' } }))
    await assert.rejects(setCurrent('ABCDEF', 'k', 1, [1], 1), (e) => e instanceof RoomError && e.status === 0)
  }
})

test('被拒绝的不重试,后面的照常送', async () => {
  const fatal = []
  const done = []
  const out = new Outbox(
    async (key) => {
      if (key === 'a') throw new RoomError(403, 'not a member')
      done.push(key)
    },
    () => {},
    (key, e) => fatal.push([key, e.status]),
  )
  out.set('a', 1)
  out.set('b', 1)
  await tick()
  await tick()
  assert.deepEqual([fatal, done], [[['a', 403]], ['b']])
})

test('晚到的旧状态不会把页面切回上一部', () => {
  const link = new RoomLink('ABCDEF', null, { change: () => {}, gone: () => {} })
  link.push({ rev: 5, current: 2 })
  link.push({ rev: 4, current: 1 })
  assert.equal(link.state.current, 2)
  link.push({ rev: 5, at: 20, current: 2, online: ['a', 'b'] })
  link.push({ rev: 5, at: 10, current: 2, online: ['a'] })
  assert.deepEqual(link.state.online, ['a', 'b'], '同一版本中,较早生成的在线名单不覆盖较新的')
  link.push({ rev: 5, at: 30, current: 2, online: ['a'] })
  assert.deepEqual(link.state.online, ['a'])
})
