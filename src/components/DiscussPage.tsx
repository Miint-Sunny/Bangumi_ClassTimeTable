/**
 * 新番讨论会:几个人(腾讯会议里主持人共享屏幕)一部一部过一季的新番。三栏:
 * 左侧议程,当前行自动滚入;中间是当前一部的资料和外链(不内嵌视频);右侧每位参与者一行,看得出还差谁没投,
 * 底部是我的选择和翻页。翻页时三栏的位置都不变。
 *
 * 我的"想看"直接落到追番状态(随收藏同步到 bgm);"观望 / 跳过"只是讨论标记,存本机。
 * 开了房间后,我的选择同时作为主持人的票进房间,参与者用手机投票(见 lib/room.ts)。
 * 投票结果同时存一份在本机,房间关闭或到期后仍能查看(见 lib/results.ts)。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Settings, Show, Tracking, WatchStatus } from '../types'
import { fetchSubject, type SubjectInfo } from '../lib/api'
import { fetchFriendLibrary } from '../lib/friends'
import { fetchStaff, type StaffInfo } from '../lib/staff'
import { closeRoom, createRoom, hostSeat, RoomError, VOTE_LABEL, VOTES, type RoomState, type Vote } from '../lib/room'
import { joinUrl, loadHostRoom, saveHostRoom, type HostRoom } from '../lib/roomStore'
import { useRoom, type RoomConn } from '../lib/useRoom'
import { loadResults, NO_VOTES, resultBoard, saveResult, type SavedResult } from '../lib/results'
import { boardText, buildBoard, downloadBlob, renderBoardPng, type VoteNames } from '../lib/consensus'
import { fmtSeason, seasonStartOf } from '../lib/seasons'
import { daysToNext, type Lineup } from '../lib/discuss'
import { displayName, subName, t, wdFull } from '../lib/i18n'
import Dropdown from './Dropdown'
import { Dialog, InviteDialog, ResultTable, VotePanel, type Voter } from './DiscussParts'
import './discuss.css'
import { useKeys } from '../lib/keys'

interface Props {
  discussion: Lineup | null | undefined // undefined = 数据还没到;null = 两季都没有可讨论的
  tracking: Tracking
  settings: Settings
  friends: string[]
  hostNick: string // 主持人在房间里的名字(bgm 昵称或"主持人")
  now: number
  packed: Set<number> // 每日数据包收过的条目:缺封面或想看人数的,bgm 上当天也没有,不再询问
  onSetStatus: (id: number, s: WatchStatus | null) => void
  onSubjectInfo: (info: SubjectInfo) => void
  onClose: () => void
}

type SortKey = 'date' | 'wish'
/** 资料的三种状态分开:读取中、读到了、读不到 */
type Loaded<T> = T | 'loading' | 'failed'

const ONE_COLUMN = '(max-width: 860px)' // 与 discuss.css 的单栏断点一致
const LEAD_FACTS = 3 // 手机上封面右侧只放前三项(首播、来源、制作公司),其余在封面下方占整行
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
const fmtTime = (at: number) => {
  const d = new Date(at)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const fmtN = (n: number) => (n >= 10000 ? `${(n / 10000).toFixed(1)}w` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))

export default function DiscussPage({ discussion, ...rest }: Props) {
  if (discussion) return <Discussion key={discussion.season} season={discussion.season} shows={discussion.shows} {...rest} />
  return (
    <div className="discuss-page dq">
      <div className="dq-empty">
        {t(discussion === null ? '暂无可讨论的番剧' : '载入中…')}
        {discussion === null && (
          <button className="iconbtn dq-fill" onClick={rest.onClose}>
            {t('返回课表')}
          </button>
        )}
      </div>
    </div>
  )
}

function Discussion({ season, shows: lineup, tracking, settings, friends, hostNick, now, packed, onSetStatus, onSubjectInfo, onClose }: Omit<Props, 'discussion'> & Lineup) {
  const [sort, setSort] = useState<SortKey>('date')
  const [marks, setMarks] = useState<Record<number, Vote>>(() => readJson(marksKey(season), {}))
  const [curId, setCurId] = useState<number | null>(() => readJson<number | null>(posKey(season), null))
  const [info, setInfo] = useState<Loaded<SubjectInfo>>('loading')
  const [infoTry, setInfoTry] = useState(0) // 点"重试"加一
  const [staff, setStaff] = useState<Map<number, StaffInfo>>(new Map())
  const [noStaff, setNoStaff] = useState<Set<number>>(new Set()) // 接口没给出来的
  const [friendLibs, setFriendLibs] = useState<Record<string, Loaded<Set<number>>>>({}) // 好友 → 想看的条目
  const curRef = useRef<HTMLButtonElement>(null)
  const showRef = useRef<HTMLElement>(null)
  // ── 房间(手机投票):主持人本机存房间码 + hostKey ──
  const [room, setRoom] = useState<HostRoom | null>(() => loadHostRoom(season))
  const [opened, setOpened] = useState<RoomState | undefined>(undefined)
  const [roomBusy, setRoomBusy] = useState(false)
  const [roomErr, setRoomErr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [invite, setInvite] = useState<'new' | 'again' | null>(null) // new = 刚创建,窗口里多一个"开始讨论"
  const [results, setResults] = useState<SavedResult[]>(() => loadResults(season))
  const [picked, setPicked] = useState<string | null>(null) // 看哪一场的结果;null = 默认
  const [boardOpen, setBoardOpen] = useState(false)
  const [textCopied, setTextCopied] = useState(false)
  const [exporting, setExporting] = useState(false)

  const conn = useMemo<RoomConn | null>(() => (room ? { code: room.code, seat: hostSeat(room), hostKey: room.hostKey, initial: opened } : null), [room, opened])
  const forgetRoom = () => {
    setRoom(null)
    setInvite(null)
    setPicked(null)
    saveHostRoom(season, null)
  }
  const link = useRoom(conn, () => {
    forgetRoom()
    setRoomErr(t('房间已过期或已关闭'))
  })
  const rs = room ? link.state : null
  useEffect(() => {
    if (rs) setResults(saveResult(rs))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rs?.code, rs?.rev])

  // ── 每日数据包里还没有封面 / 想看人数的,逐条补(7 天缓存) ──
  const [extra, setExtra] = useState<Map<number, SubjectInfo>>(new Map())
  const shows = useMemo(
    () => (extra.size ? lineup.map((s) => ({ ...s, image: s.image ?? extra.get(s.id)?.image, wish: s.wish ?? extra.get(s.id)?.wish, epsTotal: s.epsTotal ?? extra.get(s.id)?.eps })) : lineup),
    [lineup, extra],
  )
  useEffect(() => {
    let alive = true
    ;(async () => {
      for (const s of lineup.filter((x) => (!x.image || x.wish === undefined) && !packed.has(x.id))) {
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

  // 页头有菜单展开、或上面盖着设置和关于时,按键是给它们的,这里不插手;后面的课表在讨论会页上不接按键
  useKeys((e) => {
    if (document.querySelector('.overlay, [aria-expanded="true"]')) return
    if (e.key === 'Escape') {
      if (invite) setInvite(null)
      else if (boardOpen) setBoardOpen(false)
      else if (!room) onClose() // 开着房间时不因为按了一下 Esc(比如退出全屏)就离开
      return true
    }
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!step || invite || boardOpen) return // 盖着邀请窗口或投票结果时不翻页
    e.preventDefault()
    go(idx + step)
    return true
  })

  // 名单滚到当前一部。不用 scrollIntoView:它会连外层一起滚动,单栏布局中名单在页面下方,打开时会停在页面中部
  useEffect(() => {
    const row = curRef.current?.getBoundingClientRect()
    const box = curRef.current?.parentElement
    if (!row || !box) return
    const { top, bottom } = box.getBoundingClientRect()
    if (row.top < top) box.scrollTop -= top - row.top
    else if (row.bottom > bottom) box.scrollTop += row.bottom - bottom
  }, [idx])

  // 换了一部:资料从头显示,单栏布局中页面也回到这一部的开头。首次打开时不滚动
  const shownId = useRef(cur?.id)
  useEffect(() => {
    if (shownId.current === cur?.id) return
    shownId.current = cur?.id
    showRef.current?.scrollTo(0, 0)
    if (window.matchMedia(ONE_COLUMN).matches) showRef.current?.scrollIntoView({ block: 'start' })
  }, [cur?.id])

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
      setInvite('new')
      setPicked(null)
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
    if (!room || roomBusy || !window.confirm(t('关闭房间？关闭后参与者无法继续投票，投票结果保留在本机。'))) return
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

  const done = list.filter((s) => (room ? rs?.tally[String(s.id)] : myMark(s.id))).length

  // 开季后几乎每天都有番剧开播,不再显示倒计时
  const daysTo = now < seasonStartOf(season) ? daysToNext(lineup, settings, now) : null

  const st = cur && staff.get(cur.id)
  /**
   * 一部作品所有人的票。有房间用房间里的票(主持人的也在里面),好友在 bgm 上的想看只列作参考;
   * 其中名字和房间里投过票的人相同的,就是本人,以现场的票为准。没有房间时只有我的标记和好友的想看。
   */
  const votesFor = (id: number): VoteNames => {
    const wishes = friendWish.get(id) ?? []
    if (room) {
      const tl = rs?.tally[String(id)] ?? NO_VOTES
      const voted = new Set([...tl.wish, ...tl.maybe, ...tl.skip].map((n) => n.toLowerCase()))
      return { ...tl, ref: wishes.filter((u) => !voted.has(u.toLowerCase())) }
    }
    const v: VoteNames = { wish: [], maybe: [], skip: [] }
    const m = myMark(id)
    if (m) v[m].push(hostNick)
    v.wish.push(...wishes)
    return v
  }
  // 看哪一场的结果:开着房间就是这间房,否则是最近留下的一场,都没有才是我自己的选择
  const LIVE = 'live'
  const past = results.filter((r) => r.code !== room?.code)
  const shownResult = picked ?? (room || !past.length ? LIVE : past[0].code)
  const saved = past.find((r) => r.code === shownResult)
  const total = saved ? saved.order.length : list.length
  const board = useMemo(
    () => (!boardOpen ? null : saved ? resultBoard(saved, (id) => list.find((s) => s.id === id)) : buildBoard(list, votesFor)),
    [boardOpen, saved, list, rs, marks, friendWish, room], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const detail = typeof info === 'object' ? info : null
  const boardTitle = t('{s} 新番投票结果', { s: fmtSeason(season) })
  const copyBoard = async () => {
    if (!board) return
    const text = boardText(board, boardTitle, total)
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
      downloadBlob(await renderBoardPng(board, boardTitle, total), `bangumi-${season}-consensus.png`)
    } catch {}
    setExporting(false)
  }

  const voters: Voter[] | null =
    rs && cur && rs.members.map((nick) => ({ nick, online: rs.online.includes(nick), vote: nick === rs.host ? myMark(cur.id) : (VOTES.find((v) => rs.tally[String(cur.id)]?.[v].includes(nick)) ?? null) }))
  const facts: [string, string | undefined][] = !cur
    ? []
    : [
        [
          t('首播'),
          [
            cur.firstAirDate ? `${md(cur.firstAirDate)} ${wdFull(isoWeekday(cur.firstAirDate))}${cur.airHint?.includes('深夜') ? ` ${t('深夜')}` : ''}` : t('日期待定'),
            cur.web && t('网络放送'),
            cur.early && t('{d} 先行放出', { d: md(cur.early) }),
          ]
            .filter(Boolean)
            .join(' · '),
        ],
        [t('来源'), [cur.sourceType, cur.epsTotal && t('全 {n} 话', { n: cur.epsTotal })].filter(Boolean).join(' · ')],
        [t('制作公司'), st?.studio.join(' · ')],
        [t('导演'), st?.director.join(' · ')],
        [t('系列构成'), st?.series.join(' · ')],
        [t('人物设定'), st?.chara.join(' · ')],
        [t('声优'), st?.actors.slice(0, 8).map((a) => a.name).join(' · ')],
        [t('标签'), (cur.tags?.length ? cur.tags : (detail?.hotTags ?? []).slice(0, 6)).join(' · ')],
        ['Bangumi', [cur.wish !== undefined && t('{n} 人想看', { n: fmtN(cur.wish) }), cur.ratingTotal && t('{n} 人评分', { n: cur.ratingTotal })].filter(Boolean).join(' · ')],
      ]
  const links: [string, string | undefined][] = !cur
    ? []
    : [
        ['PV', cur.pvUrl],
        [t('官网'), cur.officialSite],
        ['Bangumi', `https://bgm.tv/subject/${cur.id}`],
        [t('哔哩哔哩番剧'), `https://search.bilibili.com/bangumi?keyword=${encodeURIComponent(cur.nameCn)}`],
        [t('哔哩哔哩搜索'), `https://search.bilibili.com/all?keyword=${encodeURIComponent(cur.nameCn)}`],
      ]

  return (
    <div className="discuss-page dq">
      <header className="dq-head">
        <h2>{t('{s} 新番讨论会', { s: fmtSeason(season) })}</h2>
        <span className="dq-sub">
          {[t('共 {n} 部', { n: list.length }), t(room ? '已投票 {n} 部' : '已选择 {n} 部', { n: done }), daysTo && t('距下一部开播 {n} 天', { n: daysTo })].filter(Boolean).join(' · ')}
        </span>
        <span className="dq-sp" />
        {roomErr && (
          <span className="dq-err" role="alert">
            {roomErr}
          </span>
        )}
        {room ? (
          <span className="dq-room">
            <i className={'dq-lamp' + (link.status === 'off' ? ' off' : '')} />
            <span className="state" title={rs?.online.join(' · ')}>
              {link.status === 'off' ? t('连接已断开，正在重新连接…') : link.stuck ? t('部分操作尚未送达，正在重试…') : rs ? t('{n} 人在线', { n: rs.online.length }) : '…'}
            </span>
            <b>{room.code}</b>
            <button className="iconbtn" onClick={() => setInvite('again')}>
              {t('邀请')}
            </button>
            <button className="iconbtn" disabled={roomBusy} onClick={endRoom}>
              {t('关闭房间')}
            </button>
          </span>
        ) : (
          <button className="iconbtn accent" disabled={roomBusy} onClick={openRoom}>
            {roomBusy ? '…' : t('创建房间')}
          </button>
        )}
        <button className="iconbtn dq-fill" onClick={() => setBoardOpen(true)}>
          {t('投票结果')}
        </button>
      </header>

      {cur && (
        <div className="dq-main">
          <aside className="dq-box dq-agenda">
            <div className="dq-hd">
              <span className="dq-pos">
                {idx + 1} / {list.length}
              </span>
              <span className="seg">
                {(
                  [
                    ['date', '首播日期'],
                    ['wish', '想看人数'],
                  ] as [SortKey, string][]
                ).map(([k, label]) => (
                  <button key={k} className={sort === k ? 'on' : ''} onClick={() => setSort(k)}>
                    {t(label)}
                  </button>
                ))}
              </span>
            </div>
            <div className="dq-scroll">
              {list.map((s, i) => {
                const m = myMark(s.id)
                const n = votesFor(s.id).wish.length
                return (
                  <button key={s.id} ref={i === idx ? curRef : undefined} className={'dq-row' + (i === idx ? ' cur' : '')} onClick={() => go(i)} title={s.nameJp}>
                    <span className="i">{i + 1}</span>
                    <span className="t">{displayName(s)}</span>
                    {n > 0 && <span className="c">{t('{n} 人想看', { n })}</span>}
                    <i className={`dq-dot ${m ?? ''}`} title={t(m ? VOTE_LABEL[m] : '未选择')} />
                  </button>
                )
              })}
            </div>
          </aside>

          <section ref={showRef} className="dq-box dq-show">
            <div className="top">
              {cur.image ? <img className="dq-cover" src={cur.image} alt="" /> : <span className="dq-cover">{displayName(cur).slice(0, 1)}</span>}
              <div className="tx">
                <h3 className="dq-title">{displayName(cur)}</h3>
                {subName(cur) && <div className="dq-jp">{subName(cur)}</div>}
                <dl>
                  {facts.map(([k, v], i) =>
                    v ? (
                      <div key={k} className={i < LEAD_FACTS ? 'lead' : undefined}>
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ) : null,
                  )}
                </dl>
                {!st && <div className="dq-sub">{t(noStaff.has(cur.id) ? '无法加载制作和声优信息' : '正在加载制作和声优信息…')}</div>}
              </div>
            </div>
            <div key={cur.id} className="dq-summary">
              {info === 'loading' ? '…' : info === 'failed' ? (
                <>
                  {t('无法加载简介')}{' '}
                  <button className="iconbtn dq-fill" onClick={() => setInfoTry((n) => n + 1)}>
                    {t('重试')}
                  </button>
                </>
              ) : (
                info.summary || t('暂无简介')
              )}
            </div>
            <div className="dq-links">
              {links.map(([label, url]) =>
                url ? (
                  <a key={label} href={url} target="_blank" rel="noopener noreferrer">
                    {label}
                  </a>
                ) : null,
              )}
            </div>
          </section>

          <VotePanel
            voters={voters}
            mine={myMark(cur.id)}
            onVote={(v) => setMark(cur.id, v)}
            note={t(room ? '对房间内所有人可见。“想看”将同步至 Bangumi 收藏。' : '“想看”将同步至 Bangumi 收藏，其余仅保存在本机。')}
            friends={
              friends.length > 0 && (
                <div className="dq-friends">
                  <span className="dq-label">{t('Bangumi 想看')}</span>
                  {friendsLoading ? '…' : (friendWish.get(cur.id) ?? []).join(' · ') || '—'}
                  {friendsFailed.length > 0 && <span className="dq-label">{t('无法加载好友的收藏：{names}', { names: friendsFailed.join(' · ') })}</span>}
                </div>
              )
            }
          >
            <button className="iconbtn dq-fill" disabled={idx === 0} onClick={() => go(idx - 1)}>
              {t('上一部')}
            </button>
            <button className="iconbtn accent" disabled={idx >= list.length - 1} onClick={() => go(idx + 1)}>
              {t('下一部')}
            </button>
          </VotePanel>
        </div>
      )}

      {invite && room && <InviteDialog code={room.code} url={joinUrl(room.code)} online={rs?.online ?? []} copied={copied} fresh={invite === 'new'} onCopy={copyLink} onClose={() => setInvite(null)} />}

      {boardOpen && board && (
        <Dialog
          wide
          title={boardTitle}
          sub={[board.people.length && t('{n} 人参与', { n: board.people.length }), t('已投票 {n} 部', { n: total - board.unvoted }), !saved && friendsFailed.length && t('无法加载好友的收藏：{names}', { names: friendsFailed.join(' · ') })]
            .filter(Boolean)
            .join(' · ')}
          onClose={() => setBoardOpen(false)}
          actions={
            <>
              {past.length > 0 && (
                <Dropdown
                  className="dq-pick"
                  align="right"
                  title={t('选择场次')}
                  value={shownResult}
                  onChange={setPicked}
                  groups={[
                    {
                      options: [{ value: LIVE, label: t(room ? '当前房间' : '我的选择') }, ...past.map((r) => ({ value: r.code, label: fmtTime(r.at) }))],
                    },
                  ]}
                />
              )}
              <button className="iconbtn" onClick={copyBoard}>
                {textCopied ? t('已复制') : t('复制文本')}
              </button>
              <button className="iconbtn" disabled={exporting} onClick={exportBoard}>
                {exporting ? t('正在导出…') : t('导出图片')}
              </button>
            </>
          }
        >
          <ResultTable
            board={board}
            onPick={(id) => {
              const i = list.findIndex((s) => s.id === id)
              if (i < 0) return
              setBoardOpen(false)
              go(i)
            }}
          />
        </Dialog>
      )}
    </div>
  )
}
