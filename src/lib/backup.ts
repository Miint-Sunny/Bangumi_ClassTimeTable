/** 备份:追番记录、设置、筛选、放送校正,加上只存在本机的操作日志(时间胶囊)和讨论会标记。不含令牌、写回队列和房间凭据。 */
import { t } from './i18n'
import { saveItem } from './storage'
import { DATA_KEY, LOG_KEY, sanitizePersisted, type Persisted } from './store'

const DISCUSS = 'btt:discuss:'

export interface Backup {
  data: Persisted
  log?: unknown[]
  discuss: Record<string, string>
}

export function makeBackup(data: Persisted): string {
  const discuss: Record<string, string> = {}
  for (const k of Object.keys(localStorage)) if (k.startsWith(DISCUSS)) discuss[k] = localStorage.getItem(k)!
  const log = JSON.parse(localStorage.getItem(LOG_KEY) ?? '[]')
  return JSON.stringify({ app: 'bangumi-timetable', version: 2, exportedAt: new Date().toISOString(), data, log, discuss }, null, 1)
}

/** 读备份文件;不是备份、或关键内容对不上时抛错。认得旧版(没有 log、discuss)和裸 Persisted 格式。 */
export function readBackup(text: string): Backup {
  const bad = new Error(t('不是有效的备份文件'))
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
  return { data: sanitizePersisted(src), log: Array.isArray(raw.log) ? raw.log : undefined, discuss: Object.fromEntries(discuss) as Record<string, string> }
}

/** 写进浏览器,刷新后生效。存不下返回 false。 */
export function restoreBackup(b: Backup): boolean {
  if (!saveItem(DATA_KEY, JSON.stringify(b.data))) return false
  if (b.log) saveItem(LOG_KEY, JSON.stringify(b.log))
  for (const [k, v] of Object.entries(b.discuss)) saveItem(k, v)
  return true
}
