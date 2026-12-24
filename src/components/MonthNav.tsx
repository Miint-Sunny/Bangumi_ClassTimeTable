import Icon from './Icon'
import { monthTitle, t } from '../lib/i18n'
import type { MonthCursor } from './MonthView'

interface Props {
  cursor: MonthCursor
  resetTo: MonthCursor // "返回本月 / 季度首月"的目标
  archive?: boolean
  onCursor: (c: MonthCursor) => void
}

/** 工具条上的翻月 */
export default function MonthNav({ cursor, resetTo, archive, onCursor }: Props) {
  const nav = (delta: number) => {
    const idx = cursor.y * 12 + (cursor.mo - 1) + delta
    onCursor({ y: Math.floor(idx / 12), mo: (idx % 12) + 1 })
  }
  return (
    <div className="nav-in">
      <button className="arrow" aria-label={t('上月')} title={t('上月')} onClick={() => nav(-1)}>
        <Icon name="left" />
      </button>
      <span className="m-title">{monthTitle(cursor.y, cursor.mo)}</span>
      <button className="arrow" aria-label={t('下月')} title={t('下月')} onClick={() => nav(1)}>
        <Icon name="right" />
      </button>
      <span className="reset-slot">
        {(cursor.y !== resetTo.y || cursor.mo !== resetTo.mo) && (
          <button className="iconbtn" onClick={() => onCursor(resetTo)}>
            {t(archive ? '返回季度首月' : '返回本月')}
          </button>
        )}
      </span>
    </div>
  )
}
