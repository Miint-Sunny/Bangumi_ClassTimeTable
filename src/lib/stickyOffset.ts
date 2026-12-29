/**
 * 测量滚动容器内吸顶表头和左侧固定列的高度/宽度，并同步到 CSS 变量
 * `--sticky-head-h` / `--sticky-head-l`，供 `scroll-padding-*` 与程序滚动共用。
 */

const visibleHeight = (el: Element | null): number => {
  if (!el) return 0
  if (typeof getComputedStyle === 'function' && getComputedStyle(el).display === 'none') return 0
  return el.getBoundingClientRect().height
}

const visibleWidth = (el: Element | null): number => {
  if (!el) return 0
  if (typeof getComputedStyle === 'function' && getComputedStyle(el).display === 'none') return 0
  return el.getBoundingClientRect().width
}

function stickyElements(box: HTMLElement): { top: Element[]; left: Element | null } {
  const wgHead = box.querySelector('.wg-dayhead')
  if (wgHead) return { top: [wgHead], left: box.querySelector('.wg-time') ?? box.querySelector('.wg-corner') }
  const dtDays = box.querySelector('.dt-days')
  const dtHead = box.querySelector('.dt-head')
  if (dtDays || dtHead) return { top: [dtDays, dtHead].filter((el): el is Element => el !== null), left: null }
  const mgHead = box.querySelector('.mg-head')
  if (mgHead) return { top: [mgHead], left: null }
  const th = box.querySelector('.th')
  if (th) return { top: [th], left: null }
  return { top: [], left: null }
}

/** 测量滚动容器当前的吸顶表头高度与左侧固定列宽度（向上取整，避免亚像素遮挡焦点边框） */
export function measureStickyOffset(box: HTMLElement): { top: number; left: number } {
  const { top: topEls, left: leftEl } = stickyElements(box)
  const top = Math.ceil(topEls.reduce((sum, el) => sum + visibleHeight(el), 0))
  const left = Math.ceil(visibleWidth(leftEl))
  return { top, left }
}

/** 同步 `--sticky-head-h` / `--sticky-head-l` 到滚动容器，并监听容器与表头尺寸变化 */
export function observeStickyOffset(box: HTMLElement): { sync: () => { top: number; left: number }; disconnect: () => void } {
  let observed = new Set<Element>()
  const apply = () => {
    const res = measureStickyOffset(box)
    if (res.top > 0) box.style.setProperty('--sticky-head-h', `${res.top}px`)
    else box.style.removeProperty('--sticky-head-h')
    if (res.left > 0) box.style.setProperty('--sticky-head-l', `${res.left}px`)
    else box.style.removeProperty('--sticky-head-l')
    return res
  }

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => apply()) : null

  const sync = () => {
    if (ro) {
      const { top, left } = stickyElements(box)
      const next = new Set<Element>([box, ...top, ...(left ? [left] : [])])
      for (const el of observed) if (!next.has(el)) ro.unobserve(el)
      for (const el of next) if (!observed.has(el)) ro.observe(el)
      observed = next
    }
    return apply()
  }

  sync()
  return {
    sync,
    disconnect: () => {
      ro?.disconnect()
      observed.clear()
    },
  }
}
