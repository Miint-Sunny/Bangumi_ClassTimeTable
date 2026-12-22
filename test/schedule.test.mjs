/** 排期引擎:第 N 集什么时候播 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { at, load } from './helper.mjs'

const { airedCount, epCountable, epTime, hasEnded, nextEpisode, occurrencesBetween, totalEps } = await load('/src/lib/schedule.ts')

const show = (patch) => ({ id: 1, nameCn: '', nameJp: '', sites: [], fromCalendar: true, periodDays: 7, ...patch })

// 2026-10-24 我的幸福婚姻 特别篇:bangumi-data 标 P0D(只播一次),放送表又不给集数。
// 曾让日/月视图死循环、标签页崩溃,卡片显示"更新至 500"。
const oneOff = (patch) => show({ periodDays: 0, begin: at('2026-10-24T16:00:00Z'), end: at('2026-10-24T16:00:00Z'), ...patch })
const OCT = [at('2026-09-30T15:00:00Z'), at('2026-10-31T15:00:00Z')]
const DEC = [at('2026-11-30T15:00:00Z'), at('2026-12-31T15:00:00Z')]

test('一次性放送、集数未知:只在开播那一刻出现一次', () => {
  const s = oneOff()
  assert.deepEqual(occurrencesBetween(s, ...OCT), [{ ep: 1, epEnd: 1, t: s.begin }])
  assert.deepEqual(occurrencesBetween(s, ...DEC), [])
  assert.equal(airedCount(s, at('2026-12-22T00:00:00Z')), 1)
  assert.equal(airedCount(s, at('2026-10-01T00:00:00Z')), 0)
  assert.equal(nextEpisode(s, at('2026-12-22T00:00:00Z')), null)
  assert.deepEqual(nextEpisode(s, at('2026-10-01T00:00:00Z')), { ep: 1, epEnd: 1, t: s.begin })
  assert.equal(hasEnded(s, at('2026-12-22T00:00:00Z')), true)
})

test('整季一次放出(P0D + 12 集):合成一条 01-12', () => {
  const s = oneOff({ epsTotal: 12 })
  assert.deepEqual(occurrencesBetween(s, ...OCT), [{ ep: 1, epEnd: 12, t: s.begin }])
  assert.equal(airedCount(s, at('2026-12-22T00:00:00Z')), 12)
  assert.equal(nextEpisode(s, at('2026-12-22T00:00:00Z')), null)
})

test('一次性放送带 broadcast 锚点:以锚点为准,不产生 NaN', () => {
  const s = oneOff({ broadcastAt: at('2026-10-25T16:00:00Z'), end: at('2026-10-25T16:00:00Z') })
  assert.equal(epTime(s, 1), s.broadcastAt)
  assert.deepEqual(occurrencesBetween(s, ...OCT), [{ ep: 1, epEnd: 1, t: s.broadcastAt }])
})

test('条目话数过时(已排出更后面的集):当作不知道总数', () => {
  const begin = at('2026-10-05T14:30:00Z')
  const s = show({ begin, epsTotal: 12, airFix: { epDates: { 13: '2026-12-26T12:00:00Z', 14: '2027-01-02T12:00:00Z' } } })
  assert.equal(totalEps(s), undefined)
  assert.equal(hasEnded(s, at('2026-12-23T00:00:00Z')), false)
  assert.deepEqual(occurrencesBetween(s, at('2026-12-25T00:00:00Z'), at('2026-12-27T00:00:00Z')).map((o) => o.ep), [13])
  assert.equal(totalEps({ ...s, airFix: { epDates: { 12: '2026-12-19T12:00:00Z' } } }), 12)
})

test('长寿番不知总集数:集号靠周数折算,不算数;有逐集记录的除外', () => {
  const now = at('2026-12-22T00:00:00Z')
  const sazae = show({ begin: at('1969-10-05T09:30:00Z') })
  assert.equal(epCountable(sazae, now), false)
  assert.equal(airedCount(sazae, now), undefined)
  assert.equal(occurrencesBetween(sazae, at('2026-12-21T00:00:00Z'), at('2026-12-28T00:00:00Z')).length, 1, '仍然每周照排')
  assert.equal(epCountable({ ...sazae, airFix: { epDates: { 2700: '2026-12-20T09:30:00Z' } } }, now), true)
  assert.equal(epCountable(show({ begin: at('2026-10-05T14:00:00Z') }), now), true)
})

test('周更番不受影响', () => {
  const s = show({ begin: at('2026-10-05T14:00:00Z'), epsTotal: 12 })
  assert.deepEqual(
    occurrencesBetween(s, at('2026-10-05T00:00:00Z'), at('2026-10-19T23:59:59Z')).map((o) => o.ep),
    [1, 2, 3],
  )
  assert.equal(airedCount(s, at('2026-10-13T00:00:00Z')), 2)
  assert.deepEqual(nextEpisode(s, at('2026-10-13T00:00:00Z')), { ep: 3, epEnd: 3, t: at('2026-10-19T14:00:00Z') })
})
