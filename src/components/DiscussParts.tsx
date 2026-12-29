/** 讨论会页的三块:右侧投票栏、邀请窗口、投票结果。只负责显示,数据和操作都由 DiscussPage 传入 */
import { useEffect, useRef, type ReactNode } from 'react'
import { KIND_LABEL, TIER_LABEL, TIERS, type Board } from '../lib/consensus'
import { displayName, t } from '../lib/i18n'
import { QrSvg } from '../lib/qr'
import { VOTE_LABEL, VOTES, type Vote } from '../lib/room'
import { observeStickyOffset } from '../lib/stickyOffset'
import { md } from '../lib/time'
import { useDialogFocus } from '../lib/useDialogFocus'

export interface Voter {
  nick: string
  vote: Vote | null
  online: boolean
}

/** 在场的按进房顺序,位置固定;已离开且没投这一部的排到最后,不计入应投人数 */
export function arrangeVoters(voters: Voter[]): { rows: Voter[]; voted: number; expected: number } {
  const here = voters.filter((v) => v.online || v.vote)
  return { rows: [...here, ...voters.filter((v) => !v.online && !v.vote)], voted: here.filter((v) => v.vote).length, expected: here.length }
}

export function VotePanel({ voters, mine, onVote, friends, note, children }: {
  voters: Voter[] | null // null = 没有房间
  mine: Vote | null
  onVote: (v: Vote) => void
  friends: ReactNode
  note: string
  children: ReactNode // 翻页按钮
}) {
  const v = voters && arrangeVoters(voters)
  return (
    <aside className="dq-box dq-votes" aria-label={t('投票')}>
      <div className="dq-hd">
        <span>{t('投票')}</span>
        {v && (
          <span className="dq-count">
            {v.voted} / {v.expected}
          </span>
        )}
      </div>
      <div className="dq-scroll">
        {v?.rows.map((p) => (
          <div key={p.nick} className={'dq-voter' + (p.vote ? '' : ' none')}>
            <span className="who">{p.nick}</span>
            <span className="v">
              {p.vote && <i className={`dq-dot ${p.vote}`} />}
              {t(p.vote ? VOTE_LABEL[p.vote] : p.online ? '未投票' : '离线')}
            </span>
          </div>
        ))}
        {!v && <div className="dq-empty">{t('创建房间后，参与者可通过链接投票')}</div>}
        {friends}
      </div>
      <div className="dq-mine">
        <span className="dq-label">{t('我的选择')}</span>
        <div className="dq-btns">
          {VOTES.map((k) => (
            <button key={k} className={`dq-vote ${k}${mine === k ? ' on' : ''}`} aria-pressed={mine === k} onClick={() => onVote(k)}>
              {t(VOTE_LABEL[k])}
            </button>
          ))}
        </div>
        <span className="dq-label">{note}</span>
      </div>
      <div className="dq-nav">{children}</div>
    </aside>
  )
}

export function Dialog({ title, sub, actions, wide, onClose, children }: { title: string; sub?: string; actions?: ReactNode; wide?: boolean; onClose: () => void; children: ReactNode }) {
  const dialogRef = useDialogFocus(onClose)
  return (
    <div className="dq-mask" ref={dialogRef} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'dq-dialog' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="dq-dialog-hd">
          <h3>{title}</h3>
          {sub && <span className="dq-sub">{sub}</span>}
          <span className="dq-sp" />
          {actions}
          <button className="iconbtn" onClick={onClose}>
            {t('关闭')}
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function InviteDialog({ code, url, online, copied, fresh, onCopy, onClose }: {
  code: string
  url: string
  online: string[]
  copied: boolean
  fresh: boolean // 刚创建:给出"开始讨论"
  onCopy: () => void
  onClose: () => void
}) {
  return (
    <Dialog title={t('邀请参与者')} onClose={onClose}>
      <div className="dq-invite">
        <div className="qr">
          <QrSvg text={url} px={260} />
          <div className="code">{code}</div>
          <div className="dq-sub">{url.replace(/^https?:\/\//, '')}</div>
        </div>
        <div className="who">
          <div className="dq-hd">{t('已进入 {n} 人', { n: online.length })}</div>
          <div className="dq-scroll">
            {online.map((n) => (
              <div key={n} className="dq-voter">
                {n}
              </div>
            ))}
          </div>
          <div className="ft">
            <button className="iconbtn dq-fill" onClick={onCopy}>
              {copied ? t('已复制') : t('复制链接')}
            </button>
            {fresh && (
              <button className="iconbtn accent" onClick={onClose}>
                {t('开始讨论')}
              </button>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  )
}

/** 每档一列、一部一行。全员想看的只写人数,名字都一样 */
export function ResultTable({ board, onPick }: { board: Board; onPick?: (id: number) => void }) {
  const tableRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = tableRef.current
    if (!el) return
    const obs = observeStickyOffset(el)
    return () => obs.disconnect()
  }, [board.rows.length])
  if (!board.rows.length) return <div className="dq-empty">{t('暂无投票')}</div>
  return (
    <div className="dq-table" ref={tableRef}>
      <div className="tr th">
        <span>{t('番剧')}</span>
        <span>{t('首播')}</span>
        {VOTES.map((k) => (
          <span key={k}>{t(VOTE_LABEL[k])}</span>
        ))}
      </div>
      {TIERS.map((tier) => {
        const rows = board.rows.filter((r) => r.tier === tier)
        if (!rows.length) return null
        return (
          <div key={tier}>
            <div className="sec">
              {t(TIER_LABEL[tier])} <b>{rows.length}</b>
            </div>
            {rows.map((r) => (
              <button key={r.show.id} className="tr" disabled={!onPick} onClick={() => onPick?.(r.show.id)}>
                <span>
                  {displayName(r.show)}
                  {r.votes.ref?.length ? <em>{`${t(KIND_LABEL.ref)} ${r.votes.ref.join(' · ')}`}</em> : null}
                </span>
                <span className="soft">{r.show.firstAirDate ? md(r.show.firstAirDate) : ''}</span>
                {VOTES.map((k) => (
                  <span key={k}>{k === 'wish' && r.votes.wish.length === board.people.length && board.people.length > 1 ? t('{n} 人', { n: board.people.length }) : r.votes[k].join(' · ')}</span>
                ))}
              </button>
            ))}
          </div>
        )
      })}
    </div>
  )
}
