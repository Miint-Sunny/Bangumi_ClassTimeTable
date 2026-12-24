/** 讨论会翻到一部番时,详情和制作信息要的是同一份条目:只请求一次 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from './helper.mjs'

const store = new Map()
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }
const { coverSrc, fetchSubject } = await load('/src/lib/api.ts')
const { fetchStaff } = await load('/src/lib/staff.ts')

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
