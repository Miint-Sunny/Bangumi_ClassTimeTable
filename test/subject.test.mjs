/** 讨论会翻到一部番时,详情和制作信息要的是同一份条目:只请求一次 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { fresh, load } from './helper.mjs'

const store = new Map()
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }
const { coverSrc, fetchSubject } = await load('/src/lib/api.ts')
const { aggregateStaff, cachedStaff, fetchStaff, loadStaffBatch } = await load('/src/lib/staff.ts')

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } })
const serve = (t, status = 200) => {
  const hits = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    hits.push(String(url).replace(/^.*\/subjects\//, ''))
    return String(url).endsWith('/characters') ? json([{ relation: '主角', actors: [{ id: 1, name: '甲' }] }]) : json({ id: 1, summary: '简介', infobox: [{ key: '导演', value: '乙、丙' }] }, status)
  })
  return hits
}

test('同时取详情和制作信息:条目只请求一次', async (t) => {
  const hits = serve(t)
  const [info, staff] = await Promise.all([fetchSubject(1), fetchStaff(1)])
  assert.deepEqual([info.summary, staff.director, staff.actors.map((a) => a.name)], ['简介', ['乙', '丙'], ['甲']])
  assert.deepEqual(hits.sort(), ['1', '1/characters'])
})

test('预取过制作信息的,翻到时不再请求详情', async (t) => {
  const hits = serve(t)
  await fetchStaff(2)
  await fetchSubject(2)
  assert.deepEqual(hits.sort(), ['2', '2/characters'])
})

test('读不到时两边都报错,下次会重新请求', async (t) => {
  const hits = serve(t, 404)
  assert.deepEqual((await Promise.allSettled([fetchSubject(3), fetchStaff(3)])).map((r) => r.status), ['rejected', 'rejected'])
  await assert.rejects(fetchSubject(3))
  assert.equal(hits.filter((h) => h === '3').length, 2)
})

test('封面:两种接口的地址给出同一组宽度,其他地址原样使用', () => {
  const got = coverSrc('https://lain.bgm.tv/pic/cover/c/1c/b4/390200_Z9jPp.jpg', '48px')
  assert.deepEqual(got, coverSrc('https://lain.bgm.tv/r/400/pic/cover/l/1c/b4/390200_Z9jPp.jpg', '48px'))
  assert.deepEqual(got.srcSet.split(','), [
    'https://lain.bgm.tv/r/100/pic/cover/l/1c/b4/390200_Z9jPp.jpg 100w',
    'https://lain.bgm.tv/pic/cover/c/1c/b4/390200_Z9jPp.jpg 150w',
    'https://lain.bgm.tv/r/200/pic/cover/l/1c/b4/390200_Z9jPp.jpg 200w',
    'https://lain.bgm.tv/r/400/pic/cover/l/1c/b4/390200_Z9jPp.jpg 400w',
  ])
  assert.deepEqual(coverSrc('https://example.com/a.jpg', '48px'), { src: 'https://example.com/a.jpg' })
})

test('人员排行批量加载:已缓存条目零请求零等待,StaffSection 挂载即显示排行', async (t) => {
  store.clear()
  const now = Date.now()
  for (let id = 101; id <= 120; id++) {
    store.set(
      `btt:cache:staff2:${id}`,
      JSON.stringify({ t: now, v: { studio: ['京阿尼'], director: ['导演甲'], series: [], chara: [], actors: [{ id: 1, name: '声优甲' }] } }),
    )
  }
  let fetches = 0
  let timers120 = 0
  t.mock.method(globalThis, 'fetch', async () => (++fetches, json({}, 500)))
  const origTimeout = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    if (ms === 120) timers120++
    return origTimeout(fn, ms, ...args)
  })
  const ids = Array.from({ length: 20 }, (_, i) => 101 + i)
  const res = await loadStaffBatch(ids, { alive: () => true })
  assert.deepEqual([res.got.size, res.missed.size, fetches, timers120], [20, 0, 0, 0])
  assert.equal(cachedStaff(101)?.studio[0], '京阿尼')

  const { StaffSection } = await load('/src/components/StatsExtra.tsx')
  const items = ids.map((id) => ({ id, type: 2, rate: 8, ep: 12, at: '', name: `n${id}`, nameCn: `n${id}`, date: '2026-01-01', eps: 12, score: 8, total: 100, image: '', tags: [] }))
  const html = renderToStaticMarkup(h(StaffSection, { items }))
  assert.match(html, /京阿尼/)
  assert.match(html, /声优甲/)
  assert.doesNotMatch(html, /开始统计/)
})

test('人员排行批量加载:单部卡顿不阻塞其余路,并发不超过 3,缺失声优和报错记入 missed,离开页面即停止', async (t) => {
  store.clear()
  const mod = await fresh('/src/lib/staff.ts')
  let cur = 0
  let peak = 0
  let releaseSlow
  const slowStarted = new Promise((r) => {
    t.mock.method(globalThis, 'fetch', async (url) => {
      cur++
      if (cur > peak) peak = cur
      const u = String(url)
      try {
        if (u.endsWith('/subjects/201/characters')) {
          r()
          await new Promise((ok) => (releaseSlow = ok))
          return json([{ relation: '主角', actors: [{ id: 1, name: '慢声优' }] }])
        }
        if (u.endsWith('/subjects/202/characters')) return json({}, 404)
        if (u.endsWith('/subjects/203')) return json({}, 404)
        if (u.endsWith('/subjects/204/characters')) return json({}, 500)
        const id = Number(/\/subjects\/(\d+)/.exec(u)[1])
        return u.endsWith('/characters')
          ? json([{ relation: '主角', actors: [{ id, name: `声优${id}` }] }])
          : json({ id, infobox: [{ key: '动画制作', value: `社${id}` }, { key: '导演', value: `导${id}` }] })
      } finally {
        cur--
      }
    })
  })

  const doneOrder = []
  const run = mod.loadStaffBatch([201, 202, 203, 204, 205], {
    alive: () => true,
    onProgress: () => doneOrder.push(Date.now()),
  })
  await slowStarted
  // 201 的角色接口还卡着,202..205 已经可以先跑完
  for (let i = 0; i < 50 && doneOrder.length < 4; i++) await new Promise((r) => setTimeout(r, 5))
  assert.ok(doneOrder.length >= 4, '单部角色卡顿不应阻塞其余作品')
  releaseSlow()
  const res = await run
  assert.ok(peak <= 3, `并发请求数 ${peak} 不应超过 3`)
  assert.deepEqual([...res.missed].sort((a, b) => a - b), [203, 204], '404 主条目报错和 500 角色缺失都记入 missed')
  assert.equal(res.got.get(204)?.noActors, true)
  assert.equal(res.got.get(201)?.actors[0]?.name, '慢声优')

  // 排行结果与串行顺序一致
  const items = [201, 202, 204, 205].map((id) => ({ id, type: 2, rate: 9, ep: 12, at: '', name: `n${id}`, nameCn: `n${id}`, date: '2026-01-01', eps: 12, score: 8, total: 100, image: '', tags: [] }))
  const serial = new Map([201, 202, 204, 205].map((id) => [id, res.got.get(id)]))
  assert.deepEqual(aggregateStaff(items, res.got), aggregateStaff(items, serial))

  // 离开页面(alive 返回 false)后不再发起后续请求
  store.clear()
  const mod2 = await fresh('/src/lib/staff.ts')
  let isAlive = true
  const seen = new Set()
  const ac = new AbortController()
  t.mock.method(globalThis, 'fetch', async (url) => {
    const id = Number(/\/subjects\/(\d+)/.exec(String(url))[1])
    seen.add(id)
    if (seen.size >= 3) {
      isAlive = false
      ac.abort()
    }
    return String(url).endsWith('/characters') ? json([]) : json({ id, infobox: [] })
  })
  await mod2.loadStaffBatch([301, 302, 303, 304, 305, 306, 307, 308], { alive: () => isAlive, signal: ac.signal })
  assert.ok(seen.size <= 3, `离开页面后应停止后续请求,实际请求了 ${seen.size} 部`)
})

test('遇到 429 时按 Retry-After 等待后重试,不立即重发', async (t) => {
  store.clear()
  const { v0 } = await fresh('/src/lib/p1.ts')
  const times = []
  t.mock.method(globalThis, 'fetch', async () => {
    times.push(Date.now())
    if (times.length === 1) return new Response('{}', { status: 429, headers: { 'Retry-After': '0.12' } })
    return json({ ok: true })
  })
  const resp = await v0(null, '/v0/subjects/999')
  assert.equal(resp.status, 200)
  assert.equal(times.length, 2)
  assert.ok(times[1] - times[0] >= 100, `间隔应按 Retry-After 等待,实际 ${times[1] - times[0]} ms`)
})
