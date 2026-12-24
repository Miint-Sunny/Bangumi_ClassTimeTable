import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import type { AirFix, BgmAccount, CollectMemo, FriendsMap, Settings, Show, Tracking, WatchStatus } from './types'
import { cachedSubject, fetchCalendar, fetchSubject, fetchUserWatching, type CalItem, type SubjectInfo } from './lib/api'
import {
  BgmAuthError,
  STATUS_TO_TYPE,
  clearPullCache,
  loadAccount,
  mergeRemote,
  patchMemo,
  pullCollections,
  saveAccount,
  verifyToken,
} from './lib/bgm'
import { cancelStatus, clearQueue, drainQueue, enqueuePush, pushSummary, queuedIds, type PushPatch } from './lib/outbox'
import { IDLE, type SyncState } from './lib/sync'
import { beginOauthLogin, completeOauthLogin, fetchOauthConf, refreshIfNeeded, type OauthConf } from './lib/oauth'
import { withViewTransition } from './lib/anim'
import { LANGS, displayName, setLang, t, type Lang } from './lib/i18n'
import Dropdown from './components/Dropdown'
import ErrorBoundary from './components/ErrorBoundary'
import Notice from './components/Notice'
import PageNav, { type NavKey } from './components/PageNav'
import { appendLog, diffTracking } from './lib/log'
import { fetchBangumiData } from './lib/bangumiData'
import { buildShows, buildUpcoming, fetchEnhance, type Upcoming } from './lib/merge'
import { behindCount, continuity, isTracked, type Continuity } from './lib/progress'
import { hasEnded } from './lib/schedule'
import { weightedScore } from './lib/score'
import { currentSeason, displayTz, partsInZone, seasonStartInstant } from './lib/time'
import { fetchSeasonList, fetchSeasonPack, fmtSeason, fmtSeasonShort, seasonMonthOf, seasonStartOf } from './lib/seasons'
import { buildIcs, downloadIcs } from './lib/ics'
import { loadPersisted, savePersisted, type RegionClass } from './lib/store'
import WeekView from './components/WeekView'
import DayView from './components/DayView'
import MonthView, { type MonthCursor } from './components/MonthView'
import DetailModal from './components/DetailModal'
import SidePanel from './components/SidePanel'
import SettingsPanel, { BGM_DOMAINS } from './components/SettingsPanel'

/**
 * 课表以外的页面点到才下载。发版后,还开着的旧标签页要的旧文件名已经不在了:自动刷新一次换到新版
 * (地址栏的 #stats 还在,刷新后直接回到这一页);断网,或一分钟内刷新过仍不行,就交给 ErrorBoundary。
 */
function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() =>
    load().catch((e) => {
      if (!navigator.onLine || Date.now() - Number(sessionStorage.getItem('btt:reload')) < 60_000) throw e
      sessionStorage.setItem('btt:reload', String(Date.now()))
      location.reload()
      return new Promise<never>(() => {})
    }),
  )
}
const StatsPage = lazyPage(() => import('./components/StatsPage'))
const DiscussPage = lazyPage(() => import('./components/DiscussPage'))
const JoinPage = lazyPage(() => import('./components/JoinPage'))
const AboutModal = lazyPage(() => import('./components/AboutModal'))

const WIDE = '(min-width: 1000px)' // 详情走右侧常驻面板而非弹窗
const PHONE = '(max-width: 720px)' // 与 styles.css 的手机断点一致

function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const fn = () => setOn(window.matchMedia(query).matches)
    mq.addEventListener('change', fn)
    window.addEventListener('resize', fn) // 部分环境 MQL change 不触发,resize 兜底
    return () => {
      mq.removeEventListener('change', fn)
      window.removeEventListener('resize', fn)
    }
  }, [query])
  return on
}

const NO_SHOWS: Show[] = []

type View = 'day' | 'week' | 'month'
type Filter = 'all' | 'mine' | 'watching' | 'wish'

const FILTERS: { k: Filter; label: string }[] = [
  { k: 'all', label: '全部' },
  { k: 'mine', label: '我的课表' },
  { k: 'watching', label: '在看' },
  { k: 'wish', label: '想看' },
]

const CONT_OPTS: { k: Continuity; label: string; title: string }[] = [
  { k: 'new', label: '本季新番', title: '本季新开播' },
  { k: 'carry', label: '上季续播', title: '上季开播、本季继续(季初已播 ≤20 集)' },
  { k: 'long', label: '长期放送', title: '年番/多年番(季初已播 >20 集)' },
]

/** Show.region → 筛选类:实锤日本 / 中国 / 其他海外 / 拿不准 */
const regionClass = (r: string | undefined): RegionClass =>
  r === undefined ? 'jp' : r === 'cn' ? 'cn' : r === 'unknown' ? 'unknown' : 'other'

const REG_OPTS: { k: RegionClass; label: string; title: string }[] = [
  { k: 'jp', label: '日本', title: '有实锤的日本动画(bangumi-data/yuc 收录,或 bgm 官方产地标注)' },
  { k: 'cn', label: '中国', title: '国创(bgm 官方产地标注)' },
  { k: 'other', label: '其他地区', title: '欧美/韩国等海外作品' },
  { k: 'unknown', label: '未知', title: '暂无可靠产地信号,不硬归类;每日自动复查,有实锤后自动归位' },
]

const REP_OPTS: { v: number; label: string }[] = [
  { v: 0, label: '不限' },
  { v: 6.5, label: '≥6.5' },
  { v: 7, label: '≥7' },
  { v: 7.5, label: '≥7.5' },
]

const THEMES: [Settings['theme'], string][] = [
  ['bgm-dark', 'Bangumi深色'],
  ['dark', '深色'],
  ['contrast', '高对比深色'],
  ['light', '白色'],
]

type Page = 'timetable' | 'stats' | 'discuss' | 'join'
const PAGE_HASH: Record<Page, string> = { timetable: '', stats: '#stats', discuss: '#discuss', join: '#join' }
const pageOfHash = (): Page =>
  location.hash === '#stats' ? 'stats' : location.hash === '#discuss' ? 'discuss' : location.hash.startsWith('#join/') ? 'join' : 'timetable'
/** 参会者链接 #join/房间码 */
const joinCodeOfHash = () => /^#join\/([A-Za-z0-9]{6})$/.exec(location.hash)?.[1]?.toUpperCase() ?? ''

export default function App() {
  const init = useRef(loadPersisted())
  const [settings, setSettings] = useState<Settings>(init.current.settings)
  setLang(settings.lang) // 渲染最上游设定语言,子组件的 t() 全部生效
  const [tracking, setTracking] = useState<Tracking>(init.current.tracking)
  const [overrides, setOverrides] = useState<Record<number, AirFix>>(init.current.overrides)

  const [shows, setShows] = useState<Show[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [seasonSel, setSeasonSel] = useState<string>('live') // 'live' 或归档季 YYYYMM
  const [seasonList, setSeasonList] = useState<string[]>([])
  const [packs, setPacks] = useState<Record<string, Show[]>>({})
  // 手机上七列课表只能看个大概,先给"今天"
  const [view, setView] = useState<View>(() => (window.matchMedia(PHONE).matches ? 'day' : 'week'))
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false) // 手机上搜索框平时收起
  // 筛选面板(搜索框左侧):范围多选 / 产地 / 口碑加权分下限 / 来源 / 题材,选择持久化
  const [advOpen, setAdvOpen] = useState(false)
  const [contSel, setContSel] = useState<Continuity[]>(init.current.filters.cont)
  const [regSel, setRegSel] = useState<RegionClass[]>(init.current.filters.reg)
  const [repMin, setRepMin] = useState(init.current.filters.repMin)
  const [srcSel, setSrcSel] = useState<string | null>(init.current.filters.src)
  const [tagSel, setTagSel] = useState<string | null>(init.current.filters.tag)
  const [openId, setOpenId] = useState<number | null>(null)
  const [dayCursor, setDayCursor] = useState(0) // 日/周/月游标提升到 App:迷你月历跳转 + 键盘翻页
  const [weekCursor, setWeekCursor] = useState(0)
  const [monthCursor, setMonthCursor] = useState<MonthCursor | null>(null) // null = 默认月
  const [showSettings, setShowSettings] = useState(false)
  const [showAbout, setShowAbout] = useState(false)
  // 顶层页面:课表 / 统计(#stats),浏览器后退可回课表
  const [page, setPage] = useState<Page>(() => pageOfHash())
  // 下季新番(收录够多才有,见 merge.ts buildUpcoming):作为季度选择里的"下季"一项走周表
  const [nextUp, setNextUp] = useState<Upcoming | null>(null)
  const pageRef = useRef(page)
  const [friendsMap, setFriendsMap] = useState<FriendsMap>(new Map())
  const [friendErrors, setFriendErrors] = useState<Record<string, string>>({})
  const [now, setNow] = useState(() => Date.now())
  const [account, setAccount] = useState<BgmAccount | null>(() => loadAccount())
  const [syncState, setSyncState] = useState<SyncState>(() => ({ ...IDLE, ...pushSummary() }))
  const [oauthConf, setOauthConf] = useState<OauthConf | null>(null)

  // ── 持久化 & 主题 ──────────────────────────────────────────────
  const [stored, setStored] = useState(true) // 最近一次改动有没有真的存进浏览器
  const persisted = useMemo(
    () => ({ settings, tracking, overrides, filters: { cont: contSel, reg: regSel, repMin, src: srcSel, tag: tagSel } }),
    [settings, tracking, overrides, contSel, regSel, repMin, srcSel, tagSel],
  )
  useEffect(() => {
    setStored(savePersisted(persisted))
    document.documentElement.setAttribute('data-theme', settings.theme)
    document.documentElement.lang = settings.lang
  }, [persisted, settings.theme, settings.lang])

  // 主题切换时给全站颜色一个短暂的渐变窗口(首次挂载不做,避免开屏闪变)
  const themeAnimReady = useRef(false)
  useEffect(() => {
    if (!themeAnimReady.current) {
      themeAnimReady.current = true
      return
    }
    const el = document.documentElement
    el.setAttribute('data-theme-anim', '')
    const t = window.setTimeout(() => el.removeAttribute('data-theme-anim'), 300)
    return () => {
      window.clearTimeout(t)
      el.removeAttribute('data-theme-anim')
    }
  }, [settings.theme])

  // ── 本机事件日志:改状态/加集数/打分记时间戳(未登录也有时间胶囊与节奏图)──
  const skipLogRef = useRef(false)
  const prevTrackingRef = useRef(tracking)
  useEffect(() => {
    const prev = prevTrackingRef.current
    prevTrackingRef.current = tracking
    if (skipLogRef.current) {
      skipLogRef.current = false
      return
    }
    appendLog(diffTracking(prev, tracking, shows, Date.now()))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracking])

  // ── 页面切换(#stats / #preview):进入子页 pushState,浏览器后退回课表 ──
  const gotoPage = useCallback((p: Page) => {
    if (p === pageRef.current) return
    pageRef.current = p
    setPage(p)
    if (p !== 'timetable') history.pushState(null, '', PAGE_HASH[p])
    else if (location.hash) history.pushState(null, '', location.pathname + location.search)
  }, [])
  useEffect(() => {
    const onPop = () => {
      const p = pageOfHash()
      pageRef.current = p
      setPage(p)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // ── Bangumi 账号:令牌登录 + 双向同步 ───────────────────────────
  const accountRef = useRef(account)
  const trackingRef = useRef(tracking)
  useEffect(() => {
    accountRef.current = account
    saveAccount(account)
  }, [account])
  useEffect(() => {
    trackingRef.current = tracking
  }, [tracking])

  const loggedOut = useCallback((kind: 'expired' | 'invalid') => {
    setAccount((a) => (a ? { ...a, invalid: true, refreshToken: undefined } : a)) // 续期令牌也被拒了,不用再拿它试
    setSyncState({ ...IDLE, ...pushSummary(), error: { kind } })
  }, [])

  /** OAuth 令牌到期前静默续期;bgm 拒绝续期 → 标记失效。个人令牌原样通过。续期服务不通时抛错。 */
  const ensureFresh = useCallback(async (): Promise<BgmAccount | null> => {
    const acc = accountRef.current
    if (!acc || (acc.invalid && !acc.refreshToken)) return null
    const fresh = await refreshIfNeeded(acc)
    if (!fresh) {
      loggedOut('expired')
      return null
    }
    if (fresh === acc) return acc.invalid ? null : acc
    const next = { ...fresh, invalid: undefined }
    accountRef.current = next // setAccount 的 effect 是异步的,先手动同步 ref
    setAccount(next)
    return next
  }, [loggedOut])

  const drainTimer = useRef<number | null>(null)
  const drainNow = useCallback(async () => {
    try {
      const acc = await ensureFresh()
      if (acc) await drainQueue(acc)
      setSyncState((s) => ({ ...s, ...pushSummary() }))
    } catch (e) {
      if (e instanceof BgmAuthError) loggedOut('invalid')
      else setSyncState((s) => ({ ...s, ...pushSummary() }))
    }
  }, [ensureFresh, loggedOut])
  const scheduleDrain = useCallback(() => {
    if (drainTimer.current) window.clearTimeout(drainTimer.current)
    drainTimer.current = window.setTimeout(drainNow, 1500)
  }, [drainNow])

  const syncingRef = useRef(false)
  const triedAt = useRef(0)
  const doSync = useCallback(async (force = false) => {
    if (syncingRef.current) return
    syncingRef.current = true
    triedAt.current = Date.now()
    setSyncState((s) => ({ ...s, busy: true }))
    try {
      const acc = await ensureFresh()
      if (!acc) return
      let pushed = 0
      if (acc.mergedOnce) pushed += await drainQueue(acc, force) // 先推后拉,拉到的就包含本机改动
      const remote = await pullCollections(acc, force)
      const { tracking: merged, pushes } = mergeRemote(trackingRef.current, remote, !acc.mergedOnce, queuedIds())
      skipLogRef.current = true // 同步合并不是本机操作,不进事件日志
      setTracking(merged)
      const pushIds = Object.keys(pushes).map(Number)
      for (const id of pushIds) enqueuePush(id, pushes[id], STATUS_TO_TYPE[merged.status[id]])
      if (pushIds.length || !acc.mergedOnce) pushed += await drainQueue(acc)
      if (!acc.mergedOnce) setAccount((a) => (a ? { ...a, mergedOnce: true } : a))
      setSyncState({ busy: false, at: Date.now(), pushed, partial: remote.partial, ...pushSummary() })
    } catch (e) {
      if (e instanceof BgmAuthError) loggedOut('invalid')
      else setSyncState((s) => ({ ...s, ...pushSummary(), error: { kind: 'sync', detail: e instanceof Error ? e.message : String(e) } }))
    } finally {
      syncingRef.current = false
      setSyncState((s) => (s.busy ? { ...s, busy: false } : s))
    }
  }, [ensureFresh, loggedOut])

  // 打开时同步一次;页面摆在前台时每半小时一次,放在后台不拉,切回来再补;断网恢复后立即补一次。
  useEffect(() => {
    if (!account?.token || (account.invalid && !account.refreshToken)) return
    doSync()
    const poll = () => {
      if (!document.hidden && Date.now() - triedAt.current >= 30 * 60_000) doSync()
    }
    const id = window.setInterval(poll, 5 * 60_000)
    document.addEventListener('visibilitychange', poll)
    const online = () => doSync()
    window.addEventListener('online', online)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', poll)
      window.removeEventListener('online', online)
    }
  }, [account?.token, account?.invalid, account?.refreshToken, doSync])

  const bgmLogin = useCallback(async (token: string) => {
    const me = await verifyToken(token.trim()) // 失败抛错,由设置页展示
    setAccount({ token: token.trim(), ...me, mergedOnce: false })
  }, [])

  const bgmLogout = useCallback(() => {
    const acc = accountRef.current
    if (acc) clearPullCache(acc.username)
    clearQueue()
    setAccount(null) // 本机追番记录保留
    setSyncState(IDLE)
  }, [])

  // OAuth(可选):读站点根目录 oauth.json;URL 带 ?code= 时完成一键登录
  useEffect(() => {
    let alive = true
    ;(async () => {
      const conf = await fetchOauthConf().catch(() => null)
      if (!alive) return
      setOauthConf(conf)
      if (!conf) return
      try {
        const acc = await completeOauthLogin(conf)
        if (acc && alive) setAccount(acc) // 触发首次双向合并
      } catch (e) {
        if (!alive) return
        setSyncState((s) => ({ ...s, error: { kind: 'login', detail: e instanceof Error ? e.message : String(e) } }))
        setShowSettings(true) // 让错误立刻可见
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  const oauthLogin = useCallback(() => {
    if (oauthConf) beginOauthLogin(oauthConf)
  }, [oauthConf])

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])

  // ── 数据加载:calendar × bangumi-data × yuc 增强 ────────────────
  // 先用随站点发布的放送表快照出图,实时的到了再换上:首屏不等 bgm,bgm 接口挂了课表也照常。
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [bd, enh] = await Promise.all([fetchBangumiData(), fetchEnhance()])
        if (!alive) return
        const put = (cal: CalItem[]) =>
          setShows((prev) => {
            const known = new Map((prev ?? []).map((s) => [s.id, s]))
            return buildShows(cal, bd, enh, Date.now()).map((s) => {
              const k = known.get(s.id) // 换表时留住已经补全的封面和集数
              return k ? { ...s, image: s.image ?? k.image, epsTotal: s.epsTotal ?? k.epsTotal } : s
            })
          })
        if (bd.calendar?.length) put(bd.calendar)
        setNextUp(buildUpcoming(bd, enh, Date.now()))
        try {
          const cal = await fetchCalendar()
          if (alive) put(cal)
        } catch (e) {
          if (!bd.calendar?.length) throw e
        }
      } catch (e) {
        if (alive) setLoadError(e instanceof Error ? e.message : String(e))
      }
    })()
    fetchSeasonList().then((list) => alive && setSeasonList(list))
    return () => {
      alive = false
    }
  }, [])

  // ── 归档季数据包(静态文件,按需加载) ────────────────────────────
  useEffect(() => {
    if (seasonSel === 'live' || packs[seasonSel] || seasonSel === nextUp?.season) return
    let alive = true
    fetchSeasonPack(seasonSel)
      .then((list) => alive && setPacks((p) => ({ ...p, [seasonSel]: list })))
      .catch((e) => alive && setLoadError(e instanceof Error ? e.message : String(e)))
    return () => {
      alive = false
    }
  }, [seasonSel, packs, nextUp?.season])

  // ── 背景补全:每日数据包里没有的(刚上放送表、数据包缺失),懒拉 bgm 条目 ──
  // 集数只替在追的问:下季番大多还没写集数,逐条去问也是白问
  const enriched = useRef(new Set<number>())
  useEffect(() => {
    if (!shows) return
    const mine = (s: Show) => isTracked(tracking, s.id)
    const targets = shows
      .filter((s) => (!s.image || (!s.epsTotal && mine(s))) && !enriched.current.has(s.id))
      .sort((a, b) => Number(mine(b)) - Number(mine(a))) // 在追的先补
    if (targets.length === 0) return
    let alive = true
    ;(async () => {
      let asked = 0 // 只有真正打到 bgm 的才计数,本机 7 天缓存里有的不占名额
      for (const t of targets) {
        const hit = cachedSubject(t.id)
        if (!hit && ++asked > 40) continue
        enriched.current.add(t.id)
        try {
          const info = hit ?? (await fetchSubject(t.id))
          if (!alive) return
          applySubjectInfo(info)
        } catch {}
        if (!hit) await new Promise((r) => setTimeout(r, 120))
      }
    })()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shows === null, tracking.status])

  const applySubjectInfo = useCallback((info: SubjectInfo) => {
    const patch = (s: Show): Show =>
      s.id === info.id
        ? {
            ...s,
            epsTotal: s.epsTotal ?? info.eps,
            image: s.image ?? info.image,
            score: s.score ?? info.score,
            rank: s.rank ?? info.rank,
            ratingTotal: s.ratingTotal ?? info.ratingTotal,
            wish: s.wish ?? info.wish,
          }
        : s
    setShows((prev) => (prev ? prev.map(patch) : prev))
    setNextUp((prev) => (prev?.shows.some((s) => s.id === info.id) ? { ...prev, shows: prev.shows.map(patch) } : prev))
  }, [])


  // ── 好友进度 ───────────────────────────────────────────────────
  useEffect(() => {
    let alive = true
    if (settings.friends.length === 0) {
      setFriendsMap(new Map())
      return
    }
    ;(async () => {
      const map: FriendsMap = new Map()
      const errs: Record<string, string> = {}
      for (const user of settings.friends) {
        try {
          const cols = await fetchUserWatching(user)
          for (const c of cols) {
            let m = map.get(c.subjectId)
            if (!m) {
              m = new Map()
              map.set(c.subjectId, m)
            }
            m.set(user, { ep: c.ep, updatedAt: c.updatedAt })
          }
        } catch (e) {
          errs[user] = e instanceof Error && e.message.includes('404') ? '用户不存在或收藏不公开' : '拉取失败'
        }
        if (!alive) return
      }
      if (alive) {
        setFriendsMap(map)
        setFriendErrors(errs)
      }
    })()
    return () => {
      alive = false
    }
  }, [settings.friends])

  // ── 当季实时 / 归档数据包二选一,再叠加本机放送校正 ─────────────
  const season = currentSeason(now)
  // 页面开着跨过季度线:下季变成当季,前瞻收起,停在那一季的切回当季
  const upcoming = nextUp && nextUp.season > season.yyyymm ? nextUp : null
  const previewShows = upcoming?.shows ?? NO_SHOWS
  useEffect(() => {
    if (seasonSel === season.yyyymm) setSeasonSel('live')
  }, [seasonSel, season.yyyymm])
  // 下季前瞻:选中的是下季 → 数据来自 upcoming,不是归档包也不是实时 calendar
  const upcomingSel = !!upcoming && seasonSel === upcoming.season
  const archive = seasonSel !== 'live' && !upcomingSel
  const seasonStart = seasonSel !== 'live' ? seasonStartOf(seasonSel) : seasonStartInstant(now)
  const daysToSeason = Math.ceil((seasonStart - now) / 86400_000)
  const baseShows = upcomingSel ? previewShows : archive ? (packs[seasonSel] ?? null) : shows

  // 下季新番里每日数据包还没带上封面 / 想看人数的,进到那一季才逐条懒拉(7 天缓存)
  const enrichedUp = useRef(new Set<number>())
  useEffect(() => {
    if (!upcomingSel && page !== 'discuss') return
    const targets = previewShows.filter((s) => (!s.image || s.wish === undefined) && !enrichedUp.current.has(s.id))
    if (targets.length === 0) return
    let alive = true
    ;(async () => {
      for (const s of targets) {
        enrichedUp.current.add(s.id)
        try {
          const info = await fetchSubject(s.id)
          if (!alive) return
          applySubjectInfo(info)
        } catch {}
        await new Promise((r) => setTimeout(r, 120))
      }
    })()
    return () => {
      alive = false
    }
  }, [upcomingSel, page, previewShows.length, applySubjectInfo])

  const effShows = useMemo(
    () => (baseShows ? baseShows.map((s) => (overrides[s.id] ? { ...s, airFix: overrides[s.id] } : s)) : null),
    [baseShows, overrides],
  )

  const setOverride = useCallback((id: number, fix: AirFix | null) => {
    setOverrides((o) => {
      const next = { ...o }
      if (fix === null) delete next[id]
      else next[id] = fix
      return next
    })
  }, [])

  // ── 过滤 ───────────────────────────────────────────────────────
  const visibleShows = useMemo(() => {
    if (!effShows) return []
    const q = query.trim().toLowerCase()
    return effShows.filter((s) => {
      const st = tracking.status[s.id]
      if (filter === 'mine' && !isTracked(tracking, s.id)) return false
      if (filter === 'watching' && st !== 'watching') return false
      if (filter === 'wish' && st !== 'wish') return false
      if (!contSel.includes(continuity(s, seasonStart))) return false
      if (!regSel.includes(regionClass(s.region))) return false
      if (repMin > 0) {
        const w = weightedScore(s.score, s.ratingTotal)
        if (w === undefined || w < repMin) return false
      }
      if (srcSel && s.sourceType !== srcSel) return false
      if (tagSel && !(s.tags ?? []).includes(tagSel)) return false
      if (q) {
        const hay = `${s.nameCn} ${s.nameJp} ${s.nameHant ?? ''} ${s.nameEn ?? ''} ${(s.tags ?? []).join(' ')}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [effShows, filter, query, tracking.status, seasonStart, contSel, regSel, repMin, srcSel, tagSel])

  // 筛选面板的 facet 统计(基于未过滤全集,数量不随选择跳动)
  const facets = useMemo(() => {
    const cont: Record<Continuity, number> = { new: 0, carry: 0, long: 0 }
    const reg: Record<RegionClass, number> = { jp: 0, cn: 0, other: 0, unknown: 0 }
    const src = new Map<string, number>()
    const tags = new Map<string, number>()
    for (const s of effShows ?? []) {
      cont[continuity(s, seasonStart)]++
      reg[regionClass(s.region)]++
      if (s.sourceType) src.set(s.sourceType, (src.get(s.sourceType) ?? 0) + 1)
      for (const t of s.tags ?? []) tags.set(t, (tags.get(t) ?? 0) + 1)
    }
    const desc = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])
    return { cont, reg, src: desc(src), tags: desc(tags).slice(0, 24) }
  }, [effShows, seasonStart])

  const advCount =
    (contSel.length < 3 ? 1 : 0) +
    (regSel.length < 4 ? 1 : 0) +
    (repMin > 0 ? 1 : 0) +
    (srcSel ? 1 : 0) +
    (tagSel ? 1 : 0)

  const toggleCont = useCallback((k: Continuity) => {
    setContSel((cur) => {
      if (cur.includes(k)) {
        const next = cur.filter((x) => x !== k)
        return next.length > 0 ? next : cur // 至少留一类,清空没有意义
      }
      return [...cur, k]
    })
  }, [])

  const toggleReg = useCallback((k: RegionClass) => {
    setRegSel((cur) => {
      if (cur.includes(k)) {
        const next = cur.filter((x) => x !== k)
        return next.length > 0 ? next : cur // 至少留一类
      }
      return [...cur, k]
    })
  }, [])

  const clearAdv = useCallback(() => {
    setContSel(['new', 'carry', 'long'])
    setRegSel(['jp', 'cn', 'other', 'unknown'])
    setRepMin(0)
    setSrcSel(null)
    setTagSel(null)
  }, [])

  // 点击面板外关闭
  useEffect(() => {
    if (!advOpen) return
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.adv-wrap')) setAdvOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [advOpen])

  const stats = useMemo(() => {
    if (!effShows) return null
    // 只数本季在播的(账号同步后 tracking 会含跨季收藏,不能全量数)
    const watching = effShows.filter((s) => tracking.status[s.id] === 'watching').length
    const behindTotal = effShows.reduce((acc, s) => acc + behindCount(s, tracking, now), 0)
    // "本季在播"不算还没开播的(排期数据提前一百天就收录下季)和已经播完的
    const airing = (s: Show) => (!s.begin || s.begin <= now) && !hasEnded(s, now)
    const total = archive || upcomingSel ? effShows.length : effShows.filter(airing).length
    return { total, watching, behindTotal }
  }, [effShows, tracking, now, archive, upcomingSel])

  /** 改动入队;没登录或令牌已失效就只留在本机 */
  const push = useCallback(
    (id: number, patch: PushPatch, cur: WatchStatus) => {
      const acc = accountRef.current
      if (!acc || acc.invalid) return
      enqueuePush(id, patch, STATUS_TO_TYPE[cur])
      scheduleDrain()
    },
    [scheduleDrain],
  )

  const setStatus = useCallback(
    (id: number, s: WatchStatus | null) => {
      setTracking((t) => {
        const status = { ...t.status }
        if (s === null) delete status[id]
        else status[id] = s
        return { ...t, status }
      })
      if (s !== null) push(id, { type: STATUS_TO_TYPE[s] }, s)
      // bgm API 无"删除收藏",本地取消追番不回写;还没送出去的那次改动撤回
      else if (accountRef.current) cancelStatus(accountRef.current.username, id)
    },
    [push],
  )

  // 进度、评分、标签都挂在收藏上:没收藏的只存本机,不替用户在 bgm 上新建一条
  const setWatched = useCallback(
    (id: number, n: number) => {
      setTracking((t) => ({ ...t, watched: { ...t.watched, [id]: n } }))
      const st = trackingRef.current.status[id]
      if (st) push(id, { ep: n }, st)
    },
    [push],
  )

  /** patch 只含改过的字段,空值 = 清空 */
  const setMemo = useCallback(
    (id: number, patch: CollectMemo) => {
      setTracking((t) => {
        const memos = { ...t.memos }
        const memo = patchMemo(memos[id], patch)
        if (memo) memos[id] = memo
        else delete memos[id]
        return { ...t, memos }
      })
      const st = trackingRef.current.status[id]
      if (st) push(id, patch, st)
    },
    [push],
  )

  const setRate = useCallback(
    (id: number, rate: number) => {
      setTracking((t) => {
        const rates = { ...t.rates }
        if (rate === 0) delete rates[id]
        else rates[id] = rate
        return { ...t, rates }
      })
      const st = trackingRef.current.status[id]
      if (st) push(id, { rate }, st)
    },
    [push],
  )

  const patchSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...patch }))
  }, [])

  const exportIcs = useCallback(() => {
    if (effShows) downloadIcs(buildIcs(effShows, tracking, Date.now()))
  }, [effShows, tracking])

  const wide = useMedia(WIDE)
  const phone = useMedia(PHONE)
  const openShow = openId !== null && effShows ? (effShows.find((s) => s.id === openId) ?? null) : null
  const effView: View = view === 'day' && (archive || upcomingSel) ? 'week' : view // 日视图是"今天前后",只对当季有意义

  // 点卡片打开详情;侧栏收起时自动展开
  const openDetail = useCallback(
    (id: number) => {
      setOpenId(id)
      setSettings((s) => (s.panelOpen ? s : { ...s, panelOpen: true }))
    },
    [],
  )
  const jumpToDay = useCallback((offset: number) => {
    withViewTransition(() => {
      setDayCursor(offset)
      setView('day')
    })
  }, [])

  // 视图/翻页/换季一律走交叉淡化(不支持时瞬时切换)
  const changeView = useCallback((v: View) => withViewTransition(() => setView(v)), [])
  const pageDay = useCallback((o: number) => withViewTransition(() => setDayCursor(o)), [])
  const pageWeek = useCallback((o: number) => withViewTransition(() => setWeekCursor(o)), [])
  const pageMonthTo = useCallback((c: MonthCursor | null) => withViewTransition(() => setMonthCursor(c)), [])

  // 点详情页的题材标签 → 落到筛选面板的题材项(精确匹配,筛选按钮亮起计数)
  const searchTag = useCallback(
    (t: string) => {
      setTagSel(t)
      if (!wide) setOpenId(null)
    },
    [wide],
  )

  // 滚动区是各页共用的,换页/换视图/换季从头看起(本周课表随后自己滚到"现在")
  useLayoutEffect(() => {
    document.querySelector('.view-area')?.scrollTo(0, 0)
  }, [page, effView, seasonSel])

  // 换季时游标复位
  useEffect(() => {
    setDayCursor(0)
    setWeekCursor(0)
    setMonthCursor(null)
  }, [seasonSel])

  const defaultMonth: MonthCursor = useMemo(() => {
    if (archive || upcomingSel) return seasonMonthOf(seasonSel)
    const p = partsInZone(now, displayTz(settings))
    return { y: p.y, mo: p.mo }
  }, [archive, upcomingSel, seasonSel, now, settings])
  const effMonthCursor = monthCursor ?? defaultMonth

  // 键盘快捷键:←/→ 翻页,Home 回到今天/本周/本月,D/W/M 切视图
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable))
        return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const pageMonth = (d: number) => {
        const idx = effMonthCursor.y * 12 + (effMonthCursor.mo - 1) + d
        pageMonthTo({ y: Math.floor(idx / 12), mo: (idx % 12) + 1 })
      }
      switch (e.key) {
        case 'ArrowLeft':
        case 'ArrowRight': {
          const d = e.key === 'ArrowLeft' ? -1 : 1
          if (effView === 'day') withViewTransition(() => setDayCursor((c) => c + d))
          else if (effView === 'week') withViewTransition(() => setWeekCursor((c) => c + d))
          else pageMonth(d)
          e.preventDefault()
          break
        }
        case 'Home':
          if (effView === 'day') pageDay(0)
          else if (effView === 'week') pageWeek(0)
          else pageMonthTo(null)
          e.preventDefault()
          break
        case 'd':
        case 'D':
          if (!archive && !upcomingSel) changeView('day')
          break
        case 'w':
        case 'W':
          changeView('week')
          break
        case 'm':
        case 'M':
          changeView('month')
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [effView, archive, upcomingSel, effMonthCursor, changeView, pageDay, pageWeek, pageMonthTo])

  const panelW = effView === 'day' ? settings.panelWidthDay : settings.panelWidth
  const viewProps = { tracking, settings, now, seasonStart, archive, friendsMap, onOpen: openDetail }

  const nameOf = (id: number) => {
    const s = shows?.find((x) => x.id === id) ?? effShows?.find((x) => x.id === id)
    return s ? displayName(s) : `#${id}`
  }

  const subPage = (el: ReactNode) => (
    <ErrorBoundary key={page} onBack={() => gotoPage('timetable')}>
      <Suspense fallback={<div className="loading">{t('载入中…')}</div>}>{el}</Suspense>
    </ErrorBoundary>
  )

  // 参会者的手机投票页:独立一屏,不带课表的页头与工具栏
  if (page === 'join') {
    return subPage(<JoinPage code={joinCodeOfHash()} shows={previewShows} onSubjectInfo={applySubjectInfo} onClose={() => gotoPage('timetable')} />)
  }

  const navItems: NavKey[] = ['timetable', ...(upcoming ? (['preview', 'discuss'] as const) : []), 'stats']
  const navCurrent: NavKey = page === 'timetable' ? (upcomingSel ? 'preview' : 'timetable') : page
  const goNav = (k: NavKey) => {
    if (k === 'stats' || k === 'discuss') return gotoPage(k)
    gotoPage('timetable')
    if (k === 'preview' && upcoming) withViewTransition(() => setSeasonSel(upcoming.season))
    else if (upcomingSel) withViewTransition(() => setSeasonSel('live'))
  }

  const tzSeg = (
    <span className="seg small" title={t('时区')}>
      <button className={settings.tzMode === 'local' ? 'on' : ''} onClick={() => patchSettings({ tzMode: 'local' })}>
        {t('本地时间')}
      </button>
      <button className={settings.tzMode === 'jst' ? 'on' : ''} onClick={() => patchSettings({ tzMode: 'jst' })}>
        {t('日本时间')}
      </button>
    </span>
  )

  return (
    <div className="container">
      <header className="site-header">
        <h1>
          {t('番组课表')}
          <Dropdown
            className="season-sel"
            title={t('切换季度')}
            inline
            value={seasonSel}
            onChange={(v) => withViewTransition(() => setSeasonSel(v))}
            groups={[
              {
                options: [
                  { value: 'live', label: `${season.label}${t('(当季)')}` },
                  ...(upcoming ? [{ value: upcoming.season, label: `${fmtSeason(upcoming.season)}${t('(下季)')}` }] : []),
                ],
              },
              ...Object.entries(
                seasonList
                  .filter((s) => s !== season.yyyymm)
                  .reduce<Record<string, string[]>>((acc, s) => {
                    ;(acc[s.slice(0, 4)] ??= []).push(s)
                    return acc
                  }, {}),
              )
                .sort(([a], [b]) => b.localeCompare(a)) // 年份键会被对象按数值升序排,这里按新→旧
                .map(([year, list]) => ({
                  label: year,
                  options: [...list].sort().map((s) => ({ value: s, label: fmtSeasonShort(s), title: fmtSeason(s) })), // 一行内 1→10 月
                })),
            ]}
          />
        </h1>
        {stats && (
          <span className="stats">
            {t(upcomingSel ? '下季新番' : archive ? '该季收录' : '本季在播')} <b>{stats.total}</b> {t('部')}
            {upcomingSel && daysToSeason > 0 ? ` · ${t('距开播 {n} 天', { n: daysToSeason })}` : ''} · {t('在看')}{' '}
            <b>{stats.watching}</b>
            {stats.behindTotal > 0 && (
              <>
                {' '}
                <span className="behind-total">{t('欠了 {n} 集没看', { n: stats.behindTotal })}</span>
              </>
            )}
          </span>
        )}
        <PageNav items={navItems} current={navCurrent} onGo={goNav} />
        <span className="spacer" />
        <span className="domains" title={t('Bangumi 各域名登录互不相通,选常用的')}>
          {BGM_DOMAINS.map((d) => (
            <a key={d} href={`https://${d}`} target="_blank" rel="noreferrer">
              {d}
            </a>
          ))}
        </span>
        <Dropdown
          className="season-sel theme-sel"
          title={t('色彩模式')}
          align="right"
          value={settings.theme}
          onChange={(v) => patchSettings({ theme: v as Settings['theme'] })}
          groups={[{ options: THEMES.map(([k, label]) => ({ value: k, label: t(label) })) }]}
        />
        <Dropdown
          className="season-sel lang-sel"
          title={t('语言')}
          align="right"
          value={settings.lang}
          onChange={(v) => patchSettings({ lang: v as Lang })}
          groups={[{ options: LANGS.map(([k, label]) => ({ value: k, label })) }]}
        />
        <button className="iconbtn" onClick={() => setShowAbout(true)}>
          {t('关于')}
        </button>
        <button className="iconbtn" onClick={() => setShowSettings(true)}>
          {t('设置')}
        </button>
      </header>

      {page === 'timetable' && (
      <div className="toolbar">
        <span className="seg">
          {(
            [
              ['day', '日'],
              ['week', '周'],
              ['month', '月'],
            ] as [View, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              className={effView === k ? 'on' : ''}
              disabled={(archive || upcomingSel) && k === 'day'}
              title={(archive || upcomingSel) && k === 'day' ? t('日视图仅当季可用') : undefined}
              onClick={() => changeView(k)}
            >
              {t(label)}
            </button>
          ))}
        </span>

        {phone ? (
          <Dropdown
            className={`chip chip-dd${filter === 'all' ? '' : ' on'}`}
            title={t('显示哪些番')}
            value={filter}
            onChange={(v) => setFilter(v as Filter)}
            groups={[{ options: FILTERS.map((f) => ({ value: f.k, label: t(f.label) })) }]}
          />
        ) : (
          FILTERS.map((f) => (
            <button key={f.k} className={`chip${filter === f.k ? ' on' : ''}`} onClick={() => setFilter(f.k)}>
              {t(f.label)}
            </button>
          ))
        )}

        <span className="adv-wrap">
          <button
            className={`chip${advCount > 0 ? ' on' : ''}`}
            title={t('范围 / 产地 / 口碑 / 来源 / 题材')}
            onClick={() => setAdvOpen((v) => !v)}
          >
            {t('筛选')}
            {advCount > 0 ? ` ${advCount}` : ''} ▾
          </button>
          {advOpen && (
            <div className="filter-pop">
              <div className="fp-row">
                <span className="fp-t">{t('范围')}</span>
                <span className="fp-chips">
                  {CONT_OPTS.map((o) => (
                    <button
                      key={o.k}
                      className={`chip${contSel.includes(o.k) ? ' on' : ''}`}
                      title={t(o.title)}
                      onClick={() => toggleCont(o.k)}
                    >
                      {t(o.label)} <i>{facets.cont[o.k]}</i>
                    </button>
                  ))}
                </span>
              </div>
              {facets.reg.cn + facets.reg.other + facets.reg.unknown > 0 && (
                <div className="fp-row">
                  <span className="fp-t">{t('产地')}</span>
                  <span className="fp-chips">
                    {REG_OPTS.filter((o) => facets.reg[o.k] > 0).map((o) => (
                      <button
                        key={o.k}
                        className={`chip${regSel.includes(o.k) ? ' on' : ''}`}
                        title={t(o.title)}
                        onClick={() => toggleReg(o.k)}
                      >
                        {t(o.label)} <i>{facets.reg[o.k]}</i>
                      </button>
                    ))}
                  </span>
                </div>
              )}
              <div className="fp-row">
                <span className="fp-t">{t('口碑')}</span>
                <span className="seg small">
                  {REP_OPTS.map((o) => (
                    <button key={o.v} className={repMin === o.v ? 'on' : ''} onClick={() => setRepMin(o.v)}>
                      {o.v === 0 ? t('不限') : o.label}
                    </button>
                  ))}
                </span>
                <span className="fp-hint">{t('按评分人数加权,小样本高分不虚高')}</span>
              </div>
              {facets.src.length > 0 && (
                <div className="fp-row">
                  <span className="fp-t">{t('来源')}</span>
                  <span className="fp-chips">
                    {facets.src.map(([k, n]) => (
                      <button
                        key={k}
                        className={`chip${srcSel === k ? ' on' : ''}`}
                        onClick={() => setSrcSel(srcSel === k ? null : k)}
                      >
                        {k} <i>{n}</i>
                      </button>
                    ))}
                  </span>
                </div>
              )}
              {facets.tags.length > 0 && (
                <div className="fp-row">
                  <span className="fp-t">{t('题材')}</span>
                  <span className="fp-chips">
                    {facets.tags.map(([k, n]) => (
                      <button
                        key={k}
                        className={`chip${tagSel === k ? ' on' : ''}`}
                        onClick={() => setTagSel(tagSel === k ? null : k)}
                      >
                        {k} <i>{n}</i>
                      </button>
                    ))}
                  </span>
                </div>
              )}
              {phone && (
                <div className="fp-row">
                  <span className="fp-t">{t('时区')}</span>
                  {tzSeg}
                </div>
              )}
              <div className="fp-row">
                <button className="iconbtn" disabled={advCount === 0} onClick={clearAdv}>
                  {t('清除筛选')}
                </button>
              </div>
            </div>
          )}
        </span>

        {phone && (
          <button className={`chip${searchOpen || query ? ' on' : ''}`} aria-expanded={searchOpen} onClick={() => setSearchOpen((v) => !v)}>
            {t('搜索')}
          </button>
        )}
        {(!phone || searchOpen) && (
          <input
            type="search"
            className="search"
            placeholder={t('搜索标题 / 标签…')}
            value={query}
            autoFocus={phone}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}

        <span className="spacer" style={{ flex: 1 }} />

        {!phone && tzSeg}
        {wide && (
          <button
            className="iconbtn"
            title={settings.panelOpen ? t('收起侧栏') : t('展开侧栏')}
            onClick={() => patchSettings({ panelOpen: !settings.panelOpen })}
          >
            {settings.panelOpen ? '⇥' : '⇤'}
          </button>
        )}
      </div>

      )}

      {!stored && <Notice err>{t('浏览器存储空间不足,最近的改动未保存。请在设置中导出追番数据,再清理浏览器存储空间。')}</Notice>}
      {account && !account.invalid && syncState.failed.length > 0 && (
        <Notice err>{t('{n} 条改动未能写回 bgm.tv,原因见设置。', { n: syncState.failed.length })}</Notice>
      )}

      {page === 'stats' ? (
        <div className="content-row">
          <div className="view-area">
            {subPage(
              <StatsPage
                account={account}
                tracking={tracking}
                shows={shows}
                seasonList={seasonList}
                friends={settings.friends}
                onOpenSeason={(s) => {
                  gotoPage('timetable')
                  withViewTransition(() => setSeasonSel(s))
                }}
                onClose={() => gotoPage('timetable')}
              />,
            )}
          </div>
        </div>
      ) : page === 'discuss' && upcoming ? (
        <div className="content-row">
          <div className="view-area">
            {subPage(
              <DiscussPage
                season={upcoming.season}
                shows={previewShows}
                tracking={tracking}
                settings={settings}
                friends={settings.friends}
                hostNick={account?.nickname || account?.username || t('主持人')}
                now={now}
                onSetStatus={setStatus}
                onSubjectInfo={applySubjectInfo}
                onClose={() => gotoPage('timetable')}
              />,
            )}
          </div>
        </div>
      ) : loadError ? (
        <div className="error-box">
          {t('数据加载失败:')}
          {loadError}
          <br />
          {t('请检查网络后')}
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault()
              location.reload()
            }}
          >
            {t('重试')}
          </a>
        </div>
      ) : effShows === null ? (
        <div className="loading">
          {archive ? t('正在加载 {s} 归档…', { s: fmtSeason(seasonSel) }) : t('正在拉取本季放送表…')}
        </div>
      ) : (
        <div className="content-row">
          <div className="view-area">
            {effView === 'week' && (
              <WeekView
                key={seasonSel}
                shows={visibleShows}
                weekOffset={weekCursor}
                onWeekOffset={pageWeek}
                upcoming={upcomingSel}
                onToggleDense={() => patchSettings({ fullRows: !settings.fullRows })}
                {...viewProps}
              />
            )}
            {effView === 'day' && (
              <DayView
                key={seasonSel}
                shows={visibleShows}
                dayOffset={dayCursor}
                onDayOffset={pageDay}
                {...viewProps}
              />
            )}
            {effView === 'month' && (
              <MonthView
                key={seasonSel}
                shows={visibleShows}
                cursor={effMonthCursor}
                resetTo={defaultMonth}
                onCursor={pageMonthTo}
                onJumpDay={archive || upcomingSel ? undefined : jumpToDay}
                phone={phone}
                {...viewProps}
              />
            )}
          </div>
          {wide && settings.panelOpen && (
            <SidePanel
              openShow={openShow}
              shows={effShows}
              tracking={tracking}
              settings={settings}
              now={now}
              seasonStart={seasonStart}
              archive={archive}
              friendsMap={friendsMap}
              hasLocalOverride={openShow ? openShow.id in overrides : false}
              tz={displayTz(settings)}
              width={panelW}
              view={effView}
              dayCursor={dayCursor}
              onResizeEnd={(w) =>
                w === null
                  ? patchSettings({ panelOpen: false })
                  : patchSettings(effView === 'day' ? { panelWidthDay: w } : { panelWidth: w })
              }
              onJumpDay={jumpToDay}
              onTag={searchTag}
              onOpen={openDetail}
              onSetStatus={setStatus}
              onSetWatched={setWatched}
              onSetRate={setRate}
              onSetMemo={setMemo}
              stored={stored}
              onSetOverride={setOverride}
              onSubjectInfo={applySubjectInfo}
              onClose={() => setOpenId(null)}
            />
          )}
        </div>
      )}

      {!wide && openShow && (
        <DetailModal
          show={openShow}
          tracking={tracking}
          settings={settings}
          now={now}
          seasonStart={seasonStart}
          friendsMap={friendsMap}
          hasLocalOverride={openShow.id in overrides}
          onSetStatus={setStatus}
          onSetWatched={setWatched}
          onSetRate={setRate}
          onSetMemo={setMemo}
          stored={stored}
          onSetOverride={setOverride}
          onSubjectInfo={applySubjectInfo}
          onTag={searchTag}
          onClose={() => setOpenId(null)}
        />
      )}

      {showAbout && (
        <ErrorBoundary onBack={() => setShowAbout(false)}>
          <Suspense>
            <AboutModal onClose={() => setShowAbout(false)} />
          </Suspense>
        </ErrorBoundary>
      )}

      {showSettings && (
        <SettingsPanel
          settings={settings}
          friendErrors={friendErrors}
          account={account}
          sync={syncState}
          nameOf={nameOf}
          backup={persisted}
          oauth={oauthConf}
          onOauthLogin={oauthLogin}
          onLogin={bgmLogin}
          onLogout={bgmLogout}
          onSyncNow={() => doSync(true)}
          onChange={patchSettings}
          onExportIcs={exportIcs}
          onAbout={() => {
            setShowSettings(false)
            setShowAbout(true)
          }}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  )
}
