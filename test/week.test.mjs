/** 周课表的分格计算:每部番剧落在哪一天、哪一行,或表下哪一组。数据取自仓库的 public/data */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { at, load } from './helper.mjs'

const { UNKNOWN, buildWeek, weekDays } = await load('/src/lib/week.ts')
const { fetchSeasonPack } = await load('/src/lib/seasons.ts')
const { slotFor, partsInZone } = await load('/src/lib/time.ts')
const { epTime } = await load('/src/lib/schedule.ts')

// 读仓库里的数据文件,不发请求
const realFetch = globalThis.fetch
globalThis.fetch = async (url) => new Response(await readFile(new URL(`../public/data/${String(url).split('/').pop()}`, import.meta.url)))
const shows = await fetchSeasonPack('202407')
globalThis.fetch = realFetch

const settings = { tzMode: 'jst', lateNightCutoff: 2, weekStart: 1 }
const none = { status: {}, watched: {}, rates: {}, memos: {} }
const NOW = at('2024-08-07T13:00:00Z') // 周三 22:00 JST
const week = (patch) => buildWeek({ shows, tracking: none, settings, now: NOW, weekOffset: 0, ...patch })
const cellsOf = (rows) => rows.flatMap((r) => [...r.cells].flatMap(([day, list]) => list.map((c) => ({ ...c, day, row: r.minutes }))))
const show = (patch) => ({ id: 1, nameCn: '', nameJp: '', sites: [], fromCalendar: true, periodDays: 7, ...patch })

test('历史季度:有星期的番剧各占一格,按常规时段落位', () => {
  const { rows, off, ended, noDay } = week({ archive: true })
  const cells = cellsOf(rows)
  // 有常规档位、知道首播时刻或至少知道星期的,都排得进表里
  const placeable = shows.filter((s) => slotFor(s, settings, NOW).known || epTime(s, 1) !== null || s.airWeekdayJst)
  assert.ok(placeable.length > 20, '数据包应当有内容')
  assert.deepEqual(cells.map((c) => c.show.id).sort(), placeable.map((s) => s.id).sort())
  for (const c of cells) {
    const slot = slotFor(c.show, settings, NOW)
    assert.equal(c.row, c.minutes < 0 ? UNKNOWN : c.minutes)
    if (slot.known) assert.deepEqual([c.day, c.minutes], [slot.day, slot.minutes])
  }
  assert.deepEqual([off, ended], [[], []])
  assert.equal(noDay.length, shows.length - placeable.length)
})

test('行按时刻从早到晚,格内按在看人数从多到少', () => {
  const { rows } = week({ archive: true })
  assert.deepEqual(rows.map((r) => r.minutes), rows.map((r) => r.minutes).sort((a, b) => a - b))
  for (const r of rows)
    for (const list of r.cells.values()) assert.deepEqual(list.map((c) => c.show.watchers ?? 0), list.map((c) => c.show.watchers ?? 0).sort((a, b) => b - a))
})

test('当季:每部番剧最多出现一次,放出时刻落在所看的那一周里', () => {
  const { rows, off, ended, dayHeads } = week({})
  const cells = cellsOf(rows)
  const ids = [...cells.map((c) => c.show.id), ...off.map((o) => o.show.id), ...ended.map((s) => s.id)]
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(dayHeads.map((h) => h.label), ['8/5', '8/6', '8/7', '8/8', '8/9', '8/10', '8/11'])
  const lo = at('2024-08-04T17:00:00Z') // 周一 02:00 JST
  const timed = cells.filter((c) => c.occ)
  assert.ok(timed.length > 20)
  for (const c of timed) {
    assert.ok(c.occ.t >= lo && c.occ.t < lo + 7 * 86400_000)
    assert.equal(c.aired, c.occ.t <= NOW)
    const p = partsInZone(c.occ.t, 'Asia/Tokyo')
    assert.equal(c.minutes % 1440, p.hh * 60 + p.mm)
  }
})

test('凌晨截止时间之前播出的记在前一天,时刻超过 24 时', () => {
  const s = show({ begin: at('2024-07-07T16:05:00Z') }) // 周一 01:05 JST
  const late = week({ shows: [s] })
  assert.deepEqual(cellsOf(late.rows).map((c) => [c.day, c.minutes]), [[7, 25 * 60 + 5]])
  const exact = week({ shows: [s], settings: { ...settings, lateNightCutoff: 0 } })
  assert.deepEqual(cellsOf(exact.rows).map((c) => [c.day, c.minutes]), [[1, 65]])
})

test('已完结的:在追的列入本周无更新,其他列入已完结', () => {
  const done = show({ id: 2, begin: at('2024-07-01T13:00:00Z'), epsTotal: 2 })
  const mine = week({ shows: [done], tracking: { ...none, status: { 2: 'watching' } } })
  assert.deepEqual([mine.off.map((o) => [o.show.id, o.ended]), mine.ended], [[[2, true]], []])
  const other = week({ shows: [done] })
  assert.deepEqual([other.off, other.ended.map((x) => x.id)], [[], [2]])
})

test('停更的带下次更新日期;还没开播的不列出', () => {
  const paused = show({ id: 3, begin: at('2024-07-01T13:00:00Z'), airFix: { anchorEp: 6, anchorAt: '2024-08-19T13:00:00Z' } })
  const later = show({ id: 4, begin: at('2024-09-01T13:00:00Z') })
  const r = week({ shows: [paused, later] })
  assert.deepEqual(r.off, [{ show: paused, ended: false, next: { mo: 8, d: 19 } }])
  assert.equal(r.rows.length, 0)
})

test('时间未定的排在最后一行;下季里连星期都没有的单独列出', () => {
  const day = show({ id: 5, airWeekdayJst: 3 })
  const noDay = show({ id: 6 })
  const r = week({ shows: [day, noDay], upcoming: true })
  assert.deepEqual(r.rows.map((x) => [x.minutes, [...x.cells.keys()]]), [[UNKNOWN, [3]]])
  assert.deepEqual(r.noDay.map((x) => x.id), [6])
})

test('"今天"和每周起始日:凌晨仍算前一天', () => {
  const night = at('2024-08-11T16:00:00Z') // 周一 01:00 JST
  const w = weekDays(night, settings, 0)
  assert.equal(w.todayWd, 7)
  assert.equal(w.heads[0].label, '8/5')
  const sun = weekDays(night, { ...settings, weekStart: 7 }, 0)
  assert.deepEqual([sun.heads[0].wd, sun.heads[0].label], [7, '8/11'])
  assert.equal(weekDays(night, settings, 1).heads[0].label, '8/12')
})
