import { t } from '../lib/i18n'

export type NavKey = 'timetable' | 'preview' | 'discuss' | 'stats' | 'settings'

/** 线条图标,只在手机底栏显示;桌面是纯文字标签 */
const ICON: Record<NavKey, string> = {
  timetable: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h3M13 14h3',
  preview: 'M11 4l2 5.5L18.5 11.5 13 13.5 11 19 9 13.5 3.5 11.5 9 9.5zM18.5 4v4M16.5 6h4',
  discuss: 'M4 5h12v9H9l-4 3v-3H4zM18 9h2v8h-1v3l-3-3h-4',
  stats: 'M5 20V11M12 20V5M19 20v-6M3 20h18',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
}
const LABEL: Record<NavKey, string> = { timetable: '课表', preview: '前瞻', discuss: '讨论会', stats: '统计', settings: '设置' }

/** 站内几个页面的入口:桌面在页头,手机固定在屏幕底部(拇指够得着,也把页头让出来) */
export default function PageNav({ items, current, onGo }: { items: NavKey[]; current: NavKey; onGo: (k: NavKey) => void }) {
  return (
    <nav className="page-nav" aria-label={t('页面')}>
      {items.map((k) => (
        <button key={k} className={`pn-${k}${k === current ? ' on' : ''}`} aria-current={k === current ? 'page' : undefined} onClick={() => onGo(k)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={ICON[k]} />
          </svg>
          {t(LABEL[k])}
        </button>
      ))}
    </nav>
  )
}
