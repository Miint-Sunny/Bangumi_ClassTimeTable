/**
 * 投票结果:把讨论会里每部作品的票分层排序,并导出成纯文本(发群)
 * 或 PNG 图片(canvas 绘制,不含封面——封面图跨域会污染画布)。
 */
import type { Show } from '../types'
import { displayName, t } from './i18n'

export interface VoteNames {
  wish: string[]
  maybe: string[]
  skip: string[]
  /** 好友在 bgm 上的想看。认不出他在房间里用什么昵称,只列出来参考,不算票 */
  ref?: string[]
}
export type Tier = 'all' | 'some' | 'maybe' | 'skip'
export interface BoardRow {
  show: Show
  votes: VoteNames
  tier: Tier
}
export interface Board {
  rows: BoardRow[]
  unvoted: number
  people: string[]
}

export const TIERS: Tier[] = ['all', 'some', 'maybe', 'skip']
export const TIER_LABEL: Record<Tier, string> = { all: '全员想看', some: '部分想看', maybe: '观望', skip: '跳过' }
type Kind = 'wish' | 'maybe' | 'skip' | 'ref'
const KINDS: Kind[] = ['wish', 'maybe', 'skip', 'ref']
export const KIND_LABEL: Record<Kind, string> = { wish: '想看', maybe: '观望', skip: '跳过', ref: 'Bangumi 想看' }

const md = (iso?: string) => (iso ? `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}` : '')

export function buildBoard(list: Show[], votesFor: (id: number) => VoteNames): Board {
  const rows: BoardRow[] = []
  const people = new Set<string>()
  let unvoted = 0
  for (const show of list) {
    const v = votesFor(show.id)
    if (v.wish.length + v.maybe.length + v.skip.length === 0) {
      unvoted++
      continue
    }
    for (const k of ['wish', 'maybe', 'skip'] as const) v[k].forEach((p) => people.add(p))
    const tier: Tier = v.wish.length >= 2 && v.maybe.length + v.skip.length === 0 ? 'all' : v.wish.length >= 1 ? 'some' : v.maybe.length >= 1 ? 'maybe' : 'skip'
    rows.push({ show, votes: v, tier })
  }
  const order: Record<Tier, number> = { all: 0, some: 1, maybe: 2, skip: 3 }
  rows.sort(
    (a, b) =>
      order[a.tier] - order[b.tier] ||
      b.votes.wish.length - a.votes.wish.length ||
      b.votes.maybe.length - a.votes.maybe.length ||
      a.votes.skip.length - b.votes.skip.length ||
      displayName(a.show).localeCompare(displayName(b.show)),
  )
  return { rows, unvoted, people: [...people] }
}

/** 一部番里有内容的几档,按固定顺序 */
export const voteGroups = (v: VoteNames) => KINDS.flatMap((kind) => (v[kind]?.length ? [{ kind, names: v[kind]! }] : []))

const voteLine = (v: VoteNames) =>
  voteGroups(v)
    .map((g) => `${t(KIND_LABEL[g.kind])}:${g.names.join(' · ')}`)
    .join(' | ')

export interface VotePiece {
  kind: Kind
  text: string
  x: number
}
/** 图片里一部番的票排成几行:一行放得下就并排,放不下就每档各起一行、名字折行,一个也不省略 */
export function layoutVotes(v: VoteNames, measure: (text: string) => number, maxW: number): VotePiece[][] {
  const groups = voteGroups(v)
  const inline: VotePiece[] = []
  let x = 0
  for (const g of groups) {
    const text = `${t(KIND_LABEL[g.kind])} ${g.names.join(' · ')}`
    inline.push({ kind: g.kind, text, x })
    x += measure(text) + 18
  }
  if (x - 18 <= maxW) return inline.length ? [inline] : []
  return groups.flatMap((g) => {
    const lines = [`${t(KIND_LABEL[g.kind])} ${g.names[0]}`]
    for (const name of g.names.slice(1)) {
      const longer = `${lines.at(-1)} · ${name}`
      if (measure(longer) <= maxW) lines[lines.length - 1] = longer
      else lines.push(name)
    }
    return lines.map((text) => [{ kind: g.kind, text, x: 0 }])
  })
}

/** 发群用的纯文本 */
export function boardText(board: Board, title: string, total: number): string {
  const lines: string[] = [title]
  if (board.people.length) lines.push(t('{n} 人参与：{names}', { n: board.people.length, names: board.people.join(' · ') }))
  lines.push(t('已投票 {n} 部', { n: total - board.unvoted }) + ` / ${total}`, '')
  for (const tier of TIERS) {
    const rows = board.rows.filter((r) => r.tier === tier)
    if (!rows.length) continue
    lines.push(`【${t(TIER_LABEL[tier])}】`)
    for (const r of rows) {
      const date = r.show.firstAirDate ? `(${md(r.show.firstAirDate)})` : ''
      lines.push(`· ${displayName(r.show)}${date} ${voteLine(r.votes)}`)
    }
    lines.push('')
  }
  if (board.unvoted) lines.push(t('未投票 {n} 部', { n: board.unvoted }))
  lines.push('bgmtimetable.com')
  return lines.join('\n')
}

const cssVar = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback

function fit(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text
  let s = text
  while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1)
  return s + '…'
}

/** 画成 PNG(宽 960 CSS 像素,按设备像素比放大),返回 Blob */
export async function renderBoardPng(board: Board, title: string, total: number): Promise<Blob> {
  const W = 960
  const pad = 40
  const nameW = 400
  const votesX = pad + nameW + 20
  const lineH = 19
  const font = '-apple-system, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif'
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  // 先量好每部番的票要几行,才知道图有多高
  ctx.font = `13px ${font}`
  const laid = board.rows.map((row) => {
    const lines = layoutVotes(row.votes, (s) => ctx.measureText(s).width, W - pad - votesX)
    return { row, lines, h: Math.max(46, 24 + lines.length * lineH) }
  })
  const tiers = TIERS.map((tier) => ({ tier, rows: laid.filter((x) => x.row.tier === tier) })).filter((x) => x.rows.length)
  const H = pad + 96 + tiers.reduce((h, x) => h + 40 + x.rows.reduce((a, r) => a + r.h, 0), 0) + 56 + pad
  const dpr = Math.min(2, window.devicePixelRatio || 1, 16384 / H) // 浏览器画布的边长上限
  canvas.width = Math.round(W * dpr)
  canvas.height = Math.round(H * dpr) // 改尺寸会清掉画笔设置,所以放在量完之后
  ctx.scale(dpr, dpr)

  const colors = {
    bg: cssVar('--card', '#fff'),
    text: cssVar('--text', '#222'),
    soft: cssVar('--text-soft', '#666'),
    subtle: cssVar('--text-subtle', '#999'),
    pink: cssVar('--pink-strong', '#e26470'),
    wish: cssVar('--st-wish', '#d47f2a'),
    hold: cssVar('--st-hold', '#7b6fc2'),
    line: cssVar('--border-soft', '#eee'),
  }
  ctx.fillStyle = colors.bg
  ctx.fillRect(0, 0, W, H)

  let y = pad
  ctx.fillStyle = colors.pink
  ctx.font = `28px ${font}`
  ctx.textBaseline = 'top'
  ctx.fillText(title, pad, y)
  y += 44
  ctx.fillStyle = colors.soft
  ctx.font = `14px ${font}`
  const sub = [
    board.people.length ? t('{n} 人参与：{names}', { n: board.people.length, names: board.people.join(' · ') }) : '',
    `${t('已投票 {n} 部', { n: total - board.unvoted })} / ${total}`,
  ]
    .filter(Boolean)
    .join(' · ')
  ctx.fillText(fit(ctx, sub, W - pad * 2), pad, y)
  y += 40

  for (const { tier, rows } of tiers) {
    ctx.fillStyle = colors.pink
    ctx.font = `18px ${font}`
    ctx.fillText(t(TIER_LABEL[tier]), pad, y + 8)
    ctx.fillStyle = colors.subtle
    ctx.font = `12px ${font}`
    ctx.fillText(String(rows.length), pad + ctx.measureText(t(TIER_LABEL[tier])).width * 1.5 + 8, y + 14)
    y += 40
    for (const { row: r, lines, h } of rows) {
      ctx.fillStyle = colors.line
      ctx.fillRect(pad, y + h - 1, W - pad * 2, 1)
      ctx.fillStyle = colors.text
      ctx.font = `16px ${font}`
      ctx.fillText(fit(ctx, displayName(r.show), nameW), pad, y + 8)
      ctx.fillStyle = colors.subtle
      ctx.font = `12px ${font}`
      if (r.show.firstAirDate) ctx.fillText(md(r.show.firstAirDate), pad, y + 29)
      ctx.font = `13px ${font}`
      lines.forEach((pieces, i) => {
        for (const p of pieces) {
          ctx.fillStyle = p.kind === 'wish' ? colors.wish : p.kind === 'maybe' ? colors.hold : colors.subtle
          ctx.fillText(p.text, votesX + p.x, y + 14 + i * lineH)
        }
      })
      y += h
    }
  }
  y += 16
  ctx.fillStyle = colors.subtle
  ctx.font = `12px ${font}`
  ctx.fillText([board.unvoted ? t('未投票 {n} 部', { n: board.unvoted }) : '', 'bgmtimetable.com'].filter(Boolean).join(' · '), pad, y)

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'))
}

export function downloadBlob(blob: Blob, filename: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
