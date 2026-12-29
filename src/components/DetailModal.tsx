import Icon from './Icon'
import { useEffect, useMemo, useState } from 'react'
import type { AirFix, CollectMemo, FriendsMap, Settings, Show, Tracking, WatchStatus } from '../types'
import { coverSrc, fetchSubject, type SubjectInfo } from '../lib/api'
import { memoEdits } from '../lib/bgm'
import { airedEps, behindCount } from '../lib/progress'
import { MIN_VOTES, fmtVotes } from '../lib/score'
import { epCountable, nextEpisode, totalEps } from '../lib/schedule'
import { displayTz, isoWeekday, pad, partsInZone, relTime, slotFor } from '../lib/time'
import { continuity } from '../lib/progress'
import { paren, displayName, everyWd, fmtMDW, subName, t } from '../lib/i18n'
import { useEscape } from '../lib/keys'
import { useDialogFocus } from '../lib/useDialogFocus'
import { MAX_TAGS } from '../lib/reconcile'

/** YYYY-MM-DD → 本地化的"10月3日(周六)" */
const fmtIsoDate = (iso: string): string => {
  const [, m, d] = iso.split('-').map(Number)
  return fmtMDW(m, d, isoWeekday(iso))
}

interface Props {
  show: Show
  tracking: Tracking
  settings: Settings
  now: number
  seasonStart: number
  friendsMap: FriendsMap
  hasLocalOverride: boolean
  onSetStatus: (id: number, s: WatchStatus | null) => void
  onSetWatched: (id: number, n: number) => void
  onSetRate: (id: number, rate: number) => void
  onSetMemo: (id: number, patch: CollectMemo) => void // 只含改过的字段,空值 = 清空
  stored: boolean // 最近一次改动有没有真的存进浏览器
  onSetOverride: (id: number, fix: AirFix | null) => void
  onSubjectInfo: (info: SubjectInfo) => void
  onTag?: (tag: string) => void // 点题材标签 → 按标签筛选
  onClose: () => void
}

const STATUS_BTNS: { k: WatchStatus; label: string }[] = [
  { k: 'wish', label: '想看' },
  { k: 'watching', label: '在看' },
  { k: 'done', label: '看过' },
  { k: 'dropped', label: '抛弃' },
]

/** bgm.tv 官方评分文案(1~10),取自其收藏窗口 */
const RATE_CAPTIONS = ['', '不忍直视', '很差', '差', '较差', '不过不失', '还行', '推荐', '力荐', '神作', '超神作'] as const
const rateCap = (v: number) => t(RATE_CAPTIONS[v])
const rateTitle = (v: number) => `${rateCap(v)} ${v}${v === 1 || v === 10 ? t('（请谨慎评价）') : ''}`

/** 详情内容体:宽屏时装进右侧 SidePanel,窄屏时装进弹窗外壳 */
export function DetailBody(props: Props) {
  const {
    show: listed,
    tracking,
    settings,
    now,
    seasonStart,
    friendsMap,
    hasLocalOverride,
    onSetStatus,
    onSetWatched,
    onSetRate,
    onSetMemo,
    stored,
    onSetOverride,
    onSubjectInfo,
    onTag,
    onClose,
  } = props
  const [info, setInfo] = useState<SubjectInfo | null>(null)
  const [editingFix, setEditingFix] = useState(false)
  const [pvOpen, setPvOpen] = useState(false)
  const [hoverRate, setHoverRate] = useState(0)
  // B 站 PV 可选内嵌预览;主入口仍是新标签页跳转
  const pvBv = listed.pvUrl ? (/BV[0-9A-Za-z]{10}/.exec(listed.pvUrl)?.[0] ?? null) : null

  useEffect(() => {
    let alive = true
    fetchSubject(listed.id)
      .then((i) => {
        if (!alive) return
        setInfo(i)
        onSubjectInfo(i)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed.id])

  useEscape(onClose, false) // 宽屏时它是侧栏,方向键仍归课表

  // 课表里还没有总集数的,先用刚取到的:已播、落后、下一集都按它算
  const show = useMemo(() => (listed.epsTotal || !info?.eps ? listed : { ...listed, epsTotal: info.eps }), [listed, info?.eps])
  const status: WatchStatus | 'none' = tracking.status[show.id] ?? 'none'
  const collected = show.id in tracking.status // 有收藏才能评分(与 bgm 一致)
  const watched = tracking.watched[show.id] ?? 0
  const myRate = tracking.rates[show.id] ?? 0
  const aired = airedEps(show, now)
  const behind = behindCount(show, tracking, now)
  const epsTotal = totalEps(show)
  const image = show.image ?? info?.image
  const score = show.score ?? info?.score
  const votes = show.ratingTotal ?? info?.ratingTotal

  const slot = slotFor(show, settings, now)
  const tz = displayTz(settings)
  const nx = nextEpisode(show, now)

  const friends = friendsMap.get(show.id)

  const fmtNext = (at: number) => {
    const p = partsInZone(at, tz)
    return `${fmtMDW(p.mo, p.d, p.wd)} ${pad(p.hh)}:${pad(p.mm)}`
  }

  return (
    <>
      <button className="close" onClick={onClose} aria-label={t('关闭')}>
        <Icon name="close" />
      </button>

      <div className="dm-head">
          {image ? <img className="cover" alt="" {...coverSrc(image, '96px')} /> : null}
          <div>
            <h2>
              <a href={`https://bgm.tv/subject/${show.id}`} target="_blank" rel="noreferrer">
                {displayName(show)}
              </a>
            </h2>
            {subName(show) && <div className="jp">{subName(show)}</div>}
            <div className="facts">
              {score ? <span className="score">★ {score.toFixed(1)}</span> : null}
              {score && votes ? <span>{t('{n} 人评分', { n: fmtVotes(votes) })}</span> : null}
              {score && votes !== undefined && votes < MIN_VOTES ? <span className="few-note">{t('（评分人数较少，仅供参考）')}</span> : null}
              {score && show.rank ? <span>{t('排名 #{n}', { n: show.rank })}</span> : null}
              {show.watchers ? <span>{t('{n} 人在看', { n: show.watchers })}</span> : null}
              {show.upcoming && show.wish ? <span>{t('{n} 人想看', { n: show.wish })}</span> : null}
              {show.sourceType ? <span>{show.sourceType}</span> : null}
              {continuity(show, seasonStart) === 'carry' ? <span>{t('上季续播')}</span> : null}
              {continuity(show, seasonStart) === 'long' ? <span>{aired ? t('长期放送（已播出 {n} 话）', { n: aired }) : t('长期放送')}</span> : null}
            </div>
            {show.tags && show.tags.length > 0 && (
              <div className="dm-tags">
                {show.tags.map((tag) =>
                  onTag ? (
                    <button key={tag} className="tag clickable" title={t('筛选标签“{t}”', { t: tag })} onClick={() => onTag(tag)}>
                      {tag}
                    </button>
                  ) : (
                    <span key={tag} className="tag">
                      {tag}
                    </span>
                  ),
                )}
              </div>
            )}
          </div>
        </div>

        <div className="dm-sec">
          <div className="sec-t">{t('追番状态')}</div>
          <div className="status-row" role="group" aria-label={t('追番状态')}>
            {STATUS_BTNS.map((b) => (
              <button
                key={b.k}
                className={status === b.k ? `on-${b.k}` : ''}
                aria-pressed={status === b.k}
                onClick={() => onSetStatus(show.id, status === b.k ? null : b.k)}
              >
                {t(b.label)}
              </button>
            ))}
          </div>
        </div>

        {(status === 'watching' || watched > 0) && (
          <div className="dm-sec">
            <div className="sec-t">{t('观看进度')}</div>
            <div className="ep-stepper" role="group" aria-label={t('观看进度')}>
              <button
                className="step"
                aria-label={t('将已看话数减至 {n} 话', { n: Math.max(0, watched - 1) })}
                onClick={() => onSetWatched(show.id, Math.max(0, watched - 1))}
              >
                <Icon name="minus" />
              </button>
              <span className="val">
                {watched}
                <small>
                  {epsTotal ? ` / ${epsTotal}` : ''} {t('话')}
                </small>
              </span>
              <button
                className="step"
                aria-label={t('将已看话数增至 {n} 话', { n: watched + 1 })}
                disabled={!!epsTotal && watched >= epsTotal}
                onClick={() => onSetWatched(show.id, watched + 1)}
              >
                <Icon name="plus" />
              </button>
              {behind > 0 && (
                <>
                  <span className="behind">{t('未观看 {n} 话', { n: behind })}</span>
                  <button className="catchup" onClick={() => onSetWatched(show.id, aired ?? watched)}>
                    {t('全部标为已看')}
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {collected && (
          <div className="dm-sec">
            <div className="sec-t">{t('评价')}</div>
            <div className="rate-row" onMouseLeave={() => setHoverRate(0)}>
              <span className="stars" role="group" aria-label={t('我的评价')}>
                {Array.from({ length: 10 }, (_, i) => i + 1).map((v) => (
                  <button
                    key={v}
                    className={`star${(hoverRate || myRate) >= v ? ' lit' : ''}`}
                    title={rateTitle(v)}
                    aria-label={rateTitle(v)}
                    aria-pressed={myRate === v}
                    onMouseEnter={() => setHoverRate(v)}
                    onClick={() => onSetRate(show.id, myRate === v ? 0 : v)}
                  >
                    ★
                  </button>
                ))}
              </span>
              <span className={`rate-cap${hoverRate ? ' preview' : ''}`}>
                {hoverRate ? `${rateCap(hoverRate)} ${hoverRate}` : myRate ? `${rateCap(myRate)} ${myRate}` : t('我的评价')}
              </span>
            </div>
            <MemoForm
              key={show.id}
              memo={tracking.memos[show.id]}
              hotTags={info?.hotTags ?? show.tags ?? []}
              myTags={myFrequentTags(tracking)}
              stored={stored}
              onSave={(m) => onSetMemo(show.id, m)}
            />
          </div>
        )}

        <div className="dm-sec">
          <div className="sec-t">{t('放送')}</div>
          <div className="dm-airinfo">
            {show.upcoming && !slot.known ? (
              <>
                {show.firstAirDate ? (
                  <>
                    {t('首播')} <b>{fmtIsoDate(show.firstAirDate)}</b>
                    {show.airHint?.includes('深夜') ? ` · ${t('深夜')}` : ''}
                  </>
                ) : (
                  t('日期待定')
                )}
                {show.web ? ` · ${t('网络放送')}` : ''}
                <br />
                <span className="soft">{t('放送时间公布后自动更新')}</span>
              </>
            ) : slot.known ? (
              <>
                {everyWd(slot.day)} <b>{slot.label}</b>{paren(t(settings.tzMode === 'jst' ? '日本时间' : '本地时间'))}
              </>
            ) : show.airWeekdayJst ? (
              <>
                {everyWd(show.airWeekdayJst)}
                {t('（日本时间，具体时间未定）')}
              </>
            ) : (
              <>{t('放送时间未定')}</>
            )}
            {nx && (
              <>
                <br />
                {t('下次更新')}{' '}
                {epCountable(show, nx.t) ? `${nx.epEnd > nx.ep ? t('第 {a}～{b} 话', { a: nx.ep, b: nx.epEnd }) : t('第 {n} 话', { n: nx.ep })} · ` : ''}
                <b>{fmtNext(nx.t)}</b>{paren(relTime(nx.t, now))}
              </>
            )}
            {aired !== undefined && (
              <>
                <br />
                {t('已播出')} <b>{aired}</b> {t('话')}
                {epsTotal ? ` ${t('/ 全 {n} 话', { n: epsTotal })}` : ''}
              </>
            )}
          </div>
          {show.airFix?.note && (
            <div className="fix-note">
              📌 {show.airFix.note}
              {show.airFix.source && (
                <>
                  {' '}
                  <a href={show.airFix.source} target="_blank" rel="noreferrer">
                    {t('查看来源')}
                  </a>
                </>
              )}
            </div>
          )}
        </div>

        {friends && friends.size > 0 && (
          <div className="dm-sec">
            <div className="sec-t">{t('好友进度')}</div>
            <div className="friend-line">
              {[...friends.entries()].map(([user, st]) => (
                <span key={user}>
                  <b>{user}</b> {t('已看至第 {n} 话', { n: st.ep })}
                </span>
              ))}
            </div>
          </div>
        )}

        {(show.sites.length > 0 || show.officialSite || show.pvUrl) && (
          <div className="dm-sec">
            <div className="sec-t">{t('链接')}</div>
            <div className="links-row">
              {show.pvUrl && (
                <a href={show.pvUrl} target="_blank" rel="noreferrer">
                  ▶ PV
                </a>
              )}
              {pvBv && (
                <button className="iconbtn pv-toggle" aria-expanded={pvOpen} onClick={() => setPvOpen((v) => !v)}>
                  {t(pvOpen ? '收起播放器' : '页内播放')}
                </button>
              )}
              {show.officialSite && (
                <a href={show.officialSite} target="_blank" rel="noreferrer">
                  {t('官网')}
                </a>
              )}
              {/* B 站按中文名搜:番剧区是正版引进,全站搜索能找到 PV/解说/剪辑等 */}
              <a href={`https://search.bilibili.com/bangumi?keyword=${encodeURIComponent(show.nameCn)}`} target="_blank" rel="noreferrer" title={t('在哔哩哔哩番剧中搜索')}>
                {t('哔哩哔哩番剧')}
              </a>
              <a href={`https://search.bilibili.com/all?keyword=${encodeURIComponent(show.nameCn)}`} target="_blank" rel="noreferrer" title={t('在哔哩哔哩全站搜索')}>
                {t('哔哩哔哩搜索')}
              </a>
              {show.sites.map((s, i) => (
                <a key={`${i}-${s.url}`} href={s.url} target="_blank" rel="noreferrer">
                  {s.site}
                </a>
              ))}
            </div>
            {pvOpen && pvBv && (
              <div className="pv-embed">
                <iframe
                  src={`https://player.bilibili.com/player.html?bvid=${pvBv}&autoplay=0&danmaku=0`}
                  allowFullScreen
                  title={t('PV')}
                />
              </div>
            )}
          </div>
        )}

        {info?.summary && (
          <div className="dm-sec">
            <div className="sec-t">{t('简介')}</div>
            <div className="dm-summary">{info.summary}</div>
          </div>
        )}

        <div className="dm-sec">
          <div className="sec-t">
            {t('放送信息校正')}
            {hasLocalOverride ? t('（使用本机数据）') : show.airFix ? t('（使用站点数据）') : ''}
          </div>
          {editingFix ? (
            <FixEditor
              show={show}
              hasLocal={hasLocalOverride}
              onSave={(fix) => {
                onSetOverride(show.id, fix)
                setEditingFix(false)
              }}
              onClear={() => {
                onSetOverride(show.id, null)
                setEditingFix(false)
              }}
              onCancel={() => setEditingFix(false)}
            />
          ) : (
            <button className="iconbtn" onClick={() => setEditingFix(true)}>
              {t('校正放送信息')}
            </button>
          )}
        </div>
    </>
  )
}

/** 我的常用标签:从全部收藏的标签里按使用频次取前 12 */
function myFrequentTags(tracking: Tracking): string[] {
  const freq = new Map<string, number>()
  for (const m of Object.values(tracking.memos)) {
    for (const t of m.tags ?? []) freq.set(t, (freq.get(t) ?? 0) + 1)
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([t]) => t)
}

const splitTags = (s: string) => [...new Set(s.split(/[\s,，、]+/).filter(Boolean))]

/** 收藏面板的标签/吐槽/可见性(对齐 bgm 的加入收藏窗口),显式保存 */
function MemoForm({
  memo,
  hotTags,
  myTags,
  stored,
  onSave,
}: {
  memo?: CollectMemo
  hotTags: string[]
  myTags: string[]
  stored: boolean
  onSave: (m: CollectMemo) => void
}) {
  const [base, setBase] = useState(memo) // 这份表单是照着哪份记录填的
  const [tagsText, setTagsText] = useState((memo?.tags ?? []).join(' '))
  const [comment, setComment] = useState(memo?.comment ?? '')
  const [priv, setPriv] = useState(memo?.private ?? false)
  const [savedAt, setSavedAt] = useState(0)

  const parsedTags = useMemo(() => splitTags(tagsText), [tagsText])
  const { patch, overTags } = memoEdits(base, { tags: parsedTags, comment: comment.trim(), private: priv })
  const dirty = Object.keys(patch).length > 0
  // 表单开着时记录变了(同步拉到新内容):没动过的字段跟着更新,正在改的留着
  if (memo !== base) {
    setBase(memo)
    if (patch.tags === undefined) setTagsText((memo?.tags ?? []).join(' '))
    if (patch.comment === undefined) setComment(memo?.comment ?? '')
    if (patch.private === undefined) setPriv(memo?.private ?? false)
  }

  const toggleTag = (t: string) => {
    // 函数式更新:同一帧连点多个标签也不丢
    setTagsText((prev) => {
      const cur = splitTags(prev)
      return (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]).join(' ')
    })
  }

  const save = () => {
    // 只交改过的字段:没碰过的可能已经在 bgm 上变了,不能拿旧值盖回去
    onSave(patch)
    setSavedAt(Date.now())
  }

  const sugg = (label: string, tags: string[]) =>
    tags.length > 0 && (
      <div className="memo-sugg" role="group" aria-label={label}>
        <span className="lbl">{label}</span>
        {tags.map((tag) => (
          <button
            key={tag}
            className={`tag clickable${parsedTags.includes(tag) ? ' on' : ''}`}
            aria-pressed={parsedTags.includes(tag)}
            onClick={() => toggleTag(tag)}
          >
            {tag}
          </button>
        ))}
      </div>
    )

  return (
    <div className="memo-form">
      <input
        value={tagsText}
        aria-label={t('标签，用空格或逗号分隔，最多 10 个')}
        placeholder={t('标签，用空格或逗号分隔，最多 10 个')}
        onChange={(e) => setTagsText(e.target.value)}
      />
      {sugg(t('常用'), hotTags)}
      {sugg(t('我的'), myTags)}
      <textarea
        value={comment}
        rows={2}
        aria-label={t('吐槽，保存后同步至 Bangumi')}
        placeholder={t('吐槽，保存后同步至 Bangumi')}
        onChange={(e) => setComment(e.target.value)}
      />
      <div className="memo-actions">
        <button className="iconbtn accent" disabled={!dirty || overTags} onClick={save}>
          {t('保存')}
        </button>
        <label className="priv">
          <input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} /> {t('仅自己可见')}
        </label>
        {overTags && (
          <span role="alert" style={{ color: 'var(--red)', fontSize: 11 }}>
            {t('标签不超过 {n} 个', { n: MAX_TAGS })}
          </span>
        )}
        {savedAt > 0 && !dirty && stored && (
          <span className="saved" role="status">
            {t('已保存')}
          </span>
        )}
      </div>
    </div>
  )
}

/** 窄屏弹窗外壳(宽屏时 App 直接把 DetailBody 装进 SidePanel) */
export default function DetailModal(props: Props) {
  const dialogRef = useDialogFocus(props.onClose)
  return (
    <div className="overlay" ref={dialogRef} onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={displayName(props.show)}>
        <DetailBody {...props} />
      </div>
    </div>
  )
}

// ── 放送校正编辑器 ──────────────────────────────────────────────

const isoToInput = (iso?: string): string => {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const d = new Date(t)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const inputToIso = (v: string): string | undefined => {
  if (!v) return undefined
  const t = new Date(v)
  return Number.isNaN(t.getTime()) ? undefined : t.toISOString()
}

function FixEditor({
  show,
  hasLocal,
  onSave,
  onClear,
  onCancel,
}: {
  show: Show
  hasLocal: boolean
  onSave: (fix: AirFix) => void
  onClear: () => void
  onCancel: () => void
}) {
  const f = show.airFix
  const [advanceEps, setAdvanceEps] = useState(f?.advanceEps ? String(f.advanceEps) : '')
  const [advanceAt, setAdvanceAt] = useState(isoToInput(f?.advanceAt))
  const [anchorEp, setAnchorEp] = useState(f?.anchorEp != null ? String(f.anchorEp) : '')
  const [anchorAt, setAnchorAt] = useState(isoToInput(f?.anchorAt))
  const [eps, setEps] = useState(f?.eps ? String(f.eps) : '')
  const [note, setNote] = useState(f?.note ?? '')
  const [source, setSource] = useState(f?.source ?? '')

  const build = (): AirFix | null => {
    const fix: AirFix = {}
    const nAdv = parseInt(advanceEps, 10)
    if (nAdv > 0) {
      fix.advanceEps = nAdv
      const at = inputToIso(advanceAt)
      if (at) fix.advanceAt = at
    }
    const nAnc = parseInt(anchorEp, 10)
    const ancAt = inputToIso(anchorAt)
    if (nAnc > 0 && ancAt) {
      fix.anchorEp = nAnc
      fix.anchorAt = ancAt
    }
    const nEps = parseInt(eps, 10)
    if (nEps > 0) fix.eps = nEps
    if (note.trim()) fix.note = note.trim()
    if (source.trim()) fix.source = source.trim()
    return Object.keys(fix).length > 0 ? fix : null
  }

  const preview = build()

  return (
    <div className="fix-form">
      <div className="fix-row">
        <span>{t('先行放出的话数')}</span>
        <input
          className="num"
          type="number"
          min="1"
          aria-label={t('先行放出的话数')}
          value={advanceEps}
          onChange={(e) => setAdvanceEps(e.target.value)}
        />
        <span>{t('放出时间（本地时间，默认为开播时间）')}</span>
        <input
          type="datetime-local"
          aria-label={t('放出时间（本地时间，默认为开播时间）')}
          value={advanceAt}
          onChange={(e) => setAdvanceAt(e.target.value)}
        />
      </div>
      <div className="fix-row">
        <span>{t('每周更新的起始话数')}</span>
        <input
          className="num"
          type="number"
          min="1"
          aria-label={t('每周更新的起始话数')}
          value={anchorEp}
          onChange={(e) => setAnchorEp(e.target.value)}
        />
        <span>{t('该话播出时间（本地时间）')}</span>
        <input
          type="datetime-local"
          aria-label={t('该话播出时间（本地时间）')}
          value={anchorAt}
          onChange={(e) => setAnchorAt(e.target.value)}
        />
      </div>
      <div className="fix-row">
        <span>{t('总话数')}</span>
        <input className="num" type="number" min="1" aria-label={t('总话数')} value={eps} onChange={(e) => setEps(e.target.value)} />
        <span>{t('备注')}</span>
        <input
          className="wide"
          aria-label={t('备注')}
          value={note}
          placeholder={t('第 1～6 话于 7月4日先行放出')}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <div className="fix-row">
        <span>{t('来源链接')}</span>
        <input
          className="wide"
          aria-label={t('来源链接')}
          value={source}
          placeholder={t('官网公告或 yuc.wiki 页面的链接')}
          onChange={(e) => setSource(e.target.value)}
        />
      </div>
      <div className="fix-row">
        <button className="iconbtn" disabled={preview === null} onClick={() => preview && onSave(preview)}>
          {t('保存到本机')}
        </button>
        {hasLocal && (
          <button className="iconbtn" onClick={onClear}>
            {t('清除校正')}
          </button>
        )}
        <button className="iconbtn" onClick={onCancel}>
          {t('取消')}
        </button>
      </div>
      {preview && (
        <>
          <div className="fix-hint">
            {t(
              '校正仅保存在本机浏览器中。如需更新站点数据，请将以下 JSON 合并到 enhance.json 后重新部署。',
            )}
          </div>
          <code className="fix-json">{JSON.stringify({ [show.id]: { air: preview } }, null, 1)}</code>
        </>
      )}
    </div>
  )
}
