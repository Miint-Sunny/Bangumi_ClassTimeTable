import { useEffect, useRef, type RefObject } from 'react'
import { useEscape } from './keys'

const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/**
 * 弹窗的键盘焦点:打开后焦点进入弹窗, Tab 留在弹窗里, Esc 关闭,关闭后回到打开它的按钮。
 * 弹窗后面的内容临时加上 inert,读屏和 Tab 都不会走到后面。
 */
export function useDialogFocus(onClose: () => void, initialFocus?: { current: HTMLElement | null }): RefObject<HTMLDivElement> {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEscape(() => close.current())

  useEffect(() => {
    const root = ref.current
    if (!root) return
    const active = document.activeElement
    const trigger = active instanceof HTMLElement && active !== document.body && !root.contains(active) ? active : null

    const items = () =>
      Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.hasAttribute('disabled') && el.tabIndex >= 0 && el.getClientRects().length > 0,
      )

    // 弹窗以外同级的整棵子树设为 inert;只记下自己加上的,关闭时摘掉
    const inerted: Element[] = []
    let node: Element | null = root
    while (node && node !== document.body) {
      const parent: HTMLElement | null = node.parentElement
      if (!parent) break
      for (const sib of Array.from(parent.children) as Element[]) {
        if (sib === node || sib.hasAttribute('inert')) continue
        if (['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE'].includes(sib.tagName)) continue
        sib.setAttribute('inert', '')
        inerted.push(sib)
      }
      node = parent
    }

    const focusable = initialFocus?.current ?? items()[0]
    focusable?.focus()

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.isComposing || e.keyCode === 229) return
      const list = items()
      if (!list.length) {
        e.preventDefault()
        return
      }
      const first = list[0]
      const last = list[list.length - 1]
      const now = document.activeElement
      if (!root.contains(now)) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      } else if (!e.shiftKey && now === last) {
        e.preventDefault()
        first.focus()
      } else if (e.shiftKey && now === first) {
        e.preventDefault()
        last.focus()
      }
    }
    document.addEventListener('keydown', onKey, true)

    return () => {
      document.removeEventListener('keydown', onKey, true)
      for (const el of inerted) el.removeAttribute('inert')
      if (trigger?.isConnected && !trigger.closest('[inert]')) trigger.focus({ preventScroll: true }) // 课表不能因为归还焦点而跳动
    }
  }, [])

  return ref
}
