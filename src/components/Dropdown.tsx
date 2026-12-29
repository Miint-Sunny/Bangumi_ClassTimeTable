/**
 * 自绘下拉:替代原生 <select>(原生的弹层样式跟随系统,和站点视觉脱节)。
 * 触发器沿用调用方传入的 className(如 season-sel),弹层为站内风格的浮层;
 * 支持分组、键盘(↑↓ Home End Enter Esc)、点击外部关闭、打开时选中项滚入视野。
 */

import Icon from './Icon'
import { useClickOutside } from '../lib/useClickOutside'
import { useId, useLayoutEffect, useRef, useState } from 'react'

export interface DdOption {
  value: string
  label: string
  title?: string
  disabled?: boolean
}
export interface DdGroup {
  label?: string
  options: DdOption[]
}
interface Props {
  value: string
  onChange: (v: string) => void
  groups: DdGroup[]
  className?: string
  title?: string
  align?: 'left' | 'right' // 弹层贴左还是贴右(靠视口右缘的触发器用 right)
  inline?: boolean // 分组横排:组名在左、选项在同一行(季度选择:一年一行、四季横排)
}

export default function Dropdown({ value, onChange, groups, className = '', title, align = 'left', inline = false }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [focus, setFocus] = useState(-1) // 键盘高亮的扁平索引
  const root = useRef<HTMLSpanElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const flat = groups.flatMap((g) => g.options)
  const current = flat.find((o) => o.value === value)
  const firstEnabled = flat.findIndex((o) => !o.disabled)
  const menuId = `${id}-listbox`
  const optId = (i: number) => `${id}-opt-${i}`
  const activeId = open && focus >= 0 && flat[focus] ? optId(focus) : undefined

  useClickOutside(open, (el) => !!root.current?.contains(el), () => setOpen(false))

  useLayoutEffect(() => {
    if (!open) return
    const selected = flat.findIndex((o) => o.value === value)
    const next = selected >= 0 && !flat[selected].disabled ? selected : firstEnabled
    setFocus(next)
    menu.current?.querySelectorAll<HTMLElement>('.dd-opt')[next]?.scrollIntoView({ block: 'center' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const pick = (o: DdOption) => {
    if (o.disabled) return
    setOpen(false)
    if (o.value !== value) onChange(o.value)
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        setOpen(true)
      }
      return
    }
    const move = (i: number) => {
      setFocus(i)
      menu.current?.querySelectorAll<HTMLElement>('.dd-opt')[i]?.scrollIntoView({ block: 'nearest' })
    }
    const step = (d: number) => {
      if (flat.length === 0) return
      let i = focus >= 0 && focus < flat.length ? focus : d > 0 ? -1 : flat.length
      for (let n = 0; n < flat.length; n++) {
        i = (i + d + flat.length) % flat.length
        if (!flat[i].disabled) {
          move(i)
          return
        }
      }
    }
    const edge = (fromEnd: boolean) => {
      if (fromEnd) {
        for (let i = flat.length - 1; i >= 0; i--)
          if (!flat[i].disabled) {
            move(i)
            return
          }
      } else {
        for (let i = 0; i < flat.length; i++)
          if (!flat[i].disabled) {
            move(i)
            return
          }
      }
    }
    switch (e.key) {
      case 'Escape':
        e.preventDefault()
        setOpen(false)
        break
      case 'ArrowDown':
        e.preventDefault()
        step(1)
        break
      case 'ArrowUp':
        e.preventDefault()
        step(-1)
        break
      case 'Home':
        e.preventDefault()
        edge(false)
        break
      case 'End':
        e.preventDefault()
        edge(true)
        break
      case 'Enter':
      case ' ':
        e.preventDefault()
        if (flat[focus]) pick(flat[focus])
        break
      case 'Tab':
        setOpen(false)
        break
    }
  }

  let idx = -1
  return (
    <span ref={root} className={`dd ${className}${open ? ' open' : ''}`} title={title} onKeyDown={onKey}>
      <button
        type="button"
        className="dd-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-activedescendant={activeId}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="dd-label">{(inline && current?.title) || current?.label || value}</span>
        <span className="dd-caret" aria-hidden>
          <Icon name="down" size={14} />
        </span>
      </button>
      {open && (
        <div ref={menu} id={menuId} className={`dd-menu ${align}${inline ? ' inline' : ''}`} role="listbox" aria-label={title}>
          {groups.map((g, gi) => (
            <div
              key={gi}
              className={'dd-group' + (inline && g.label ? ' inline' : '')}
              role={g.label ? 'group' : undefined}
              aria-labelledby={g.label ? `${id}-group-${gi}` : undefined}
            >
              {g.label && (
                <div className="dd-gl" id={`${id}-group-${gi}`}>
                  {g.label}
                </div>
              )}
              {g.options.map((o) => {
                idx += 1
                const i = idx
                return (
                  <div
                    key={o.value}
                    id={optId(i)}
                    role="option"
                    aria-selected={o.value === value}
                    aria-disabled={o.disabled ? true : undefined}
                    className={'dd-opt' + (o.value === value ? ' on' : '') + (i === focus ? ' focus' : '') + (o.disabled ? ' disabled' : '')}
                    title={o.title}
                    onMouseEnter={() => !o.disabled && setFocus(i)}
                    onClick={() => pick(o)}
                  >
                    {o.label}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      )}
    </span>
  )
}
