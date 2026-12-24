import { useEffect } from 'react'

/** 弹层打开时,在它外面按下鼠标就关闭。isInside 和 close 取打开那一刻的 */
export function useClickOutside(open: boolean, isInside: (target: HTMLElement) => boolean, close: () => void) {
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!isInside(e.target as HTMLElement)) close()
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
}
