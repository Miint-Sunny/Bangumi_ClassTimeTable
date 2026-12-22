import { t } from '../lib/i18n'

export type NavKey = 'timetable' | 'preview' | 'discuss' | 'stats'

const LABEL: Record<NavKey, string> = { timetable: '课表', preview: '前瞻', discuss: '讨论会', stats: '统计' }

/** 站内几个页面的入口,在页头里 */
export default function PageNav({ items, current, onGo }: { items: NavKey[]; current: NavKey; onGo: (k: NavKey) => void }) {
  return (
    <nav className="page-nav" aria-label={t('页面')}>
      {items.map((k) => (
        <button key={k} className={k === current ? 'on' : ''} aria-current={k === current ? 'page' : undefined} onClick={() => onGo(k)}>
          {t(LABEL[k])}
        </button>
      ))}
    </nav>
  )
}
