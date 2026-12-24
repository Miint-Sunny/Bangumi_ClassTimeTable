export type WatchStatus = 'wish' | 'watching' | 'done' | 'dropped'

export interface SiteLink {
  site: string // 平台展示名,如 "哔哩哔哩"
  url: string
}

/**
 * 放送校正:覆盖"begin + 每周一集"线性推导的例外规则。
 * 两条规则可组合表达常见变体:
 *   整批先行 6 集,第 7 集起周更  → { advanceEps:6, anchorEp:7, anchorAt:'...' }
 *   1~3 先行,第 4 集起周更       → { advanceEps:3, advanceAt:'...', anchorEp:4, anchorAt:'...' }
 * 已播集数 = 各规则推得的最大值。
 */
export interface AirFix {
  epDates?: Record<string, string> // 指定集数的精确播出时刻 ISO(最高优先;可表达休播/提档/先行)
  advanceEps?: number // 前 N 集已整批放出
  advanceAt?: string // 放出时刻 ISO(缺省 = 开播时刻)
  anchorEp?: number // 常规周更锚点:第 anchorEp 集…
  anchorAt?: string // …于 anchorAt 播出,此后每 periodDays 一集
  eps?: number // 总集数覆盖
  note?: string // 人话说明,显示在详情页
  source?: string // 查证依据链接(yuc/官网/公告/bgm.wiki)
}

/** 合并后的番剧条目(calendar API + bangumi-data + yuc 增强) */
export interface Show {
  id: number // bangumi subject id
  nameCn: string
  nameJp: string
  nameHant?: string // 繁中译名(bangumi-data titleTranslate)
  nameEn?: string // 英文译名(同上);界面语言决定展示哪个,见 i18n.displayName
  image?: string
  score?: number
  rank?: number
  ratingTotal?: number // 评分人数 —— 小样本的高分要靠它收缩,防虚高
  watchers?: number // 多少人在看(collection.doing)
  airWeekdayJst?: number // ISO 1=周一..7=周日,来自 calendar API 的分组
  begin?: number // 第一集播出时刻(epoch ms),来自 bangumi-data
  end?: number // 完结时刻(epoch ms),0 = 未完结
  periodDays: number // 放送周期(天),周番 7
  broadcastAt?: number // bangumi-data broadcast 锚点:长篇换档后相位比 begin 准(柯南 begin 是 1996 年周一档)
  region?: string // 产地:undefined=有依据的日本作品;'cn' 中国;'unknown' 没有依据;其余海外区码
  epsTotal?: number // 总集数(来自 /v0/subjects,懒加载)
  summary?: string
  officialSite?: string
  sites: SiteLink[]
  fromCalendar: boolean // false = bangumi-data 独有(流媒体全集/未上 calendar)
  // yuc 增强字段(可选,由 refresh-data skill 生成)
  tags?: string[]
  pvUrl?: string
  sourceType?: string
  airFix?: AirFix // 放送校正(enhance.json 默认,本机 overrides 优先)
  // 前瞻页(下季新番:yuc 新番表骨架 + bgm 条目富化)
  upcoming?: boolean
  firstAirDate?: string // 首播日 YYYY-MM-DD(JST 日历日;没有精确时刻时用,归档包里也有)
  airHint?: string // yuc 的放送文字原文,如 "10/3周六深夜"
  web?: boolean // 网络放送(无固定电视档)
  wish?: number // bgm 想看人数(期待度)
}

/** 课表格子:某番在展示时区下的放送位置 */
export interface AirSlot {
  show: Show
  day: number // ISO 1..7(深夜表记开启时已归到前一天)
  minutes: number // 当日分钟数,深夜表记下可 >= 1440(25:30 → 1530)
  label: string // "22:00" / "25:30"
  known: boolean // 是否有精确时间
}

/** 收藏的附加信息(对应 bgm 收藏面板):标签 / 吐槽 / 仅自己可见 */
export interface CollectMemo {
  tags?: string[]
  comment?: string
  private?: boolean
}

/** 键名同 bgm 收藏的六项,见 reconcile.ts */
export type Edited = Partial<Record<'type' | 'ep' | 'rate' | 'tags' | 'comment' | 'private', number>>
export interface Cancelled {
  at: number // 取消的时刻
  was?: string // 当时 bgm 上那一条的摘要;不知道时为空
}

export interface Tracking {
  status: Record<number, WatchStatus>
  watched: Record<number, number> // subject id → 看到第几集
  rates: Record<number, number> // subject id → 我的评分 1~10(bgm 同一套语义)
  memos: Record<number, CollectMemo> // subject id → 标签/吐槽/可见性
  owner?: string // 这份记录属于哪个 bgm 用户名;没连接过账号时为空
  edited: Record<number, Edited> // 本机改过、还没和 bgm 对上的项,各是什么时候改的(ms)
  cancelled: Record<number, Cancelled> // 取消追番的记录:bgm 不能删收藏,同步时靠它不把取消的又加回来
}

export interface Settings {
  theme: 'bgm-dark' | 'dark' | 'contrast' | 'light'
  lang: 'zh-Hans' | 'zh-Hant' | 'ja' | 'en' // 界面语言,首访跟随浏览器
  tzMode: 'local' | 'jst'
  lateNightCutoff: number // 深夜表记:凌晨 N 点前归前一天(显示 24+ 小时);0 = 按实际日期
  weekStart: 1 | 7 // 周一或周日开头
  friends: string[] // bgm 用户名
  fullRows: boolean // 周课表里"白天 / 时刻未定"两行:true = 全部展开成大卡片,false = 收成封面墙
  panelOpen: boolean // 宽屏右侧面板展开/收起
  panelWidth: number // 周/月视图下的面板宽度
  panelWidthDay: number // 日视图下的面板宽度(当日信息少,默认更宽)
}

/** Bangumi 账号(个人令牌或 OAuth)。存独立的 localStorage 键,不随备份导出。 */
export interface BgmAccount {
  token: string
  username: string
  nickname: string
  avatar?: string
  mergedOnce?: boolean // 旧版的标记:本机记录和这个账号合并过
  invalid?: boolean // 令牌已失效(401),等用户重新登录
  kind?: 'token' | 'oauth' // 缺省 = 'token'(手动粘贴的个人令牌)
  refreshToken?: string // 仅 oauth:用于到期前静默续期
  expiresAt?: number // 仅 oauth:access_token 过期时刻(epoch ms)
}

export interface FriendState {
  ep: number
  updatedAt?: string
}

/** subjectId → username → 进度 */
export type FriendsMap = Map<number, Map<string, FriendState>>
