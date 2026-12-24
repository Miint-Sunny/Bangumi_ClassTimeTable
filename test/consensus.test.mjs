/** 投票结果的分组和图片排版;讨论会用到的文字四种语言齐全 */
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from './helper.mjs'

const { boardText, buildBoard, layoutVotes, TIER_LABEL } = await load('/src/lib/consensus.ts')
const { VOTE_LABEL } = await load('/src/lib/room.ts')
const { setLang, t: tr } = await load('/src/lib/i18n.ts')

const show = (id) => ({ id, nameCn: `番${id}`, nameJp: `番${id}`, sites: [] })
const votes = (wish, maybe = [], skip = [], ref) => ({ wish, maybe, skip, ref })

test('全员想看:至少两人,且没有人观望或跳过', () => {
  const v = { 1: votes(['a', 'b']), 2: votes(['a', 'b'], ['c']), 3: votes(['a', 'b'], [], ['c']), 4: votes(['a']), 5: votes([], ['a'], ['b']), 6: votes([], [], ['a']) }
  const b = buildBoard(Object.keys(v).map((id) => show(+id)), (id) => v[id])
  assert.deepEqual(Object.fromEntries(b.rows.map((r) => [r.show.id, r.tier])), { 1: 'all', 2: 'some', 3: 'some', 4: 'some', 5: 'maybe', 6: 'skip' })
})

test('好友在 bgm 上的想看只作参考:不算票、不算人数,也不单独成行', () => {
  const v = { 1: votes([], [], ['a'], ['b', 'c']), 2: votes([], [], [], ['b']) }
  const b = buildBoard([show(1), show(2)], (id) => v[id])
  assert.deepEqual([b.rows.map((r) => [r.show.id, r.tier]), b.people, b.unvoted], [[[1, 'skip']], ['a'], 1])
  assert.match(boardText(b, 'T', 2), /跳过:a \| Bangumi 想看:b · c/)
})

test('导出图片:人再多,每一档、每个名字都在,且不超出宽度', () => {
  const measure = (s) => s.length * 10
  const names = (p, n) => Array.from({ length: n }, (_, i) => `${p}${i}号同学`)
  const v = votes(names('甲', 14), names('乙', 3), ['丙'])
  const lines = layoutVotes(v, measure, 300)
  const text = lines.flat().map((p) => p.text)
  for (const n of [...v.wish, ...v.maybe, ...v.skip]) assert.equal(text.filter((s) => s.split(/ · | /).includes(n)).length, 1, n)
  assert.ok(lines.flat().every((p) => p.x + measure(p.text) <= 300))
  assert.deepEqual([...new Set(lines.flat().map((p) => p.kind))], ['wish', 'maybe', 'skip'])
  assert.equal(layoutVotes(votes(['甲'], ['乙']), measure, 300).length, 1, '放得下就排成一行')
})

test('讨论会的文字四种语言齐全', () => {
  const used = new Set([...Object.values(TIER_LABEL), ...Object.values(VOTE_LABEL)])
  for (const f of ['components/DiscussPage.tsx', 'components/DiscussParts.tsx', 'components/JoinPage.tsx', 'lib/consensus.ts', 'lib/discuss.ts']) {
    const code = readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*/gm, '')
    for (const [, s] of code.matchAll(/'([^'\n]*[\u4e00-\u9fff][^'\n]*)'/g)) used.add(s)
  }
  for (const w of ['深夜', '网络放送']) used.delete(w) // 前者同时是数据里的原文,繁中、日文写法相同
  assert.ok(used.size > 40)
  try {
    setLang('en')
    assert.deepEqual([...used].filter((s) => /[\u4e00-\u9fff]/.test(tr(s))), [])
  } finally {
    setLang('zh-Hans')
  }
})
