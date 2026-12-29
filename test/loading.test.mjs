/** 读取失败、读到坏内容时:不拿空的盖掉好的,不把「读不到」说成「没有」 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { fresh, load } from './helper.mjs'
import { MockBgm, installBrowser } from './bgm-mock.mjs'

/** Cache Storage 的最小替身 */
function fakeCaches() {
  const all = new Map()
  const keyOf = (r) => new URL(typeof r === 'string' ? r : r.url, 'https://x.test/').href
  const open = async (name) => {
    const m = all.get(name) ?? all.set(name, new Map()).get(name)
    return {
      put: async (k, r) => void m.set(keyOf(k), r.clone()),
      match: async (k) => m.get(keyOf(k))?.clone(),
      add: async (u) => void m.set(keyOf(u), await globalThis.fetch(u)),
      keys: async () => [...m.keys()].map((url) => ({ url })),
      delete: async (k) => m.delete(keyOf(k)),
    }
  }
  return { all, open, keys: async () => [...all.keys()], delete: async (k) => all.delete(k) }
}

test('校正数据:失败先重试,再用上次成功的;都没有才抛错', async () => {
  installBrowser()
  globalThis.caches = fakeCaches()
  const { fetchEnhance } = await fresh('/src/lib/merge.ts')
  let calls = 0
  globalThis.fetch = async () => (++calls, new Response('', { status: 503 }))
  await assert.rejects(fetchEnhance(), /503/)
  assert.equal(calls, 2)
  globalThis.fetch = async () => (calls++ % 2 === 0 ? new Response('', { status: 503 }) : Response.json({ entries: { 1: { tags: ['a'] } } }))
  assert.deepEqual((await fetchEnhance()).entries, { 1: { tags: ['a'] } })
  await new Promise((r) => setTimeout(r, 5))
  globalThis.fetch = async () => Promise.reject(new TypeError('offline'))
  assert.deepEqual((await fetchEnhance()).entries, { 1: { tags: ['a'] } })
})

test('放送表应答成功却是空的:当失败处理,不写缓存', async () => {
  const ls = installBrowser()
  const { fetchCalendar } = await fresh('/src/lib/api.ts')
  globalThis.fetch = async () => Response.json([])
  await assert.rejects(fetchCalendar())
  assert.equal(ls.data.size, 0)
  globalThis.fetch = async () => Response.json([{ weekday: { id: 1 }, items: [{ id: 1, name: 'Welsh &amp; Shedar', name_cn: '威尔什&amp;榭达' }] }])
  assert.equal((await fetchCalendar())[0].nameCn, '威尔什&榭达')
})

test('好友:用户不存在或不公开、网络不通分得清,都不写成空收藏;v0 不通时进度也走 p1', async () => {
  const ls = installBrowser()
  const f = await fresh('/src/lib/friends.ts')
  globalThis.fetch = async () => new Response('{}', { status: 404 })
  for (const get of [f.fetchFriendLibrary, f.fetchFriendWatching]) await assert.rejects(get('nobody'), { kind: 'private' })
  globalThis.fetch = async () => Promise.reject(new TypeError('offline'))
  await assert.rejects(f.fetchFriendLibrary('a'), { kind: 'network' })
  assert.equal(ls.data.size, 0)
  globalThis.fetch = async (url) =>
    String(url).startsWith('https://') ? new Response('{}', { status: 502 }) : Response.json({ total: 1, data: [{ id: 7, interest: { epStatus: 3, updatedAt: 1766000000 } }] }, { headers: { 'X-Bgm-Proxy': '1' } })
  assert.deepEqual((await f.fetchFriendWatching('a')).map((x) => [x.subjectId, x.ep]), [[7, 3]])
})

test('pool:限制并发、按原顺序返回、出错停止后续并抛第一个错误、取消后不再开始新项', async () => {
  const { pool } = await load('/src/lib/pool.ts')
  let active = 0
  let peak = 0
  const delays = [30, 10, 20, 5, 15]
  const out = await pool(delays, 3, async (ms, idx) => {
    active++
    if (active > peak) peak = active
    await new Promise((r) => setTimeout(r, ms))
    active--
    return `${idx}:${ms}`
  })
  assert.equal(peak, 3)
  assert.deepEqual(out, ['0:30', '1:10', '2:20', '3:5', '4:15'])

  // 出错后停止开始后续项并抛出第一个错误
  const started = []
  await assert.rejects(
    pool([1, 2, 3, 4, 5, 6], 2, async (x) => {
      started.push(x)
      await new Promise((r) => setTimeout(r, x === 1 ? 5 : 25))
      if (x === 1) throw new Error('first')
      if (x === 2) throw new Error('second')
      return x
    }),
    /first/,
  )
  assert.deepEqual(started, [1, 2])

  // signal 取消后不再开始新项(已开始的项可完成)
  const ac = new AbortController()
  const ran = []
  await pool(
    [1, 2, 3, 4, 5],
    2,
    async (x) => {
      ran.push(x)
      await new Promise((r) => setTimeout(r, x === 1 ? 5 : 15))
      if (x === 1) ac.abort()
      return x
    },
    ac.signal,
  )
  assert.deepEqual(ran, [1, 2])
})

test('多好友并行加载:最多 3 位同时加载(含正文读取),快的先完成,单个好友失败不影响其余好友,中间页失败不写残缺缓存', async () => {
  const ls = installBrowser()
  const f = await fresh('/src/lib/friends.ts')
  const { pool } = await load('/src/lib/pool.ts')
  let cur = 0
  let peak = 0
  let releaseSlow
  const streamJson = (body, delayMs = 10) => {
    const text = JSON.stringify(body)
    return new Response(
      new ReadableStream({
        async start(ctrl) {
          await new Promise((ok) => setTimeout(ok, delayMs))
          ctrl.enqueue(new TextEncoder().encode(text))
          ctrl.close()
          cur--
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }
  const slowEntered = new Promise((r) => {
    globalThis.fetch = async (url) => {
      cur++
      if (cur > peak) peak = cur
      const s = String(url)
      if (s.includes('/users/bad/')) {
        cur--
        return new Response('{}', { status: 404 })
      }
      if (s.includes('/users/half/')) {
        const off = Number(new URL(s, 'http://x').searchParams.get('offset') ?? 0)
        if (off === 50) {
          cur--
          return new Response('{}', { status: 400 })
        }
        return streamJson({ total: 100, data: Array.from({ length: 50 }, (_, i) => ({ subject_id: i + 1, ep_status: 1 })) }, 5)
      }
      if (s.includes('/users/slow/')) {
        r()
        await new Promise((ok) => (releaseSlow = ok))
        return streamJson({ total: 1, data: [{ subject_id: 9, ep_status: 2 }] }, 5)
      }
      const off = Number(new URL(s, 'http://x').searchParams.get('offset') ?? 0)
      return streamJson({ total: 100, data: Array.from({ length: 50 }, (_, i) => ({ subject_id: off + i + 1, ep_status: 3 })) }, 10)
    }
  })

  const settled = []
  const runAll = pool(['slow', 'bad', 'fast1', 'fast2', 'half'], 3, async (u) => {
    try {
      const rows = await f.fetchFriendWatching(u)
      settled.push([u, rows.length])
      return { status: 'fulfilled', value: rows }
    } catch (e) {
      settled.push([u, e.kind])
      return { status: 'rejected', kind: e.kind }
    }
  })
  await slowEntered
  // slow 还没返回时,bad 和 fast1/fast2 已经可以先完成
  for (let i = 0; i < 60 && !settled.some(([u]) => u === 'fast1'); i++) await new Promise((ok) => setTimeout(ok, 5))
  assert.ok(settled.some(([u, v]) => u === 'fast1' && v === 100), '快的好友应先完成')
  assert.ok(settled.some(([u, v]) => u === 'bad' && v === 'private'), '失败好友单独报错')
  assert.ok(!settled.some(([u]) => u === 'slow'), '慢的好友此时尚未完成')
  releaseSlow()
  const results = await runAll
  assert.deepEqual(
    results.map((x) => x.status),
    ['fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'rejected'],
  )
  assert.ok(peak <= 3, `含正文读取的并发请求数 ${peak} 不应超过 3`)
  assert.equal(ls.getItem('btt:cache:friend:half'), null, '中间页失败的好友不能写残缺缓存')
  assert.equal(ls.getItem('btt:cache:friend:bad'), null)
  assert.ok(ls.getItem('btt:cache:friend:fast1'))
})

test('讨论会好友想看:只请求 type=1,已有完整缓存时零请求复用,报错不写缓存,v0 不通时回退 p1', async () => {
  const ls = installBrowser()
  const f = await fresh('/src/lib/friends.ts')
  const types = []
  globalThis.fetch = async (url) => {
    const q = new URL(String(url), 'http://x').searchParams
    types.push(q.get('type'))
    return Response.json({ total: 2, data: [{ subject_id: 11 }, { subject_id: 22 }] })
  }
  assert.deepEqual(await f.fetchFriendWish('alice'), [11, 22])
  assert.deepEqual(types, ['1'], '冷缓存只请求 type=1')
  assert.deepEqual(JSON.parse(ls.getItem('btt:cache:friendwish:alice')).v, [11, 22])
  // 二次命中 friendwish 缓存
  assert.deepEqual(await f.fetchFriendWish('alice'), [11, 22])
  assert.equal(types.length, 1)

  // 已有完整 friendlib2 缓存时直接提取 type===1,不发请求也不重复写 friendwish
  ls.setItem(
    'btt:cache:friendlib2:bob',
    JSON.stringify({ t: Date.now(), v: { items: [{ id: 1, type: 2, rate: 8 }, { id: 2, type: 1, rate: 0 }, { id: 3, type: 1, rate: 0 }], fetchedAt: Date.now() } }),
  )
  assert.deepEqual(await f.fetchFriendWish('bob'), [2, 3])
  assert.equal(types.length, 1)
  assert.equal(ls.getItem('btt:cache:friendwish:bob'), null)

  // 403 / 404 / 断网均抛 FriendError 且不写缓存
  globalThis.fetch = async () => new Response('{}', { status: 403 })
  await assert.rejects(f.fetchFriendWish('priv'), { kind: 'private' })
  globalThis.fetch = async () => Promise.reject(new TypeError('offline'))
  await assert.rejects(f.fetchFriendWish('off'), { kind: 'network' })
  assert.equal(ls.getItem('btt:cache:friendwish:priv'), null)
  assert.equal(ls.getItem('btt:cache:friendwish:off'), null)

  // v0 502 时走 p1 且只请求 type=1
  const p1Types = []
  globalThis.fetch = async (url) => {
    const s = String(url)
    if (s.startsWith('https://')) return new Response('{}', { status: 502 })
    p1Types.push(new URL(s, 'http://x').searchParams.get('type'))
    return Response.json({ total: 1, data: [{ id: 77, interest: {} }] }, { headers: { 'X-Bgm-Proxy': '1' } })
  }
  assert.deepEqual(await f.fetchFriendWish('p1user'), [77])
  assert.deepEqual(p1Types, ['1'])
})

test('好友完整收藏更新成功后清除旧的想看缓存,讨论会读到最新数据;更新失败保留原缓存', async () => {
  const ls = installBrowser()
  const f = await fresh('/src/lib/friends.ts')
  let wishId = 31
  let calls = 0
  globalThis.fetch = async (url) => {
    calls++
    const ty = Number(new URL(String(url), 'http://x').searchParams.get('type'))
    return Response.json(ty === 1 ? { total: 1, data: [{ subject_id: wishId, rate: 0 }] } : { total: 0, data: [] })
  }
  assert.deepEqual(await f.fetchFriendWish('alice'), [31])
  assert.ok(ls.getItem('btt:cache:friendwish:alice'))

  // 完整收藏拉取失败时不清除已有想看缓存
  wishId = 47
  const real = globalThis.fetch
  globalThis.fetch = async () => Promise.reject(new TypeError('offline'))
  await assert.rejects(f.fetchFriendLibrary('alice'), { kind: 'network' })
  assert.deepEqual(await f.fetchFriendWish('alice'), [31])

  // 完整收藏更新成功后清除 friendwish 缓存,后续 fetchFriendWish 直接零请求复用新的 friendlib2
  globalThis.fetch = real
  await f.fetchFriendLibrary('alice')
  assert.equal(ls.getItem('btt:cache:friendwish:alice'), null)
  const callsAfterLib = calls
  assert.deepEqual(await f.fetchFriendWish('alice'), [47])
  assert.equal(calls, callsAfterLib)
})

test('制作名单:限流不当成「没有资料」,也不缓存', async () => {
  const ls = installBrowser()
  const { fetchStaff } = await fresh('/src/lib/staff.ts')
  globalThis.fetch = async () => new Response('{}', { status: 429 })
  await assert.rejects(fetchStaff(1))
  const infobox = { infobox: [{ key: '动画制作', value: 'A' }] }
  globalThis.fetch = async (url) => (/characters/.test(url) ? new Response('{}', { status: 429 }) : Response.json(infobox))
  const half = await fetchStaff(1)
  assert.deepEqual([half.studio, half.noActors, [...ls.data.keys()].filter((k) => /staff/.test(k))], [['A'], true, []])
})

test('产地:有依据才算日本;归档包没有产地资料时标未知', async () => {
  installBrowser()
  const { buildShows } = await fresh('/src/lib/merge.ts')
  const { fetchSeasonPack } = await load('/src/lib/seasons.ts')
  const cal = [1, 2, 3, 4].map((id) => ({ id, name: `n${id}`, nameCn: `n${id}`, weekday: 1 }))
  const bd = { byId: new Map([[1, { bgmId: 1, title: 'n1', begin: Date.now(), end: 0, periodDays: 7, sites: [] }]]), subjects: {} }
  const enh = { entries: { 2: { tags: ['治愈'] }, 3: { air: { epDates: {} } } }, regions: { 4: 'cn' } }
  assert.deepEqual(buildShows(cal, bd, enh, Date.now()).map((s) => s.region), [undefined, undefined, 'unknown', 'cn'])
  globalThis.fetch = async () => Response.json({ shows: [{ id: 5, nameCn: 'TIGER &amp; BUNNY 2', epsTotal: 1155 }, { id: 6 }] })
  const pack = await fetchSeasonPack('202204')
  assert.deepEqual(pack.map((s) => [s.nameCn, s.region, s.epsTotal]), [['TIGER & BUNNY 2', 'unknown', undefined], ['6', 'unknown', undefined]])
  // 新包带产地:日本的不写
  globalThis.fetch = async () => Response.json({ shows: [{ id: 5, region: 'cn' }, { id: 6, firstAirDate: '2026-03-07' }] })
  assert.deepEqual((await fetchSeasonPack('202604')).map((s) => [s.region, s.firstAirDate]), [['cn', undefined], [undefined, '2026-03-07']])
})

test('时间线、收藏里的名称也还原转义', async () => {
  installBrowser()
  new MockBgm().install()
  const { fetchTimeline } = await fresh('/src/lib/bgm.ts')
  globalThis.fetch = async () => Response.json([{ id: 1, cat: 3, type: 6, createdAt: 1, memo: { subject: [{ subject: { id: 9, type: 2, name: 'A &amp; B', nameCN: '' } }] } }])
  assert.equal((await fetchTimeline('u')).events[0].subject.nameCn, 'A & B')
})

test('Service Worker:回调网址不进缓存;只清自己的旧版本;装好后立刻断网也打得开', async () => {
  const caches = fakeCaches()
  await caches.open('btt-v1')
  await caches.open('btt-static-v1') // v1.8 及更早版本的缓存名
  await caches.open('btt-data')
  await caches.open('other-app')
  const on = {}
  const self = { addEventListener: (k, f) => (on[k] = f), skipWaiting() {}, registration: { scope: 'https://x.test/app/' }, clients: { claim() {} } }
  const net = async (r) => {
    const url = typeof r === 'string' ? r : r.url
    return new Response(url.endsWith('/app/') || url.includes('?') ? '<script src="./assets/index-abc.js"></script>' : url, { status: 200 })
  }
  globalThis.fetch = net
  const box = { self, caches, fetch: (r) => globalThis.fetch(r), URL, Response, Promise, setTimeout, location: { origin: 'https://x.test' } }
  vm.runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), box)
  const run = async (kind, extra = {}) => {
    const waits = []
    let resp
    on[kind]({ ...extra, waitUntil: (p) => waits.push(p), respondWith: (p) => (resp = p) })
    const r = await resp
    await Promise.all(waits)
    return r
  }
  await run('install')
  await run('activate')
  assert.deepEqual((await caches.keys()).sort(), ['btt-data', 'btt-v3', 'other-app'])
  const get = (url, mode = 'navigate') => run('fetch', { request: { url, method: 'GET', mode } })
  await get('https://x.test/app/?code=SECRET&state=s')
  assert.ok(![...caches.all.get('btt-v3').keys()].some((k) => k.includes('SECRET')))
  globalThis.fetch = async () => Promise.reject(new TypeError('offline'))
  assert.match(await (await get('https://x.test/app/')).text(), /index-abc/)
  assert.equal((await get('https://x.test/app/assets/index-abc.js', 'cors')).status, 200)
  assert.equal((await get('https://x.test/app/data/live.json', 'cors')).status, 200)
})
