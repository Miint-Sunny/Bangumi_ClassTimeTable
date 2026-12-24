/** 留在主持人本机的投票结果 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from './helper.mjs'

const store = new Map()
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }
const { loadResults, resultBoard, saveResult } = await load('/src/lib/results.ts')

const votes = (wish, maybe = [], skip = []) => ({ wish, maybe, skip })
const room = (code, updatedAt, tally = { 1: votes(['甲', '乙']) }) => ({ code, season: '202701', order: [1, 2], tally, updatedAt })

test('每场各留一份,最近的在前;同一间房只留最后一次', () => {
  saveResult(room('AAAAAA', 1))
  saveResult(room('BBBBBB', 2))
  const list = saveResult(room('AAAAAA', 3, { 2: votes(['甲']) }))
  assert.deepEqual(list.map((r) => [r.code, r.at]), [['AAAAAA', 3], ['BBBBBB', 2]])
  assert.deepEqual(loadResults('202701'), list)
  assert.deepEqual(loadResults('202704'), [])
})

test('没有投票的房间不留记录;票全部撤回后,原来的记录也去掉', () => {
  assert.equal(saveResult(room('CCCCCC', 4, {})).length, 2)
  assert.deepEqual(saveResult(room('AAAAAA', 5, {})).map((r) => r.code), ['BBBBBB'])
  assert.equal(loadResults('202701').length, 1)
})

test('最多留 10 场;记录损坏时当作没有', () => {
  for (let i = 0; i < 12; i++) saveResult(room(`R${i}`, 10 + i))
  assert.deepEqual([loadResults('202701').length, loadResults('202701')[0].code], [10, 'R11'])
  store.set('btt:room:result:202701', '{坏')
  assert.deepEqual(loadResults('202701'), [])
})

test('名单里已移除的作品仍列在结果里', () => {
  const b = resultBoard(room('A', 1, { 1: votes(['甲', '乙']), 2: votes(['甲'], ['乙']) }), (id) => (id === 1 ? { id, nameCn: '番一', nameJp: '番一', sites: [] } : undefined))
  assert.deepEqual(b.rows.map((r) => [r.show.nameCn, r.tier]), [['番一', 'all'], ['#2', 'some']])
})

test('键名不在备份范围内', () => assert.ok([...store.keys()].every((k) => !k.startsWith('btt:discuss:'))))

test('投票栏:在场的位置固定,离开且没投的排到最后、不计入应投人数', async () => {
  const { arrangeVoters } = await load('/src/components/DiscussParts.tsx')
  const p = (nick, vote, online) => ({ nick, vote, online })
  const r = arrangeVoters([p('主持人', 'wish', true), p('离开没投', null, false), p('离开投过', 'skip', false), p('在场没投', null, true)])
  assert.deepEqual([r.rows.map((x) => x.nick), r.voted, r.expected], [['主持人', '离开投过', '在场没投', '离开没投'], 2, 3])
})
