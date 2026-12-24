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
