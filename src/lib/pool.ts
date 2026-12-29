/** 最多同时执行 limit 项并按原顺序返回;任一项出错或 signal 取消后不再开始后续项 */
export async function pool<T, R>(items: readonly T[], limit: number, run: (item: T, index: number) => Promise<R>, signal?: AbortSignal): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  let failed = false
  let firstErr: unknown
  const worker = async () => {
    while (!failed && !signal?.aborted) {
      const i = next++
      if (i >= items.length) return
      try {
        out[i] = await run(items[i], i)
      } catch (e) {
        if (!failed) {
          failed = true
          firstErr = e
        }
        return
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker))
  if (failed) throw firstErr
  return out
}
