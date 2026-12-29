import { Fragment, useState, type CSSProperties } from 'react'
import type { FriendsMap, Show, Tracking } from '../types'
import { airedEps, behindCount, continuity } from '../lib/progress'
import { epCountable, totalEps, type Occurrence } from '../lib/schedule'
import { fmtCount, displayName, t } from '../lib/i18n'
import { coverSrc } from '../lib/api'
import { MIN_VOTES } from '../lib/score'

interface Props {
  show: Show
  tracking: Tracking
  now: number
  seasonStart: number // 所选季度起点,用于'续播'标
  archive?: boolean // 归档季:集数显示"全 N 集"
  friendsMap: FriendsMap
  occ?: Occurrence | null // 这一格对应的那次放出
  aired?: boolean // 这次放出已经播了
  note?: string // 停更区的说明,如"已完结"
  selected?: boolean // 侧栏正在显示这部
  premiere?: string // 下季卡片:首播日,如 "1/9"
  coverWidth?: number // 封面的显示宽度,用于选择图片尺寸
  onOpen: (id: number) => void
}

type Mark = 'first' | 'final' | null

const words = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : null
const OPEN = /^[「『（【《〈“‘([{]$/

/** 把片名拆成不宜断开的小段:词、连同它后面的标点、“第二季”这样的季数 */
export function phrases(text: string): string[] {
  const out: string[] = []
  let glue = '' // 前括号之类,并到后一段
  let wave = 0
  for (const part of text.match(/第[\d一二三四五六七八九十]+(?:季|期|部分|部|话|話|篇|章)?|\s+|[^\s第]+|第/g) ?? []) {
    if (/^\s+$/.test(part)) {
      out.push(' ')
      continue
    }
    const segs = /^第./.test(part) || !words ? [part] : [...words.segment(part)].map((s) => s.segment)
    for (const s of segs) {
      const open = OPEN.test(s) || (/^[～〜~]$/.test(s) && ++wave % 2 === 1 && text.split(/[～〜~]/).length > 2)
      if (open) glue += s + '\u2060' // 不在前括号后面断开
      else if (/^[\p{P}\p{S}ー]+$/u.test(s) && !glue && out.length && out.at(-1) !== ' ') out[out.length - 1] += s
      else {
        out.push(glue + s)
        glue = ''
      }
    }
  }
  if (glue) out.push(glue)
  return out
}

/** 片名:先在空格处换行;一段放不下时,再在词与词之间换 */
export function Name({ text }: { text: string }) {
  return (
    <>
      {text.split(/\s+/).map((part, i) => {
        const cut = phrases(part).map((p, j) => <Fragment key={j}>{j > 0 && <wbr aria-hidden />}{p}</Fragment>)
        return (
          <Fragment key={i}>
            {i > 0 && ' '}
            {[...part].length <= 8 && /[\u3040-\u30ff\u4e00-\u9fff]/.test(part) ? <span className="w">{cut}</span> : cut}
          </Fragment>
        )
      })}
    </>
  )
}

/** 封面:没有图、或图没加载出来时直接写片名,比统一的占位字有用;首播、完结在底边加一条角标 */
export function Cover({ show, mark, width = 48, decorative }: { show: Show; mark?: Mark; width?: number; decorative?: boolean }) {
  const [failed, setFailed] = useState<string>() // 加载失败的那个地址:断网、bgm 图床挂了
  const ok = show.image && show.image !== failed
  return (
    <span className="cover" aria-hidden={decorative || undefined}>
      {ok ? <img loading="lazy" alt="" {...coverSrc(show.image!, `${width}px`)} onError={() => setFailed(show.image)} /> : <span className="ph">{displayName(show)}</span>}
      {mark ? <span className={`ribbon ${mark}`}>{t(mark === 'final' ? '完结' : '首播')}</span> : null}
    </span>
  )
}

/** "12话" / "1-3话";集号不可信的长寿番为空 */
export const epShort = (show: Show, o: Occurrence): string => {
  if (!epCountable(show, o.t)) return ''
  return o.epEnd > o.ep ? t('{a}～{b} 话', { a: o.ep, b: o.epEnd }) : t('{n} 话', { n: o.ep })
}

/** 首播 / 最终话:一季里最值得一眼看到的两集 */
export function epMark(show: Show, o: Occurrence): Mark {
  const total = totalEps(show)
  if (total && total > 1 && o.epEnd >= total) return 'final'
  return o.ep === 1 ? 'first' : null
}

/** 底块的颜色:在看分三种(有未观看 / 等更新 / 本周已看),想看、看过、抛弃各一种,没收藏的没有底块 */
export type Mood = 'todo' | 'next' | 'seen' | 'wish' | 'done' | 'dropped' | ''
export function moodOf(show: Show, tracking: Tracking, now: number, aired?: boolean): Mood {
  const st = tracking.status[show.id]
  if (st === 'watching') return behindCount(show, tracking, now) > 0 ? 'todo' : aired ? 'seen' : 'next'
  return st ?? ''
}

/** 已播出的看了多少,给底色分段用(看过的比例);集数算不准的长寿番返回 null,底色不分段 */
export function progressOf(show: Show, tracking: Tracking, now: number) {
  const w = tracking.watched[show.id] ?? 0
  const a = airedEps(show, now)
  const n = totalEps(show) ?? a
  if (tracking.status[show.id] !== 'watching' || !a || !n) return null
  const tip = [t('已看 {n} 话', { n: w }), t('已播出 {n} 话', { n: a }), totalEps(show) ? t('全 {n} 话', { n }) : ''].filter(Boolean).join(' · ')
  // 一话都没看时,深色从最左边开始,连封面下面一起
  return { tip, style: { '--seen': Math.min(1, w / a), ...(w ? null : { '--x': '0px' }) } as CSSProperties }
}

export default function ShowCard({
  show,
  tracking,
  now,
  seasonStart,
  archive,
  friendsMap,
  occ,
  aired: airedMark,
  note,
  selected,
  premiere,
  coverWidth,
  onOpen,
}: Props) {
  const status = tracking.status[show.id] ?? 'none'
  const behind = behindCount(show, tracking, now)
  const friendCount = friendsMap.get(show.id)?.size ?? 0
  const cont = continuity(show, seasonStart) // 跨季分级:新番 / 上季续播 / 长期放送
  const total = totalEps(show)
  const mark = occ && !show.upcoming ? epMark(show, occ) : null
  const wish = show.upcoming ? show.wish : undefined

  // 标题上方那行的右半:下季是首播日,归档是总集数,当季是这次放出的集数
  const second = show.upcoming
    ? [premiere, show.web ? t('网络放送') : ''].filter(Boolean).join(' ')
    : archive
      ? total
        ? t('全 {n} 话', { n: total })
        : ''
      : occ
        ? epShort(show, occ)
        : ''

  const cls = [
    'show-card',
    `st-${status}`,
    cont !== 'new' ? `cont-${cont}` : '',
    airedMark ? 'aired' : '',
    airedMark && behind > 0 ? 'owed' : '', // 播了但还没看:不压暗
    note ? 'offweek' : '',
    selected ? 'sel' : '',
    `m-${moodOf(show, tracking, now, airedMark)}`,
  ].join(' ')
  const prog = progressOf(show, tracking, now)
  const free = !tracking.status[show.id] // 没收藏:给评分和类型,帮着决定要不要看
  const few = show.ratingTotal !== undefined && show.ratingTotal < MIN_VOTES

  return (
    <button
      className={cls}
      data-id={show.id}
      style={prog?.style}
      onClick={() => onOpen(show.id)}
      title={[show.nameJp, prog?.tip].filter(Boolean).join('\n')}
    >
      <Cover show={show} width={coverWidth} decorative />
      <span className="body">
        <span className="title"><Name text={displayName(show)} /></span>
        <span className="info">
          {note ? <span>{note}</span> : null}
          {mark ? <span className={`mk ${mark}`}>{t(mark === 'final' ? '完结' : '首播')}</span> : second ? <span>{second}</span> : null}
          {mark && second ? <span className="sr-only">{second}</span> : null}
          {behind > 0 ? <span className="todo">{t('未观看 {n} 话', { n: behind })}</span> : null}
          {status === 'watching' && behind === 0 && airedMark ? <span>{t('已看')}</span> : null}
          {status === 'wish' && !show.upcoming ? <span className="tag-wish">{t('想看')}</span> : null}
          {status === 'done' ? <span>{t('看过')}</span> : null}
          {status === 'dropped' ? <span>{t('抛弃')}</span> : null}
          {wish !== undefined ? <span title={t('Bangumi 想看人数')}>♡{fmtCount(wish)}</span> : null}
          {show.upcoming && show.sourceType ? <span>{show.sourceType.replace(/(改编)?动画$/, '')}</span> : null}
          {free && show.score ? <span title={few ? t('仅 {n} 人评分，评分仅供参考', { n: show.ratingTotal! }) : undefined}>★{show.score.toFixed(1)}{few ? '?' : ''}</span> : null}
          {friendCount > 0 ? <span>{t('好友 {n}', { n: friendCount })}</span> : null}
          {free && cont === 'carry' ? <span title={t('上季开播，本季继续播出')}>{t('续播')}</span> : null}
          {free && cont === 'long' ? <span title={t('长期放送，本季开始前已播出超过 20 话')}>{t('长期')}</span> : null}
          {show.airFix?.advanceEps ? <span title={show.airFix.note ?? undefined}>{t('先行 {n} 话', { n: show.airFix.advanceEps })}</span> : null}
        </span>
      </span>
    </button>
  )
}

/** 只有封面的小卡:手机月课表用,悬停看片名和话数 */
export function MiniCard({ show, tracking, hint, mark, dim, onOpen }: { show: Show; tracking: Tracking; hint: string; mark?: Mark; dim?: boolean; onOpen: (id: number) => void }) {
  const label = hint ? `${displayName(show)} · ${hint}` : displayName(show)
  return (
    <button className={`mini-card st-${tracking.status[show.id] ?? 'none'}${dim ? ' aired' : ''}`} onClick={() => onOpen(show.id)} title={label} aria-label={label}>
      <Cover show={show} mark={mark} />
    </button>
  )
}
