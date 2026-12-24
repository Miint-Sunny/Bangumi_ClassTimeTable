import { flushSync } from 'react-dom'

let active = false

/**
 * 换内容一律用 View Transitions API 交叉淡化:旧画面淡出与新画面淡入同时进行,中间没有空白帧。
 * parts 写会变的区域(table 课表 / panel 侧栏),只有它们进快照;页头、工具条和没变的区域保持原样,也点得动。
 *
 * - 不支持的浏览器 / 系统减弱动态偏好 → 直接执行(瞬时切换)
 * - 连续快速翻页(上一次还没播完)→ 跳过动画直接更新,保持跟手
 */
export function withViewTransition(update: () => void, parts = 'table panel') {
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> }
  }
  if (!doc.startViewTransition || active || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update()
    return
  }
  active = true
  const root = document.documentElement
  root.dataset.swap = parts
  const t = doc.startViewTransition(() => flushSync(update))
  // 页面不可见或连续触发时过渡会被中止(InvalidStateError),DOM 已更新,不是错误
  t.ready.catch(() => {})
  t.finished
    .catch(() => {})
    .finally(() => {
      active = false
      delete root.dataset.swap
    })
}
