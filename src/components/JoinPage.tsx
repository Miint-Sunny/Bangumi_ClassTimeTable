/**
 * 参与者的手机投票页(#join/房间码):填昵称进房,默认跟着主持人当前讲到的那部走;
 * 也可以打开全部番剧,补投错过的。关房后留在页面上的人能看到结果。
 * 不要账号:进房时拿到的凭据存本机,刷新或锁屏后直接回到房间;作品资料取自房间,不依赖这台手机的数据包。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Show } from '../types'
import { coverSrc, fetchSubject } from '../lib/api'
import { fetchBangumiData } from '../lib/bangumiData'
import { premiereText, seasonLineup } from '../lib/discuss'
import { fetchEnhance } from '../lib/merge'
import { joinRoom, RoomError, roomShows, roomState, VOTE_LABEL, VOTES, type RoomShow, type RoomState, type Vote } from '../lib/room'
import { joinCodeOf, loadNick, loadSeat, saveNick, saveSeat } from '../lib/roomStore'
import { useRoom, type RoomConn } from '../lib/useRoom'
import { TIER_LABEL, TIERS } from '../lib/consensus'
import { NO_VOTES, resultBoard } from '../lib/results'
import { displayName, subName, t } from '../lib/i18n'
import './discuss.css'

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
  const [final, setFinal] = useState<RoomState | null>(null) // 关房时最后一份票
  const [view, setView] = useState<'now' | 'list' | number>('now') // 跟随主持人 / 全部番剧 / 单独看某一部
  const [covers, setCovers] = useState<Map<number, string>>(new Map())

  const room = useRoom(conn, (why) => {
    if (why === 'closed') setFinal(room.state)
    setConn(null)
    saveSeat(code, null)
    setView('now')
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

  const now = rs?.current ?? null // 主持人讲到的那部
  const id = typeof view === 'number' ? view : now
  const showOf = (x: number) => shows.get(x) ?? asShow({ id: x, nameCn: '', nameJp: '' })
  const cur = useMemo(() => (id === null ? null : showOf(id)), [id, shows]) // eslint-disable-line react-hooks/exhaustive-deps
  const title = cur ? nameOf(cur) : ''
  const cover = cur?.image ?? (id !== null ? covers.get(id) : undefined)
  // 主持人翻到了我单独看的那部:回到跟随
  useEffect(() => {
    if (view === now) setView('now')
  }, [view, now])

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

  const order = rs?.order ?? []
  const myVote = (x: number): Vote | null => {
    const sending = room.unsent(x)
    if (sending !== undefined) return sending
    const tl = rs?.tally[String(x)]
    return (tl && conn && VOTES.find((v) => tl[v].includes(conn.seat.nick))) || null
  }
  const posOf = (x: number | null) => (x === null ? 0 : order.indexOf(x) + 1)
  const tally = (id !== null && rs?.tally[String(id)]) || NO_VOTES
  const waiting = (rs?.online ?? []).filter((n) => !VOTES.some((v) => tally[v].includes(n)))
  const voted = order.filter((x) => myVote(x)).length
  const nowRow = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (view === 'list') nowRow.current?.scrollIntoView({ block: 'center' })
  }, [view])

  const result = final && resultBoard(final, (x) => shows.get(x))
  useEffect(() => {
    document.title = `${result ? t('投票结果') : t('房间 {code}', { code })} · ${t('番组课表')}`
  }, [code, result])

  return (
    <div className="dq-phone">
      <a
        className="skip-link"
        href="#main-content"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('main-content')?.focus()
        }}
      >
        {t('跳至正文')}
      </a>
      <header>
        <h1>{result ? t('投票结果') : t('房间 {code}', { code })}</h1>
        <span className="dq-sub">{result ? t('房间已关闭') : rs ? (room.status === 'off' ? t('未连接') : t('{n} 人在线', { n: rs.online.length })) : ''}</span>
        <span className="dq-sp" />
        {conn && now !== null && (
          <button className="iconbtn dq-fill" onClick={() => setView(view === 'list' ? 'now' : 'list')}>
            {view === 'list' ? t('返回当前') : t('全部番剧')}
          </button>
        )}
        {!conn && (
          <button className="iconbtn" onClick={onClose}>
            {t('返回课表')}
          </button>
        )}
      </header>

      <main id="main-content" className="dq-phone-main" tabIndex={-1}>
      {result && result.rows.length > 0 ? (
        <div className="dq-box dq-plist">
          {TIERS.map((tier) => {
            const rows = result.rows.filter((r) => r.tier === tier)
            if (!rows.length) return null
            return (
              <div key={tier}>
                <div className="sec">
                  {t(TIER_LABEL[tier])} <b>{rows.length}</b>
                </div>
                {rows.map((r) => (
                  <div key={r.show.id} className="dq-row">
                    <Cover src={r.show.image} name={nameOf(r.show)} width="28px" />
                    <span className="t">{nameOf(r.show)}</span>
                    <span className="v">{VOTES.filter((v) => r.votes[v].length).map((v) => `${t(VOTE_LABEL[v])} ${r.votes[v].length}`).join(' · ')}</span>
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      ) : !conn ? (
        <div className="dq-box dq-join">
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
              <button className="iconbtn accent go" disabled={!nick.trim() || busy} onClick={submit}>
                {busy ? '…' : t('进入房间')}
              </button>
            </>
          )}
          {err && (
            <div className="dq-err" role="alert">
              {err}
            </div>
          )}
          {mine && (
            <>
              <div className="dq-err" role="alert">
                {t('昵称“{nick}”已被使用。如果是你之前在此房间使用的昵称，可以继续使用；否则请更换昵称。', { nick: mine })}
              </div>
              <button className="iconbtn dq-fill" disabled={busy} onClick={() => void enter({ nick: mine, takeover: true })}>
                {t('继续使用此昵称')}
              </button>
            </>
          )}
          {!ended && <div className="dq-label">{t('无需登录。昵称和投票对房间内所有人可见，房间 24 小时无活动后自动删除。')}</div>}
        </div>
      ) : view === 'list' ? (
        <div className="dq-box dq-plist">
          <div className="dq-hd">
            <span>{t('我的投票')}</span>
            <span className="dq-count">{t('已投票 {a} 部，未投票 {b} 部', { a: voted, b: order.length - voted })}</span>
          </div>
          {order.map((x, i) => {
            const v = myVote(x)
            const s = showOf(x)
            return (
              <button key={x} ref={x === now ? nowRow : undefined} className={'dq-row' + (x === now ? ' cur' : '')} onClick={() => setView(x === now ? 'now' : x)}>
                <Cover src={s.image ?? covers.get(x)} name={nameOf(s)} width="28px" />
                <span className="t">{nameOf(s) || '…'}</span>
                {v ? (
                  <span className="v">
                    <i className={`dq-dot ${v}`} />
                    {t(VOTE_LABEL[v])}
                  </span>
                ) : (
                  i < posOf(now) - 1 && <span className="v missed">{t('未投票')}</span>
                )}
              </button>
            )
          })}
        </div>
      ) : !cur ? (
        <div className="dq-box dq-empty">{t('正在等待主持人开始…')}</div>
      ) : (
        <>
          {typeof view === 'number' && now !== null && (
            <div className="dq-back">
              {t('主持人正在讨论第 {i} 部', { i: posOf(now) })}
              <button className="iconbtn" onClick={() => setView('now')}>
                {t('前往')}
              </button>
            </div>
          )}
          <div className="dq-box dq-card">
            <div className="info">
              <Cover src={cover} name={title} width="150px" />
              <div>
                <div className="dq-pos">{posOf(id) > 0 ? t('第 {i} 部，共 {n} 部', { i: posOf(id), n: order.length }) : ''}</div>
                <h2 className="dq-title">{title || '…'}</h2>
                {title && subName(cur) && <div className="dq-sub jp">{subName(cur)}</div>}
                {title && (
                  <div className="dq-sub">
                    {[
                      premiereText(cur),
                      cur.web && t('网络放送'),
                      cur.sourceType,
                      cur.wish !== undefined && t('{n} 人想看', { n: cur.wish }),
                    ]
                      .filter(Boolean)
                      .map((x) => (
                        <div key={String(x)}>{x}</div>
                      ))}
                  </div>
                )}
              </div>
            </div>
            <div className="dq-btns">
              {VOTES.map((v) => (
                <button key={v} className={`dq-vote ${v}${myVote(id!) === v ? ' on' : ''}`} aria-pressed={myVote(id!) === v} onClick={() => vote(v)}>
                  {t(VOTE_LABEL[v])}
                </button>
              ))}
            </div>
            {(room.status === 'off' || room.stuck) && (
              <div className="dq-err" role="status">
                {t(room.status === 'off' ? '连接已断开，正在重新连接…' : '投票尚未送达，正在重试…')}
              </div>
            )}
            <dl>
              {[...VOTES.map((v) => [t(VOTE_LABEL[v]), tally[v]] as const), [t('未投票'), waiting] as const].map(([k, names]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{names.join(' · ')}</dd>
                </div>
              ))}
            </dl>
          </div>
        </>
      )}
      </main>
    </div>
  )
}

const nameOf = (s: Show) => (s.nameCn || s.nameJp ? displayName(s) : '')
const Cover = ({ src, name, width }: { src?: string; name: string; width: string }) =>
  src ? <img className="dq-cover" loading="lazy" alt="" {...coverSrc(src, width)} /> : <span className="dq-cover">{name.slice(0, 1)}</span>
