import type { AirFix, Cancelled, CollectMemo, Edited, Settings, Tracking, WatchStatus } from '../types'
import type { Continuity } from './progress'
import { detectLang } from './i18n'
import { saveItem } from './storage'

export const DATA_KEY = 'btt:v1'
export const LOG_KEY = 'btt:log'

export type RegionClass = 'jp' | 'cn' | 'other' | 'unknown'

/** 筛选面板的选择,跨会话记住(筛选按钮的角标 + 清除筛选保证可发现/可撤销) */
export interface FilterPrefs {
  cont: Continuity[]
  reg: RegionClass[]
  repMin: number
  src: string | null
  tag: string | null
}

const CONT_ALL: Continuity[] = ['new', 'carry', 'long']
const REG_ALL: RegionClass[] = ['jp', 'cn', 'other', 'unknown']

export const DEFAULT_FILTERS: FilterPrefs = { cont: CONT_ALL, reg: REG_ALL, repMin: 0, src: null, tag: null }

/** 载入校验:枚举值过滤 + 空选集回落全选,坏数据只会回到默认而不是白屏 */
function sanitizeFilters(f: unknown): FilterPrefs {
  const o = (f ?? {}) as Record<string, unknown>
  const pick = <T extends string>(v: unknown, all: T[]): T[] => {
    const a = Array.isArray(v) ? (v.filter((x) => (all as string[]).includes(x)) as T[]) : []
    return a.length ? a : [...all]
  }
  return {
    cont: pick(o.cont, CONT_ALL),
    reg: pick(o.reg, REG_ALL),
    repMin: typeof o.repMin === 'number' && o.repMin > 0 ? o.repMin : 0,
    src: typeof o.src === 'string' ? o.src : null,
    tag: typeof o.tag === 'string' ? o.tag : null,
  }
}

export interface Persisted {
  settings: Settings
  tracking: Tracking
  overrides: Record<number, AirFix> // 本机放送校正,优先于 enhance.json
  filters: FilterPrefs
}

/** 首访默认主题:系统明确偏好浅色 → 白色,否则 Bangumi 深色;用户选过就存 localStorage 恒久生效 */
const defaultTheme = (): Settings['theme'] =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'bgm-dark'

export const DEFAULT_SETTINGS: Settings = {
  theme: defaultTheme(),
  lang: detectLang(),
  tzMode: 'local',
  lateNightCutoff: 2, // 默认凌晨 2:00 前归前日(表记到 25:59)
  weekStart: 1,
  friends: [],
  fullRows: false,
  panelOpen: true,
  panelWidth: 380,
  panelWidthDay: 640,
}

export const emptyTracking = (): Tracking => ({ status: {}, watched: {}, rates: {}, memos: {}, edited: {}, cancelled: {} })

const readRaw = (): string | null => {
  try {
    return localStorage.getItem(DATA_KEY)
  } catch {
    return null
  }
}

export const loadPersisted = (): Persisted =>
  parsePersisted(readRaw()) ?? {
    settings: { ...DEFAULT_SETTINGS },
    tracking: emptyTracking(),
    overrides: {},
    filters: { ...DEFAULT_FILTERS },
  }

/** 没有内容或内容坏了返回 null */
function parsePersisted(raw: string | null): Persisted | null {
  try {
    return raw ? sanitizePersisted(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

/** 只留认得的字段和类型对得上的值:旧版数据、导入的备份、手改过的存储,最坏也只是回到默认 */
export function sanitizePersisted(p: any): Persisted {
  const old = { ...(p?.settings ?? {}) }
  // 旧布尔版深夜表记迁移:开着的迁到新默认 2 点边界,关着的保持按实际日期
  if ('lateNight' in old && !('lateNightCutoff' in old)) old.lateNightCutoff = old.lateNight ? 2 : 0
  // 旧默认值一次性升级(560 是曾经的出厂日视图宽度,手动拖到正好 560 的概率可忽略)
  if (old.panelWidthDay === 560) old.panelWidthDay = 640
  const settings: any = { ...DEFAULT_SETTINGS }
  for (const [k, dflt] of Object.entries(DEFAULT_SETTINGS)) {
    const v = old[k]
    const choices = CHOICES[k as keyof Settings] as unknown[] | undefined
    const ok = choices ? choices.includes(v) : Array.isArray(dflt) ? Array.isArray(v) && v.every((x) => typeof x === 'string') : typeof v === typeof dflt
    if (ok) settings[k] = v
  }
  const tr = p?.tracking ?? {}
  return {
    settings,
    tracking: {
      status: mapOf<WatchStatus>(tr.status, (v) => ['wish', 'watching', 'done', 'dropped'].includes(v)),
      watched: mapOf<number>(tr.watched, (v) => Number.isFinite(v) && v >= 0),
      rates: mapOf<number>(tr.rates, (v) => Number.isInteger(v) && v >= 1 && v <= 10),
      memos: mapOf<CollectMemo>(tr.memos, (v) => typeof v === 'object' && v !== null && (v.tags === undefined || Array.isArray(v.tags))),
      edited: mapOf<Edited>(tr.edited, (v) => typeof v === 'object' && v !== null && Object.values(v).every(Number.isFinite)),
      cancelled: mapOf<Cancelled>(tr.cancelled, (v) => Number.isFinite(v?.at)),
      owner: typeof tr.owner === 'string' && tr.owner ? tr.owner : undefined,
    },
    overrides: mapOf<AirFix>(p?.overrides, (v) => typeof v === 'object' && v !== null),
    filters: sanitizeFilters(p?.filters),
  }
}
export const THEMES: [Settings['theme'], string][] = [
  ['bgm-dark', 'Bangumi深色'],
  ['dark', '深色'],
  ['contrast', '高对比深色'],
  ['light', '白色'],
] // index.html 开头的防闪烁脚本里另有一份名单,加主题时一起改
const CHOICES: Partial<Record<keyof Settings, unknown[]>> = {
  theme: THEMES.map(([k]) => k),
  lang: ['zh-Hans', 'zh-Hant', 'ja', 'en'],
  tzMode: ['local', 'jst'],
  lateNightCutoff: [0, 1, 2, 3, 4, 5, 6],
  weekStart: [1, 7],
}
function mapOf<V>(m: unknown, ok: (v: any) => boolean): Record<number, V> {
  const out: Record<number, V> = {}
  if (typeof m === 'object' && m) for (const [k, v] of Object.entries(m)) if (/^\d+$/.test(k) && ok(v)) out[Number(k)] = v
  return out
}

const sameJson = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

/** 三方合并一张表:以 disk 为底,只叠加 mine 相对 base 改过的键。内容没变的值沿用原来的引用,不触发重新渲染。 */
function rebase<T extends object>(disk: T, base: T, mine: T): T {
  const out = { ...disk }
  for (const k of new Set([...Object.keys(disk), ...Object.keys(base), ...Object.keys(mine)]) as Set<keyof T>) {
    if (mine[k] === base[k]) {
      if (k in disk && sameJson(disk[k], base[k])) out[k] = base[k]
    } else if (mine[k] === undefined) delete out[k]
    else out[k] = mine[k]
  }
  return out
}

/**
 * 本机数据(btt:v1)。改动立即落盘;开着几个标签页时,每页只写自己改过的键,
 * 并跟随别的页写进来的内容 —— 整份覆盖会抹掉另一页刚记下的进度。
 * 筛选是每页自己的事:改了才写,不跟随别的页。
 */
export class LocalStore {
  private raw = readRaw() // 磁盘上的原文;没变就说明没有别的页写过
  private data = loadPersisted()
  private base = this.data // 上次和磁盘对齐时的内容
  private subs = new Set<() => void>()
  saved = true // 最近一次改动有没有真的存进去

  get = () => this.data
  subscribe = (fn: () => void) => {
    this.subs.add(fn)
    return () => void this.subs.delete(fn)
  }

  update(patch: Partial<Persisted>) {
    this.data = { ...this.data, ...patch }
    const disk = this.follow()
    const kept = this.data.filters === this.base.filters && disk ? disk.filters : this.data.filters
    const text = JSON.stringify({ ...this.data, filters: kept })
    this.saved = saveItem(DATA_KEY, text)
    if (this.saved) {
      this.raw = text
      this.base = this.data
    }
    this.emit()
  }

  /** 另一个标签页写了 btt:v1 */
  pull = () => {
    const disk = this.follow()
    if (!disk) return
    this.raw = readRaw()
    this.base = { ...this.data, filters: this.base.filters }
    this.emit()
  }

  /** 把别的页写的内容并进 data;没有新内容返回 null */
  private follow(): Persisted | null {
    const raw = readRaw()
    const disk = raw === this.raw ? null : parsePersisted(raw)
    if (!disk) return null
    const { base, data: mine } = this
    const [a, b, c] = [disk.tracking, base.tracking, mine.tracking]
    // 本页刚换了账号:整份换掉,不和上一个人的记录逐条合并
    const switched = c.owner !== b.owner && b.owner !== undefined
    this.data = {
      settings: rebase(disk.settings, base.settings, mine.settings),
      tracking: switched
        ? c
        : {
            status: rebase(a.status, b.status, c.status),
            watched: rebase(a.watched, b.watched, c.watched),
            rates: rebase(a.rates, b.rates, c.rates),
            memos: rebase(a.memos, b.memos, c.memos),
            edited: rebase(a.edited, b.edited, c.edited),
            cancelled: rebase(a.cancelled, b.cancelled, c.cancelled),
            owner: c.owner === b.owner ? a.owner : c.owner,
          },
      overrides: rebase(disk.overrides, base.overrides, mine.overrides),
      filters: mine.filters,
    }
    return disk
  }

  private emit() {
    for (const fn of this.subs) fn()
  }
}

// ── 换账号:每个账号的记录各放各的 ─────────────────────────────

const shelfKey = (owner: string) => `btt:v1:of:${owner}`

/** 把当前记录(和操作日志)收进原主人名下,取出 owner 自己的。收不下(存储满)返回 null,什么都不动。 */
export function swapTracking(cur: Tracking, owner: string): Tracking | null {
  if (cur.owner && !saveItem(shelfKey(cur.owner), JSON.stringify({ tracking: cur, log: localStorage.getItem(LOG_KEY) }))) return null
  let mine: { tracking?: Tracking; log?: string | null } = {}
  try {
    mine = JSON.parse(localStorage.getItem(shelfKey(owner)) ?? '{}') ?? {}
  } catch {}
  if (mine.log) saveItem(LOG_KEY, mine.log)
  else localStorage.removeItem(LOG_KEY)
  localStorage.removeItem(shelfKey(owner))
  return { ...emptyTracking(), ...mine.tracking, owner }
}
