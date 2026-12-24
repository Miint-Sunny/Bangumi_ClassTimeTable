/** 同步状态怎么说给用户听:只存事实,显示时再按界面语言成文 */
import { t } from './i18n'
import { SHORT_EPS } from './outbox'
import type { Conflict } from './reconcile'
import type { SyncState } from './sync'

const LISTED = 3

const reasonText = (r: string) => (r.startsWith(SHORT_EPS) ? t('Bangumi 的章节列表只有 {n} 话', { n: r.slice(SHORT_EPS.length) }) : r)
/** 有状态码的给状态码;其余都是没连上 */
const netText = (detail = '') => /HTTP \d+/.exec(detail)?.[0] ?? t('无法连接 Bangumi')

export function syncLines(s: SyncState, nameOf: (id: number) => string): { text: string; err: boolean }[] {
  const out: { text: string; err: boolean }[] = []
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
  for (const f of s.failed.slice(0, LISTED)) add(true, t('《{name}》上传失败：{e}', { name: nameOf(f.id), e: reasonText(f.reason) }))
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
