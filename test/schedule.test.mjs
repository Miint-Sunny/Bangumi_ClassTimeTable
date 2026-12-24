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

// ── 校正与边界 ──────────────────────────────────────────────────

const WEEK = 7 * 86400_000
const begin = at('2026-10-05T14:00:00Z')
const iso = (t) => new Date(t).toISOString()
const dates = (m) => Object.fromEntries(Object.entries(m).map(([ep, t]) => [ep, iso(t)]))
const eps = (s, from, to) => occurrencesBetween(s, from, to).map((o) => o.ep)

test('停播一周:后面没有记录的集顺延,不和上一集撞在一起', () => {
  const s = show({ begin, epsTotal: 12, airFix: { epDates: dates({ 5: begin + 5 * WEEK }) } })
  assert.equal(epTime(s, 6), begin + 6 * WEEK)
  assert.equal(epTime(s, 12), begin + 12 * WEEK)
  assert.deepEqual(occurrencesBetween(s, begin, begin + 13 * WEEK).map((o) => o.epEnd - o.ep), Array(12).fill(0))
})

test('连着两周多放一集:之后的集跟着提前', () => {
  const s = show({ begin, airFix: { epDates: dates({ 2: begin, 3: begin + WEEK, 4: begin + 2 * WEEK }) } })
  assert.equal(epTime(s, 5), begin + 3 * WEEK)
})

test('标了完结日、不知道总集数:计数、日程、完结用同一个边界', () => {
  const s = show({ begin, end: begin + WEEK })
  const now = begin + 3 * WEEK
  assert.deepEqual([airedCount(s, now), eps(s, begin, now), hasEnded(s, now), nextEpisode(s, now)], [2, [1, 2], true, null])
  // 有零星校正也不会变成永不完结
  const fixed = { ...s, airFix: { epDates: dates({ 2: begin + WEEK + 3600_000 }) } }
  assert.deepEqual([airedCount(fixed, now), hasEnded(fixed, now), nextEpisode(fixed, now)], [2, true, null])
  // 逐集记录明确排在完结日以后的保留
  const late = { ...s, airFix: { epDates: dates({ 3: now + WEEK }) } }
  assert.deepEqual([hasEnded(late, now), nextEpisode(late, now).ep, nextEpisode(late, now + WEEK)], [false, 3, null])
  // 完结日填成了首播日(整季上架后来改周更),总集数已知:听总集数的
  const wrongEnd = show({ begin, end: begin, epsTotal: 10, airFix: { epDates: dates({ 1: begin + 1, 2: begin + WEEK + 3600_000, 3: begin + 2 * WEEK + 3600_000 }) } })
  assert.deepEqual([airedCount(wrongEnd, begin + 20 * WEEK), hasEnded(wrongEnd, begin + 5 * WEEK)], [10, false])
})

test('长寿番:只写备注不改变任何推算;下次放送照样给出;集号再大也数得对', () => {
  const now = at('2026-12-24T00:00:00Z')
  const conan = show({ begin: at('1996-01-08T10:30:00Z'), broadcastAt: at('2009-04-04T09:00:00Z') })
  const next = nextEpisode(conan, now)
  assert.deepEqual([next.t, airedCount(conan, now)], [at('2026-12-26T09:00:00Z'), undefined])
  const noted = { ...conan, airFix: { note: '备注', source: 'https://x' } }
  assert.deepEqual([airedCount(noted, now), nextEpisode(noted, now).t], [undefined, next.t])
  const known = { ...conan, airFix: { epDates: dates({ 1185: at('2026-12-19T09:00:00Z') }) } }
  assert.deepEqual([airedCount(known, now), nextEpisode(known, now)], [1185, { ep: 1186, epEnd: 1186, t: at('2026-12-26T09:00:00Z') }])
})

test('没有开播时刻、手填周更锚点:一直往后推', () => {
  const s = show({ airWeekdayJst: 4, airFix: { anchorEp: 3, anchorAt: '2026-12-03T09:00:00Z' } })
  const now = at('2026-12-24T10:00:00Z')
  assert.deepEqual([airedCount(s, now), nextEpisode(s, now)], [6, { ep: 7, epEnd: 7, t: at('2026-12-31T09:00:00Z') }])
  assert.equal(epTime(s, 1), null)
})

test('本机校正:只改备注时逐集记录还在;改了锚点,锚点以后以用户的为准', async () => {
  const { withOverride } = await load('/src/lib/merge.ts')
  const s = show({ begin, epsTotal: 12, airFix: { epDates: dates({ 3: begin + 3 * WEEK, 13: begin + 13 * WEEK }), source: 'https://bgm.wiki' } })
  assert.equal(epTime(withOverride(s, { note: '备注' }), 3), begin + 3 * WEEK)
  const moved = withOverride(s, { anchorEp: 4, anchorAt: iso(begin + 4 * WEEK) })
  assert.deepEqual([epTime(moved, 3), epTime(moved, 4), epTime(moved, 13)], [begin + 3 * WEEK, begin + 4 * WEEK, begin + 13 * WEEK])
  assert.equal(withOverride(s, undefined), s)
})
