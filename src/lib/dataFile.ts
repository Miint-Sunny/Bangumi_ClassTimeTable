/**
 * 随站点发布的数据文件(live.json、enhance.json)。读取失败先重试一次,仍失败就用上次成功的那份;
 * 都没有才抛错,由上层告诉用户 —— 校正数据缺了,课表照样能画出来,只是时间不对,不说就没人知道。
 */
const STORE = 'btt-data' // Cache Storage;不占 localStorage 的空间

export async function fetchDataFile(name: string): Promise<any> {
  const url = `${import.meta.env.BASE_URL}data/${name}`
  let failed: unknown
  for (const wait of [0, 800]) {
    if (wait) await new Promise((r) => setTimeout(r, wait))
    try {
      const resp = await fetch(url)
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const copy = resp.clone()
      const data = await resp.json()
      void keep(url, copy)
      return data
    } catch (e) {
      failed = e
    }
  }
  const last = await saved(url)
  if (last) return last
  throw failed
}

async function keep(url: string, resp: Response) {
  try {
    await (await caches.open(STORE)).put(url, resp)
  } catch {}
}
async function saved(url: string): Promise<any> {
  try {
    return await (await (await caches.open(STORE)).match(url))?.json()
  } catch {
    return undefined
  }
}
export async function clearDataFiles() {
  try {
    await caches.delete(STORE)
  } catch {}
}
