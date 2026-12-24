/**
 * 新番讨论会:几个人(腾讯会议里主持人共享屏幕)一部一部过一季的新番。
 * 左侧议程列表(标题 + 各人态度点,当前行高亮自动滚入),右侧聚焦当前一部:封面、首播、来源、
 * 制作/导演/系列构成/人物设定、声优、标签、完整简介、外链(不内嵌视频);底部是我的选择与参与者的票。
 *
 * 我的"想看"直接落到追番状态(随收藏同步到 bgm);"观望 / 跳过"只是讨论标记,存本机。
 * 开了房间后,我的选择同时作为主持人的票进房间,参与者用手机投票(见 lib/room.ts)。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Settings, Show, Tracking, WatchStatus } from '../types'
import { fetchSubject, type SubjectInfo } from '../lib/api'
import { fetchFriendLibrary } from '../lib/friends'
import { fetchStaff, type StaffInfo } from '../lib/staff'
import { closeRoom, createRoom, hostSeat, RoomError, VOTE_LABEL, VOTES, type RoomState, type Vote } from '../lib/room'
import { joinUrl, loadHostRoom, saveHostRoom, type HostRoom } from '../lib/roomStore'
import { useRoom, type RoomConn } from '../lib/useRoom'
import { daysToFirst } from '../lib/discuss'
import type { Upcoming } from '../lib/merge'
import { QrSvg } from '../lib/qr'
import { boardText, buildBoard, downloadBlob, KIND_LABEL, renderBoardPng, TIER_LABEL, TIERS, voteGroups, type VoteNames } from '../lib/consensus'
import { fmtSeason } from '../lib/seasons'
import { displayName, subName, t, wdFull } from '../lib/i18n'

interface Props {
  discussion: Upcoming | null | undefined // undefined = 数据还没到;null = 两季都没有可讨论的
  tracking: Tracking
  settings: Settings
  friends: string[]
  hostNick: string // 主持人在房间里的名字(bgm 昵称或"主持人")
  now: number
  onSetStatus: (id: number, s: WatchStatus | null) => void
  onSubjectInfo: (info: SubjectInfo) => void
  onClose: () => void
}

type SortKey = 'date' | 'wish'
/** 资料的三种状态分开:读取中、读到了、读不到 */
type Loaded<T> = T | 'loading' | 'failed'

const marksKey = (season: string) => `btt:discuss:${season}`
const posKey = (season: string) => `btt:discuss:pos:${season}`
const readJson = <T,>(k: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(k)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}
const writeJson = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v))
  } catch {}
}

const isoWeekday = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return wd === 0 ? 7 : wd
}
const md = (iso: string) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`
const fmtN = (n: number) => (n >= 10000 ? `${(n / 10000).toFixed(1)}w` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))

export default function DiscussPage({ discussion, ...rest }: Props) {
  if (discussion) return <Discussion key={discussion.season} season={discussion.season} shows={discussion.shows} {...rest} />
  return (
    <div className="stats-page discuss-page">
      <div className="st-head">
        <button className="iconbtn st-back" onClick={rest.onClose}>
          ← {t('返回课表')}
        </button>
      </div>
      <div className="st-empty">{t(discussion === null ? '暂无可讨论的番剧' : '载入中…')}</div>
    </div>
  )
}

function Discussion({ season, shows: lineup, tracking, settings, friends, hostNick, now, onSetStatus, onSubjectInfo, onClose }: Omit<Props, 'discussion'> & Upcoming) {
  const [sort, setSort] = useState<SortKey>('date')
  const [marks, setMarks] = useState<Record<number, Vote>>(() => readJson(marksKey(season), {}))
  const [curId, setCurId] = useState<number | null>(() => readJson<number | null>(posKey(season), null))
  const [info, setInfo] = useState<Loaded<SubjectInfo>>('loading')
  const [infoTry, setInfoTry] = useState(0) // 点"重试"加一
  const [staff, setStaff] = useState<Map<number, StaffInfo>>(new Map())
  const [noStaff, setNoStaff] = useState<Set<number>>(new Set()) // 接口没给出来的
  const [friendLibs, setFriendLibs] = useState<Record<string, Loaded<Set<number>>>>({}) // 好友 → 想看的条目
  const curRef = useRef<HTMLButtonElement>(null)
  // ── 房间(手机投票):主持人本机存房间码 + hostKey ──
  const [room, setRoom] = useState<HostRoom | null>(() => loadHostRoom(season))
  const [opened, setOpened] = useState<RoomState | undefined>(undefined)
  const [roomBusy, setRoomBusy] = useState(false)
  const [roomErr, setRoomErr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  const [boardOpen, setBoardOpen] = useState(false)
  const [textCopied, setTextCopied] = useState(false)
  const [exporting, setExporting] = useState(false)

  const conn = useMemo<RoomConn | null>(() => (room ? { code: room.code, seat: hostSeat(room), hostKey: room.hostKey, initial: opened } : null), [room, opened])
  const forgetRoom = () => {
    setRoom(null)
    setQrOpen(false)
    saveHostRoom(season, null)
  }
  const link = useRoom(conn, () => {
    forgetRoom()
    setRoomErr(t('房间已过期或已关闭'))
  })
  const rs = room ? link.state : null

  // ── 每日数据包里还没有封面 / 想看人数的,逐条补(7 天缓存) ──
  const [extra, setExtra] = useState<Map<number, SubjectInfo>>(new Map())
  const shows = useMemo(
    () => (extra.size ? lineup.map((s) => ({ ...s, image: s.image ?? extra.get(s.id)?.image, wish: s.wish ?? extra.get(s.id)?.wish, epsTotal: s.epsTotal ?? extra.get(s.id)?.eps })) : lineup),
    [lineup, extra],
  )
  useEffect(() => {
    let alive = true
    ;(async () => {
      for (const s of lineup.filter((x) => !x.image || x.wish === undefined)) {
        try {
          const i = await fetchSubject(s.id)
          if (!alive) return
          setExtra((m) => new Map(m).set(s.id, i))
          onSubjectInfo(i)
        } catch {}
        await new Promise((done) => setTimeout(done, 120))
        if (!alive) return
      }
    })()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [season])

  // ── 顺序:首播日 / 想看人数 ──
  const list = useMemo(() => {
    const arr = [...shows]
    const byDate = (a: Show, b: Show) => (a.firstAirDate ?? '9999').localeCompare(b.firstAirDate ?? '9999') || displayName(a).localeCompare(displayName(b))
    if (sort === 'wish') arr.sort((a, b) => (b.wish ?? -1) - (a.wish ?? -1) || byDate(a, b))
    else arr.sort(byDate)
    return arr
  }, [shows, sort])

  const idx = Math.max(0, list.findIndex((s) => s.id === curId))
  const cur = list[idx] ?? null

  const go = useCallback(
    (i: number) => {
      const s = list[Math.min(Math.max(i, 0), list.length - 1)]
      if (!s) return
      setCurId(s.id)
      writeJson(posKey(season), s.id)
    },
    [list, season],
  )

  // 这一页打开时,方向键归它管:抢在课表的快捷键之前处理并拦下,不然后面的课表会跟着翻页。
  // 页头有菜单展开、或上面盖着设置和关于时,按键是给它们的,这里不插手。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || el.matches('input, textarea, select')) return
      if (document.querySelector('.overlay, [aria-expanded="true"]') || (e.key === 'ArrowDown' && el.closest('.dd'))) return
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
      const popup = qrOpen || boardOpen
      if (e.key === 'Escape') {
        if (qrOpen) setQrOpen(false)
        else if (boardOpen) setBoardOpen(false)
        else if (!room) onClose() // 开着房间时不因为按了一下 Esc(比如退出全屏)就离开
      } else if (step && !popup) {
        e.preventDefault()
        go(idx + step)
      } else if (!step && !['Home', 'd', 'D', 'w', 'W', 'm', 'M'].includes(e.key)) return // 其余按键照常;这几个是课表的快捷键
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose, go, idx, qrOpen, boardOpen, room])

  useEffect(() => {
    curRef.current?.scrollIntoView({ block: 'nearest' })
  }, [idx])

  // ── 当前一部的详情(简介/热门标签)+ 制作声优;顺带预取后两部 ──
  useEffect(() => {
    if (!cur) return
    let alive = true
    setInfo('loading')
    fetchSubject(cur.id)
      .then((i) => {
        if (!alive) return
        setInfo(i)
        onSubjectInfo(i)
      })
      .catch(() => alive && setInfo('failed'))
    ;(async () => {
      for (const s of [cur, list[idx + 1], list[idx + 2]].filter(Boolean) as Show[]) {
        if (staff.has(s.id)) continue
        try {
          // 制作信息先出,声优随后;结果按条目存,翻走了也照收,不然翻回来就一直缺声优
          const put = (st: StaffInfo) => setStaff((m) => new Map(m).set(s.id, st))
          put(await fetchStaff(s.id, put))
          setNoStaff((m) => (m.has(s.id) ? new Set([...m].filter((x) => x !== s.id)) : m))
        } catch {
          setNoStaff((m) => new Set(m).add(s.id))
        }
        if (!alive) return
      }
    })()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur?.id, infoTry])

  // ── 好友的想看(bgm 公开收藏,24h 缓存) ──
  useEffect(() => {
    let alive = true
    ;(async () => {
      for (const u of friends) {
        let lib: Loaded<Set<number>> = 'failed'
        try {
          lib = new Set((await fetchFriendLibrary(u)).items.filter((it) => it.type === 1).map((it) => it.id))
        } catch {}
        if (!alive) return
        setFriendLibs((m) => ({ ...m, [u]: lib }))
      }
    })()
    return () => {
      alive = false
    }
  }, [friends])
  // 只看现在名单上的好友:删掉的人不再出现
  const friendWish = useMemo(() => {
    const m = new Map<number, string[]>()
    for (const u of friends) {
      const lib = friendLibs[u]
      if (lib instanceof Set) for (const id of lib) m.set(id, [...(m.get(id) ?? []), u])
    }
    return m
  }, [friends, friendLibs])
  const friendsLoading = friends.some((u) => (friendLibs[u] ?? 'loading') === 'loading')
  const friendsFailed = friends.filter((u) => friendLibs[u] === 'failed')

  // 主持人翻到哪部、按什么顺序,参与者的手机跟着走
  const orderKey = list.map((s) => s.id).join()
  useEffect(() => {
    if (room && cur) link.goto(cur.id, list.map((s) => s.id))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, cur?.id, orderKey])

  const openRoom = async () => {
    if (roomBusy) return
    setRoomBusy(true)
    setRoomErr(null)
    try {
      const votes = Object.fromEntries(list.flatMap((s) => (myMark(s.id) ? [[s.id, myMark(s.id)!]] : [])))
      const { code, hostKey, state } = await createRoom(season, list, hostNick, votes)
      const hr: HostRoom = { code, hostKey, season, nick: state.host }
      saveHostRoom(season, hr)
      setOpened(state)
      setRoom(hr)
    } catch (e) {
      setRoomErr(
        !(e instanceof RoomError) || e.status === 0
          ? t('无法连接房间，请检查网络连接后重试')
          : e.message === 'no room service'
            ? t('镜像站点不支持房间功能，请访问 bgmtimetable.com')
            : e.status === 429
              ? t('创建房间过于频繁，请稍后重试')
              : t('无法创建房间：{e}', { e: e.message }),
      )
    } finally {
      setRoomBusy(false)
    }
  }
  const endRoom = async () => {
    if (!room || roomBusy || !window.confirm(t('关闭房间？关闭后投票记录将被删除，无法恢复。'))) return
    setRoomBusy(true)
    setRoomErr(null)
    try {
      await closeRoom(room.code, room.hostKey)
      forgetRoom()
      setRoomErr(null) // 断开连接的通知可能先到,已经写了"房间已关闭"
    } catch (e) {
      // 凭据留着才能再关一次;只有确认房间已经不在了才清
      if (e instanceof RoomError && e.status === 404) forgetRoom()
      else setRoomErr(t('无法关闭房间，请检查网络连接后重试'))
    } finally {
      setRoomBusy(false)
    }
  }
  const copyLink = async () => {
    if (!room) return
    try {
      await navigator.clipboard.writeText(joinUrl(room.code))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      window.prompt(t('复制房间链接'), joinUrl(room.code))
    }
  }

  // 我的态度:本机讨论标记优先;没标过但追番状态已是想看(比如 bgm 同步来的)也算想看
  const myMark = (id: number): Vote | null => marks[id] ?? (tracking.status[id] === 'wish' ? 'wish' : null)
  const setMark = (id: number, v: Vote) => {
    const next = { ...marks }
    if (marks[id] === v) delete next[id]
    else next[id] = v
    setMarks(next)
    writeJson(marksKey(season), next)
    const nowWish = next[id] === 'wish'
    if (nowWish && tracking.status[id] !== 'wish') onSetStatus(id, 'wish')
    else if (!nowWish && tracking.status[id] === 'wish') onSetStatus(id, null)
    if (room) link.vote(id, next[id] ?? null) // 主持人自己的票也进房间,取消就撤回
  }

  const counts = useMemo(() => {
    const c = { wish: 0, maybe: 0, skip: 0, seen: 0 }
    for (const s of list) {
      const m = myMark(s.id)
      if (m) {
        c[m]++
        c.seen++
      }
    }
    return c
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, marks, tracking.status])

  const daysTo = daysToFirst(lineup, now)

  const staffLines = (id: number) => {
    const st = staff.get(id)
    if (!st) return null
    const rows: [string, string[]][] = [
      [t('制作公司'), st.studio],
      [t('导演'), st.director],
      [t('系列构成'), st.series],
      [t('人物设定'), st.chara],
    ]
    return (
      <>
        {rows.filter(([, v]) => v.length).map(([k, v]) => (
          <div key={k} className="dc-kv">
            <span className="k">{k}</span>
            <span className="v">{v.join(' · ')}</span>
          </div>
        ))}
        {st.actors.length > 0 && (
          <div className="dc-kv">
            <span className="k">{t('声优')}</span>
            <span className="v">{st.actors.slice(0, 8).map((a) => a.name).join(' · ')}</span>
          </div>
        )}
      </>
    )
  }

  /**
   * 一部作品所有人的票。有房间用房间里的票(主持人的也在里面),好友在 bgm 上的想看只列作参考;
   * 其中名字和房间里投过票的人相同的,就是本人,以现场的票为准。没有房间时只有我的标记和好友的想看。
   */
  const votesFor = (id: number): VoteNames => {
    const wishes = friendWish.get(id) ?? []
    if (room) {
      const tl = rs?.tally[String(id)] ?? { wish: [], maybe: [], skip: [] }
      const voted = new Set([...tl.wish, ...tl.maybe, ...tl.skip].map((n) => n.toLowerCase()))
      return { ...tl, ref: wishes.filter((u) => !voted.has(u.toLowerCase())) }
    }
    const v: VoteNames = { wish: [], maybe: [], skip: [] }
    const m = myMark(id)
    if (m) v[m].push(hostNick)
    v.wish.push(...wishes)
    return v
  }
  const board = useMemo(() => (boardOpen ? buildBoard(list, votesFor) : null), [boardOpen, list, rs, marks, friendWish, room]) // eslint-disable-line react-hooks/exhaustive-deps
  const detail = typeof info === 'object' ? info : null
  const boardTitle = t('{s} 新番投票结果', { s: fmtSeason(season) })
  const copyBoard = async () => {
    if (!board) return
    const text = boardText(board, boardTitle, list.length)
    try {
      await navigator.clipboard.writeText(text)
      setTextCopied(true)
      window.setTimeout(() => setTextCopied(false), 1500)
    } catch {
      window.prompt(t('复制以下文本'), text)
    }
  }
  const exportBoard = async () => {
    if (!board || exporting) return
    setExporting(true)
    try {
      downloadBlob(await renderBoardPng(board, boardTitle, list.length), `bangumi-${season}-consensus.png`)
    } catch {}
    setExporting(false)
  }

  return (
    <div className="stats-page discuss-page">
      <div className="st-head">
        <button className="iconbtn st-back" onClick={onClose}>
          ← {t('返回课表')}
        </button>
        <h2>{t('{s} 新番讨论会', { s: fmtSeason(season) })}</h2>
        <span className="sub">
          {t('共 {n} 部', { n: list.length })} · {t('已选择 {n} 部', { n: counts.seen })} · {t('想看 {a} · 观望 {b} · 跳过 {c}', { a: counts.wish, b: counts.maybe, c: counts.skip })}
          {daysTo ? ` · ${t('距首部开播 {n} 天', { n: daysTo })}` : ''}
          {room ? ` · ${t('房间 {code}', { code: room.code })}` : ''}
        </span>
        <button className="iconbtn st-refresh" onClick={() => setBoardOpen(true)}>
          {t('投票结果')}
        </button>
      </div>

      {cur && (
        <div className="dc-frame">
          <aside className="dc-agenda">
            <div className="dc-agenda-head">
              <span className="dc-pos">
                {idx + 1} / {list.length}
              </span>
              <span className="seg">
                {(
                  [
                    ['date', '按首播日期'],
                    ['wish', '按想看人数'],
                  ] as [SortKey, string][]
                ).map(([k, label]) => (
                  <button key={k} className={sort === k ? 'on' : ''} onClick={() => setSort(k)}>
                    {t(label)}
                  </button>
                ))}
              </span>
            </div>
            <div className="dc-agenda-list">
              {list.map((s, i) => {
                const m = myMark(s.id)
                const fw = friendWish.get(s.id) ?? []
                return (
                  <button key={s.id} ref={i === idx ? curRef : undefined} className={'dc-row' + (i === idx ? ' cur' : '') + (m ? ` m-${m}` : '')} onClick={() => go(i)} title={s.nameJp}>
                    {s.image ? <img className="th" src={s.image} loading="lazy" alt="" /> : <span className="th ph" />}
                    <span className="t">{displayName(s)}</span>
                    {rs && (rs.tally[String(s.id)]?.wish.length ?? 0) > 0 && <b className="rv">♡{rs.tally[String(s.id)].wish.length}</b>}
                    <span className="dots">
                      <i className={m ? `me ${m}` : 'me'} title={m ? t(VOTE_LABEL[m]) : ''} />
                      {friends.map((u) => (
                        <i key={u} className={fw.includes(u) ? 'wish' : ''} title={`${u}${fw.includes(u) ? ` · ${t('想看')}` : ''}`} />
                      ))}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="dc-agenda-foot">{t('按 ← → 键切换番剧。圆点依次表示我和好友的选择。')}</div>
          </aside>

          <section className="dc-focus">
            <div className="dc-top">
              {cur.image ? <img className="dc-cover" src={cur.image} alt="" /> : <span className="dc-cover ph">{displayName(cur).slice(0, 1)}</span>}
              <div className="dc-body">
                <h3 className="dc-title">{displayName(cur)}</h3>
                {subName(cur) && <div className="dc-sub">{subName(cur)}</div>}
                <div className="dc-meta">
                  <span>
                    <span className="k">{t('首播')}</span>
                    <span className="v">
                      {cur.firstAirDate ? `${md(cur.firstAirDate)} ${wdFull(isoWeekday(cur.firstAirDate))}` : t('日期待定')}
                      {cur.airHint?.includes('深夜') ? ` ${t('深夜')}` : ''}
                      {cur.web ? ` · ${t('网络放送')}` : ''}
                    </span>
                  </span>
                  <span>
                    <span className="k">{t('来源')}</span>
                    <span className="v">
                      {cur.sourceType ?? '—'}
                      {cur.epsTotal ? ` · ${t('全 {n} 话', { n: cur.epsTotal })}` : ''}
                    </span>
                  </span>
                  <span>
                    <span className="k">Bangumi</span>
                    <span className="v pink">{cur.wish !== undefined ? t('{n} 人想看', { n: fmtN(cur.wish) }) : '…'}</span>
                    {cur.ratingTotal ? <span className="v soft"> · {t('{n} 人评分', { n: cur.ratingTotal })}</span> : null}
                  </span>
                </div>
                {staffLines(cur.id) ?? <div className="dc-kv soft">{t(noStaff.has(cur.id) ? '无法加载制作和声优信息' : '正在加载制作和声优信息…')}</div>}
                {(cur.tags?.length || detail?.hotTags?.length) ? (
                  <div className="dc-tags">
                    {(cur.tags?.length ? cur.tags : (detail?.hotTags ?? []).slice(0, 6)).map((tag) => (
                      <span key={tag}>{tag}</span>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="dc-summary">
              {info === 'loading' ? '…' : info === 'failed' ? (
                <>
                  {t('无法加载简介')}{' '}
                  <button className="iconbtn" onClick={() => setInfoTry((n) => n + 1)}>
                    {t('重试')}
                  </button>
                </>
              ) : (
                info.summary || t('暂无简介')
              )}
            </div>

            <div className="dc-links">
              {cur.pvUrl && (
                <a href={cur.pvUrl} target="_blank" rel="noopener noreferrer">
                  ▶ PV
                </a>
              )}
              {cur.officialSite && (
                <a href={cur.officialSite} target="_blank" rel="noopener noreferrer">
                  {t('官网')}
                </a>
              )}
              <a href={`https://bgm.tv/subject/${cur.id}`} target="_blank" rel="noopener noreferrer">
                Bangumi
              </a>
              <a href={`https://search.bilibili.com/bangumi?keyword=${encodeURIComponent(cur.nameCn)}`} target="_blank" rel="noopener noreferrer">
                {t('哔哩哔哩番剧')}
              </a>
              <a href={`https://search.bilibili.com/all?keyword=${encodeURIComponent(cur.nameCn)}`} target="_blank" rel="noopener noreferrer">
                {t('哔哩哔哩搜索')}
              </a>
            </div>

            <div className="dc-bar">
              <span className="dc-me">
                <span className="k">{t('我的选择')}</span>
                {VOTES.map((m) => (
                  <button key={m} className={'dc-mark ' + m + (myMark(cur.id) === m ? ' on' : '')} onClick={() => setMark(cur.id, m)}>
                    {t(VOTE_LABEL[m])}
                  </button>
                ))}
              </span>
              <span className="dc-them">
                <span className="k">{t('参与者')}</span>
                {room ? (
                  <>
                    <span className="dc-room">
                      <button className="dc-qr-mini" onClick={() => setQrOpen(true)} title={t('扫描二维码进入房间')}>
                        <QrSvg text={joinUrl(room.code)} px={52} />
                      </button>
                      <b title={joinUrl(room.code)}>{room.code}</b>
                      <button className="iconbtn" onClick={copyLink} title={joinUrl(room.code)}>
                        {copied ? t('已复制') : t('复制链接')}
                      </button>
                      {link.status === 'off' ? (
                        <span className="soft">{t('连接已断开，正在重新连接…')}</span>
                      ) : link.stuck ? (
                        <span className="soft">{t('部分操作尚未送达，正在重试…')}</span>
                      ) : (
                        <span className="soft" title={rs?.online.join(' · ')}>
                          {rs ? t('{n} 人在线', { n: rs.online.length }) : '…'}
                        </span>
                      )}
                      <button className="iconbtn" disabled={roomBusy} onClick={endRoom}>
                        {t('关闭房间')}
                      </button>
                    </span>
                    {VOTES.map((v) => {
                      const names = rs?.tally[String(cur.id)]?.[v] ?? []
                      return (
                        <span key={v} className={`dc-pill ${v}`}>
                          {t(VOTE_LABEL[v])} {names.join(' · ') || '—'}
                        </span>
                      )
                    })}
                  </>
                ) : (
                  <button className="iconbtn" disabled={roomBusy} onClick={openRoom} title={t('创建房间后，参与者可通过链接投票，我的选择对房间内所有人可见')}>
                    {roomBusy ? '…' : t('创建房间')}
                  </button>
                )}
                {roomErr && <span className="soft">{roomErr}</span>}
                {friends.length > 0 ? (
                  <>
                    <span className="dc-pill wish">
                      {t('Bangumi 想看')} {(friendWish.get(cur.id) ?? []).join(' · ') || '—'}
                    </span>
                    {friendsLoading && <span className="soft">…</span>}
                    {friendsFailed.length > 0 && <span className="soft">{t('无法加载好友的收藏：{names}', { names: friendsFailed.join(' · ') })}</span>}
                  </>
                ) : (
                  !room && <span className="soft">{t('在“设置 > 好友”中添加好友后，可显示好友想看的番剧')}</span>
                )}
              </span>
              <span className="dc-nav">
                <button className="iconbtn" disabled={idx === 0} onClick={() => go(idx - 1)}>
                  ‹ {t('上一部')}
                </button>
                <button className="iconbtn accent" disabled={idx >= list.length - 1} onClick={() => go(idx + 1)}>
                  {t('下一部')} ›
                </button>
              </span>
            </div>
          </section>
        </div>
      )}
      {qrOpen && room && (
        <div className="dc-overlay" onClick={() => setQrOpen(false)}>
          <div className="dc-qr-big" onClick={(e) => e.stopPropagation()}>
            <QrSvg text={joinUrl(room.code)} px={320} />
            <div className="code">{room.code}</div>
            <div className="url">{joinUrl(room.code)}</div>
            <div className="soft">{t('扫描二维码或打开链接，输入昵称后即可投票')}</div>
          </div>
        </div>
      )}
      {boardOpen && board && (
        <div className="dc-overlay" onClick={() => setBoardOpen(false)}>
          <div className="dc-board" onClick={(e) => e.stopPropagation()}>
            <div className="dc-board-head">
              <h3>{boardTitle}</h3>
              <span className="sub">
                {board.people.length ? `${t('{n} 人参与：{names}', { n: board.people.length, names: board.people.join(' · ') })} · ` : ''}
                {t('已投票 {n} 部', { n: list.length - board.unvoted })} / {list.length}
              </span>
              <span className="dc-board-actions">
                <button className="iconbtn" onClick={copyBoard}>
                  {textCopied ? t('已复制') : t('复制文本')}
                </button>
                <button className="iconbtn" disabled={exporting} onClick={exportBoard}>
                  {exporting ? t('正在导出…') : t('导出图片')}
                </button>
                <button className="iconbtn" onClick={() => setBoardOpen(false)}>
                  {t('关闭')}
                </button>
              </span>
            </div>
            {board.rows.length === 0 && <div className="st-empty">{t('暂无投票')}</div>}
            {TIERS.map((tier) => {
              const rows = board.rows.filter((r) => r.tier === tier)
              if (!rows.length) return null
              return (
                <div key={tier}>
                  <h4>
                    {t(TIER_LABEL[tier])}
                    <b>{rows.length}</b>
                  </h4>
                  {rows.map((r) => (
                    <div key={r.show.id} className="dc-brow" onClick={() => { setBoardOpen(false); go(list.findIndex((s) => s.id === r.show.id)) }}>
                      <span className="t">{displayName(r.show)}</span>
                      {r.show.firstAirDate && <span className="d">{md(r.show.firstAirDate)}</span>}
                      {voteGroups(r.votes).map((g) => (
                        <span key={g.kind} className={`v ${g.kind}`}>
                          {t(KIND_LABEL[g.kind])} {g.names.join(' · ')}
                        </span>
                      ))}
                    </div>
                  ))}
                </div>
              )
            })}
            {friendsFailed.length > 0 && <div className="foot">{t('无法加载好友的收藏：{names}', { names: friendsFailed.join(' · ') })}</div>}
            <div className="foot">{board.unvoted ? t('未投票 {n} 部', { n: board.unvoted }) : ''}</div>
          </div>
        </div>
      )}
      <p className="pv-foot">
        {t(
          room
            ? '房间开启期间，我的选择对房间内所有人可见。“想看”将同步至 Bangumi 收藏。好友数据每日更新。'
            : '“想看”将同步至 Bangumi 收藏，“观望”和“跳过”仅保存在本机。好友数据每日更新。',
        )}
      </p>
    </div>
  )
}
