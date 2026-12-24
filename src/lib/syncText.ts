/** 同步状态怎么说给用户听:只存事实,显示时再按界面语言成文 */
import { t } from './i18n'
import { SHORT_EPS } from './outbox'
import type { Conflict } from './reconcile'
import type { SyncState } from './sync'

const LISTED = 3

/** bgm 拒绝写回时应答里的原因,能认出来的换成用户能理解的句子;其余原样放进“详细信息” */
function reasonText(r: string): { text: string; detail?: string } {
  if (r.startsWith(SHORT_EPS)) return { text: t('Bangumi 的章节列表只有 {n} 话', { n: r.slice(SHORT_EPS.length) }) }
  if (r.includes('最短为两个字')) return { text: t('标签至少需要两个字') }
  return { text: t('Bangumi 未接受此更改'), detail: r }
}
/** 有状态码的给状态码;其余都是没连上 */
const netText = (detail = '') => /HTTP \d+/.exec(detail)?.[0] ?? t('无法连接 Bangumi')

export interface SyncLine {
  text: string
  err: boolean
  detail?: string // 接口返回的原始内容,默认收起
}

export function syncLines(s: SyncState, nameOf: (id: number) => string): SyncLine[] {
  const out: SyncLine[] = []
  const add = (err: boolean, ...parts: string[]) => out.push({ err, text: parts.join(' · ') })
  if (s.error) {
    const { kind, detail = '' } = s.error
    if (kind === 'login') add(true, t('无法登录 Bangumi：{e}', { e: detail }))
    else if (kind === 'room') add(true, t('浏览器存储空间不足，无法切换账号。请清理浏览器存储空间后重试。'))
    else if (kind === 'expired') add(true, t('登录已过期，请重新登录'))
    else if (kind === 'invalid') add(true, t('令牌已失效，请重新登录'))
    else add(true, t('无法同步：{e}', { e: netText(detail) }))
  }
  const facts: string[] = []
  if (s.at && !s.error) facts.push(t('上次同步：{t}', { t: new Date(s.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) }))
  if (s.pushed && !s.error) facts.push(t('已上传 {n} 条更改', { n: s.pushed }))
  if (s.waiting) facts.push(t('{n} 条更改待上传', { n: s.waiting }))
  if (facts.length) add(false, ...facts)
  for (const f of s.failed.slice(0, LISTED)) {
    const { text, detail } = reasonText(f.reason)
    out.push({ err: true, text: t('《{name}》上传失败：{e}', { name: nameOf(f.id), e: text }), detail })
  }
  if (s.failed.length > LISTED) add(true, t('另有 {n} 条更改上传失败', { n: s.failed.length - LISTED }))
  if (s.partial) add(false, t('每种收藏状态最多同步 4000 部，其余未同步'))
  return out
}

const TYPE_NAME: Record<number, string> = { 0: '未收藏', 1: '想看', 2: '看过', 3: '在看', 4: '搁置', 5: '抛弃' }
const FIELD_NAME: Record<Conflict['field'], string> = { type: '追番状态', rate: '评分', tags: '标签', comment: '吐槽' }
export const conflictField = (c: Conflict) => t(FIELD_NAME[c.field])
export function conflictValue(c: Conflict, side: 'local' | 'remote'): string {
  const v = c[side]
  if (c.field === 'type') return t(TYPE_NAME[v as number])
  if (c.field === 'rate') return v ? t('{n} 分', { n: v as number }) : t('未评分')
  const text = Array.isArray(v) ? v.join(' ') : String(v)
  return !text ? t('（空）') : text.length > 24 ? `${text.slice(0, 24)}…` : text
}
