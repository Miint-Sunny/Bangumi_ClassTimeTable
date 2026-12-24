/** 本机存储的写入。空间不足时先清掉能重新拉取的缓存再试,仍失败就如实告诉调用方。 */
export const CACHE_PREFIX = 'btt:cache:'

export function clearCaches() {
  for (const k of Object.keys(localStorage)) if (k.startsWith(CACHE_PREFIX)) localStorage.removeItem(k)
}

/** 返回是否真的写进去了 */
export function saveItem(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value)
    return true
  } catch {
    try {
      clearCaches()
      localStorage.setItem(key, value)
      return true
    } catch {
      return false
    }
  }
}

/** 按 JSON 读取;没有、读不到或格式不对时返回 fallback */
export const readJson = <T>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

/** 按 JSON 写入,null 表示删除;写不进去时忽略 */
export const writeJson = (key: string, v: unknown) => {
  try {
    if (v === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(v))
  } catch {}
}
