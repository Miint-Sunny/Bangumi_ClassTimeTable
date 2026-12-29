/** 统计页的口径和取数 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { at, fresh, load } from './helper.mjs'
import { MockBgm, installBrowser } from './bgm-mock.mjs'

const item = (p) => ({ id: 1, type: 2, rate: 0, ep: 0, at: '', name: '', nameCn: '', date: null, eps: 0, score: 0, total: 0, image: '', tags: [], ...p })
const DAY = 86400_000

test('中位数、平均滞后、冷门指数', async () => {
  installBrowser()
  const { computeStats, median } = await fresh('/src/lib/stats.ts')
  assert.deepEqual([median([]), median([3]), median([110, 10])], [null, 3, 60])
  const s = computeStats([
    item({ id: 1, date: '2026-10-01', at: '2026-10-01', total: 10 }),
    item({ id: 2, date: '2026-10-01', at: '2026-10-11', total: 110 }),
    item({ id: 3, type: 3, ep: 0, total: 1 }),
  ])
  assert.equal(s.catchup.avgLagDays, 5, '开播当天看完的也算')
  assert.deepEqual([s.obscure.medianTotal, s.obscure.list.map((x) => x.id)], [60, [1, 2]], '一集没看的不算看过')
})

test('观看节奏:数字只算图上这一年;只有相邻两话才算间隔', async () => {
  installBrowser()
  const { computeRhythm } = await fresh('/src/lib/rhythm.ts')
  const now = at('2026-12-24T12:00:00Z')
  const ev = (daysAgo, ep, id = 1) => ({ id: daysAgo, at: now - daysAgo * DAY, kind: 'progress', ep, subject: { id, name: 'a', nameCn: 'a' } })
  const r = computeRhythm([ev(395, 1), ev(10, 1), ev(8, 2), ev(4, 3), ev(3, 12)], now)
  assert.deepEqual([r.total, r.activeDays, r.days.reduce((a, d) => a + d.n, 0)], [4, 4, 4])
  assert.equal(r.medianGapH, 72, '2 天和 4 天;从第 3 集补到第 12 集不算')
})

test('时间胶囊:整页都不是动画时接着往前翻,游标到头才算完', async () => {
  installBrowser()
  const { fetchCapsule } = await fresh('/src/lib/bgm.ts')
  const book = (id) => ({ id, cat: 3, type: 6, createdAt: 1, memo: { subject: [{ subject: { id, type: 1, name: 'book' } }] } })
  const anime = (id) => ({ id, cat: 3, type: 6, createdAt: 1, memo: { subject: [{ subject: { id, type: 2, name: 'anime' } }] } })
  const pages = { '': [book(50), book(41)], 41: [anime(40), book(30)], 30: [] }
  globalThis.fetch = async (url) => Response.json(pages[new URL(url, 'http://x').searchParams.get('until') ?? ''])
  const first = await fetchCapsule('u')
  assert.deepEqual([first.events.map((e) => e.subject.id), first.lastId], [[40], 30])
  assert.equal((await fetchCapsule('u', 30)).lastId, null)
})

test('统计收藏:手动刷新以后,先前那次晚到的结果不写缓存;写回成功的改动补进缓存', async () => {
  const ls = installBrowser()
  const bgm = new MockBgm().addUser('t', 'u').install()
  const m = await fresh('/src/lib/bgm.ts')
  const acc = { token: 't', username: 'u', nickname: 'u' }
  bgm.put('t', 1, { type: 2, rate: 5 })
  let open
  bgm.gate = () => ((bgm.gate = null), new Promise((r) => (open = r)))
  const old = m.pullLibrary(acc)
  while (!open) await new Promise((r) => setTimeout(r, 2))
  bgm.put('t', 1, { rate: 9 })
  assert.equal((await m.pullLibrary(acc, true)).items[0].rate, 9)
  open()
  await assert.rejects(old)
  const cached = () => JSON.parse(ls.getItem('btt:cache:bgm:lib2:u')).v.items[0]
  assert.equal(cached().rate, 9)
  m.confirmPushed('u', 1, { rate: 7, ep: 3 })
  assert.deepEqual([cached().rate, cached().ep], [7, 3])
})

test('观看习惯:读完一年多的时间线;接口一次最多给 20 条,多要会被拒绝', async () => {
  installBrowser()
  const { fetchAllTimeline } = await fresh('/src/lib/bgm.ts')
  const rows = Array.from({ length: 45 }, (_, i) => ({ id: 1000 - i, cat: 4, type: 2, createdAt: Date.now() / 1000 - i * 3600, memo: { progress: { single: { subject: { id: 1, type: 2, name: 'a' }, episode: { sort: 45 - i } } } } }))
  globalThis.fetch = async (url) => {
    const q = new URL(url, 'http://x').searchParams
    if (+q.get('limit') > 20) return Response.json({ code: 'REQUEST_VALIDATION_ERROR' }, { status: 400 })
    return Response.json(rows.filter((r) => r.id < (+q.get('until') || Infinity)).slice(0, +q.get('limit')))
  }
  assert.equal((await fetchAllTimeline('u')).length, 45)
})

test('未登录:首播日按日本时间归季,总集数用校正后的,历史番的片名从日志里找', async () => {
  const ls = installBrowser()
  const { default: StatsPage } = await fresh('/src/components/StatsPage.tsx')
  const { currentSeason } = await load('/src/lib/time.ts')
  const q = currentSeason(Date.now()).yyyymm
  // 当季首日 01:30(日本时间)= 前一天 16:30 UTC
  const begin = Date.UTC(+q.slice(0, 4), +q.slice(4) - 1, 1) - 7.5 * 3600_000
  const show = { id: 1, nameCn: '甲', nameJp: '', sites: [], periodDays: 7, begin, epsTotal: 12, airFix: { eps: 14 } }
  ls.setItem('btt:log', JSON.stringify([{ id: 1, at: Date.now(), kind: 'done', subject: { id: 2, name: 'x', nameCn: '历史番' } }]))
  const html = renderToStaticMarkup(h(StatsPage, { account: null, tracking: { status: { 1: 'done', 2: 'done' }, watched: {}, rates: { 2: 10 }, memos: {} }, find: (id) => (id === 1 ? show : undefined), seasonList: [], friends: [], onOpenSeason() {}, onClose() {} }))
  assert.match(html, /约 14 话/)
  assert.match(html, /历史番/)
  assert.doesNotMatch(html, /#2/)
  assert.match(html, /本季 · [^<]*<\/h4>.*?看过<\/span><b>1</s)
})

test('统计页缓存稳定性:按本地日期对齐零点不影响节奏结果;共享索引计算好友重合度结果一致', async () => {
  installBrowser()
  const { dayStart } = await fresh('/src/components/StatsPage.tsx')
  const { computeRhythm } = await load('/src/lib/rhythm.ts')
  const { overlap } = await load('/src/lib/friends.ts')
  const morning = new Date(2026, 11, 24, 8, 15, 30, 123).getTime()
  const night = new Date(2026, 11, 24, 23, 59, 59, 999).getTime()
  const nextDay = new Date(2026, 11, 25, 0, 0, 0, 0).getTime()
  assert.equal(dayStart(morning), dayStart(night))
  assert.notEqual(dayStart(night), dayStart(nextDay))

  const ev = (daysAgo, ep, id = 1) => ({ id: daysAgo, at: night - daysAgo * DAY, kind: 'progress', ep, subject: { id, name: 'a', nameCn: 'a' } })
  const events = [ev(395, 1), ev(10, 1), ev(8, 2), ev(4, 3)]
  assert.deepEqual(computeRhythm(events, dayStart(night)), computeRhythm(events, night))

  const mine = [1, 2, 3, 4, 5, 6].map((id) => item({ id, type: id <= 5 ? 2 : 3, rate: id <= 5 ? id + 4 : 0 }))
  const theirs = { items: [1, 2, 3, 4, 5, 6, 99].map((id) => ({ id, type: id <= 4 ? 2 : 3, rate: id <= 5 ? 11 - id : 8 })), fetchedAt: night, partial: true }
  const idx = new Map(mine.map((i) => [i.id, i]))
  assert.deepEqual(overlap(idx, theirs, 'alice'), overlap(mine, theirs, 'alice'))
})

test('统计收藏并行翻页:顺序和内容与串行一致,并发不超过 3,中间页失败不写缓存', async () => {
  const ls = installBrowser()
  const bgm = new MockBgm().addUser('t', 'u').install()
  const { pullLibrary } = await fresh('/src/lib/bgm.ts')
  const acc = { token: 't', username: 'u', nickname: 'u' }
  const base = at('2026-01-01T00:00:00Z')
  let nextId = 1
  for (const [type, n] of [[2, 120], [3, 60], [1, 55], [4, 10], [5, 5]]) {
    for (let i = 0; i < n; i++) bgm.put('t', nextId++, { type, rate: (i % 10) + 1, at: base - i })
  }
  let cur = 0
  let peak = 0
  bgm.gate = async () => {
    cur++
    if (cur > peak) peak = cur
    await new Promise((r) => setTimeout(r, 10))
    cur--
  }
  const lib = await pullLibrary(acc, true)
  assert.ok(peak >= 2 && peak <= 3, `并发请求数应在 2..3 之间,实际 ${peak}`)
  assert.equal(lib.items.length, 250)
  // 类型顺序严格按 [2, 3, 1, 4, 5] 排列,且同类型按 offset 升序
  const types = lib.items.map((x) => x.type)
  assert.deepEqual(
    [types.indexOf(2), types.lastIndexOf(2), types.indexOf(3), types.lastIndexOf(3), types.indexOf(1), types.indexOf(4), types.indexOf(5)],
    [0, 119, 120, 179, 180, 235, 245],
  )
  assert.deepEqual(lib.items.slice(0, 120).map((x) => x.id), Array.from({ length: 120 }, (_, i) => i + 1))

  // 中间页失败时抛错且不覆盖缓存
  bgm.gate = null
  const saved = ls.getItem('btt:cache:bgm:lib2:u')
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const q = new URL(String(url), 'http://x').searchParams
    if (q.get('type') === '2' && q.get('offset') === '50') return new Response('{}', { status: 400 })
    return realFetch(url, init)
  }
  await assert.rejects(pullLibrary(acc, true), /HTTP 400/)
  assert.equal(ls.getItem('btt:cache:bgm:lib2:u'), saved)
})

test('统计图表焦点提示:聚焦定位、失焦关闭、按 Esc 关闭且覆盖直方图与堆叠柱', async () => {
  installBrowser()
  const { barTipPos, barTipReducer, Histogram, CatchupSection, TasteSection } = await fresh('/src/components/StatsExtra.tsx')

  // 左半区贴左，右半区贴右，不溢出容器
  assert.deepEqual(barTipPos({ offsetLeft: 20, offsetWidth: 12, parentElement: { clientWidth: 300 } }), { left: 20 })
  assert.deepEqual(barTipPos({ offsetLeft: 260, offsetWidth: 12, parentElement: { clientWidth: 300 } }), { right: 28 })

  // 聚焦打开、切换柱形时旧柱失焦不误关、当前柱失焦关闭、按 Esc 关闭
  const opened = barTipReducer(null, { type: 'focus', key: 5, left: 40 })
  assert.deepEqual(opened, { key: 5, left: 40, right: undefined })
  assert.deepEqual(barTipReducer(opened, { type: 'blur', key: 4 }), opened)
  assert.equal(barTipReducer(opened, { type: 'blur', key: 5 }), null)
  assert.equal(barTipReducer(opened, { type: 'escape' }), null)

  // 直方图、补看柱图、题材变化图均保持初始无提示且柱形可聚焦，并接线至 useBarTip 与 .st-tip
  const hHtml = renderToStaticMarkup(h(Histogram, { max: 5, hours: true, bars: [{ x: 0, n: 0, title: '0:00 · 0 次' }, { x: 1, n: 5, title: '1:00 · 5 次', peak: true }] }))
  assert.match(hHtml, /tabindex="0"[^>]*aria-label="0:00 · 0 次"/)
  assert.doesNotMatch(hHtml, /st-tip/)

  const cHtml = renderToStaticMarkup(h(CatchupSection, { c: { n: 2, inSeasonRate: 0.5, avgLagDays: 10, debt: [{ y: 2026, total: 2, backlog: 1 }] } }))
  assert.match(cHtml, /tabindex="0"[^>]*aria-label="2026 · 看完 2 部，其中往年番剧 1 部"/)
  assert.doesNotMatch(cHtml, /st-tip/)

  const tHtml = renderToStaticMarkup(h(TasteSection, { ts: { tags: ['科幻'], rows: [{ y: 2026, total: 2, counts: [1, 1] }] } }))
  assert.match(tHtml, /tabindex="0"[^>]*aria-label="2026 · 科幻 50% · 其他 50%"/)
  assert.doesNotMatch(tHtml, /st-tip/)
})

test('观看习惯:近一年无记录时不显示也不读出高峰时段 -1:00', async () => {
  installBrowser()
  const { RhythmSection } = await fresh('/src/components/StatsExtra.tsx')
  const now = at('2026-12-24T12:00:00Z')
  const oldEv = { id: 1, at: now - 405 * DAY, kind: 'done', subject: { id: 1, name: 'old', nameCn: '旧番' } }
  const emptyHtml = renderToStaticMarkup(h(RhythmSection, { events: [oldEv], loading: false, now }))
  assert.doesNotMatch(emptyHtml, /-1:00/)
  assert.doesNotMatch(emptyHtml, /高峰时段/)
  assert.match(emptyHtml, /aria-label="星期与时段分布"/)

  const recentEv = { id: 2, at: now - 3 * DAY, kind: 'done', subject: { id: 2, name: 'new', nameCn: '新番' } }
  const recentHtml = renderToStaticMarkup(h(RhythmSection, { events: [recentEv], loading: false, now }))
  assert.match(recentHtml, /高峰时段 \d{1,2}:00/)
  assert.doesNotMatch(recentHtml, /-1:00/)
})
