import type { AirFix, Show } from '../types'
import type { CalItem } from './api'
import type { BdBundle, BdItem } from './bangumiData'
import { fetchDataFile } from './dataFile'
import { seasonStartOf } from './seasons'
import { epTime } from './schedule'
import { DAY_MS, JST, currentSeason, nextSeason, pad, partsInZone } from './time'

/** yuc 增强数据(public/data/enhance.json,由 refresh-data skill 生成) */
export interface EnhanceEntry {
  tags?: string[]
  pv?: string
  sourceType?: string
  air?: AirFix // 放送校正(先行放送等,由 skill 人工判读 yuc 备注生成)
}

export type EnhanceMap = Record<string, EnhanceEntry>

/** yuc 新番表的一条(scripts/make_enhance.py 从对齐后的数据生成) */
interface YucShow {
  id: number
  title: string
  titleJp: string
  startDate: string | null // YYYY-MM-DD
  dayOfWeek: number | null // ISO 1..7,yuc 的"周六深夜"归周六
  time: string | null // "24:00" 之类,yuc 未发布时为 null
  broadcast: string | null // 原文,如 "10/3周六深夜"
  web: boolean // 网络放送
  sourceType: string | null
  tags: string[]
  pv: string | null
  official: string | null
  cover: string | null
}
interface YucTable {
  season: string // yyyymm
  shows: YucShow[]
}

/** 下季前瞻:课表的"下季"一项、讨论会都用它 */
export interface Upcoming {
  season: string // yyyymm
  shows: Show[]
}

export interface EnhanceData {
  entries: EnhanceMap
  /** 产地判定(scripts/mark_region.py):非 ja 前缀 = 非日本作品(cn/us/xx…) */
  regions: Record<string, string>
  /** 只放一次的内容(剧场版、纪念曲影像等,scripts/watch.py 判定):放送表把它们当周更列着,课表不收 */
  once?: Record<string, unknown>
  upcoming?: YucTable
}

/** 读不到会抛错:没有校正数据时一成多的番位置不对,上层要告诉用户 */
export async function fetchEnhance(): Promise<EnhanceData> {
  const data = await fetchDataFile('enhance.json')
  const up = data.upcoming
  return {
    entries: data.entries ?? {},
    regions: data.regions ?? {},
    once: data.once,
    upcoming: up && Array.isArray(up.shows) && up.shows.length ? up : undefined,
  }
}
export const NO_ENHANCE: EnhanceData = { entries: {}, regions: {} }

const isoWeekdayOf = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number)
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return wd === 0 ? 7 : wd
}

/** 首播的日历日(JST):深夜档归前一天,与"1/6 深夜 24:30"的说法一致 */
export const airDateJst = (begin: number): string => {
  const p = partsInZone(begin - 5 * 3600_000, JST)
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}`
}

const MIN_UPCOMING = 8 // 下季收录到这么多部才值得单开一页,免得季初只冒出一两部续作

/**
 * 下季新番,两个来源合并:
 *   bangumi-data  CI 每天更新,带精确时刻,一般提前一个月就陆续收录 —— 不用等人导入就有前瞻
 *   yuc 新番表     人工导入(refresh-data skill),补上它没收录的,以及标签 / PV
 * 只有 yuc 有的条目没有时刻,周表落在"时刻未定"行,星期来自它的周表。
 */
export function buildUpcoming(bd: BdBundle, enhData: EnhanceData, now: number): Upcoming | null {
  const season = nextSeason(now)
  const start = seasonStartOf(season)
  const byId = new Map<number, Show>()

  for (const b of bd.byId.values()) {
    if (b.begin <= now || b.begin < start - 14 * DAY_MS || b.begin >= start + 75 * DAY_MS) continue
    const show = fromBd(b, bd, enhData)
    byId.set(b.bgmId, { ...show, upcoming: true, firstAirDate: airDateJst(epTime(show, 1) ?? b.begin) })
  }

  for (const u of enhData.upcoming?.season === season ? enhData.upcoming.shows : []) {
    const known = byId.get(u.id)
    const base = fromYuc(u, bd, enhData)
    byId.set(u.id, {
      ...base,
      ...known, // 排期以 bangumi-data 为准,下面几项 yuc 更全
      upcoming: true,
      wish: base.wish,
      officialSite: known?.officialSite ?? base.officialSite,
      tags: base.tags,
      pvUrl: base.pvUrl,
      sourceType: base.sourceType,
      airHint: base.airHint,
      web: base.web,
    })
  }

  return byId.size >= MIN_UPCOMING ? { season, shows: [...byId.values()] } : null
}

/** yuc 新番表的一条 + 每日补充信息 → Show;没有时刻,只有日期和星期 */
function fromYuc(u: YucShow, bd: BdBundle, enhData: EnhanceData): Show {
  const e = enhData.entries[String(u.id)]
  const lite = bd.subjects[String(u.id)]
  return {
    id: u.id,
    nameCn: u.title || u.titleJp,
    nameJp: u.titleJp || u.title,
    image: lite?.i,
    epsTotal: lite?.e,
    airWeekdayJst: u.dayOfWeek ?? (u.startDate ? isoWeekdayOf(u.startDate) : undefined),
    periodDays: 7,
    sites: [],
    fromCalendar: false,
    airFix: e?.air,
    region: undefined, // yuc 只收日本动画
    firstAirDate: u.startDate ?? undefined,
    wish: lite?.w,
    officialSite: u.official ?? undefined,
    tags: u.tags.length ? u.tags : (e?.tags ?? lite?.g),
    pvUrl: u.pv ?? e?.pv,
    sourceType: u.sourceType ?? e?.sourceType ?? lite?.s,
    airHint: u.broadcast ?? undefined,
    web: u.web,
  }
}

/** bangumi-data 条目 + 每日补充信息 → Show */
function fromBd(b: BdItem, bd: BdBundle, enhData: EnhanceData): Show {
  const e = enhData.entries[String(b.bgmId)]
  const lite = bd.subjects[String(b.bgmId)]
  return {
    id: b.bgmId,
    nameCn: b.titleCn ?? b.title,
    nameJp: b.title,
    nameHant: b.titleHant,
    nameEn: b.titleEn,
    image: lite?.i,
    epsTotal: lite?.e,
    wish: lite?.w,
    score: lite?.r,
    ratingTotal: lite?.n,
    begin: b.begin,
    end: b.end || undefined,
    periodDays: b.periodDays,
    broadcastAt: b.broadcastAt,
    officialSite: b.officialSite,
    sites: b.sites,
    fromCalendar: false,
    tags: e?.tags ?? lite?.g,
    pvUrl: e?.pv,
    sourceType: e?.sourceType ?? lite?.s,
    airFix: e?.air,
    region: regionOf(b, e, enhData.regions[String(b.bgmId)]),
  }
}

/**
 * 产地归一:undefined = 有依据的日本作品(bangumi-data / yuc 收录,或官方标注);
 * 'cn' 中国;'unknown' 没有可靠信号(不硬归日本);其余('us'/'kr'/'xx')海外。
 */
function regionOf(b: BdItem | undefined, e: EnhanceEntry | undefined, marked: string | undefined): string | undefined {
  if (b?.origin) return b.origin.startsWith('zh') ? 'cn' : 'xx' // bangumi-data lang 权威
  if (marked) return marked === 'ja' ? undefined : marked === 'ja?' ? 'unknown' : marked
  // yuc 只收日本动画;单有放送时刻(bgm.wiki 各国都收)不算依据
  return b || e?.tags || e?.pv || e?.sourceType ? undefined : 'unknown'
}

/** 三源合并:calendar(本周在播骨架) × bangumi-data(精确时间/平台) × yuc 增强 */
export function buildShows(cal: CalItem[], bd: BdBundle, enhData: EnhanceData, now: number): Show[] {
  const enh = enhData.entries
  const shows: Show[] = []
  const seen = new Set<number>()

  for (const c of cal) {
    seen.add(c.id)
    if (enhData.once?.[c.id]) continue
    const b = bd.byId.get(c.id)
    const e = enh[String(c.id)]
    const lite = bd.subjects[String(c.id)]
    shows.push({
      id: c.id,
      nameCn: b?.titleCn && c.nameCn === c.name ? b.titleCn : c.nameCn,
      nameJp: c.name,
      nameHant: b?.titleHant,
      nameEn: b?.titleEn,
      image: c.image ?? lite?.i,
      epsTotal: lite?.e,
      score: c.score,
      rank: c.rank,
      ratingTotal: c.total,
      watchers: c.doing,
      airWeekdayJst: c.weekday,
      begin: b?.begin,
      end: b?.end || undefined,
      periodDays: b?.periodDays ?? 7,
      broadcastAt: b?.broadcastAt,
      officialSite: b?.officialSite,
      sites: b?.sites ?? [],
      fromCalendar: true,
      tags: e?.tags ?? lite?.g,
      pvUrl: e?.pv,
      sourceType: e?.sourceType ?? lite?.s,
      airFix: e?.air,
      region: regionOf(b, e, enhData.regions[String(c.id)]),
    })
  }

  // bangumi-data 独有条目,两类:
  //  1) 当季窗口(前 30 天 ~ 后 100 天开播)的新条目 —— 流媒体全集、尚未进 calendar 的新番
  //  2) 开播已久但仍在播的长篇 —— calendar 每周放送表会漏子供向/长期档
  //    (小鲨鱼、光之美少女、数码宝贝、アイプリ等),bd 标记未完结即收
  const lo = now - 30 * 86400_000
  const hi = now + 100 * 86400_000
  for (const b of bd.byId.values()) {
    if (seen.has(b.bgmId)) continue
    const recent = b.begin >= lo && b.begin <= hi
    const ongoingLong = b.begin < lo // 填了将来的完结日也还在播,已经完结的下一行排除
    if (!recent && !ongoingLong) continue
    if (b.end && b.end < now) continue
    seen.add(b.bgmId)
    shows.push(fromBd(b, bd, enhData))
  }

  // 只有 yuc 新番表收了的:换季以后从前瞻并进当季,不然标过想看的番一翻季就找不到
  const yuc = enhData.upcoming
  if (yuc?.season === currentSeason(now).yyyymm) for (const u of yuc.shows) if (!seen.has(u.id)) shows.push(fromYuc(u, bd, enhData))

  return shows
}

/**
 * 套上本机校正。编辑器管的字段整份以本机为准;它不管的逐集记录沿用站点的,
 * 但用户改动过的先行 / 锚点范围内除外,否则站点的记录会反过来压住用户的改动。
 */
export function withOverride(show: Show, own: AirFix | undefined): Show {
  if (!own) return show
  const site = show.airFix
  const epDates = { ...site?.epDates, ...own.epDates }
  const same = (a?: string, b?: string) => a === b || (!!a && !!b && Date.parse(a) === Date.parse(b))
  const drop = (hit: (ep: number) => boolean) => {
    for (const k of Object.keys(site?.epDates ?? {})) if (hit(Number(k)) && !own.epDates?.[k]) delete epDates[k]
  }
  if (own.anchorEp != null && (own.anchorEp !== site?.anchorEp || !same(own.anchorAt, site?.anchorAt))) drop((ep) => ep >= own.anchorEp!)
  if (own.advanceEps && (own.advanceEps !== site?.advanceEps || !same(own.advanceAt, site?.advanceAt))) drop((ep) => ep <= own.advanceEps!)
  return { ...show, airFix: { ...own, epDates: Object.keys(epDates).length ? epDates : undefined } }
}
