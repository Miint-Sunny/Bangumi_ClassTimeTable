import { useState } from 'react'
import type { FriendsMap, Show, Tracking } from '../types'
import { airedEps, behindCount, continuity } from '../lib/progress'
import { epCountable, totalEps, type Occurrence } from '../lib/schedule'
import { displayName, subName, t } from '../lib/i18n'
import { MIN_VOTES } from '../lib/score'

interface Props {
  show: Show
  tracking: Tracking
  now: number
  seasonStart: number // 所选季度起点,用于"续"标
  archive?: boolean // 归档季:集数显示"全 N 集"
  friendsMap: FriendsMap
  wide?: boolean // 日视图加宽卡片:大封面 + 日文名
  when?: string // 放送时刻 "22:30",标题上方
  occ?: Occurrence | null // 这一格对应的那次放出
  occText?: string // 日视图的放出说明,如"第 2 集 · 11 小时后"
  aired?: boolean // 这次放出已经播了
  note?: string // 停更区的说明,如"已完结"
  onOpen: (id: number) => void
}

type Mark = 'first' | 'final' | null

/** 封面:没有图、或图没加载出来时直接写片名,比统一的占位字有用;首播 / 最终话在底边加一条角标 */
export function Cover({ show, mark }: { show: Show; mark?: Mark }) {
  const [failed, setFailed] = useState<string>() // 加载失败的那个地址:断网、bgm 图床挂了
  const ok = show.image && show.image !== failed
  return (
    <span className="cover">
      {ok ? <img src={show.image} loading="lazy" alt="" onError={() => setFailed(show.image)} /> : <span className="ph">{displayName(show)}</span>}
      {mark ? <span className={`ribbon ${mark}`}>{t(mark === 'final' ? '最终话' : '首播')}</span> : null}
    </span>
  )
}

/** "12话" / "1-3话";集号不可信的长寿番为空 */
export const epShort = (show: Show, o: Occurrence): string => {
  if (!epCountable(show, o.t)) return ''
  return o.epEnd > o.ep ? t('{a}-{b}话', { a: o.ep, b: o.epEnd }) : t('{n}话', { n: o.ep })
}

/** 首播 / 最终话:一季里最值得一眼看到的两集 */
export function epMark(show: Show, o: Occurrence): Mark {
  const total = totalEps(show)
  if (total && total > 1 && o.epEnd >= total) return 'final'
  return o.ep === 1 ? 'first' : null
}

export default function ShowCard({
  show,
  tracking,
  now,
  seasonStart,
  archive,
  friendsMap,
  wide,
  when,
  occ,
  occText,
  aired: airedMark,
  note,
  onOpen,
}: Props) {
  const status = tracking.status[show.id] ?? 'none'
  const watched = tracking.watched[show.id] ?? 0
  const aired = airedEps(show, now)
  const behind = behindCount(show, tracking, now)
  const friendCount = friendsMap.get(show.id)?.size ?? 0
  const cont = continuity(show, seasonStart) // 跨季分级:新番 / 上季续播 / 长期放送
  const total = totalEps(show)
  const mark = occ && !show.upcoming ? epMark(show, occ) : null
  const wish = show.upcoming ? show.wish : undefined

  // 标题上方那行的右半:下季是首播日,归档是总集数,当季是这次放出的集数
  const second = show.upcoming
    ? show.firstAirDate
      ? `${+show.firstAirDate.slice(5, 7)}/${+show.firstAirDate.slice(8, 10)}${show.web ? ` ${t('网络放送')}` : ''}`
      : show.web
        ? t('网络放送')
        : ''
    : archive
      ? total
        ? t('全{n}集', { n: total })
        : ''
      : occ
        ? epShort(show, occ)
        : ''

  const cls = [
    'show-card',
    `st-${status}`,
    cont !== 'new' ? `cont-${cont}` : '',
    wide ? 'wide' : '',
    airedMark ? 'aired' : '',
    airedMark && behind > 0 ? 'owed' : '', // 播了但还没看:不压暗
    note ? 'offweek' : '',
  ].join(' ')

  return (
    <button className={cls} onClick={() => onOpen(show.id)} title={show.nameJp} aria-label={[displayName(show), when, second, occText, note].filter(Boolean).join(' ')}>
      <Cover show={show} mark={mark} />
      <span className="body">
        {!wide && (when || second) ? (
          <span className="whenline">
            {when ? <span className="when">{when}</span> : null}
            {second ? <span>{second}</span> : null}
          </span>
        ) : null}
        <span className="title">{displayName(show)}</span>
        {wide && subName(show) ? <span className="jp">{subName(show)}</span> : null}
        <span className="meta">
          {occText ? <span className="occ">{occText}</span> : null}
          {note ? <span>{note}</span> : null}
          {wish !== undefined ? (
            <span className="score" title={t('bgm 想看人数')}>
              ♡{wish >= 1000 ? `${(wish / 1000).toFixed(1)}k` : wish}
            </span>
          ) : null}
          {show.upcoming && show.sourceType ? <span>{show.sourceType.replace(/(改编)?动画$/, '')}</span> : null}
          {show.score ? (
            show.ratingTotal !== undefined && show.ratingTotal < MIN_VOTES ? (
              <span className="score few" title={t('仅 {n} 人评分,分数仅供参考', { n: show.ratingTotal })}>
                ★{show.score.toFixed(1)}?
              </span>
            ) : (
              <span className="score">★{show.score.toFixed(1)}</span>
            )
          ) : null}
          {status === 'watching' && aired !== undefined ? (
            <span className="ep-badge" title={t('看到 / 已播')}>
              {watched}/{aired}
            </span>
          ) : null}
          {behind > 0 ? <span className="behind">{t('落后{n}', { n: behind })}</span> : null}
          {friendCount > 0 ? <span className="friends">{t('友{n}', { n: friendCount })}</span> : null}
          {cont === 'carry' ? (
            <span className="cont" title={t('上季开始播出,本季继续')}>
              {t('续')}
            </span>
          ) : cont === 'long' ? (
            <span className="cont long" title={t('长期放送(本季开始前已播超过 20 集)')}>
              {t('长期')}
            </span>
          ) : null}
          {show.airFix?.advanceEps ? (
            <span className="cont" title={show.airFix.note ?? t('先行{n}', { n: show.airFix.advanceEps })}>
              {t('先行{n}', { n: show.airFix.advanceEps })}
            </span>
          ) : null}
        </span>
      </span>
    </button>
  )
}

/** 只有封面的小卡:白天档、时刻未定这类一行十几部的地方用,悬停看片名和时刻 */
export function MiniCard({ show, tracking, hint, mark, dim, onOpen }: { show: Show; tracking: Tracking; hint: string; mark?: Mark; dim?: boolean; onOpen: (id: number) => void }) {
  const label = hint ? `${displayName(show)} · ${hint}` : displayName(show)
  return (
    <button className={`mini-card st-${tracking.status[show.id] ?? 'none'}${dim ? ' aired' : ''}`} onClick={() => onOpen(show.id)} title={label} aria-label={label}>
      <Cover show={show} mark={mark} />
    </button>
  )
}
