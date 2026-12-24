/** 备份:追番记录(含取消记录)、设置、筛选、放送校正,加上只存在本机的操作日志(时间胶囊)和讨论会标记。不含令牌、写回队列和房间凭据。 */
import type { Edited, Tracking } from '../types'
import { t } from './i18n'
import { FIELDS, Ledger, localRow } from './reconcile'
import { saveItem } from './storage'
import { DATA_KEY, LOG_KEY, sanitizePersisted, type Persisted } from './store'

const DISCUSS = 'btt:discuss:'

export interface Backup {
  data: Persisted
  exportedAt: number // 文件中没有时为 0,此时 bgm 的内容一律视为较新
  log?: unknown[]
  discuss: Record<string, string>
}

export function makeBackup(data: Persisted): string {
  const discuss: Record<string, string> = {}
  for (const k of Object.keys(localStorage)) if (k.startsWith(DISCUSS)) discuss[k] = localStorage.getItem(k)!
  const log = JSON.parse(localStorage.getItem(LOG_KEY) ?? '[]')
  return JSON.stringify({ app: 'bangumi-timetable', version: 2, exportedAt: new Date().toISOString(), data, log, discuss }, null, 1)
}

/** 把追番数据存成文件下载 */
export function downloadBackup(data: Persisted) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([makeBackup(data)], { type: 'application/json' }))
  const d = new Date()
  a.download = `bangumi-timetable-backup-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`
  a.click()
  URL.revokeObjectURL(a.href)
}

/** 读备份文件;不是备份、或关键内容对不上时抛错。认得旧版(没有 log、discuss)和裸 Persisted 格式。 */
export function readBackup(text: string): Backup {
  const bad = new Error(t('文件不是有效的备份'))
  let raw: any
  try {
    raw = JSON.parse(text)
  } catch {
    throw bad
  }
  const src = raw?.data ?? raw
  const isMap = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v)
  if (!isMap(src) || !isMap(src.settings) || !isMap(src.tracking) || !isMap(src.tracking.status ?? {})) throw bad
  const discuss = Object.entries(isMap(raw.discuss) ? raw.discuss : {}).filter(([k, v]) => k.startsWith(DISCUSS) && typeof v === 'string')
  return { data: sanitizePersisted(src), exportedAt: Date.parse(raw.exportedAt) || 0, log: Array.isArray(raw.log) ? raw.log : undefined, discuss: Object.fromEntries(discuss) as Record<string, string> }
}

/**
 * 写入浏览器,刷新页面后生效。存储空间不足时返回 false。
 * 备份内容的修改时间不晚于导出时间,因此逐项记为导出时间,并清除原有基准。
 * 下次同步时会与 bgm 逐项比较,避免旧备份覆盖 bgm 上较新的内容。
 */
export function restoreBackup(b: Backup, username?: string): boolean {
  const { tracking } = b.data
  const edited: Tracking['edited'] = { ...tracking.edited }
  for (const id of Object.keys(tracking.status).map(Number)) {
    const row = localRow(tracking, id)
    const at: Edited = { ...edited[id] }
    for (const f of FIELDS) if (row[f] && !(Array.isArray(row[f]) && !row[f].length)) at[f] ??= b.exportedAt
    edited[id] = at
  }
  if (!saveItem(DATA_KEY, JSON.stringify({ ...b.data, tracking: { ...tracking, edited } }))) return false
  for (const u of new Set([username, tracking.owner])) if (u) Ledger.forget(u)
  if (b.log) saveItem(LOG_KEY, JSON.stringify(b.log))
  for (const [k, v] of Object.entries(b.discuss)) saveItem(k, v)
  return true
}
