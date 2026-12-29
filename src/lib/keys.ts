/**
 * 键盘:同一次按键只由最上面的一层处理。
 * 弹窗、讨论会、统计页打开时,后面的课表不跟着翻页;一次 Esc 只关一层。
 */
import { useEffect, useRef } from 'react'

interface Layer {
  fn: (e: KeyboardEvent) => boolean | void
  modal: boolean
}
const layers: Layer[] = []

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable)

function onKeyDown(e: KeyboardEvent) {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return // 下拉菜单等控件已经处理过
  if (e.isComposing || e.keyCode === 229) return // 输入法正在选词,Esc 先取消候选词
  if (typing(e.target) && e.key !== 'Escape') return
  for (let i = layers.length - 1; i >= 0; i--) if (layers[i].fn(e) || layers[i].modal) return
}

/** 处理了就返回 true,不再往下传;modal = 不管处理没处理,都到此为止 */
export function useKeys(fn: Layer['fn'], modal = false) {
  const latest = useRef(fn)
  latest.current = fn
  useEffect(() => {
    const layer: Layer = { fn: (e) => latest.current(e), modal }
    if (!layers.length) window.addEventListener('keydown', onKeyDown)
    layers.push(layer)
    return () => {
      layers.splice(layers.indexOf(layer), 1)
      if (!layers.length) window.removeEventListener('keydown', onKeyDown)
    }
  }, [modal])
}

/** 弹窗、整页:Esc 关闭,其余按键不往后传 */
export const useEscape = (close: () => void, modal = true) => useKeys((e) => e.key === 'Escape' && (close(), true), modal)
