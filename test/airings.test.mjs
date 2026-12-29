/** 同一部番在周 / 日 / 月视图、详情、导出的日历里时间一致。用仓库里的真实数据,渲染真正的组件来比。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { at, fresh, load } from './helper.mjs'

// live.json 和 enhance.json 每天自动更新,换季后会移除上一季的番剧。部署前必须通过这些测试,
// 如果直接读取它们,换季后测试失败,网站就无法更新。因此固定使用 2026-12-24 的副本。
// 历史季归档不会每天变化,仍读取 public/data。
const json = (f) => JSON.parse(readFileSync(new URL(f.startsWith('season-') ? `../public/data/${f}` : `./fixtures/${f}`, import.meta.url)))
const NOW = at('2026-12-24T03:00:00Z')
const SETTINGS = { theme: 'light', lang: 'zh-Hans', tzMode: 'jst', lateNightCutoff: 2, weekStart: 1, friends: [] }

async function setup({ tz = 'Asia/Shanghai', settings = {} } = {}) {
  process.env.TZ = tz
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} }
  const time = await fresh('/src/lib/time.ts')
  const [merge, sched, air, ics, seasons] = await Promise.all(['merge', 'schedule', 'airings', 'ics', 'seasons'].map((m) => load(`/src/lib/${m}.ts`)))
  const live = json('live.json')
  const enh = json('enhance.json')
  const bd = { byId: new Map(live.items.map((i) => [i.bgmId, i])), subjects: live.subjects }
  const shows = merge.buildShows(live.calendar, bd, { entries: enh.entries, regions: enh.regions }, NOW)
  const s = { ...SETTINGS, ...settings }
  const props = { tracking: { status: {}, watched: {}, rates: {}, memos: {} }, settings: s, now: NOW, seasonStart: time.seasonStartInstant(NOW), friendsMap: new Map(), onOpen() {} }
  const render = async (name, p) => renderToStaticMarkup(h((await load(`/src/components/${name}.tsx`)).default, { ...props, ...(name === 'WeekView' ? { layout: 'week', selDay: null, onSelDay() {}, weekOffset: 0 } : null), ...p }))
  return { time, merge, ...sched, ...air, ...ics, seasons, shows, bd, enh, s, props, render, find: (id) => shows.find((x) => x.id === id) }
}
const decode = (html) => html.replaceAll('&#x27;', "'").replaceAll('&amp;', '&')
/** 卡片按钮的无障碍名称:按可见文字和只给读屏看的文字合起来,跳过 aria-hidden 的封面 */
function accessibleText(html) {
  const visible = html.replace(
    /<span class="cover"[^>]*aria-hidden="true">(?:<img[^>]*>|<span class="ph">[^<]*<\/span>)(?:<span class="ribbon[^>]*>[^<]*<\/span>)?<\/span>/g,
    '',
  )
  return decode(visible.replace(/<[^>]*>/g, '').replace(/\u2060/g, '')).replace(/\s+/g, ' ').trim()
}

/** 周课表里的每张卡片:所在列(1..7 = 周一..周日)、行的时刻、番剧、无障碍名称 */
function weekCells(html) {
  const out = []
  const grid = decode(html.split('class="week-extra"')[0])
  for (const row of grid.split('class="wg-row"').slice(1)) {
    const time = /data-m="\d+" class="wg-time">([^<]*)</.exec(row)?.[1]
    row.split(/<div class="wg-cell/).slice(1).forEach((cell, i) => {
      for (const m of cell.matchAll(/<button class="show-card[^>]*data-id="(\d+)"[^>]*>(.*?)<\/button>/g))
        out.push({ col: i + 1, time, id: Number(m[1]), label: accessibleText(m[2]) })
    })
  }
  return out
}
const weekCards = (html, name) => weekCells(html).filter((c) => c.label.includes(name)).map((c) => `${c.col} ${c.time} ${c.label}`)

test('真实数据:一周里每次放出,周、日、月课表落在同一天同一时刻', async () => {
  const { time, shows, s, render, airings } = await setup()
  const first = time.weekStartDay(NOW, s)
  const expected = airings(shows, first, 7, s, NOW)
  assert.ok(expected.length > 60)
  const key = (id, hm) => `${id} ${hm}`
  const on = (wd) => expected.filter((a) => a.day.wd === wd).map((a) => key(a.show.id, time.hhmm(a.day.minutes))).sort()

  const week = weekCells(await render('WeekView', { shows })).filter((c) => c.time !== '未定')
  for (let wd = 1; wd <= 7; wd++) assert.deepEqual(week.filter((c) => c.col === wd).map((c) => key(c.id, c.time)).sort(), on(wd), `周课表 周${wd}`)

  for (let i = 0; i < 7; i++) {
    const day = time.addDays(first, i)
    const html = await render('WeekView', { shows, layout: 'day', selDay: i })
    const rows = [...html.matchAll(/<button data-m="(\d+)" data-id="(\d+)" class="dt-row/g)].filter((m) => m[1] !== '9999')
    assert.deepEqual(rows.map((m) => key(Number(m[2]), time.hhmm(Number(m[1])))).sort(), on(day.wd), `日课表 周${day.wd}`)
  }

  const month = decode(await render('MonthView', { shows, cursor: { y: 2026, mo: 12 }, onCursor() {} }))
  for (let i = 0; i < 7; i++) {
    const day = time.addDays(first, i)
    const cell = month.split('class="mg-day">').find((c) => c.startsWith(`${day.d}<`))
    const here = expected.filter((a) => a.day.d === day.d)
    assert.equal(Number(/class="mg-n">(\d+)</.exec(cell)?.[1] ?? 0), here.length, `${day.d} 日`)
    for (const m of cell.matchAll(/class="nm">([^<]*)</g)) assert.ok(here.some((a) => a.show.nameCn === m[1]), `${day.d} 日 ${m[1]}`)
  }
})

test('详情里的常规档位和下一次放送一致;只有下一次本身是特别时段(有单独记录)的例外', async () => {
  const { time, shows, s, nextEpisode, hasEnded } = await setup()
  const odd = shows.filter((x) => {
    const slot = time.slotFor(x, s, NOW)
    const n = slot.known && !hasEnded(x, NOW) && nextEpisode(x, NOW)
    if (!n) return false
    const d = time.airDay(n.t, s)
    return (d.wd !== slot.day || Math.abs(d.minutes - slot.minutes) > 5) && !x.airFix?.epDates?.[n.ep]
  })
  assert.deepEqual(odd.map((x) => x.nameCn), [])
})

test('规律:侦探 10～12 话都是 20:30,第 13 话跟着;黑色五叶草缺口按推算;一条记录不改规律', async () => {
  const { find, epTime, nextEpisode, shows } = await setup()
  assert.deepEqual(nextEpisode(find(393010), NOW), { ep: 13, epEnd: 13, t: at('2026-12-30T12:30:00Z') })
  assert.equal(epTime(find(567896), 13), at('2026-12-26T14:00:00Z'))
  assert.equal(epTime(find(567896), 9), at('2026-11-28T14:00:00Z'))
  const early = shows.find((x) => x.nameJp === 'カラダにイイ男')
  assert.equal(epTime(early, 2), early.begin + 7 * 86400_000)
})

test('一周放两次的都列出来;改档的那一集放在实际时刻', async () => {
  const { shows, find, render } = await setup()
  const week = (list) => render('WeekView', { shows: list })
  const twice = { ...find(393010), airFix: { epDates: { 12: '2026-12-21T04:00:00Z', 13: '2026-12-27T08:00:00Z' } } }
  const lines = weekCards(await week([twice]), '侦探')
  assert.equal(lines.length, 2)
  assert.match(lines[0], /^1 13:00 侦探已经死了。 第二季.*12 话/)
  assert.match(lines[1], /^7 17:00 侦探已经死了。 第二季.*完结.*13 话/)
  assert.match(weekCards(await week(shows), '黑色五叶草 第二季').join(), /^6 23:00/)
})

test('只放一次的番播完就归入已完结,不再每周占着「时刻未定」', async () => {
  const { shows, find, render, hasEnded, occurrencesBetween } = await setup()
  assert.equal(hasEnded(find(551304), NOW), true)
  assert.deepEqual(occurrencesBetween(find(551304), 0, NOW).map((o) => o.ep), [1, 2, 3, 4], '分四次放出的,每次都在')
  const html = await render('WeekView', { shows, weekOffset: 0, onWeekOffset() {}, onToggleDense() {} })
  assert.deepEqual(weekCards(html, find(551304).nameCn), [])
  assert.ok(accessibleText(html.split('本季已完结')[1]).includes(find(551304).nameCn))
})

test('翻回以前的一周:「下次」从那一周往后找', async () => {
  const { find, render } = await setup()
  const html = await render('WeekView', { shows: [find(634587)], weekOffset: -1, onWeekOffset() {}, onToggleDense() {} })
  assert.match(html, /下次更新 12\/21/)
})

test('导出的日历:每次放出一个事件,和课表一一对应', async () => {
  const { shows, find, buildIcs, occurrencesBetween, totalEps } = await setup()
  const ids = [718694, 663525, 393010, 899] // 一次放 7 集、先行后换档、改过时段、柯南
  const picked = ids.map(find)
  const ics = buildIcs(shows, { status: Object.fromEntries(ids.map((id) => [id, 'watching'])) }, NOW)
  assert.doesNotMatch(ics, /RRULE/)
  const events = [...ics.matchAll(/UID:btt-(\d+)-\d+@[^\r]*\r\nDTSTAMP:[^\r]*\r\nDTSTART:(\d{8}T\d{6}Z)/g)].map((m) => [Number(m[1]), m[2]])
  for (const s of picked) {
    const all = occurrencesBetween(s, NOW, NOW + 366 * 86400_000)
    const want = (totalEps(s) || s.end ? all : all.slice(0, 13)).map((o) => new Date(o.t).toISOString().replace(/[-:]|\.\d{3}/g, ''))
    assert.ok(want.length > 0, s.nameCn)
    assert.deepEqual(events.filter((e) => e[0] === s.id).map((e) => e[1]), want, s.nameCn)
  }
  assert.doesNotMatch(ics, /柯南 第/, '长寿番的集号是推算的,不写')
})

test('归档:周表和详情同一个档位;没有每周档位的也找得到', async () => {
  const { time, seasons, s, render } = await setup()
  for (const f of ['season-202607.json', 'season-202501.json', 'season-202504.json']) {
    globalThis.fetch = async () => Response.json(json(f))
    const pack = await seasons.fetchSeasonPack(f.slice(7, 13))
    const html = await render('WeekView', { shows: pack, archive: true, seasonStart: seasons.seasonStartOf(f.slice(7, 13)), weekOffset: 0, onWeekOffset() {}, onToggleDense() {} })
    assert.equal(html.match(/class="show-card/g).length, pack.length, f)
    for (const x of pack) {
      const slot = time.slotFor(x, s, NOW)
      if (slot.known) assert.ok(weekCards(html, x.nameCn).some((c) => c.startsWith(`${slot.day} `) && c.includes(slot.label)), x.nameCn)
    }
  }
})

test('归档里只知道首播日的:月表放在那一天', async () => {
  const { render, seasons } = await setup()
  const show = { id: 1, nameCn: '甲', nameJp: '甲', sites: [], periodDays: 7, airWeekdayJst: 6, firstAirDate: '2026-03-07' }
  const html = await render('MonthView', { shows: [show], archive: true, seasonStart: seasons.seasonStartOf('202604'), cursor: { y: 2026, mo: 3 }, resetTo: { y: 2026, mo: 4 }, onCursor() {} })
  assert.match(html.split('class="mg-day">').find((c) => c.startsWith('7<')), /title="甲/)
})

test('洛杉矶夏令时结束前后:日表、月表落在同一天', async () => {
  const { time, airings, find, s } = await setup({ tz: 'America/Los_Angeles', settings: { tzMode: 'local' } })
  const now = at('2026-11-02T20:00:00Z')
  const show = find(657084)
  const month = airings([show], { y: 2026, mo: 10, d: 1 }, 31, s, now).map((a) => a.day.d)
  const byDay = Array.from({ length: 31 }, (_, i) => airings([show], { y: 2026, mo: 10, d: i + 1 }, 1, s, now).map(() => i + 1)).flat()
  assert.deepEqual(byDay, month)
  const start = time.airDayStart({ y: 2026, mo: 3, d: 8 }, { ...s, lateNightCutoff: 0 })
  assert.equal(new Date(start).toISOString(), '2026-03-08T08:00:00.000Z')
  assert.equal(time.airDayStart({ y: 2026, mo: 3, d: 9 }, { ...s, lateNightCutoff: 0 }) - start, 23 * 3600_000)
})

test('奥克兰的月历不错列;1 日凌晨「今天」仍在上个月', async () => {
  const { time, render, s } = await setup({ tz: 'Pacific/Auckland', settings: { tzMode: 'local' } })
  const html = await render('MonthView', { shows: [], cursor: { y: 2026, mo: 12 }, resetTo: { y: 2026, mo: 12 }, onCursor() {} })
  const cells = html.split('class="mg-cell').slice(1)
  assert.equal(cells.findIndex((c) => !c.startsWith(' out')), 1, '2026-12-01 是周二')
  const { y, mo, d } = time.airDay(at('2027-02-28T16:00:00Z'), { ...s, tzMode: 'jst' })
  assert.deepEqual([y, mo, d], [2027, 2, 28])
})

test('撞档:只报接下来真会同时放出的,不报已完结和档期不重叠的', async () => {
  const { find, shows, clashes, s, occurrencesBetween } = await setup()
  assert.deepEqual(clashes([find(624923), find(643349)], s, NOW), [])
  const airing = shows.filter((x) => occurrencesBetween(x, NOW, NOW + 7 * 86400_000).length)
  for (const c of clashes(airing, s, NOW)) assert.ok(c.shows.length >= 2)
})

test('下季首播日取第一次放出,倒计时算到最早那部', async () => {
  const { merge, bd, enh, s, firstAirDay, daysToPremiere } = await setup()
  const up = merge.buildUpcoming(bd, { entries: enh.entries, regions: enh.regions, upcoming: enh.upcoming }, NOW)
  assert.equal(up.shows.find((x) => x.id === 663525).firstAirDate, '2026-12-31')
  const { mo, d } = firstAirDay(up.shows.find((x) => x.id === 663525), s)
  assert.deepEqual([mo, d], [12, 31])
  assert.equal(daysToPremiere(up.shows, s, NOW), 3, '12/27 就有首播,不是等到 1/1')
})

test('仓库里所有归档季:每部番都能算出日程,不死循环', async () => {
  const { seasons, airedCount, nextEpisode, occurrencesBetween, hasEnded } = await setup()
  for (const f of readdirSync(new URL('../public/data/', import.meta.url)).filter((x) => /^season-\d+\.json$/.test(x))) {
    globalThis.fetch = async () => Response.json(json(f))
    for (const x of await seasons.fetchSeasonPack(f.slice(7, 13))) {
      airedCount(x, NOW), nextEpisode(x, NOW), hasEnded(x, NOW)
      const start = seasons.seasonStartOf(f.slice(7, 13))
      for (const o of occurrencesBetween(x, start, start + 92 * 86400_000)) assert.ok(Number.isFinite(o.t))
    }
  }
})
