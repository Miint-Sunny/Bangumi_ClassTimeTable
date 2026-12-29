/**
 * 追番统计页(占据主区域的独立页面,不是弹窗),按 bgm.tv 新版个人主页的「收藏统计」与「时间胶囊」重做:
 *   状态胶囊行 → 六色块(收藏/看过/完成率/平均分/标准差/评分数)+ 10→1 评分直方图
 *   → 时间胶囊(p1 时间线,经同源代理)| 换季对比 → 每季追番柱图 → 题材偏好 | 年度足迹 → 9 分神作
 * 数据:登录 bgm 时拉全量收藏(pullLibrary,缓存 24h);未登录退回本机的追番记录。
 */

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { BgmAccount, Show, Tracking, WatchStatus } from '../types'
import { fetchCapsule, pullLibrary, type CapsuleEvent, type LibItem, type Library } from '../lib/bgm'
import { computeStats, prevSeasonKey, TYPE_LABEL, TYPE_ORDER, TYPE_VAR, type Bucket, type CollType } from '../lib/stats'
import { fmtSeason } from '../lib/seasons'
import { epTime, totalEps } from '../lib/schedule'
import { JST, currentSeason, partsInZone } from '../lib/time'
import { t } from '../lib/i18n'
import { useEscape } from '../lib/keys'
import { buildDemo, type DemoData } from '../lib/demo'
import { fetchAllTimeline } from '../lib/bgm'
import { readLog } from '../lib/log'
import { CatchupSection, CoverGrid, DeviationSection, DropsSection, FriendsSection, Histogram, ObscureSection, RhythmSection, StaffSection, TasteSection, XAxis } from './StatsExtra'

interface Props {
  account: BgmAccount | null
  tracking: Tracking
  find: (id: number) => Show | undefined // 已经读进来的任何一季
  seasonList: string[]
  friends: string[]
  onOpenSeason: (yyyymm: string) => void
  onClose: () => void
}

const LOCAL_TYPE: Record<WatchStatus, CollType> = { wish: 1, done: 2, watching: 3, dropped: 5 }

const jstDate = (t: number) => {
  const p = partsInZone(t, JST) // 季度按日本时间翻页,首播日也按日本时间取
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}`
}

/** 未登录:用本机记录拼一份最小收藏。资料从已经读进来的各季里找;找不到的,片名用操作日志里记过的 */
function localLibrary(tracking: Tracking, find: (id: number) => Show | undefined): LibItem[] {
  const logged = new Map(readLog().map((e) => [e.subject.id, e.subject]))
  return Object.entries(tracking.status).map(([id, st]) => {
    const s = find(+id)
    const old = logged.get(+id)
    const first = s && epTime(s, 1)
    return {
      id: +id,
      type: LOCAL_TYPE[st],
      rate: tracking.rates[+id] ?? 0,
      ep: tracking.watched[+id] ?? 0,
      at: '',
      name: s?.nameJp ?? old?.name ?? '',
      nameCn: s?.nameCn ?? old?.nameCn ?? `#${id}`,
      date: first ? jstDate(first) : (s?.firstAirDate ?? null),
      eps: (s && totalEps(s)) ?? 0,
      score: s?.score ?? 0,
      total: 0,
      image: s?.image ?? '',
      tags: s?.tags ?? [],
    }
  })
}

const fmt1 = (n: number | null) => (n === null ? '–' : n.toFixed(1))
const fmt2 = (n: number | null) => (n === null ? '–' : n.toFixed(2))
const pct = (n: number | null) => (n === null ? '–' : `${(n * 100).toFixed(1)}%`)
const pad = (n: number) => String(n).padStart(2, '0')
/** 2026-8-31 22:37 —— 与 bgm 主页的时间胶囊同款写法 */
const fmtWhen = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 对齐到本地当天零点,同一天内不破坏观看节奏的 useMemo 缓存 */
export function dayStart(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export default function StatsPage({ account, tracking, find, seasonList, friends, onOpenSeason, onClose }: Props) {
  const [lib, setLib] = useState<Library | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshN, setRefreshN] = useState(0)
  const [demo, setDemo] = useState<DemoData | null>(null)
  const [demoBusy, setDemoBusy] = useState(false)
  const [tl, setTl] = useState<CapsuleEvent[] | null>(null) // 全量时间线(节奏图)
  const [tlLoading, setTlLoading] = useState(false)
  const [tlFailed, setTlFailed] = useState<string | null>(null)
  const live = !!account && !account.invalid

  useEscape(onClose)

  useEffect(() => {
    if (!live || !account) return
    let alive = true
    setLoading(true)
    setError(null)
    pullLibrary(account, refreshN > 0)
      .then((l) => alive && setLib(l))
      .catch((e) => alive && setError(String(e?.message ?? e)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [account, live, refreshN])

  useEffect(() => {
    if (!account?.username || demo) return
    let alive = true
    setTlLoading(true)
    setTlFailed(null)
    fetchAllTimeline(account.username, refreshN > 0)
      .then((ev) => alive && setTl(ev))
      .catch((e) => alive && setTlFailed(String(e?.message ?? e)))
      .finally(() => alive && setTlLoading(false))
    return () => {
      alive = false
    }
  }, [account?.username, demo, refreshN])

  const items = useMemo(() => (live ? (lib?.items ?? []) : demo ? demo.items : localLibrary(tracking, find)), [live, lib, demo, tracking, find])
  const unread = live && !lib // 登录了但收藏还没读到:下面依赖收藏的数字都不能算
  const today = dayStart(Date.now())
  // 节奏图的事件源:演示 > bgm 全量时间线 > 本机事件日志
  const rhythmEvents = useMemo(() => (demo && !live ? demo.events : account?.username ? (tl ?? []) : readLog()), [demo, live, account?.username, tl, tracking])
  const log = useMemo(() => (account ? [] : readLog()), [account, tracking])
  const st = useMemo(() => computeStats(items), [items])
  const cur = currentSeason(Date.now()).yyyymm
  const prev = prevSeasonKey(cur)
  const finishRate = st.counts[2] + st.counts[5] ? st.counts[2] / (st.counts[2] + st.counts[5]) : null

  return (
    <div className="stats-page">
        <div className="st-head">
          <button className="iconbtn st-back" onClick={onClose}>
            ← {t('返回课表')}
          </button>
          <h2>{t('追番统计')}</h2>
          <span className="sub">
            {!live && demo ? <span className="st-demo-badge">{t('演示数据')}</span> : null}
            {live && account ? `@${account.nickname || account.username}${unread ? '' : ' · '}` : ''}
            {unread ? '' : t('共 {n} 部', { n: st.total })}
            {live && lib ? ` · ${t('更新于 {t}', { t: fmtWhen(lib.fetchedAt) })}` : ''}
          </span>
          {live && (
            <button className="iconbtn st-refresh" disabled={loading} onClick={() => setRefreshN((n) => n + 1)}>
              ↻ {t('刷新')}
            </button>
          )}
        </div>

        {!live && (
          <div className="set-note st-notice st-notice-row">
            <span>{demo ? t('当前显示演示数据。登录 Bangumi 后显示你的收藏。') : t('当前仅统计本机的追番记录。登录 Bangumi 后可统计全部收藏。')}</span>
            {demo ? (
              <button className="iconbtn" onClick={() => setDemo(null)}>
                {t('退出演示')}
              </button>
            ) : (
              <button
                className="iconbtn accent"
                disabled={demoBusy}
                onClick={() => {
                  setDemoBusy(true)
                  buildDemo()
                    .then(setDemo)
                    .finally(() => setDemoBusy(false))
                }}
              >
                {demoBusy ? '…' : t('查看演示数据')}
              </button>
            )}
          </div>
        )}
        {error && (
          <div className="set-note st-notice st-notice-row">
            <span>{t('无法加载收藏：{e}', { e: /HTTP \d+/.exec(error)?.[0] ?? t('无法连接 Bangumi') })}</span>
            <button className="iconbtn" disabled={loading} onClick={() => setRefreshN((n) => n + 1)}>
              {t('重试')}
            </button>
          </div>
        )}
        {loading && !lib && <div className="st-empty">{t('正在加载全部收藏…')}</div>}

        {items.length === 0 && !loading && !live && !demo && !log.length ? ( // 有操作日志、或登录了,就算收藏为空也照常渲染(时间胶囊不依赖收藏)
          <div className="st-empty">{t('暂无数据')}</div>
        ) : (
          <>
            {!unread && (
              <>
                {/* ── 状态胶囊行    (bgm 主页「动画 [在看 38] [看过 90]…」)── */}
                <div className="st-chips">
                  {TYPE_ORDER.filter((ty) => st.counts[ty] > 0).map((ty) => (
                    <span key={ty} className="st-chip" style={{ '--c': TYPE_VAR[ty] } as CSSProperties}>
                      {t(TYPE_LABEL[ty])}
                      <b>{st.counts[ty].toLocaleString()}</b>
                    </span>
                  ))}
                  <span className="st-chip-note">
                    {t('共观看约 {n} 话', { n: st.epsWatched.toLocaleString() })}
                    {st.firstYear ? ` · ${t('自 {y} 年起', { y: st.firstYear })}` : ''}
                  </span>
                </div>

                {/* ── 六色块 + 评分直方图(bgm 主页「收藏统计」)── */}
                <div className="st-panel">
                  <div className="st-six">
                    <Box c="var(--box-pink)" n={st.total.toLocaleString()} l={t('收藏')} />
                    <Box c="var(--box-green)" n={st.counts[2].toLocaleString()} l={t('看过')} />
                    <Box c="var(--box-blue)" n={pct(finishRate)} l={t('完成率')} title={t('完成率 = 看过 ÷（看过 + 抛弃）')} />
                    <Box c="var(--box-orange)" n={fmt2(st.myMean)} l={t('平均分')} title={st.siteMean !== null ? t('全站平均分 {s}', { s: fmt2(st.siteMean) }) : undefined} />
                    <Box c="var(--box-purple)" n={fmt2(st.myStd)} l={t('标准差')} />
                    <Box c="var(--box-sky)" n={st.rated.toLocaleString()} l={t('评分数')} />
                  </div>
                  {st.rated > 0 && <ScoreHistogram hist={st.hist} />}
                </div>
              </>
            )}

            <div className="st-two">
              {/* ── 时间胶囊 ── */}
              <div className="st-sec">
                <h3 className="st-sec-t">{t('时间胶囊')}</h3>
                {!live && demo ? (
                  <Capsule events={demo.events} />
                ) : account?.username ? ( // 时间线是公开数据,令牌过期也照样能看
                  <Capsule username={account.username} refresh={refreshN} />
                ) : (
                  <Capsule events={log} /> // 未登录:本机操作日志
                )}
              </div>

              {/* ── 换季对比 ── */}
              {!unread && (
                <div className="st-sec">
                  <h3 className="st-sec-t">{t('季度对比')}</h3>
                  <div className="st-cmp">
                    {(
                      [
                        [t('本季'), cur, st.bySeason[cur]],
                        [t('上季'), prev, st.bySeason[prev]],
                      ] as [string, string, Bucket | undefined][]
                    ).map(([label, key, b]) => {
                      const done = b?.counts[2] ?? 0
                      const drop = b?.counts[5] ?? 0
                      return (
                        <div key={key} className="col">
                          <h4>
                            {label} · {fmtSeason(key)}
                          </h4>
                          {(
                            [
                              [t('在看'), b?.counts[3] ?? 0],
                              [t('看过'), done],
                              [t('抛弃'), drop],
                              [t('想看'), b?.counts[1] ?? 0],
                              [t('完成率'), pct(done + drop ? done / (done + drop) : null)],
                            ] as [string, number | string][]
                          ).map(([k, v]) => (
                            <div key={k} className="kv">
                              <span>{k}</span>
                              <b>{v}</b>
                            </div>
                          ))}
                        </div>
                      )
                    })}
                  </div>
                  <div className="st-note">{t('完成率 = 看过 ÷（看过 + 抛弃）')}</div>
                </div>
              )}
            </div>

            {/* ── 观看节奏 ── */}
            <div className="st-sec">
              <h3 className="st-sec-t">
                {t('观看习惯')}
                <span className="hint">{t('最近一年，每格代表一天')}</span>
              </h3>
              {tlFailed && !tl ? (
                <div className="st-empty">{t(timelineError(tlFailed))}</div>
              ) : (
                <RhythmSection events={rhythmEvents} loading={tlLoading} now={today} />
              )}
            </div>

            {!unread && (
              <>

                {/* ── 时间轴 ── */}
                <div className="st-sec">
                  <h3 className="st-sec-t">
                    {t(st.timelineUnit === 'season' ? '每季追番数量' : '每年追番数量')}
                    {st.timelineUnit === 'season' && <span className="hint">{t('点击柱形可查看该季课表（2014 年起）')}</span>}
                  </h3>
                  {st.timeline.length ? (
                    <Timeline buckets={st.timeline} unit={st.timelineUnit} seasonList={seasonList} onOpenSeason={onOpenSeason} />
                  ) : (
                    <div className="st-empty">{t('暂无数据')}</div>
                  )}
                </div>

                <div className="st-two">
                  {/* ── 题材偏好 ── */}
                  <div className="st-sec">
                    <h3 className="st-sec-t">{t('题材偏好')}</h3>
                    {st.tags.length ? (
                      <div className="st-tags">
                        {st.tags.map((tg) => (
                          <div key={tg.name} className="row" title={`${tg.name} · ${tg.n}`}>
                            <span className="name">{tg.name}</span>
                            <span className="track">
                              <span className="bar" style={{ width: `${(tg.n / st.tags[0].n) * 100}%` }} />
                            </span>
                            <span className="n">{tg.n}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="st-empty">{t('暂无数据')}</div>
                    )}
                  </div>

                  {/* ── 年度足迹 ── */}
                  <div className="st-sec">
                    <h3 className="st-sec-t">{t('年度统计')}</h3>
                    {st.years.length ? (
                      <table className="st-table">
                        <thead>
                          <tr>
                            <th>{t('年份')}</th>
                            <th className="num">{t('看过')}</th>
                            <th className="num">{t('平均分')}</th>
                            <th>{t('评分最高')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {st.years.slice(0, 14).map((y) => (
                            <tr key={y.y}>
                              <td>{y.y}</td>
                              <td className="num">{y.done}</td>
                              <td className="num">{fmt1(y.mean)}</td>
                              <td className="best" title={y.best ? `${y.best.nameCn} · ${y.best.rate}` : ''}>
                                {y.best ? (
                                  <>
                                    {y.best.nameCn}
                                    <b>{y.best.rate}</b>
                                  </>
                                ) : (
                                  '–'
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <div className="st-empty">{t('暂无数据')}</div>
                    )}
                  </div>
                </div>

                <div className="st-two">
                  <div className="st-sec">
                    <h3 className="st-sec-t">{t('与全站评分对比')}</h3>
                    <DeviationSection d={st.deviation} />
                  </div>
                  <div className="st-sec">
                    <h3 className="st-sec-t">{t('抛弃统计')}</h3>
                    <DropsSection d={st.drops} />
                  </div>
                </div>

                <div className="st-two">
                  <div className="st-sec">
                    <h3 className="st-sec-t">{t('当季观看与补看')}</h3>
                    <CatchupSection c={st.catchup} />
                  </div>
                  <div className="st-sec">
                    <h3 className="st-sec-t">{t('冷门程度')}</h3>
                    <ObscureSection o={st.obscure} />
                  </div>
                </div>

                <div className="st-sec">
                  <h3 className="st-sec-t">
                    {t('题材变化')}
                    <span className="hint">{t('按首播年份统计看过和在看番剧的题材占比')}</span>
                  </h3>
                  <TasteSection ts={st.taste} />
                </div>

                <div className="st-sec">
                  <h3 className="st-sec-t">{t('制作公司、导演和声优排行')}</h3>
                  <StaffSection items={items} />
                </div>

                <div className="st-sec">
                  <h3 className="st-sec-t">{t('好友对比')}</h3>
                  <FriendsSection items={items} friends={friends} />
                </div>

                {/* ── 9 分神作 ── */}
                {st.best.length > 0 && (
                  <div className="st-sec">
                    <h3 className="st-sec-t">{t('高分番剧（9 分及以上）')}</h3>
                    <CoverGrid items={st.best} badge={(it) => String(it.rate)} />
                  </div>
                )}

                <div className="st-note">
                  {live ? t('数据来自你的 Bangumi 收藏') : null}
                  {lib?.partial ? ` · ${t('每种收藏状态最多统计 4000 部，其余未计入统计')}` : null}
                </div>
              </>
            )}
          </>
        )}
    </div>
  )
}

function Box({ c, n, l, title }: { c: string; n: string; l: string; title?: string }) {
  return (
    <div className="st-box" style={{ '--box': c } as CSSProperties} title={title}>
      <div className="n">{n}</div>
      <div className="l">{l}</div>
    </div>
  )
}

// ── 时间胶囊:动作流,翻页用上一页最后一条 id ──────────────────────────

const VERB: Record<CapsuleEvent['kind'], string> = {
  wish: '想看',
  done: '看过',
  watching: '在看',
  hold: '搁置',
  drop: '抛弃',
  progress: '观看进度',
  ep: '看过',
}

/** 镜像站没有转发,时间线接口是静态 404,重试没有用 */
const NO_TIMELINE = /HTTP 404|bad payload|JSON/
const timelineError = (msg: string) => (NO_TIMELINE.test(msg) ? '镜像站点不支持时间线' : '无法加载时间线，请稍后重试')

const LOCAL_PAGE = 30

function Capsule({ username, events: preset, refresh = 0 }: { username?: string; events?: CapsuleEvent[]; refresh?: number }) {
  const [remote, setRemote] = useState<CapsuleEvent[]>([])
  const [shown, setShown] = useState(LOCAL_PAGE) // 本机日志一次列这么多
  const [lastId, setLastId] = useState<number | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle')
  const [failed, setFailed] = useState('')
  const turn = useRef(0) // 刷新后,之前还在路上的请求作废

  const load = (user: string, until?: number) => {
    const mine = ++turn.current
    setState('loading')
    fetchCapsule(user, until)
      .then(({ events: ev, lastId: id }) => {
        if (mine !== turn.current) return
        setRemote((old) => (until ? [...old, ...ev] : ev))
        setLastId(id)
        setState('idle')
      })
      .catch((e) => {
        if (mine !== turn.current) return
        setFailed(String(e?.message ?? e))
        setState('error')
      })
  }
  useEffect(() => {
    if (username) load(username)
    return () => void turn.current++
  }, [username, refresh])

  const events = preset ? preset.slice(0, shown) : remote
  const more = preset ? preset.length > shown : lastId !== null
  const next = () => (preset ? setShown((n) => n + LOCAL_PAGE) : username && lastId !== null && load(username, lastId))

  if (state === 'error' && events.length === 0)
    return (
      <div className="st-empty">
        {t(timelineError(failed))}{' '}
        {!NO_TIMELINE.test(failed) && (
          <button className="iconbtn" onClick={() => username && load(username)}>
            {t('重试')}
          </button>
        )}
      </div>
    )
  if (state !== 'loading' && events.length === 0 && !more) return <div className="st-empty">{t('暂无记录')}</div>
  return (
    <div className="st-cap">
      {events.map((e) => (
        <div key={`${e.id}-${e.subject.id}`} className="ev">
          <span className="verb">{t(VERB[e.kind])}</span>{' '}
          <a href={`https://bgm.tv/subject/${e.subject.id}`} target="_blank" rel="noreferrer">
            {e.subject.nameCn || e.subject.name}
          </a>
          {e.kind === 'progress' && e.ep ? <span className="prog"> {t('{a}/{b} 话', { a: e.ep, b: e.epsTotal ?? '?' })}</span> : null}
          {e.kind === 'ep' && e.ep ? <span className="prog"> {t('看过第 {n} 话', { n: e.ep })}</span> : null}
          {e.rate ? <span className="prog">{t('（{n} 分）', { n: e.rate })}</span> : null}
          <span className="when">{fmtWhen(e.at)}</span>
        </div>
      ))}
      <div className="more">
        {more || state === 'loading' ? (
          <button className="iconbtn" disabled={state === 'loading'} onClick={next}>
            {state === 'loading' ? '…' : state === 'error' ? t('重试') : t('加载更多')}
          </button>
        ) : (
          <span className="st-note">{t('已显示全部记录')}</span>
        )}
      </div>
    </div>
  )
}

// ── 图表:纯 HTML/CSS,细柱、2px 表面间隔、悬停提示、图例 ──────────────

function Legend() {
  return (
    <div className="st-legend">
      {TYPE_ORDER.map((ty) => (
        <span key={ty}>
          <i style={{ background: TYPE_VAR[ty] }} />
          {t(TYPE_LABEL[ty])}
        </span>
      ))}
    </div>
  )
}

const years = (buckets: Bucket[]) => buckets.map((b) => (b.key.endsWith('01') ? b.key.slice(0, 4) : ''))

function Timeline({
  buckets,
  unit,
  seasonList,
  onOpenSeason,
}: {
  buckets: Bucket[]
  unit: 'season' | 'year'
  seasonList: string[]
  onOpenSeason: (k: string) => void
}) {
  const [hov, setHov] = useState<{ key: string; x: number } | null>(null)
  const tip = hov && buckets.find((b) => b.key === hov.key) // 刷新后那根柱子可能没了
  const max = Math.max(1, ...buckets.map((b) => b.total))
  const label = (b: Bucket) => (unit === 'season' ? fmtSeason(b.key) : b.key)
  const every = buckets.length > 20 ? 2 : 1 // 按年时超过 20 年隔一个标
  return (
    <div className="st-chart">
      <div className="st-bars" onMouseLeave={() => setHov(null)}>
        <span className="st-grid" style={{ bottom: '50%' }}>
          {Math.round(max / 2)}
        </span>
        <span className="st-grid" style={{ bottom: '100%' }}>
          {max}
        </span>
        {buckets.map((b) => {
          const link = unit === 'season' && seasonList.includes(b.key)
          const breakdown = TYPE_ORDER.filter((ty) => b.counts[ty] > 0)
            .map((ty) => `${t(TYPE_LABEL[ty])} ${b.counts[ty]}`)
            .join(' · ')
          const showTip = (el: HTMLElement) => {
            const wrap = el.parentElement!
            setHov({ key: b.key, x: Math.min(el.offsetLeft, Math.max(0, wrap.clientWidth - 170)) })
          }
          return (
            <div
              key={b.key}
              className={'st-bar' + (link ? ' link' : '') + (hov?.key === b.key ? ' hov' : '')}
              tabIndex={0}
              role={link ? 'button' : 'img'}
              onMouseEnter={(e) => showTip(e.currentTarget)}
              onFocus={(e) => showTip(e.currentTarget)}
              onBlur={() => setHov((cur) => (cur?.key === b.key ? null : cur))}
              onClick={() => link && onOpenSeason(b.key)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && hov) {
                  e.preventDefault()
                  e.stopPropagation()
                  setHov(null)
                } else if (link && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault()
                  onOpenSeason(b.key)
                }
              }}
              aria-label={`${label(b)} · ${t('{n} 部', { n: b.total })}${breakdown ? ` · ${breakdown}` : ''}`}
            >
              {TYPE_ORDER.map(
                (ty) =>
                  b.counts[ty] > 0 && (
                    <div key={ty} className="st-seg" style={{ height: `${(b.counts[ty] / max) * 100}%`, background: TYPE_VAR[ty] }} />
                  ),
              )}
            </div>
          )
        })}
        {tip && (
          <div className="st-tip" style={{ left: hov.x }}>
            <div className="tt">
              {label(tip)} · {t('{n} 部', { n: tip.total })}
            </div>
            {TYPE_ORDER.filter((ty) => tip.counts[ty] > 0).map((ty) => (
              <div key={ty}>
                <i style={{ background: TYPE_VAR[ty] }} />
                {t(TYPE_LABEL[ty])} {tip.counts[ty]}
              </div>
            ))}
          </div>
        )}
      </div>
      {unit === 'year' ? (
        <XAxis labels={buckets.map((b) => b.key)} every={every} />
      ) : (
        // 跨度短且放得下时每季都标,否则只在一月标年份
        <XAxis labels={buckets.length <= 12 ? buckets.map((b) => `${b.key.slice(0, 4)}-${b.key.slice(4)}`) : years(buckets)} short={years(buckets)} />
      )}
      <Legend />
    </div>
  )
}

/** 评分直方图:10 → 1 倒序(与 bgm 主页一致),灰柱、顶端直接标数 */
function ScoreHistogram({ hist }: { hist: number[] }) {
  const max = Math.max(1, ...hist.slice(1))
  const order = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1]
  return <Histogram max={max} bars={order.map((s) => ({ x: s, n: hist[s], title: `${s} · ${hist[s]}` }))} />
}
