// 构建后精简 dist/data/enhance.json。public/ 里的原件是数据存档,不改。
// 前端只读 entries 的 tags / pv / sourceType / air,以及 regions、once 和 upcoming(src/lib/merge.ts)。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'data')
const file = (name) => path.join(dir, name)
const read = (name) => JSON.parse(readFileSync(file(name), 'utf8'))

if (existsSync(file('enhance.json'))) {
  const before = readFileSync(file('enhance.json')).length
  const enh = read('enhance.json')

  // 快照不完整时不按编号删
  const live = existsSync(file('live.json')) ? read('live.json') : {}
  const byId = live.items?.length && live.calendar?.length
  const onBoard = new Set([...(live.items ?? []).map((x) => x.bgmId), ...(live.calendar ?? []).map((x) => x.id)].map(String))

  // 下季表:早于当季(JST)的不会再用到;恰好是当季的,前端目前不读,
  // 只留快照里没有的番(只由人工表收录的新番,换季后靠它并入当季)
  const jst = new Date(Date.now() + 9 * 3600_000)
  const season = `${jst.getUTCFullYear()}${String(Math.floor(jst.getUTCMonth() / 3) * 3 + 1).padStart(2, '0')}`
  if (enh.upcoming && enh.upcoming.season < season) delete enh.upcoming
  else if (byId && enh.upcoming?.season === season) {
    enh.upcoming.shows = enh.upcoming.shows.filter((x) => !onBoard.has(String(x.id)))
  }

  // 课表上的番只来自放送表快照和下季表,别的编号前端取不到
  const used = new Set([...onBoard, ...(enh.upcoming?.shows ?? []).map((x) => String(x.id))])
  for (const [id, entry] of Object.entries(enh.entries ?? {})) {
    delete entry.yuc
    if ((byId && !used.has(id)) || !Object.keys(entry).length) delete enh.entries[id]
  }

  writeFileSync(file('enhance.json'), JSON.stringify(enh))
  console.log(`enhance.json 已精简:${before} → ${readFileSync(file('enhance.json')).length} 字节`)
}
