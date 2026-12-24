/** 讨论会的季度和名单:换季一年四次、跨年一次,靠肉眼等不到 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { at, load } from './helper.mjs'

const store = new Map()
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }
const { daysToFirst, pickDiscussion, seasonLineup } = await load('/src/lib/discuss.ts')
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

test('倒计时按名单里最早开播的一部,不按季度首日', () => {
  const { shows } = seasonLineup(source([item(1, '2026-12-27T09:00:00Z'), ...season(10, '2027-01')]), '202701')
  assert.equal(daysToFirst(shows, at('2026-12-24T03:00:00Z')), 3)
  assert.equal(daysToFirst(shows, at('2026-12-26T16:00:00Z')), null, '日本已是 27 日')
})
