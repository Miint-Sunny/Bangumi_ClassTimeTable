/**
 * 排期数据:精确放送时刻(begin + broadcast 周期)、完结时间、播放平台链接。
 *
 * 平时只读站点自己的 data/live.json:CI 每天把 bangumi-data 全集裁成几十 KB,
 * 连同放送表快照、封面和集数一起发布(见 scripts/build_live.py)。
 * 每日任务停摆超过 STALE 时,才退回老办法:浏览器自己从 CDN 下载全集(1.1 MB)再裁剪。
 * 数据集 https://github.com/bangumi-data/bangumi-data 由社区维护,两条路都不碰 bgm.tv / yuc.wiki 网页。
 */

import type { CalItem } from './api'
import { fetchDataFile } from './dataFile'
import { unescapeHtml } from './text'

const STALE = 5 * 86400_000

const CDN_URLS = [
  'https://cdn.jsdelivr.net/npm/bangumi-data/dist/data.json',
  'https://unpkg.com/bangumi-data/dist/data.json',
]

const CACHE_KEY = 'btt:cache:bd5' // v5:含产地 origin(旧键随清缓存一并清除)
const TTL = 24 * 3600_000

export interface BdItem {
  bgmId: number
  title: string // 日文原名
  titleCn?: string
  titleHant?: string // 繁中译名(titleTranslate['zh-Hant'])
  titleEn?: string // 英文译名(titleTranslate['en'])
  begin: number // epoch ms
  end: number // 0 = 未完结
  periodDays: number
  broadcastAt?: number // broadcast 锚点(R/<ISO>/PnD 的起点):长篇换档后比 begin 新
  origin?: string // 产地语言(bangumi-data lang),仅非 ja 时存(zh-Hans/en…)

  officialSite?: string
  sites: { site: string; url: string }[]
}

/** 课表条目的补充信息(scripts/build_live.py 每日从 bgm 官方 API 取) */
export interface SubjectLite {
  e?: number // 总集数(长寿番不给,见 build_live.py MAX_REAL_EPS)
  i?: string // 封面
  w?: number // 想看人数
  r?: number // 评分
  n?: number // 评分人数
  g?: string[] // 题材(bgm 官方分类)
  s?: string // 改编来源
}

export interface BdBundle {
  byId: Map<number, BdItem>
  subjects: Record<string, SubjectLite>
  calendar?: CalItem[] // 放送表快照:先拿它出图,实时的到了再换
}

interface StoredBd {
  t: number
  items: BdItem[]
}

// 播放平台(onair 类)的展示名;info 类(mal 等)不展示
const ONAIR_SITES: Record<string, string> = {
  acfun: 'AcFun',
  bilibili: '哔哩哔哩',
  bilibili_hk_mo_tw: '哔哩哔哩（港澳台）',
  bilibili_hk_mo: '哔哩哔哩（港澳）',
  bilibili_tw: '哔哩哔哩（台湾）',
  youku: '优酷',
  qq: '腾讯视频',
  iqiyi: '爱奇艺',
  mgtv: '芒果 TV',
  nicovideo: 'Niconico',
  netflix: 'Netflix',
  gamer: '巴哈姆特动画疯',
  gamer_hk: '巴哈姆特动画疯（香港）',
  muse_hk: '木棉花（香港）',
  ani_one: 'Ani-One',
  crunchyroll: 'Crunchyroll',
  prime: 'Prime Video',
  abema: 'ABEMA',
  disneyplus: 'Disney+',
  unext: 'U-NEXT',
  tropics: 'Tropics',
}

function parseBroadcast(broadcast: string | undefined): { periodDays: number; at?: number } {
  // 形如 R/2026-06-30T13:00:00.000Z/P7D 或 .../P1D
  const m = /^R\/(.+)\/P(\d+)D$/.exec(broadcast ?? '')
  if (!m) return { periodDays: 7 }
  const at = Date.parse(m[1])
  return { periodDays: +m[2], at: Number.isNaN(at) ? undefined : at }
}

function trimDataset(raw: any, now: number): BdItem[] {
  const siteMeta = raw.siteMeta ?? {}
  const items: any[] = raw.items ?? raw
  const lo = now - 400 * 86400_000
  const hi = now + 120 * 86400_000
  const out: BdItem[] = []

  for (const it of items) {
    if (it.type !== 'tv' && it.type !== 'web') continue
    const begin = Date.parse(it.begin || '')
    if (Number.isNaN(begin)) continue
    const end = it.end ? Date.parse(it.end) : 0
    const stillAiring = (!end || end >= now) && begin <= hi
    const inWindow = begin >= lo && begin <= hi
    if (!stillAiring && !inWindow) continue

    let bgmId = 0
    const sites: { site: string; url: string }[] = []
    const seenUrls = new Set<string>()
    for (const s of it.sites ?? []) {
      if (s.site === 'bangumi') bgmId = +s.id
      const label = ONAIR_SITES[s.site]
      if (!label) continue
      const meta = siteMeta[s.site]
      const url = s.url ?? (meta?.urlTemplate && s.id ? meta.urlTemplate.replace('{{id}}', s.id) : null)
      if (url && !seenUrls.has(url)) {
        seenUrls.add(url)
        sites.push({ site: label, url })
      }
    }
    if (!bgmId) continue

    const bc = parseBroadcast(it.broadcast)
    out.push({
      bgmId,
      title: it.title,
      titleCn: it.titleTranslate?.['zh-Hans']?.[0],
      titleHant: it.titleTranslate?.['zh-Hant']?.[0],
      titleEn: it.titleTranslate?.['en']?.[0],
      begin,
      end: Number.isNaN(end) ? 0 : end,
      periodDays: bc.periodDays,
      // 锚点与 begin 相同(常态)不存,省缓存;不同才有信息量(长篇换档)
      broadcastAt: bc.at !== undefined && bc.at !== begin ? bc.at : undefined,
      origin: it.lang && it.lang !== 'ja' ? it.lang : undefined,
      officialSite: it.officialSite || undefined,
      sites,
    })
  }
  return out
}

async function fetchLive(): Promise<(BdBundle & { t: number }) | null> {
  try {
    const d = await fetchDataFile('live.json')
    const calendar = d.calendar?.map((c: CalItem) => ({ ...c, name: unescapeHtml(c.name), nameCn: unescapeHtml(c.nameCn) }))
    return { ...bundle(d.items), subjects: d.subjects ?? {}, calendar, t: Date.parse(d.generated_at) }
  } catch {
    return null
  }
}

export async function fetchBangumiData(): Promise<BdBundle> {
  const now = Date.now()
  const live = await fetchLive()
  if (live && now - live.t < STALE) {
    dropOldCache()
    return live
  }
  // 数据包缺失或太旧:封面和集数仍以它为准(变化慢),排期换成 CDN 的最新全集
  const fresh = await fetchFromCdn(now)
  return fresh ? { ...bundle(fresh), subjects: live?.subjects ?? {}, calendar: live?.calendar } : (live ?? bundle([]))
}

/** 改读数据包以后,浏览器里那份 200 KB 的全集裁剪和换键前的条目缓存都不会再被读到 */
function dropOldCache() {
  try {
    for (const k of Object.keys(localStorage))
      if (k === CACHE_KEY || k.startsWith('btt:cache:subject2:')) localStorage.removeItem(k)
  } catch {}
}

async function fetchFromCdn(now: number): Promise<BdItem[] | null> {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (raw) {
      const stored = JSON.parse(raw) as StoredBd
      if (now - stored.t < TTL) return stored.items
    }
  } catch {}

  let lastErr: unknown = null
  for (const url of CDN_URLS) {
    try {
      const resp = await fetch(url)
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const items = trimDataset(await resp.json(), now)
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({ t: now, items } satisfies StoredBd))
      } catch {}
      return items
    } catch (e) {
      lastErr = e
    }
  }
  console.warn('bangumi-data 拉取失败,课表将缺少精确时间', lastErr)
  return null
}

function bundle(items: BdItem[]): BdBundle {
  const clean = (it: BdItem): BdItem => ({ ...it, title: unescapeHtml(it.title), titleCn: unescapeHtml(it.titleCn), titleHant: unescapeHtml(it.titleHant), titleEn: unescapeHtml(it.titleEn) })
  return { byId: new Map(items.map((it) => [it.bgmId, clean(it)])), subjects: {} }
}
