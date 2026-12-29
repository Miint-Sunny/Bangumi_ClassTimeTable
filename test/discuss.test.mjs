/** 讨论会的季度和名单:换季一年四次、跨年一次,靠肉眼等不到 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, load } from './helper.mjs'

const store = new Map()
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }
const { daysToNext, pickDiscussion, seasonLineup } = await load('/src/lib/discuss.ts')
const { saveHostRoom } = await load('/src/lib/roomStore.ts')

const item = (bgmId, begin) => ({ bgmId, title: `jp${bgmId}`, begin: at(begin), end: 0, periodDays: 7, sites: [] })
const season = (base, month) => Array.from({ length: 9 }, (_, i) => item(base + i, `${month}-${String(4 + i).padStart(2, '0')}T13:00:00Z`))
const source = (items) => ({ bd: { byId: new Map(items.map((i) => [i.bgmId, i])), subjects: {} }, enh: { entries: {}, regions: {} } })
const picked = (src, now) => pickDiscussion(src, at(now))?.season ?? null

test('换季后 1 月番讨论会还在,已开播的也不从名单里消失', () => {
  const src = source([item(1, '2026-12-27T09:00:00Z'), ...season(10, '2027-01')])
  for (const now of ['2026-12-24T00:00:00Z', '2026-12-31T14:59:00Z', '2026-12-31T15:00:00Z', '2027-01-20T00:00:00Z', '2027-03-01T00:00:00Z']) {
    const up = pickDiscussion(src, at(now))
    assert.equal(up?.season, '202701', now)
    assert.equal(up.shows.length, 10, now)
  }
})

test('4 月番提前收录:开季头一个月仍讨论 1 月番,之后才换成 4 月', () => {
  const src = source([...season(10, '2027-01'), ...season(30, '2027-04')])
  assert.equal(picked(src, '2027-01-10T00:00:00Z'), '202701')
  assert.equal(picked(src, '2027-02-10T00:00:00Z'), '202704')
})

test('还有开着的房间时停在那一季,关了才换', () => {
  const src = source([...season(10, '2027-01'), ...season(30, '2027-04')])
  saveHostRoom('202701', { code: 'ABCDEF', hostKey: 'k', season: '202701', nick: '主持人' })
  assert.equal(picked(src, '2027-02-10T00:00:00Z'), '202701')
  saveHostRoom('202701', null)
  assert.equal(picked(src, '2027-02-10T00:00:00Z'), '202704')
})

test('两季都不够单开一页时没有讨论会', () => assert.equal(pickDiscussion(source([item(1, '2027-01-04T13:00:00Z')]), at('2026-12-24T00:00:00Z')), null))

test('先行放出的番剧按正式放送日期排,先行日期另记', () => {
  const src = source([item(1, '2027-01-04T14:30:00Z'), item(2, '2027-01-06T15:00:00Z'), ...season(10, '2027-01')])
  src.enh.entries = {
    1: { air: { epDates: { 1: '2026-12-11T08:00:00Z' } } },
    2: { air: { epDates: { 1: '2027-01-08T15:00:00Z' } } }, // 第一话推迟:以实际日期为准
  }
  const { shows } = seasonLineup(src, '202701')
  const dates = (id) => [shows.find((s) => s.id === id)].map((s) => [s.firstAirDate, s.early])[0]
  assert.deepEqual([dates(1), dates(2)], [['2027-01-04', '2026-12-11'], ['2027-01-08', undefined]])
})

test('倒计时指向名单里下一部开播的番剧,与名单日期一致,不计先行放出', () => {
  const src = source([item(1, '2026-12-27T09:00:00Z'), item(2, '2027-01-06T13:00:00Z'), ...season(10, '2027-01')])
  src.enh.entries = { 2: { air: { epDates: { 1: '2026-12-30T13:00:00Z' } } } }
  const { shows } = seasonLineup(src, '202701')
  const jst = { tzMode: 'jst', lateNightCutoff: 2, weekStart: 1 }
  assert.equal(daysToNext(shows, jst, at('2026-12-24T03:00:00Z')), 3, '12/27')
  assert.equal(daysToNext(shows, jst, at('2026-12-28T03:00:00Z')), 7, '第一部已开播,下一部是 1/4;12/30 的先行放出不计')
})

test('讨论会切换番剧时保留简介容器并把简介滚动重置回顶部', async () => {
  const { resetDiscussScroll } = await load('/src/components/DiscussPage.tsx')
  let scrolledShow = null
  let intoView = 0
  const showEl = {
    scrollTo: (x, y) => (scrolledShow = [x, y]),
    scrollIntoView: () => intoView++,
  }
  const summaryEl = { scrollTop: 60 }
  resetDiscussScroll(showEl, summaryEl, false)
  assert.deepEqual(scrolledShow, [0, 0])
  assert.equal(summaryEl.scrollTop, 0)
  assert.equal(intoView, 0)

  summaryEl.scrollTop = 40
  resetDiscussScroll(showEl, summaryEl, true)
  assert.equal(summaryEl.scrollTop, 0)
  assert.equal(intoView, 1)

  const src = readFileSync(new URL('../src/components/DiscussPage.tsx', import.meta.url), 'utf8')
  const tag = src.match(/<div\b[^>]*className="dq-summary"[^>]*>/)?.[0] ?? ''
  assert.ok(tag, '未找到 .dq-summary 容器')
  assert.equal(/\bkey=/.test(tag), false, '.dq-summary 不应带 key，否则切换番剧会卸载容器导致焦点丢失')
  assert.match(tag, /\bref=\{summaryRef\}/)
})
