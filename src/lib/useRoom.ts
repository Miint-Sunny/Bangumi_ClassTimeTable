/** 两个页面共用:连上一间房,拿到最新状态,排队送出翻页和投票 */
import { useEffect, useReducer, useRef } from 'react'
import { Outbox, RoomLink, setCurrent, voteRoom, type LinkStatus, type RoomState, type Vote } from './room'
import type { Seat } from './roomStore'

export interface RoomConn {
  code: string
  seat: Seat
  hostKey?: string // 有它才能翻页
  initial?: RoomState // 开房、进房时已经拿到的状态
}
type Op = { id: number; v: Vote | null } | { id: number; order: number[] }

export interface RoomHandle {
  state: RoomState | null
  status: LinkStatus
  /** 有操作重试过仍未送达 */
  stuck: boolean
  /** 某部番还没送达的投票;没有则为 undefined */
  unsent: (id: number) => Vote | null | undefined
  vote: (id: number, v: Vote | null) => void
  goto: (id: number, order: number[]) => void
}

/** onEnd:closed = 房间已关闭或到期;moved = 凭据失效(昵称已在别的设备上继续使用) */
export function useRoom(conn: RoomConn | null, onEnd: (why: 'closed' | 'moved') => void): RoomHandle {
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const live = useRef<{ link: RoomLink; out: Outbox<Op> } | null>(null)
  const end = useRef(onEnd)
  end.current = onEnd

  useEffect(() => {
    if (!conn) return
    const { code, seat, hostKey } = conn
    const out = new Outbox<Op>(
      async (_, op, seq) => {
        try {
          link.push('order' in op ? await setCurrent(code, hostKey!, op.id, op.order, seq) : await voteRoom(code, seat, op.id, op.v, seq))
        } catch (e) {
          link.probe()
          throw e
        }
      },
      redraw,
      (_, e) => {
        if (e.status === 404 || e.status === 403) end.current(e.status === 404 ? 'closed' : 'moved')
      },
    )
    const link = new RoomLink(code, seat, {
      change: () => {
        if (out.fails && link.status === 'on') out.kick()
        redraw()
      },
      gone: () => end.current('closed'),
    })
    live.current = { link, out }
    if (conn.initial) link.push(conn.initial)
    link.start()
    return () => {
      live.current = null
      link.stop()
      out.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn?.code, conn?.seat.token])

  const { link, out } = (conn && live.current) || {}
  return {
    state: link?.state ?? null,
    status: link?.status ?? 'connecting',
    stuck: (out?.fails ?? 0) > 1,
    unsent: (id) => (out?.pending.get(`vote:${id}`) as { v: Vote | null } | undefined)?.v,
    vote: (id, v) => live.current?.out.set(`vote:${id}`, { id, v }),
    goto: (id, order) => live.current?.out.set('current', { id, order }),
  }
}
