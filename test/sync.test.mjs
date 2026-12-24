/** 账号同步:写回、拉取、合并。接口规则见 bgm-mock.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { at, fresh, load } from './helper.mjs'
import { MockBgm, installBrowser } from './bgm-mock.mjs'

const HOUR = 3600_000
const track = (p) => ({ status: {}, watched: {}, rates: {}, memos: {}, ...p })

async function setup({ eps = 12 } = {}) {
  const ls = installBrowser()
  const bgm = new MockBgm().addUser('t', 'u').addEpisodes(1, eps).addEpisodes(2, eps).install()
  const box = await fresh('/src/lib/outbox.ts')
  const m = await load('/src/lib/bgm.ts')
  const acc = { token: 't', username: 'u', nickname: 'u', mergedOnce: true }
  /** 拉取 + 合并,与 App 里的顺序一致 */
  const sync = async (local, { first = false, force = false } = {}) => {
    if (!first) await box.drainQueue(acc, force)
    const r = m.mergeRemote(local, await m.pullCollections(acc, force), first, box.queuedIds())
    for (const [id, p] of Object.entries(r.pushes)) box.enqueuePush(Number(id), p, m.STATUS_TO_TYPE[r.tracking.status[id]])
    if (first) await box.drainQueue(acc)
    return r.tracking
  }
  return { ls, bgm, box, m, acc, sync }
}
const later = (t, ms) => {
  const now = Date.now() + ms
  t.mock.timers.reset()
  t.mock.timers.enable({ apis: ['Date'], now })
}

test('改一集:bgm 上的进度跟着变,同一次改的评分也写进去', async () => {
  const { bgm, box, acc } = await setup()
  bgm.put('t', 1, { type: 3, ep: 3 })
  box.enqueuePush(1, { ep: 4 }, 3)
  box.enqueuePush(1, { rate: 8 }, 3)
  assert.equal(await box.drainQueue(acc), 1)
  assert.deepEqual([bgm.row('t', 1).ep, bgm.row('t', 1).rate, box.queuedIds().size], [4, 8, 0])
})

test('进度往回减:从最后标记的一集取消;跳着标过的不动', async () => {
  const { bgm, box, acc } = await setup()
  Object.assign(bgm.put('t', 1, { type: 3, ep: 3 }), { marks: new Set([1001, 1002, 1007]) })
  box.enqueuePush(1, { ep: 4 }, 3)
  await box.drainQueue(acc)
  assert.deepEqual([...bgm.row('t', 1).marks].sort(), [1001, 1002, 1003, 1007])
  box.enqueuePush(1, { ep: 2 }, 3)
  await box.drainQueue(acc)
  assert.deepEqual([...bgm.row('t', 1).marks].sort(), [1001, 1002])
})

test('只改进度不重发收藏状态:不刷「在看」动态', async () => {
  const { bgm, box, acc, sync } = await setup()
  bgm.put('t', 1, { type: 3, ep: 3 })
  await sync(track())
  for (const ep of [4, 5]) {
    box.enqueuePush(1, { ep }, 3)
    await box.drainQueue(acc)
  }
  assert.equal(bgm.row('t', 1).ep, 5)
  assert.deepEqual(bgm.timeline, [])
})

test('写回成功后一小时内再同步:用的是缓存,但不退回旧值', async () => {
  const { bgm, box, acc, sync } = await setup()
  bgm.put('t', 1, { type: 1, ep: 3, rate: 5, comment: '旧' })
  let local = await sync(track())
  local = track({ status: { 1: 'watching' }, watched: { 1: 4 }, rates: { 1: 8 }, memos: { 1: { comment: '新' } } })
  box.enqueuePush(1, { type: 3, ep: 4, rate: 8, comment: '新' }, 3)
  await box.drainQueue(acc)
  const gets = bgm.count('GET', /collections$/)
  assert.deepEqual(await sync(local), local)
  assert.equal(bgm.count('GET', /collections$/), gets, '没有多拉')
})

test('写回成功后隔一小时再同步:以 bgm 为准,两边一致', async (t) => {
  const { bgm, box, acc, sync } = await setup()
  bgm.put('t', 1, { type: 3, ep: 3 })
  const local = { ...(await sync(track())), watched: { 1: 4 } }
  box.enqueuePush(1, { ep: 4 }, 3)
  await box.drainQueue(acc)
  later(t, HOUR + 1000)
  assert.equal((await sync(local)).watched[1], 4)
  bgm.put('t', 1, { ep: 6 })
  later(t, HOUR + 1000)
  assert.equal((await sync(local)).watched[1], 6, 'bgm 上的新改动照常拉下来')
})

test('断网时改动不丢:试多少次都留着,恢复后送到', async () => {
  const { bgm, box, acc, sync } = await setup()
  bgm.put('t', 1, { type: 3, ep: 3 })
  const local = { ...(await sync(track())), watched: { 1: 4 } }
  bgm.offline = true
  box.enqueuePush(1, { ep: 4 }, 3)
  for (let i = 0; i < 6; i++) await box.drainQueue(acc)
  assert.deepEqual(box.pushSummary(), { waiting: 1, failed: [] })
  bgm.offline = false
  assert.equal((await sync(local)).watched[1], 4)
  assert.deepEqual([bgm.row('t', 1).ep, box.queuedIds().size], [4, 0])
})

test('bgm 拒绝写回:记下原因、不反复重发、不被旧值盖掉;改好以后能送出去', async () => {
  const { bgm, box, acc, sync } = await setup()
  bgm.put('t', 1, { type: 3 })
  const local = { ...(await sync(track())), memos: { 1: { tags: ['神'] } } }
  box.enqueuePush(1, { tags: ['神'] }, 3)
  assert.equal(await box.drainQueue(acc), 0)
  assert.deepEqual(box.pushSummary(), { waiting: 0, failed: [{ id: 1, reason: 'HTTP 400 tag 最短为两个字' }] })
  const posts = bgm.count('POST', /./)
  assert.deepEqual((await sync(local)).memos[1], { tags: ['神'] })
  assert.equal(bgm.count('POST', /./), posts, '自动同步不重发')
  await box.drainQueue(acc, true)
  assert.equal(bgm.count('POST', /./), posts + 1, '手动同步再试一次')
  box.enqueuePush(1, { tags: ['神作'] }, 3)
  await box.drainQueue(acc)
  assert.deepEqual([bgm.row('t', 1).tags, box.pushSummary().failed], [['神作'], []])
})

test('bgm 登记的集数不够:能标的先标上,并说明原因', async () => {
  const { bgm, box, acc } = await setup()
  bgm.put('t', 1, { type: 3, ep: 11 })
  box.enqueuePush(1, { ep: 14 }, 3)
  await box.drainQueue(acc)
  assert.equal(bgm.row('t', 1).ep, 12)
  assert.deepEqual(box.pushSummary().failed, [{ id: 1, reason: 'eps:12' }])
})

test('v0 不通时走 p1;转发不收 PATCH 时,进度单独改走 p1', async () => {
  const a = await setup()
  a.bgm.v0Status = 502
  a.box.enqueuePush(1, { type: 3, ep: 2 }, 3)
  await a.box.drainQueue(a.acc)
  assert.deepEqual([a.bgm.row('t', 1).type, a.bgm.row('t', 1).ep], [3, 2])

  const b = await setup()
  b.bgm.relayPatch = false
  const real = globalThis.fetch
  globalThis.fetch = (url, init) => (String(url).startsWith('https://') ? Promise.reject(new TypeError('CORS')) : real(url, init))
  b.box.enqueuePush(1, { type: 3, ep: 2 }, 3)
  await b.box.drainQueue(b.acc)
  assert.deepEqual([b.bgm.row('t', 1).ep, b.box.queuedIds().size], [2, 0])
})

test('首次连接:本机没填过的字段不动 bgm 上的;填过的逐项推回', async () => {
  const { bgm, sync } = await setup()
  bgm.put('t', 1, { type: 3, comment: '私密吐槽', private: true, tags: ['旧标签'] })
  const local = await sync(track({ status: { 1: 'watching' }, memos: { 1: { tags: ['新标签'] } } }), { first: true })
  const { comment, private: priv, tags } = bgm.row('t', 1)
  assert.deepEqual([comment, priv, tags], ['私密吐槽', true, ['新标签']])
  assert.deepEqual(local.memos[1], { tags: ['新标签'], comment: '私密吐槽', private: true })
})

test('首次连接时本机在看、bgm 搁置:本机的推回去,之后不再被清掉', async () => {
  const { bgm, sync } = await setup()
  bgm.put('t', 1, { type: 4, ep: 2 })
  let local = await sync(track({ status: { 1: 'watching' } }), { first: true })
  assert.equal(bgm.row('t', 1).type, 3)
  local = await sync(local, { force: true })
  assert.equal(local.status[1], 'watching')
})

test('点了想看又取消:没送出去的撤回;bgm 上已有收藏的只撤状态,评分照发', async () => {
  const { bgm, box, acc, sync } = await setup()
  bgm.put('t', 2, { type: 1 })
  await sync(track())
  box.enqueuePush(1, { type: 1 }, 1)
  box.cancelStatus('u', 1)
  box.enqueuePush(2, { type: 3, rate: 7 }, 3)
  box.cancelStatus('u', 2)
  await box.drainQueue(acc)
  assert.equal(bgm.row('t', 1), undefined)
  assert.deepEqual([bgm.row('t', 2).type, bgm.row('t', 2).rate], [1, 7])
})

test('看过、在看都读全;平时只读最近动过的看过', async (t) => {
  const { bgm, sync } = await setup()
  const old = at('2019-01-01T00:00:00Z')
  for (let i = 0; i < 120; i++) bgm.put('t', 1000 + i, { type: 2, rate: 9, at: old - i })
  for (let i = 0; i < 510; i++) bgm.put('t', 5000 + i, { type: 3, at: old - i })
  let local = await sync(track())
  assert.deepEqual([Object.values(local.status).filter((s) => s === 'done').length, Object.values(local.status).filter((s) => s === 'watching').length], [120, 510])

  later(t, 2 * HOUR)
  bgm.log.length = 0
  bgm.put('t', 1119, { rate: 3, at: Date.now() })
  local = await sync(local)
  assert.equal(local.rates[1119], 3)
  assert.equal(bgm.log.filter((r) => r.query.get('type') === '2').length, 2, '第二页全是旧的,就此打住')
  assert.equal(Object.values(local.status).filter((s) => s === 'done').length, 120)

  later(t, 25 * HOUR)
  bgm.log.length = 0
  await sync(local)
  assert.equal(bgm.log.filter((r) => r.query.get('type') === '2').length, 3, '隔天从头读一遍')
})

test('发送期间新加的条目同一轮送走,同时来的调用等同一轮', async () => {
  const { bgm, box, acc } = await setup()
  box.enqueuePush(1, { type: 3 }, 3)
  let open
  bgm.gate = () => new Promise((r) => (open = r))
  const first = box.drainQueue(acc)
  while (!open) await new Promise((r) => setTimeout(r, 5))
  box.enqueuePush(2, { type: 1 }, 1)
  const second = box.drainQueue(acc)
  bgm.gate = null
  open()
  assert.deepEqual(await Promise.all([first, second]), [2, 2])
  assert.equal(bgm.row('t', 2).type, 1)
})

test('存储满了:如实返回,队列退到内存仍能送出去', async () => {
  const { ls, bgm, box, acc } = await setup()
  const { savePersisted, loadPersisted } = await load('/src/lib/store.ts')
  assert.equal(savePersisted(loadPersisted()), true)
  ls.quota = 0
  assert.equal(savePersisted(loadPersisted()), false)
  box.enqueuePush(1, { type: 3 }, 3)
  await box.drainQueue(acc)
  assert.equal(bgm.row('t', 1).type, 3)
})

test('续期:先读站点配置再判断过期;断网不判失效,bgm 拒绝才判', async () => {
  installBrowser()
  globalThis.location = { origin: 'https://x.test' }
  const oauth = await fresh('/src/lib/oauth.ts')
  const acc = { token: 'old', refreshToken: 'r', kind: 'oauth', username: 'u', nickname: 'u', expiresAt: Date.now() - 1000 }
  const conf = { clientId: 'c', tokenProxy: 'https://x.test', redirectUri: 'https://x.test/' }
  globalThis.fetch = () => Promise.reject(new TypeError('offline'))
  await assert.rejects(oauth.refreshIfNeeded(acc), /offline/)

  let reply = () => Response.json({ access_token: 'new', refresh_token: 'r2', expires_in: 604800 })
  globalThis.fetch = async (url) => (String(url) === 'oauth.json' ? Response.json(conf) : reply())
  const next = await oauth.refreshIfNeeded(acc)
  assert.deepEqual([next.token, next.refreshToken], ['new', 'r2'])

  reply = () => Response.json({ error: 'server' }, { status: 502 })
  await assert.rejects(oauth.refreshIfNeeded(acc), /server/)
  reply = () => Response.json({ error: 'invalid_grant' }, { status: 400 })
  assert.equal(await oauth.refreshIfNeeded(acc), null)
})
