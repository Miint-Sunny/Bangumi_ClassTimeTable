/**
 * 参与者的手机投票页(#join/房间码):填昵称进房,页面跟着主持人当前讲到的那部走,
 * 一屏只有封面、标题、首播信息和 想看 / 观望 / 跳过 三个大按钮,能看到大家的票。
 * 不要账号:进房时拿到的凭据存本机,刷新或锁屏后直接回到房间;作品资料取自房间,不依赖这台手机的数据包。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Show } from '../types'
import { fetchSubject } from '../lib/api'
import { fetchBangumiData } from '../lib/bangumiData'
import { seasonLineup } from '../lib/discuss'
import { fetchEnhance } from '../lib/merge'
import { joinRoom, RoomError, roomShows, roomState, VOTE_LABEL, VOTES, type RoomShow, type Vote } from '../lib/room'
import { joinCodeOf, loadNick, loadSeat, saveNick, saveSeat } from '../lib/roomStore'
import { useRoom, type RoomConn } from '../lib/useRoom'
import { displayName, subName, t, wdFull } from '../lib/i18n'

const isoWeekday = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return wd === 0 ? 7 : wd
}
const md = (iso: string) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`
const asShow = (s: RoomShow): Show => ({ periodDays: 7, sites: [], fromCalendar: false, ...s })

/** 房间码取自地址;在同一个标签页改开另一个邀请链接时整页重来 */
export default function JoinPage({ onClose }: { onClose: () => void }) {
  const [code, setCode] = useState(() => joinCodeOf(location.hash))
  useEffect(() => {
    const read = () => location.hash.startsWith('#join') && setCode(joinCodeOf(location.hash))
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  return <JoinRoom key={code} code={code} onClose={onClose} />
}

const explain = (e: unknown): string => {
  if (!(e instanceof RoomError) || e.status === 0) return t('无法连接房间，请检查网络连接后重试')
  if (e.message === 'no room service') return t('镜像站点不支持房间功能，请访问 bgmtimetable.com')
  if (e.status === 404 || e.message === 'bad path') return t('房间不存在或已过期')
  if (e.status === 429) return t('房间人数已满')
  return t('无法连接房间：{e}', { e: e.message })
}

/** 作品资料:开房时存在房间里;改版前的页面开的房间没有,用本站的数据包 */
async function lineupOf(code: string, season: string): Promise<RoomShow[]> {
  const list = await roomShows(code)
  if (list.length) return list
  const [bd, enh] = await Promise.all([fetchBangumiData(), fetchEnhance()])
  return seasonLineup({ bd, enh }, season)?.shows ?? []
}

const SETTLE_MS = 500 // 主持人刚翻页时,手指可能正要按上一部的按钮

function JoinRoom({ code, onClose }: { code: string; onClose: () => void }) {
  const [nick, setNick] = useState(() => loadSeat(code)?.nick ?? loadNick())
  const [conn, setConn] = useState<RoomConn | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [mine, setMine] = useState<string | null>(null) // 昵称已被占用、但原来那台设备不在线:可能就是本人
  const [ended, setEnded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [shows, setShows] = useState<Map<number, Show>>(new Map())
  const [covers, setCovers] = useState<Map<number, string>>(new Map())

  const room = useRoom(conn, (why) => {
    setConn(null)
    saveSeat(code, null)
    setEnded(why === 'closed')
    setErr(why === 'closed' ? t('房间已关闭') : t('此昵称已在其他设备上使用，请重新进入房间'))
  })
  const rs = conn ? room.state : null

  const enter = async (who: Parameters<typeof joinRoom>[1]) => {
    if (busy) return
    setBusy(true)
    setErr(null)
    setMine(null)
    try {
      const { seat, state } = await joinRoom(code, who)
      saveSeat(code, seat)
      saveNick(seat.nick)
      setNick(seat.nick)
      setConn({ code, seat, initial: state })
    } catch (e) {
      if (e instanceof RoomError && e.message === 'nick taken') {
        if (e.data.free) setMine(who.nick)
        else setErr(t('昵称“{nick}”已被使用，请更换昵称', { nick: who.nick }))
      } else {
        setErr(explain(e))
        if (e instanceof RoomError && e.status === 404) {
          setEnded(true)
          saveSeat(code, null)
        }
      }
    } finally {
      setBusy(false)
    }
  }
  const submit = () => {
    const seat = loadSeat(code)
    if (nick.trim()) void enter(seat?.nick === nick.trim() ? seat : { nick: nick.trim() })
  }

  // 打开页面:进过这间房就直接回去;没进过先看房间还在不在,免得填完昵称才知道
  useEffect(() => {
    const seat = loadSeat(code)
    if (seat) void enter(seat)
    else
      roomState(code).catch((e) => {
        setErr(explain(e))
        setEnded(e instanceof RoomError && (e.status === 404 || e.message === 'bad path'))
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code])

  // 作品资料取一次就够
  const season = conn?.initial?.season
  useEffect(() => {
    if (season === undefined) return
    let alive = true
    let timer = 0
    const get = () =>
      lineupOf(code, season)
        .then((list) => alive && setShows(new Map(list.map((s) => [s.id, asShow(s)]))))
        .catch(() => {
          if (alive) timer = window.setTimeout(get, 3000)
        })
    void get()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [season, code])

  const id = rs?.current ?? null
  const cur = useMemo(() => (id === null ? null : (shows.get(id) ?? asShow({ id, nameCn: '', nameJp: '' }))), [id, shows])
  const title = cur && (cur.nameCn || cur.nameJp) ? displayName(cur) : ''
  const cover = cur?.image ?? (id !== null ? covers.get(id) : undefined)

  // 开房时还没有封面的,自己补一下(7 天缓存)
  useEffect(() => {
    if (id === null || !shows.has(id) || cover) return
    let alive = true
    fetchSubject(id)
      .then((i) => alive && i.image && setCovers((m) => new Map(m).set(id, i.image!)))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [id, shows, cover])

  const switchedAt = useRef(0)
  useEffect(() => {
    switchedAt.current = Date.now()
  }, [id])
  const vote = (v: Vote) => {
    if (id !== null && Date.now() - switchedAt.current > SETTLE_MS) room.vote(id, v)
  }

  const tally = id !== null ? rs?.tally[String(id)] : undefined
  const saved = tally && conn ? (VOTES.find((v) => tally[v].includes(conn.seat.nick)) ?? null) : null
  const sending = id !== null ? room.unsent(id) : undefined
  const myVote = sending === undefined ? saved : sending
  const pos = rs && id !== null ? rs.order.indexOf(id) + 1 : 0

  return (
    <div className="join-page">
      <div className="jp-head">
        <span className="jp-code">{t('房间 {code}', { code })}</span>
        {rs && <span className="soft">{room.status === 'off' ? t('未连接') : t('{n} 人在线', { n: rs.online.length })}</span>}
      </div>

      {!conn ? (
        <div className="jp-card jp-form">
          {!ended && (
            <>
              <label htmlFor="jp-nick">{t('昵称')}</label>
              <input
                id="jp-nick"
                value={nick}
                maxLength={16}
                placeholder={t('最多 16 个字符')}
                autoComplete="nickname"
                onChange={(e) => {
                  setNick(e.target.value)
                  setMine(null)
                }}
                onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && submit()}
                autoFocus
              />
              <button className="iconbtn accent jp-big" disabled={!nick.trim() || busy} onClick={submit}>
                {busy ? '…' : t('进入房间')}
              </button>
            </>
          )}
          {err && (
            <div className="jp-err" role="alert">
              {err}
            </div>
          )}
          {mine && (
            <>
              <div className="jp-err" role="alert">
                {t('昵称“{nick}”已被使用。如果是你之前在此房间使用的昵称，可以继续使用；否则请更换昵称。', { nick: mine })}
              </div>
              <button className="iconbtn" disabled={busy} onClick={() => void enter({ nick: mine, takeover: true })}>
                {t('继续使用此昵称')}
              </button>
            </>
          )}
          {!ended && <div className="soft">{t('无需登录。昵称和投票对房间内所有人可见，房间 24 小时无活动后自动删除。')}</div>}
        </div>
      ) : !cur ? (
        <div className="jp-card jp-wait">{t('正在等待主持人开始…')}</div>
      ) : (
        <div className="jp-card jp-show">
          <div className="jp-pos">{pos > 0 ? t('第 {i} 部，共 {n} 部', { i: pos, n: rs!.order.length }) : ''}</div>
          {cover ? <img className="jp-cover" src={cover} alt="" /> : <div className="jp-cover ph">{title.slice(0, 1)}</div>}
          <div className="jp-title">{title || '…'}</div>
          {title && subName(cur) && <div className="jp-sub">{subName(cur)}</div>}
          {title && (
            <div className="jp-meta">
              {cur.firstAirDate ? `${md(cur.firstAirDate)} ${wdFull(isoWeekday(cur.firstAirDate))}${cur.airHint?.includes('深夜') ? ` ${t('深夜')}` : ''}` : t('日期待定')}
              {cur.web ? ` · ${t('网络放送')}` : ''}
              {cur.sourceType ? ` · ${cur.sourceType}` : ''}
              {cur.wish !== undefined ? ` · ${t('{n} 人想看', { n: cur.wish })}` : ''}
            </div>
          )}
          <div className="jp-votes">
            {VOTES.map((v) => (
              <button key={v} className={`jp-vote ${v}${myVote === v ? ' on' : ''}`} aria-pressed={myVote === v} onClick={() => vote(v)}>
                {t(VOTE_LABEL[v])}
                <b>{tally?.[v].length ?? 0}</b>
              </button>
            ))}
          </div>
          {room.status === 'off' ? (
            <div className="jp-err" role="status">
              {t('连接已断开，正在重新连接…')}
            </div>
          ) : room.stuck ? (
            <div className="jp-err" role="status">
              {t('投票尚未送达，正在重试…')}
            </div>
          ) : null}
          <div className="jp-names">
            {VOTES.map((v) =>
              tally?.[v].length ? (
                <div key={v}>
                  <span className={`jp-dot ${v}`} />
                  {tally[v].join(' · ')}
                </div>
              ) : null,
            )}
          </div>
        </div>
      )}

      <button className="iconbtn jp-back" onClick={onClose}>
        {t('返回课表')}
      </button>
    </div>
  )
}
