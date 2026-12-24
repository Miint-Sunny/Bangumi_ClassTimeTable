/** 换季与下季前瞻:一季才发生一次、跨年更是一年一次,靠肉眼等不到 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { at, load } from './helper.mjs'

const { buildShows, buildUpcoming } = await load('/src/lib/merge.ts')
const { currentSeason, nextSeason } = await load('/src/lib/time.ts')

const item = (bgmId, begin, patch) => ({ bgmId, title: `jp${bgmId}`, titleCn: `番${bgmId}`, begin: at(begin), end: 0, periodDays: 7, sites: [], ...patch })
const bundle = (items, subjects = {}) => ({ byId: new Map(items.map((i) => [i.bgmId, i])), subjects })
const noEnhance = { entries: {}, regions: {} }
/** 八部 1 月番:第一部 1/6 深夜 24:30(JST),其余 1/8 起 */
const january = [item(1, '2027-01-06T15:30:00Z'), ...Array.from({ length: 7 }, (_, i) => item(i + 2, `2027-01-${String(8 + i).padStart(2, '0')}T13:00:00Z`))]

test('季度按日本时间翻页,跨年也对', () => {
  assert.equal(currentSeason(at('2026-12-31T14:59:00Z')).yyyymm, '202610')
  assert.equal(currentSeason(at('2026-12-31T15:00:00Z')).yyyymm, '202701')
  assert.equal(nextSeason(at('2026-12-22T00:00:00Z')), '202701')
  assert.equal(nextSeason(at('2027-01-02T00:00:00Z')), '202704')
  assert.equal(nextSeason(at('2027-05-02T00:00:00Z')), '202707')
})

test('下季收录够多就自动有前瞻;到了那一季自动并入当季', () => {
  const bd = bundle([...january, item(99, '2026-10-05T13:00:00Z')], { 1: { i: 'https://x/1.jpg', w: 321, g: ['奇幻'], s: '漫画改编动画' } })
  const up = buildUpcoming(bd, noEnhance, at('2026-12-22T00:00:00Z'))
  assert.equal(up.season, '202701')
  assert.equal(up.shows.length, 8, '10 月番不该混进来')
  const s = up.shows.find((x) => x.id === 1)
  assert.equal(s.firstAirDate, '2027-01-06', '24:30 归前一天')
  assert.deepEqual([s.wish, s.image, s.tags, s.sourceType], [321, 'https://x/1.jpg', ['奇幻'], '漫画改编动画'])

  assert.equal(buildUpcoming(bd, noEnhance, at('2027-01-02T00:00:00Z')), null, '1 月 1 日后下季是 4 月')
  assert.equal(buildUpcoming(bundle(january.slice(0, 3)), noEnhance, at('2026-12-22T00:00:00Z')), null, '只收录两三部时不单开一页')
  assert.equal(buildShows([], bd, noEnhance, at('2027-01-10T00:00:00Z')).filter((x) => x.id <= 8).length, 8)
})

test('只放一次的内容(剧场版、纪念曲影像)不进每周课表', () => {
  const cal = [1, 2].map((id) => ({ id, name: `jp${id}`, nameCn: `番${id}`, weekday: 6 }))
  const ids = (once) => buildShows(cal, bundle([]), { ...noEnhance, once }, at('2026-12-24T00:00:00Z')).map((s) => s.id)
  assert.deepEqual(ids({ 2: { by: 'ai' } }), [1])
  assert.deepEqual(ids(undefined), [1, 2])
})

test('导入了 yuc 新番表:排期以 bangumi-data 为准,标签和 PV 用 yuc 的', () => {
  const yuc = (id, patch) => ({ id, title: `yuc${id}`, titleJp: '', startDate: '2027-01-07', dayOfWeek: 4, time: null, broadcast: '1/7周四深夜', web: false, sourceType: null, tags: ['治愈'], pv: 'https://pv', official: null, cover: null, ...patch })
  const enhance = (season) => ({ ...noEnhance, upcoming: { season, shows: [yuc(1), yuc(500)] } })
  const up = buildUpcoming(bundle(january), enhance('202701'), at('2026-12-22T00:00:00Z'))
  assert.equal(up.shows.length, 9)
  const both = up.shows.find((s) => s.id === 1)
  assert.deepEqual([both.begin, both.firstAirDate, both.nameCn, both.tags, both.pvUrl], [january[0].begin, '2027-01-06', '番1', ['治愈'], 'https://pv'])
  const only = up.shows.find((s) => s.id === 500)
  assert.deepEqual([only.begin, only.airWeekdayJst, only.firstAirDate], [undefined, 4, '2027-01-07'])

  const stale = buildUpcoming(bundle(january), enhance('202610'), at('2026-12-22T00:00:00Z'))
  assert.equal(stale.shows.length, 8, '上一季的 yuc 表不能混进来')
})

test('只有 yuc 收了的新番:换季后并进当季;首播那一周才出现', async () => {
  const enh = { ...noEnhance, upcoming: { season: '202701', shows: [{ id: 500, title: '独有', titleJp: '', startDate: '2027-01-14', dayOfWeek: 4, time: null, broadcast: null, web: false, sourceType: null, tags: [], pv: null, official: null, cover: null }] } }
  const now = at('2027-01-05T03:00:00Z')
  const shows = buildShows([], bundle(january), enh, now)
  const only = shows.find((s) => s.id === 500)
  assert.deepEqual([only.airWeekdayJst, only.firstAirDate, only.upcoming], [4, '2027-01-14', undefined])
  assert.equal(buildShows([], bundle(january), enh, at('2027-04-02T00:00:00Z')).some((s) => s.id === 500), false, '再下一季不留')
  // bangumi-data 收录以后不重复
  assert.equal(buildShows([], bundle([...january, item(500, '2027-01-14T13:00:00Z')]), enh, now).filter((s) => s.id === 500).length, 1)
})
