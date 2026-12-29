import { Suspense, lazy, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react'
import type { AirFix, FriendsMap, Settings, Show } from './types'
import { fetchCalendar, fillSubjects, type CalItem, type SubjectInfo } from './lib/api'
import { verifyToken } from './lib/bgm'
import { SyncEngine } from './lib/sync'
import { beginOauthLogin, completeOauthLogin, fetchOauthConf, type OauthConf } from './lib/oauth'
import { FriendError, fetchFriendWatching } from './lib/friends'
import { pool } from './lib/pool'
import { useEscape, useKeys } from './lib/keys'
import { useClickOutside } from './lib/useClickOutside'
import { withViewTransition } from './lib/anim'
import { displayName, setLang, t } from './lib/i18n'
import Dropdown from './components/Dropdown'
import ErrorBoundary from './components/ErrorBoundary'
import Icon from './components/Icon'
import Notice from './components/Notice'
import PageNav, { type NavKey } from './components/PageNav'
import { appendLog, diffTracking } from './lib/log'
import { fetchBangumiData } from './lib/bangumiData'
import { buildShows, buildUpcoming, fetchEnhance, NO_ENHANCE, withOverride, type Upcoming } from './lib/merge'
import { daysToNext, pickDiscussion, seasonLineup, type SeasonSource } from './lib/discuss'
import { continuity, isTracked, type Continuity } from './lib/progress'
import { hasEnded } from './lib/schedule'
import { weightedScore } from './lib/score'
import { airDay, currentSeason, seasonStartInstant } from './lib/time'
import { fetchSeasonList, fetchSeasonPack, fmtSeason, fmtSeasonShort, seasonMonthOf, seasonStartOf } from './lib/seasons'
import { buildIcs, downloadIcs } from './lib/ics'
import { downloadBackup } from './lib/backup'
import { DEFAULT_FILTERS, LocalStore, type FilterPrefs, type RegionClass } from './lib/store'
import WeekView from './components/WeekView'
import WeekNav from './components/WeekNav'
import MonthNav from './components/MonthNav'
import MonthView, { type MonthCursor } from './components/MonthView'
import DetailModal from './components/DetailModal'
import SidePanel, { MiniCal } from './components/SidePanel'
import KeepPlace from './components/KeepPlace'
import SettingsPanel from './components/SettingsPanel'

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
  { k: 'new', label: '本季新番', title: '本季开播' },
  { k: 'carry', label: '上季续播', title: '上季开播，本季继续播出，本季开始前已播出不超过 20 话' },
  { k: 'long', label: '长期放送', title: '本季开始前已播出超过 20 话' },
]

/** Show.region → 筛选类:实锤日本 / 中国 / 其他海外 / 拿不准 */
const regionClass = (r: string | undefined): RegionClass =>
  r === undefined ? 'jp' : r === 'cn' ? 'cn' : r === 'unknown' ? 'unknown' : 'other'

const REG_OPTS: { k: RegionClass; label: string; title: string }[] = [
  { k: 'jp', label: '日本', title: '已确认产地为日本' },
  { k: 'cn', label: '中国', title: '已确认产地为中国' },
  { k: 'other', label: '其他地区', title: '欧美、韩国等其他地区' },
  { k: 'unknown', label: '未知', title: '产地尚未确认，数据每日更新' },
]

const REP_OPTS: { v: number; label: string }[] = [
  { v: 0, label: '不限' },
  { v: 6.5, label: '≥6.5' },
  { v: 7, label: '≥7' },
  { v: 7.5, label: '≥7.5' },
]

type Page = 'timetable' | 'stats' | 'discuss' | 'join'
const PAGE_HASH: Record<Page, string> = { timetable: '', stats: '#stats', discuss: '#discuss', join: '#join' }
const pageOfHash = (): Page =>
  location.hash === '#stats' ? 'stats' : location.hash === '#discuss' ? 'discuss' : location.hash.startsWith('#join/') ? 'join' : 'timetable'
const local = new LocalStore()
const patchSettings = (patch: Partial<Settings>) => local.update({ settings: { ...local.get().settings, ...patch } })
const patchFilters = (patch: Partial<FilterPrefs>) => local.update({ filters: { ...local.get().filters, ...patch } })
/** 筛选面板的一行标签按钮 */
function ChipRow({ label, chips }: { label: string; chips: { key: string; text: string; title?: string; count: number; on: boolean; onClick: () => void }[] }) {
  return (
    <div className="fp-row">
      <span className="fp-t">{label}</span>
      <span className="fp-chips" role="group" aria-label={label}>
        {chips.map((c) => (
          <button key={c.key} className={`chip${c.on ? ' on' : ''}`} title={c.title} aria-pressed={c.on} onClick={c.onClick}>
            {c.text} <i>{c.count}</i>
          </button>
        ))}
      </span>
    </div>
  )
}

/** 筛选面板展开时才注册 Esc,先关面板,不关后面的详情侧栏 */
function FilterEsc({ close }: { close: () => void }) {
  useEscape(close, false)
  return null
}

/** 多选项:至少留一类,清空没有意义 */
const toggled = <T,>(cur: T[], k: T): T[] => (!cur.includes(k) ? [...cur, k] : cur.length > 1 ? cur.filter((x) => x !== k) : cur)

export default function App() {
  const { settings, tracking, overrides, filters } = useSyncExternalStore(local.subscribe, local.get)
  setLang(settings.lang) // 渲染最上游设定语言,子组件的 t() 全部生效

  const [shows, setShows] = useState<Show[] | null>(null)
  const showsRef = useRef(shows)
  showsRef.current = shows
  /** 已经读进来的任何一季里找这部番(套上本机校正) */
  const findShow = useRef((_: number): Show | undefined => undefined)
  // 加载失败按来源记:一个历史季打不开,不影响当季和别的季
  const [errors, setErrors] = useState<Record<string, unknown>>({}) // 'live' 或归档季 YYYYMM
  const [noEnhance, setNoEnhance] = useState(false) // 放送校正数据没读到
  const [dataTry, setDataTry] = useState(0) // 加一 = 重新读取课表数据
  const [reloading, setReloading] = useState(false)
  const packed = useRef(new Set<number>()) // 每日数据包里收过的条目:它没写的封面、集数,bgm 上当天也没有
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
  const advBtn = useRef<HTMLButtonElement>(null)
  const filterId = useId()
  const { cont: contSel, reg: regSel, repMin, src: srcSel, tag: tagSel } = filters
  const [openId, setOpenId] = useState<number | null>(null)
  // 翻页位置提升到 App:工具条、月历、月课表和键盘都要改它
  const [weekCursor, setWeekCursor] = useState(0) // 相对本周
  const [selDay, setSelDay] = useState<number | null>(null) // 日课表看这周第几天,null = 今天
  const [monthCursor, setMonthCursor] = useState<MonthCursor | null>(null) // null = 默认月
  const [showSettings, setShowSettings] = useState<boolean | 'account'>(false)
  const [showAbout, setShowAbout] = useState(false)
  // 顶层页面:课表 / 统计(#stats),浏览器后退可回课表
  const [page, setPage] = useState<Page>(() => pageOfHash())
  // 下季新番(收录够多才有,见 merge.ts buildUpcoming):作为季度选择里的"下季"一项走周表
  const [nextUp, setNextUp] = useState<Upcoming | null>(null)
  const [seasonSrc, setSeasonSrc] = useState<SeasonSource | null>(null) // 讨论会自己选季度(lib/discuss.ts)
  const pageRef = useRef(page)
  const [friendsMap, setFriendsMap] = useState<FriendsMap>(new Map())
  const [friendErrors, setFriendErrors] = useState<Record<string, FriendError['kind']>>({})
  const [now, setNow] = useState(() => Date.now())
  // 本机事件日志:改状态/加集数/打分记时间戳(未登录也有时间胶囊与节奏图)
  const [engine] = useState(() => new SyncEngine(local, (prev, next) => appendLog(diffTracking(prev, next, findShow.current, Date.now()))))
  const sync = useSyncExternalStore(engine.subscribe, engine.get)
  const account = sync.account
  const [oauthConf, setOauthConf] = useState<OauthConf | null>(null)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme)
    document.documentElement.lang = settings.lang
  }, [settings.theme, settings.lang])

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

  // ── Bangumi 账号:登录与同步都在 lib/sync.ts ─────────────────────
  useEffect(() => engine.start(), [engine])

  const bgmLogin = useCallback(
    async (token: string) => {
      const me = await verifyToken(token.trim()) // 失败抛错,由设置页展示
      try {
        void engine.login({ token: token.trim(), ...me })
      } catch (e) {
        engine.loginFailed(e)
      }
    },
    [engine],
  )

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
        if (acc && alive) void engine.login(acc) // 触发首次双向合并
      } catch (e) {
        if (!alive) return
        engine.loginFailed(e)
        setShowSettings(true) // 让错误立刻可见
      }
    })()
    return () => {
      alive = false
    }
  }, [engine])

  const oauthLogin = useCallback(() => {
    if (oauthConf) beginOauthLogin(oauthConf)
  }, [oauthConf])

  // 只有课表和讨论会显示放送倒计时,统计页和投票页停掉定时器,避免每 30 秒触发无关重绘
  const needClock = page === 'timetable' || page === 'discuss'
  const clockPaused = useRef(false)
  useEffect(() => {
    if (!needClock) {
      clockPaused.current = true
      return
    }
    if (clockPaused.current) {
      clockPaused.current = false
      setNow(Date.now())
    }
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [needClock])

  // ── 数据加载:calendar × bangumi-data × yuc 增强 ────────────────
  // 先用随站点发布的放送表快照出图,实时的到了再换上:首屏不等 bgm,bgm 接口挂了课表也照常。
  const joining = page === 'join' // 投票页的作品资料来自房间,不用下载和计算课表
  useEffect(() => {
    if (joining) return
    let alive = true
    ;(async () => {
      try {
        let missing = false
        const [bd, enh] = await Promise.all([
          fetchBangumiData(),
          fetchEnhance().catch(() => {
            missing = true
            return NO_ENHANCE
          }),
        ])
        if (!alive) return
        setNoEnhance(missing || bd.byId.size === 0) // 排期数据整个没有,时刻全靠星期,同样要说明
        setReloading(false)
        packed.current = new Set(Object.keys(bd.subjects).map(Number))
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
        setSeasonSrc({ bd, enh })
        try {
          const cal = await fetchCalendar()
          if (alive) put(cal)
        } catch (e) {
          if (!bd.calendar?.length) throw e
        }
      } catch (e) {
        if (alive) {
          setErrors((x) => ({ ...x, live: e }))
          setReloading(false)
        }
      }
    })()
    fetchSeasonList().then((list) => alive && setSeasonList(list))
    return () => {
      alive = false
    }
  }, [dataTry, joining])

  // ── 归档季数据包(静态文件,按需加载) ────────────────────────────
  const wantPack = useRef(new Set<string>()) // 正在取的
  const loadPack = useCallback((season: string) => {
    if (wantPack.current.has(season)) return
    wantPack.current.add(season)
    setErrors(({ [season]: _, ...rest }) => rest)
    fetchSeasonPack(season)
      .then((list) => setPacks((p) => ({ ...p, [season]: list })))
      .catch((e) => {
        wantPack.current.delete(season)
        setErrors((x) => ({ ...x, [season]: e }))
      })
  }, [])
  useEffect(() => {
    if (seasonSel !== 'live' && seasonSel !== nextUp?.season) loadPack(seasonSel)
  }, [seasonSel, nextUp?.season, loadPack])

  // ── 背景补全:每日数据包里没收的(当天刚上放送表、数据包缺失),懒拉 bgm 条目 ──
  // 收了但缺集数的不问:打包时刚问过,bgm 上也没有。集数只替在追的问。
  const enriched = useRef(new Set<number>())
  useEffect(() => {
    const mine = (s: Show) => isTracked(tracking, s.id)
    const targets = (showsRef.current ?? [])
      .filter((s) => (!s.image || (!s.epsTotal && mine(s))) && !packed.current.has(s.id) && !enriched.current.has(s.id))
      .sort((a, b) => Number(mine(b)) - Number(mine(a))) // 在追的先补
    if (targets.length === 0) return
    let alive = true
    // 途中改了收藏、这一轮作废了,取到的照样用上
    fillSubjects(targets, () => alive, applySubjectInfo, enriched.current, 40)
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shows?.length, tracking.status]) // 条目本身补全了不重跑,多了、少了才重跑

  /** 用取到的条目信息补上课表里缺的几项。没有可补的就原样返回,整张课表不重新计算 */
  const applySubjectInfo = useCallback((info: SubjectInfo) => {
    const fill = (list: Show[]): Show[] => {
      const s = list.find((x) => x.id === info.id)
      if (!s) return list
      const more: Partial<Show> = {
        epsTotal: s.epsTotal ?? info.eps,
        image: s.image ?? info.image,
        score: s.score ?? info.score,
        rank: s.rank ?? info.rank,
        ratingTotal: s.ratingTotal ?? info.ratingTotal,
        wish: s.wish ?? (s.upcoming ? info.wish : undefined), // 只有下季番剧显示想看人数
      }
      return (Object.keys(more) as (keyof Show)[]).some((k) => more[k] !== s[k]) ? list.map((x) => (x === s ? { ...s, ...more } : x)) : list
    }
    setShows((prev) => prev && fill(prev))
    setNextUp((prev) => {
      const shows = prev && fill(prev.shows)
      return shows && shows !== prev.shows ? { ...prev, shows } : prev
    })
    setPacks((prev) => {
      const next = Object.entries(prev).map(([k, list]) => [k, fill(list)] as const)
      return next.some(([k, list]) => list !== prev[k]) ? Object.fromEntries(next) : prev
    })
  }, [])


  // ── 好友进度 ───────────────────────────────────────────────────
  useEffect(() => {
    if (settings.friends.length === 0) {
      setFriendsMap(new Map())
      setFriendErrors({})
      return
    }
    const ac = new AbortController()
    setFriendsMap(new Map())
    setFriendErrors({})
    const map: FriendsMap = new Map()
    const errs: Record<string, FriendError['kind']> = {}
    void pool(
      settings.friends,
      3,
      async (user) => {
        try {
          const cols = await fetchFriendWatching(user)
          if (ac.signal.aborted) return
          for (const c of cols) {
            let m = map.get(c.subjectId)
            if (!m) {
              m = new Map()
              map.set(c.subjectId, m)
            }
            m.set(user, { ep: c.ep, updatedAt: c.updatedAt })
          }
          setFriendsMap(new Map([...map].map(([k, v]) => [k, new Map(v)])))
        } catch (e) {
          if (ac.signal.aborted) return
          errs[user] = e instanceof FriendError ? e.kind : 'network'
          setFriendErrors({ ...errs })
        }
      },
      ac.signal,
    )
    return () => ac.abort()
  }, [settings.friends])

  // ── 当季实时 / 归档数据包二选一,再叠加本机放送校正 ─────────────
  const season = currentSeason(now)
  // 页面开着跨过季度线:下季变成当季,前瞻收起,停在那一季的切回当季
  const upcoming = nextUp && nextUp.season > season.yyyymm ? nextUp : null
  const previewShows = upcoming?.shows ?? NO_SHOWS
  const hour = Math.floor(now / 3600_000)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const discussion = useMemo(() => seasonSrc && pickDiscussion(seasonSrc, now), [seasonSrc, hour])
  useEffect(() => {
    if (seasonSel === season.yyyymm) setSeasonSel('live')
  }, [seasonSel, season.yyyymm])
  // 下季前瞻:选中的是下季 → 数据来自 upcoming,不是归档包也不是实时 calendar
  const upcomingSel = !!upcoming && seasonSel === upcoming.season
  const archive = seasonSel !== 'live' && !upcomingSel
  const seasonStart = seasonSel !== 'live' ? seasonStartOf(seasonSel) : seasonStartInstant(now)
  // 和讨论会用同一份名单:按正式放送日期算,两处的天数一致
  const premiereIn = useMemo(
    () => (upcomingSel && seasonSrc ? daysToNext(seasonLineup(seasonSrc, seasonSel)?.shows ?? [], settings, now) : null),
    [upcomingSel, seasonSrc, seasonSel, settings, now],
  )
  const baseShows = upcomingSel ? previewShows : archive ? (packs[seasonSel] ?? null) : shows

  // 下季新番里每日数据包还没带上封面 / 想看人数的,进到那一季才逐条懒拉(7 天缓存)
  const enrichedUp = useRef(new Set<number>())
  useEffect(() => {
    if (!upcomingSel) return
    const targets = previewShows.filter((s) => (!s.image || s.wish === undefined) && !packed.current.has(s.id) && !enrichedUp.current.has(s.id))
    if (targets.length === 0) return
    let alive = true
    fillSubjects(targets, () => alive, applySubjectInfo, enrichedUp.current)
    return () => {
      alive = false
    }
  }, [upcomingSel, previewShows.length, applySubjectInfo])

  const effShows = useMemo(
    () => (baseShows ? baseShows.map((s) => withOverride(s, overrides[s.id])) : null),
    [baseShows, overrides],
  )

  // 换季后上两季没看完的,从归档包补进补番清单:不然季度一翻,欠的集就看不见了
  const owedElsewhere = useMemo(() => {
    if (!shows) return false
    const here = new Set(shows.map((s) => s.id))
    return Object.keys(tracking.status).some((id) => tracking.status[Number(id)] === 'watching' && !here.has(Number(id)))
  }, [shows, tracking.status])
  const recent = useMemo(() => seasonList.filter((s) => s < season.yyyymm).sort().slice(-2).reverse(), [seasonList, season.yyyymm])
  useEffect(() => {
    if (seasonSel === 'live' && owedElsewhere) recent.forEach(loadPack)
  }, [seasonSel, owedElsewhere, recent, loadPack])
  const carried = useMemo(() => {
    if (seasonSel !== 'live' || !shows) return NO_SHOWS
    const seen = new Set(shows.map((s) => s.id))
    return recent
      .flatMap((k) => packs[k] ?? [])
      .filter((s) => tracking.status[s.id] === 'watching' && !seen.has(s.id) && seen.add(s.id))
      .map((s) => withOverride(s, overrides[s.id]))
  }, [seasonSel, shows, recent, packs, tracking.status, overrides])

  const setOverride = useCallback((id: number, fix: AirFix | null) => {
    const overrides = { ...local.get().overrides }
    if (fix === null) delete overrides[id]
    else overrides[id] = fix
    local.update({ overrides })
  }, [])

  // ── 过滤 ──
  // 整季都没有产地资料(归档包)时不按产地筛,否则取消过「未知」的人会看到一张空表
  const hasRegions = useMemo(() => !!effShows?.some((s) => s.region !== 'unknown'), [effShows])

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
      if (hasRegions && !regSel.includes(regionClass(s.region))) return false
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
  }, [effShows, hasRegions, filter, query, tracking.status, seasonStart, contSel, regSel, repMin, srcSel, tagSel])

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
    // 选中的一定列出来,哪怕这一季一部都没有、或排在 24 名以外:不然看不出是哪一项挡住了,也没法单独取消
    const withSel = (list: [string, number][], sel: string | null, all: Map<string, number>) =>
      sel && !list.some(([k]) => k === sel) ? [...list, [sel, all.get(sel) ?? 0] as [string, number]] : list
    return { cont, reg, src: withSel(desc(src), srcSel, src), tags: withSel(desc(tags).slice(0, 24), tagSel, tags) }
  }, [effShows, seasonStart, srcSel, tagSel])

  const advCount =
    (contSel.length < DEFAULT_FILTERS.cont.length ? 1 : 0) +
    (hasRegions && regSel.length < DEFAULT_FILTERS.reg.length ? 1 : 0) +
    (repMin > 0 ? 1 : 0) +
    (srcSel ? 1 : 0) +
    (tagSel ? 1 : 0)

  // 点击面板外关闭
  useClickOutside(advOpen, (el) => !!el.closest('.adv-wrap'), () => setAdvOpen(false))

  const stats = useMemo(() => {
    if (!effShows) return null
    // 只数本季在播的(账号同步后 tracking 会含跨季收藏,不能全量数)
    const watching = effShows.filter((s) => tracking.status[s.id] === 'watching').length
    // "本季在播"不算还没开播的(排期数据提前一百天就收录下季)和已经播完的
    const airing = (s: Show) => (!s.begin || s.begin <= now) && !hasEnded(s, now)
    const total = archive || upcomingSel ? effShows.length : effShows.filter(airing).length
    const n = (f: (id: number) => boolean) => effShows.filter((s) => f(s.id)).length
    return { total, watching, mine: n((id) => isTracked(tracking, id)), wish: n((id) => tracking.status[id] === 'wish') }
  }, [effShows, tracking, now, archive, upcomingSel])

  // 导出的是「我在追的」,和正在看哪一季无关:当季加下季
  const exportIcs = useCallback(() => {
    const ids = new Set<number>()
    const mine = [...(shows ?? []), ...previewShows].filter((s) => isTracked(tracking, s.id) && !ids.has(s.id) && ids.add(s.id))
    const ics = buildIcs(mine.map((s) => withOverride(s, overrides[s.id])), tracking, Date.now())
    if (ics.includes('BEGIN:VEVENT')) downloadIcs(ics)
    else window.alert(t('暂无可导出的放送。日历仅包含在看和想看番剧的后续更新。'))
  }, [shows, previewShows, overrides, tracking])

  const wide = useMedia(WIDE)
  const phone = useMedia(PHONE)
  const openShow = openId !== null ? ([...(effShows ?? []), ...carried].find((s) => s.id === openId) ?? null) : null
  const effView: View = view === 'day' && (archive || upcomingSel) ? 'week' : view // 归档季和前瞻没有日课表
  const tableView = effView === 'month' ? 'month' : 'week' // 日、周是同一张课表的两种排法,互换时保留滚动区

  // 点卡片打开详情;侧栏收起时自动展开
  const openDetail = useCallback(
    (id: number) => {
      const open = () => setOpenId(id)
      if (wide && settings.panelOpen) withViewTransition(open, 'panel')
      else open() // 窄屏是弹窗,自带入场;侧栏收着时列宽要变,淡化会叠出两张表
    },
    [wide, settings.panelOpen],
  )
  const todayWd = airDay(now, settings).wd
  const todayIdx = settings.weekStart === 1 ? todayWd - 1 : todayWd % 7
  const jumpToDay = useCallback(
    (offset: number) =>
      withViewTransition(() => {
        const i = todayIdx + offset
        setWeekCursor(Math.floor(i / 7))
        setSelDay(((i % 7) + 7) % 7)
        setView('day')
        requestAnimationFrame(() => document.querySelector('.view-area')?.scrollTo(0, 0))
      }),
    [todayIdx],
  )

  // 视图/翻页/换季一律走交叉淡化(不支持时瞬时切换)
  const changeView = useCallback((v: View) => withViewTransition(() => setView(v)), [])
  const changeFilter = (f: Filter) => f !== filter && withViewTransition(() => setFilter(f), 'table')
  const pageWeek = useCallback((o: number) => withViewTransition(() => setWeekCursor(o)), [])
  const pageMonthTo = useCallback((c: MonthCursor | null) => withViewTransition(() => setMonthCursor(c)), [])

  // 点详情页的题材标签 → 落到筛选面板的题材项(精确匹配,筛选按钮亮起计数)
  const searchTag = useCallback(
    (t: string) => {
      patchFilters({ tag: t })
      if (!wide) setOpenId(null)
    },
    [wide],
  )

  // 滚动区是各页共用的,换页/换视图/换季从头看起(本周课表随后自己滚到"现在")
  useLayoutEffect(() => {
    document.querySelector('.view-area')?.scrollTo(0, 0)
  }, [page, tableView, seasonSel])

  // 换季时游标复位
  useEffect(() => {
    setWeekCursor(0)
    setMonthCursor(null)
  }, [seasonSel])

  const defaultMonth: MonthCursor = useMemo(() => {
    if (archive || upcomingSel) return seasonMonthOf(seasonSel)
    const { y, mo } = airDay(now, settings) // 1 日凌晨还算上个月最后一天,和月课表标的"今天"一致
    return { y, mo }
  }, [archive, upcomingSel, seasonSel, now, settings])
  const effMonthCursor = monthCursor ?? defaultMonth

  // 键盘快捷键:←/→ 翻页,Home 回到今天/本周/本月,D/W/M 切视图
  useKeys((e) => {
    if (page !== 'timetable') return
    const pageMonth = (d: number) => {
      const idx = effMonthCursor.y * 12 + (effMonthCursor.mo - 1) + d
      pageMonthTo({ y: Math.floor(idx / 12), mo: (idx % 12) + 1 })
    }
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const d = e.key === 'ArrowLeft' ? -1 : 1
        if (effView === 'month') pageMonth(d)
        else withViewTransition(() => setWeekCursor((c) => c + d))
        break
      }
      case 'Home':
        if (effView === 'month') pageMonthTo(null)
        else pageWeek(0)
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
      default:
        return
    }
    e.preventDefault()
    return true
  })

  // 侧栏收起时点开番剧,临时展开;关闭详情后收回
  const panelOn = wide && (settings.panelOpen || openShow !== null)
  const viewProps = { tracking, settings, now, seasonStart, archive, friendsMap, onOpen: openDetail }

  const loadError = errors[seasonSel]
  const find = useCallback(
    (id: number): Show | undefined => {
      for (const list of [shows, nextUp?.shows, ...Object.values(packs)]) {
        const s = list?.find((x) => x.id === id)
        if (s) return withOverride(s, overrides[id])
      }
    },
    [shows, nextUp?.shows, packs, overrides],
  )
  findShow.current = find
  const openSeason = useCallback(
    (s: string) => {
      gotoPage('timetable')
      withViewTransition(() => setSeasonSel(s))
    },
    [gotoPage],
  )
  const closePage = useCallback(() => gotoPage('timetable'), [gotoPage])
  const nameOf = (id: number) => {
    const s = findShow.current(id)
    return s ? displayName(s) : `#${id}`
  }


  useEffect(() => {
    if (page === 'join') return
    const site = t('番组课表')
    const part =
      page === 'stats'
        ? t('追番统计')
        : page === 'discuss'
          ? discussion
            ? t('{s} 新番讨论会', { s: fmtSeason(discussion.season) })
            : t('讨论会')
          : upcomingSel
            ? `${t('前瞻')} ${fmtSeason(seasonSel)}`
            : archive
              ? fmtSeason(seasonSel)
              : season.label
    document.title = `${part} · ${site}`
  }, [page, seasonSel, upcomingSel, archive, season.label, discussion?.season, settings.lang])

  const subPage = (el: ReactNode) => (
    <ErrorBoundary key={page} onBack={() => gotoPage('timetable')}>
      <Suspense fallback={<div className="loading" role="status">{t('正在加载…')}</div>}>{el}</Suspense>
    </ErrorBoundary>
  )

  // 参与者的手机投票页:独立一屏,不带课表的页头与工具栏
  if (page === 'join') {
    return subPage(<JoinPage onClose={() => gotoPage('timetable')} />)
  }

  // 课表上方的提示
  const failedCount = account && !account.invalid ? sync.failed.length : 0
  const conflictCount = account ? sync.conflicts.length : 0
  const enhanceMissing = page === 'timetable' && noEnhance && !archive
  const allHidden = page === 'timetable' && !!effShows?.length && visibleShows.length === 0

  const navItems: NavKey[] = ['timetable', ...(upcoming ? (['preview'] as const) : []), ...(discussion || page === 'discuss' ? (['discuss'] as const) : []), 'stats']
  const navCurrent: NavKey = page === 'timetable' ? (upcomingSel ? 'preview' : 'timetable') : page
  const goNav = (k: NavKey) => {
    if (k === 'stats' || k === 'discuss') return gotoPage(k)
    gotoPage('timetable')
    if (k === 'preview' && upcoming) withViewTransition(() => setSeasonSel(upcoming.season))
    else if (upcomingSel) withViewTransition(() => setSeasonSel('live'))
  }

  const tzSeg = (
    <span className="seg small" role="group" aria-label={t('时区')} title={t('时区')}>
      <button className={settings.tzMode === 'local' ? 'on' : ''} aria-pressed={settings.tzMode === 'local'} onClick={() => patchSettings({ tzMode: 'local' })}>
        {t('本地时间')}
      </button>
      <button className={settings.tzMode === 'jst' ? 'on' : ''} aria-pressed={settings.tzMode === 'jst'} onClick={() => patchSettings({ tzMode: 'jst' })}>
        {t('日本时间')}
      </button>
    </span>
  )

  // 宽屏侧栏和窄屏弹窗里的详情共用的参数
  const detailProps = {
    tracking,
    settings,
    now,
    seasonStart,
    friendsMap,
    onSetStatus: engine.setStatus,
    onSetWatched: engine.setWatched,
    onSetRate: engine.setRate,
    onSetMemo: engine.setMemo,
    stored: local.saved,
    onSetOverride: setOverride,
    onSubjectInfo: applySubjectInfo,
    onTag: searchTag,
  }

  return (
    <div className="container">
      <a
        className="skip-link"
        href="#main-content"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('main-content')?.focus()
        }}
      >
        {t('跳至正文')}
      </a>
      <header className="site-header">
        <div className="site-brand">
          <h1>{t('番组课表')}</h1>
          <Dropdown
            className="season-sel"
            title={t('切换季度')}
            inline
            value={seasonSel}
            onChange={(v) => withViewTransition(() => setSeasonSel(v))}
            groups={[
              {
                options: [
                  { value: 'live', label: `${season.label}${t('（当季）')}` },
                  ...(upcoming ? [{ value: upcoming.season, label: `${fmtSeason(upcoming.season)}${t('（下季）')}` }] : []),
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
        </div>
        <PageNav items={navItems} current={navCurrent} onGo={goNav} />
        <span className="spacer" />
        {!phone && page === 'timetable' && (
          <label className="searchbox">
            <Icon name="search" />
            <input
              type="search"
              className="search"
              aria-label={t('搜索标题或标签')}
              placeholder={t('搜索标题或标签')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        )}
        <button className="iconbtn" onClick={() => setShowSettings(true)}>
          <Icon name="gear" />
          {t('设置')}
        </button>
      </header>

      <main id="main-content" className="app-main" tabIndex={-1}>
      {page === 'timetable' && (
      <div className="toolbar">
        <span className="seg" role="group" aria-label={t('课表')}>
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
              aria-pressed={effView === k}
              disabled={(archive || upcomingSel) && k === 'day'}
              title={(archive || upcomingSel) && k === 'day' ? t('日视图仅支持当季') : undefined}
              onClick={() => changeView(k)}
            >
              {t(label)}
            </button>
          ))}
        </span>

        <span className="period-nav">
          {!effShows ? null : effView === 'month' ? (
            <MonthNav cursor={effMonthCursor} resetTo={defaultMonth} archive={archive || upcomingSel} onCursor={pageMonthTo} />
          ) : archive || upcomingSel ? null : (
            <WeekNav
              settings={settings}
              now={now}
              weekOffset={weekCursor}
              onWeekOffset={pageWeek}
              calendar={(close) => (
                <MiniCal
                  shows={effShows}
                  tracking={tracking}
                  settings={settings}
                  now={now}
                  selected={effView === 'day' ? weekCursor * 7 + (selDay ?? todayIdx) - todayIdx : undefined}
                  onJumpDay={(o) => {
                    close()
                    jumpToDay(o)
                  }}
                />
              )}
            />
          )}
        </span>
        {premiereIn ? <span className="to-go">{t('距开播 {n} 天', { n: premiereIn })}</span> : null}
        <span className="spacer" style={{ flex: 1 }} />
        {phone ? (
          <Dropdown
            className={`chip chip-dd${filter === 'all' ? '' : ' on'}`}
            title={t('显示范围')}
            value={filter}
            onChange={(v) => changeFilter(v as Filter)}
            groups={[{ options: FILTERS.map((f) => ({ value: f.k, label: t(f.label) })) }]}
          />
        ) : (
          <span className="seg who" role="group" aria-label={t('显示范围')}>
            {FILTERS.map((f) => (
              <button key={f.k} className={filter === f.k ? (f.k === 'all' ? 'on' : 'on sel') : ''} aria-pressed={filter === f.k} onClick={() => changeFilter(f.k)}>
                {f.k === 'watching' || f.k === 'wish' ? <b className={`sw ${f.k}`} /> : null}
                {t(f.label)}
                {stats ? <i>{{ all: stats.total, mine: stats.mine, watching: stats.watching, wish: stats.wish }[f.k]}</i> : null}
              </button>
            ))}
          </span>
        )}

        <span
          className="adv-wrap"
          onBlur={(e) => {
            const next = e.relatedTarget
            // 点击面板空白处时,焦点会落到外层的主要区域,这时不关闭
            if (advOpen && next instanceof Node && !next.contains(e.currentTarget) && !e.currentTarget.contains(next)) setAdvOpen(false)
          }}
        >
          <button
            ref={advBtn}
            className={`chip${advCount > 0 ? ' on' : ''}`}
            title={t('按范围、产地、评分、来源或题材筛选')}
            aria-expanded={advOpen}
            aria-controls={filterId}
            onClick={() => setAdvOpen((v) => !v)}
          >
            <Icon name="sliders" />
            {t('筛选')}
            {advCount > 0 ? <b className="cnt">{advCount}</b> : null}
          </button>
          {advOpen && (
            <div className="filter-pop" id={filterId}>
              <FilterEsc
                close={() => {
                  setAdvOpen(false)
                  advBtn.current?.focus()
                }}
              />
              <ChipRow
                label={t('范围')}
                chips={CONT_OPTS.map((o) => ({
                  key: o.k,
                  text: t(o.label),
                  title: t(o.title),
                  count: facets.cont[o.k],
                  on: contSel.includes(o.k),
                  onClick: () => patchFilters({ cont: toggled(contSel, o.k) }),
                }))}
              />
              {hasRegions && (facets.reg.cn + facets.reg.other + facets.reg.unknown > 0 || regSel.length < DEFAULT_FILTERS.reg.length) && (
                <ChipRow
                  label={t('产地')}
                  chips={REG_OPTS.filter((o) => facets.reg[o.k] > 0 || regSel.length < DEFAULT_FILTERS.reg.length).map((o) => ({
                    key: o.k,
                    text: t(o.label),
                    title: t(o.title),
                    count: facets.reg[o.k],
                    on: regSel.includes(o.k),
                    onClick: () => patchFilters({ reg: toggled(regSel, o.k) }),
                  }))}
                />
              )}
              <div className="fp-row">
                <span className="fp-t">{t('评分')}</span>
                <span className="seg small" role="group" aria-label={t('评分')}>
                  {REP_OPTS.map((o) => (
                    <button key={o.v} className={repMin === o.v ? 'on' : ''} aria-pressed={repMin === o.v} onClick={() => patchFilters({ repMin: o.v })}>
                      {o.v === 0 ? t('不限') : o.label}
                    </button>
                  ))}
                </span>
                <span className="fp-hint">{t('按评分人数加权计算')}</span>
              </div>
              {facets.src.length > 0 && (
                <ChipRow
                  label={t('来源')}
                  chips={facets.src.map(([k, n]) => ({ key: k, text: k, count: n, on: srcSel === k, onClick: () => patchFilters({ src: srcSel === k ? null : k }) }))}
                />
              )}
              {facets.tags.length > 0 && (
                <ChipRow
                  label={t('题材')}
                  chips={facets.tags.map(([k, n]) => ({ key: k, text: k, count: n, on: tagSel === k, onClick: () => patchFilters({ tag: tagSel === k ? null : k }) }))}
                />
              )}
              <div className="fp-row">
                <span className="fp-t">{t('时区')}</span>
                {tzSeg}
              </div>
              <div className="fp-row">
                <button className="iconbtn" disabled={advCount === 0} onClick={() => patchFilters(DEFAULT_FILTERS)}>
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
        {phone && searchOpen && (
          <input
            type="search"
            className="search"
            aria-label={t('搜索标题或标签')}
            placeholder={t('搜索标题或标签')}
            value={query}
            autoFocus={phone}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}

        {wide && (
          <button
            className="iconbtn"
            title={panelOn ? t('收起侧栏') : t('展开侧栏')}
            aria-label={panelOn ? t('收起侧栏') : t('展开侧栏')}
            aria-expanded={panelOn}
            onClick={() => {
              setOpenId(null)
              patchSettings({ panelOpen: !panelOn })
            }}
          >
            <Icon name="panel" />
          </button>
        )}
      </div>

      )}

      {(!local.saved || failedCount > 0 || conflictCount > 0 || enhanceMissing || allHidden) && (
        <div className="notices">
          {!local.saved && (
            <Notice err action={t('导出追番数据')} onAction={() => downloadBackup(local.get())}>
              {t('存储空间不足，最近的改动未保存')}
            </Notice>
          )}
          {(failedCount > 0 || conflictCount > 0) && (
            <Notice err={failedCount > 0} action={t('查看')} onAction={() => setShowSettings('account')}>
              {failedCount > 0 && conflictCount > 0
                ? t('{n} 条更改未上传，{m} 项记录需要选择', { n: failedCount, m: conflictCount })
                : failedCount > 0
                  ? t('{n} 条更改未上传', { n: failedCount })
                  : t('{n} 项记录需要选择', { n: conflictCount })}
            </Notice>
          )}
          {enhanceMissing && (
            <Notice
              err
              action={t(reloading ? '正在加载…' : '重新加载')}
              disabled={reloading}
              onAction={() => {
                setReloading(true)
                setDataTry((n) => n + 1)
              }}
            >
              {t('放送校正数据未加载，部分时间可能不准确')}
            </Notice>
          )}
          {allHidden && (
            <Notice
              action={t('清除筛选')}
              onAction={() => {
                patchFilters(DEFAULT_FILTERS)
                setFilter('all')
                setQuery('')
              }}
            >
              {t('{n} 部番剧因筛选条件未显示', { n: effShows!.length })}
            </Notice>
          )}
        </div>
      )}

      {page === 'stats' ? (
        <div className="content-row">
          <div className="view-area">
            {subPage(
              <StatsPage
                key={account?.username ?? ''} // 换账号从头来,不留上一个人的内容
                account={account}
                tracking={tracking}
                find={find}
                seasonList={seasonList}
                friends={settings.friends}
                onOpenSeason={openSeason}
                onClose={closePage}
              />,
            )}
          </div>
        </div>
      ) : page === 'discuss' && (seasonSrc || !errors.live) ? (
        <div className="content-row">
          <div className="view-area">
            {subPage(
              <DiscussPage
                discussion={seasonSrc ? discussion : undefined}
                tracking={tracking}
                settings={settings}
                friends={settings.friends}
                hostNick={account?.nickname || account?.username || t('主持人')}
                now={now}
                packed={packed.current}
                onSetStatus={engine.setStatus}
                onSubjectInfo={applySubjectInfo}
                onClose={() => gotoPage('timetable')}
              />,
            )}
          </div>
        </div>
      ) : loadError && !effShows ? (
        <div className="error-box" role="alert">
          {t('无法加载课表数据。请检查网络连接后重试。')}
          <div className="error-actions">
            <button className="iconbtn accent" onClick={() => (seasonSel === 'live' ? location.reload() : loadPack(seasonSel))}>
              {t('重试')}
            </button>
          </div>
          <p className="error-detail">{t('详细信息：{e}', { e: /HTTP \d+/.exec(String(loadError))?.[0] ?? t('网络连接失败') })}</p>
        </div>
      ) : effShows === null ? (
        <div className="loading" role="status">
          {archive ? t('正在加载 {s}课表…', { s: fmtSeason(seasonSel) }) : t('正在加载本季课表…')}
        </div>
      ) : (
        <div className="content-row">
          <KeepPlace key={`${seasonSel} ${tableView}`} on={[visibleShows, panelOn]} anchor={openId}>
            {effView !== 'month' && (
              <WeekView
                key={seasonSel}
                layout={effView}
                selDay={selDay}
                onSelDay={setSelDay}
                shows={visibleShows}
                openId={wide ? openId : null}
                weekOffset={weekCursor}
                upcoming={upcomingSel}
                {...viewProps}
              />
            )}
            {effView === 'month' && (
              <MonthView
                key={seasonSel}
                shows={visibleShows}
                cursor={effMonthCursor}
                onJumpDay={archive || upcomingSel ? undefined : jumpToDay}
                phone={phone}
                {...viewProps}
              />
            )}
          </KeepPlace>
          {wide && (
            <SidePanel
              {...detailProps}
              open={panelOn}
              openShow={openShow}
              shows={effShows}
              carried={carried}
              archive={archive}
              hasLocalOverride={openShow ? openShow.id in overrides : false}
              width={settings.panelWidth}
              onResizeEnd={(w) =>
                w === null
                  ? (setOpenId(null), patchSettings({ panelOpen: false }))
                  : patchSettings({ panelWidth: w })
              }
              onOpen={openDetail}
              onClose={() => (settings.panelOpen ? withViewTransition(() => setOpenId(null), 'panel') : setOpenId(null))}
            />
          )}
        </div>
      )}
      </main>

      {!wide && page === 'timetable' && openShow && !showSettings && !showAbout && (
        <DetailModal {...detailProps} show={openShow} hasLocalOverride={openShow.id in overrides} onClose={() => setOpenId(null)} />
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
          focusAccount={showSettings === 'account'}
          sync={sync}
          nameOf={nameOf}
          backup={local.get()}
          oauth={oauthConf}
          onOauthLogin={oauthLogin}
          onLogin={bgmLogin}
          onLogout={() => engine.logout()}
          onSyncNow={() => void engine.sync(true)}
          onResolve={(c, side) => engine.resolve(c, side)}
          onResolveAll={(side) => engine.resolveAll(side)}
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
