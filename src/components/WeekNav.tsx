import { useEffect, useState, type ReactNode } from 'react'
import Icon from './Icon'
import type { Settings } from '../types'
import { t } from '../lib/i18n'
import { weekDays } from '../lib/week'

const REL_WEEK: Record<number, string> = { [-1]: '上周', 0: '本周', 1: '下周' }

interface Props {
  settings: Settings
  now: number
  weekOffset: number
  onWeekOffset: (o: number) => void
  calendar: (close: () => void) => ReactNode // 点日期范围弹出的月历
}

/** 工具条上的翻周:前后箭头、日期范围、返回本周 */
export default function WeekNav({ settings, now, weekOffset, onWeekOffset, calendar }: Props) {
  const { heads } = weekDays(now, settings, weekOffset)
  const relWeek = REL_WEEK[weekOffset] // 超出上周到下周时为 undefined
  const [calOpen, setCalOpen] = useState(false)
  useEffect(() => {
    if (!calOpen) return
    const down = (e: MouseEvent) => !(e.target as HTMLElement).closest('.cal-wrap') && setCalOpen(false)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setCalOpen(false)
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => (document.removeEventListener('mousedown', down), document.removeEventListener('keydown', key))
  }, [calOpen])

  return (
    <div className="nav-in">
      <button className="arrow" aria-label={t('上周')} onClick={() => onWeekOffset(weekOffset - 1)}>
        <Icon name="left" />
      </button>
      <span className="cal-wrap">
        <button className="m-title" aria-expanded={calOpen} title={t('选择日期')} onClick={() => setCalOpen((v) => !v)}>
          {relWeek ? `${t(relWeek)} ` : ''}
          {t('{a}～{b}', { a: heads[0].label, b: heads[6].label })}
          <Icon name="down" size={14} />
        </button>
        {calOpen && <div className="cal-pop">{calendar(() => setCalOpen(false))}</div>}
      </span>
      <button className="arrow" aria-label={t('下周')} onClick={() => onWeekOffset(weekOffset + 1)}>
        <Icon name="right" />
      </button>
      <span className="reset-slot">
        {weekOffset !== 0 && (
          <button className="iconbtn" onClick={() => onWeekOffset(0)}>
            {t('返回本周')}
          </button>
        )}
      </span>
    </div>
  )
}
