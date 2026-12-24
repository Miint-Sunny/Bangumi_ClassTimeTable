/**
 * 轻量四语言层(简中 / 繁中 / 日本語 / EN),零依赖。
 *
 * 约定:简中原文即字典 key —— 组件里 t('设置') 直接可读;缺译自动回落简中,
 * 永远不会渲染出 key 名。{n} 形式的占位符在译文中原样保留,由 t() 统一替换。
 * App 渲染最上方调用 setLang(settings.lang),React 自上而下渲染保证子组件取到新语言。
 */

export type Lang = 'zh-Hans' | 'zh-Hant' | 'ja' | 'en'

export const LANGS: [Lang, string][] = [
  ['zh-Hans', '简中'],
  ['zh-Hant', '繁中'],
  ['ja', '日本語'],
  ['en', 'EN'],
]

let cur: Lang = 'zh-Hans'
export const setLang = (l: Lang) => {
  cur = l
}
export const getLang = () => cur

export function detectLang(): Lang {
  const l = (navigator.language || '').toLowerCase()
  if (l.startsWith('ja')) return 'ja'
  if (l.startsWith('zh'))
    return /tw|hk|mo|hant/.test(l) ? 'zh-Hant' : 'zh-Hans'
  return 'en'
}

// value = [繁中, 日本語, EN]
const DICT: Record<string, [string, string, string]> = {
  // ── 追番统计页 ──
  '周几 × 时段': ['週幾 × 時段', '曜日 × 時間帯', 'Weekday × hour'],
  一天里的时段: ['一天裡的時段', '1日の時間帯', 'Time of day'],
  '高峰 {h} 点': ['高峰 {h} 點', 'ピーク {h} 時', 'peak at {h}:00'],
  观看节奏: ['觀看節奏', '視聴リズム', 'Watch rhythm'],
  '最近一年,每格一天': ['最近一年,每格一天', '直近1年、1マス=1日', 'Last year, one cell per day'],
  '正在整理时间线…': ['正在整理時間線…', 'タイムラインを集計中…', 'Crunching the timeline…'],
  动作: ['動作', 'アクション', 'Actions'],
  '{n} 个活跃日': ['{n} 個活躍日', '{n} 日活動', '{n} active days'],
  深夜党指数: ['深夜黨指數', '深夜派指数', 'Night-owl index'],
  '0–5 点占比': ['0–5 點佔比', '0〜5時の割合', 'share at 0–5h'],
  一集平均耗时: ['一集平均耗時', '1話あたりの間隔', 'Per-episode pace'],
  同一部相邻两话的中位间隔: ['同一部相鄰兩話的中位間隔', '同作品の連続2話の中央値間隔', 'median gap between consecutive eps of one show'],
  '{n} 小时': ['{n} 小時', '{n} 時間', '{n} h'],
  '{n} 天': ['{n} 天', '{n} 日', '{n} d'],
  连续追番周数: ['連續追番週數', '連続視聴週数', 'Week streak'],
  最长追番: ['最長追番', '最長追跡', 'Longest follow'],
  最忙的一天: ['最忙的一天', '最も忙しい日', 'Busiest day'],
  '{m}月': ['{m}月', '{m}月', 'M{m}'],
  '{n} 次': ['{n} 次', '{n} 回', '{n}'],
  少: ['少', '少', 'Less'],
  多: ['多', '多', 'More'],
  周一: ['週一', '月', 'Mon'],
  周二: ['週二', '火', 'Tue'],
  周三: ['週三', '水', 'Wed'],
  周四: ['週四', '木', 'Thu'],
  周五: ['週五', '金', 'Fri'],
  周六: ['週六', '土', 'Sat'],
  周日: ['週日', '日', 'Sun'],
  口味逆风盘: ['口味逆風盤', '逆張り度', 'Taste vs crowd'],
  挑剔度: ['挑剔度', '辛口度', 'Pickiness'],
  我的分减站均分的平均: ['我的分減站均分的平均', '自分の点−サイト平均の平均', 'mean of my score − site score'],
  与站均的相关系数: ['與站均的相關係數', 'サイト平均との相関', 'Correlation with site'],
  可比对的作品: ['可比對的作品', '比較可能な作品', 'Comparable shows'],
  '私藏神作(我 ≥8,高出站均 ≥1.5)': ['私藏神作(我 ≥8,高出站均 ≥1.5)', '隠れた神作(自分≥8、平均より+1.5以上)', 'Hidden gems (me ≥8, ≥1.5 above site)'],
  '众人皆醉(我 ≤5,低于站均 ≥2)': ['眾人皆醉(我 ≤5,低於站均 ≥2)', '世間とズレた作品(自分≤5、平均より−2以下)', 'Against the crowd (me ≤5, ≥2 below site)'],
  弃番解剖: ['棄番解剖', '切り解剖', 'Drop anatomy'],
  '一部都没弃过,了不起': ['一部都沒棄過,了不起', '1本も切っていない、すごい', 'Never dropped a show. Impressive'],
  弃番数: ['棄番數', '切った本数', 'Dropped'],
  平均弃在: ['平均棄在', '平均で切る話数', 'Avg drop point'],
  '第 {n} 话': ['第 {n} 話', '第 {n} 話', 'ep {n}'],
  '{len} 话完走率': ['{len} 話完走率', '{len}話の完走率', 'Finish rate ({len} eps)'],
  弃在第几话: ['棄在第幾話', '何話で切ったか', 'Dropped at episode'],
  '最容易弃的题材(≥4 部)': ['最容易棄的題材(≥4 部)', '切りやすいジャンル(4作以上)', 'Most-dropped genres (≥4 shows)'],
  '追新 vs 补番': ['追新 vs 補番', '新作追い vs 積み消化', 'New vs backlog'],
  追新率: ['追新率', '新作追い率', 'Same-season rate'],
  '开播 120 天内看完': ['開播 120 天內看完', '放送開始から120日以内に完走', 'finished within 120 days of airing'],
  平均滞后: ['平均滯後', '平均遅れ', 'Avg lag'],
  开播到看完: ['開播到看完', '放送開始から完走まで', 'from airing to finish'],
  '每年看完的番里,补的往年番有多少': ['每年看完的番裡,補的往年番有多少', '各年に完走した作品のうち過去作の割合', 'Of shows finished each year, how many were backlog'],
  '看完 {n} 部,其中补番 {m} 部': ['看完 {n} 部,其中補番 {m} 部', '完走 {n} 本、うち過去作 {m} 本', '{n} finished, {m} from backlog'],
  当年新番: ['當年新番', 'その年の新作', 'Same-year shows'],
  补往年的番: ['補往年的番', '過去作', 'Backlog'],
  冷门指数: ['冷門指數', 'マイナー度', 'Obscurity index'],
  看过作品的站内收藏人数中位数: ['看過作品的站內收藏人數中位數', '視聴作品の収蔵者数の中央値', 'median collectors of shows you watched'],
  你看过的最冷门的几部: ['你看過的最冷門的幾部', '視聴した中で最もマイナーな作品', 'The most obscure shows you watched'],
  '{n} 人': ['{n} 人', '{n} 人', '{n} people'],
  口味演变: ['口味演變', '嗜好の変化', 'Taste over time'],
  '按首播年,看过/在看作品的题材占比': ['按首播年,看過/在看作品的題材佔比', '放送年ごとのジャンル比率(視聴/視聴中)', 'genre share of watched shows by airing year'],
  其他: ['其他', 'その他', 'Other'],
  '制作公司 / 导演 / 声优榜': ['製作公司 / 導演 / 聲優榜', '制作会社 / 監督 / 声優ランキング', 'Studios / directors / voice actors'],
  '要拉取 {n} 部条目的制作与角色信息(官方 API,每部两次请求,结果缓存 30 天)': ['要拉取 {n} 部條目的製作與角色資訊(官方 API,每部兩次請求,結果快取 30 天)', '{n} 作品の制作・キャスト情報を取得します(公式API、1作品2リクエスト、30日キャッシュ)', 'Fetch staff & cast for {n} shows (official API, 2 requests each, cached 30 days)'],
  开始统计: ['開始統計', '集計開始', 'Compute'],
  '已拉取 {a} / {b}': ['已拉取 {a} / {b}', '取得済 {a} / {b}', 'Fetched {a} / {b}'],
  制作公司: ['製作公司', '制作会社', 'Studio'],
  导演: ['導演', '監督', 'Director'],
  '声优(主角/配角)': ['聲優(主角/配角)', '声優(主役/脇役)', 'Voice actors (main/supporting)'],
  '最右一列是我给这些作品的平均分——验证"某声优出场即高分"的迷信': ['最右一列是我給這些作品的平均分——驗證「某聲優出場即高分」的迷信', '右端は自分がつけた平均点。「この声優が出れば高評価」説の検証用', 'Right column = my average score for their shows — test the "this VA means a 9" superstition'],
  好友重合度: ['好友重合度', 'フレンドとの重なり', 'Friend overlap'],
  '在「设置 → 好友」里填上 bgm 用户名,这里就能算口味相似度': ['在「設定 → 好友」裡填上 bgm 使用者名稱,這裡就能算口味相似度', '「設定 → フレンド」にbgmのユーザー名を入れると嗜好の類似度を計算できます', 'Add bgm usernames under Settings → Friends to compare taste'],
  共同收藏: ['共同收藏', '共通の収蔵', 'Both collected'],
  共同看过: ['共同看過', '共に視聴', 'Both watched'],
  口味相似度: ['口味相似度', '嗜好の類似度', 'Taste match'],
  '共同打分 {n} 部': ['共同打分 {n} 部', '共通で評価 {n} 作品', '{n} rated by both'],
  样本不足: ['樣本不足', 'サンプル不足', 'too few'],
  计算: ['計算', '計算', 'Compute'],
  演示数据: ['演示資料', 'デモデータ', 'Demo data'],
  查看演示数据: ['查看演示資料', 'デモデータを見る', 'View demo data'],
  退出演示: ['退出演示', 'デモを終了', 'Exit demo'],
  '这是演示数据(从站内归档抽样的真实作品),登录 bgm 后显示你自己的收藏。': ['這是演示資料(從站內歸檔抽樣的真實作品),登入 bgm 後顯示你自己的收藏。', 'これはデモデータです(アーカイブから抽出した実在作品)。bgm にログインすると自分の収蔵が表示されます。', 'Demo data (real shows sampled from the archives). Sign in to bgm to see your own collection.'],
  返回课表: ['返回課表', '時間割へ戻る', 'Back to timetable'],
  平均分: ['平均分', '平均点', 'Avg score'],
  时间胶囊: ['時間膠囊', 'タイムカプセル', 'Time capsule'],
  收藏: ['收藏', '収蔵', 'Collected'],
  完成率: ['完成率', '完了率', 'Finish rate'],
  标准差: ['標準差', '標準偏差', 'Std dev'],
  评分数: ['評分數', '評価数', 'Rated'],
  完成了: ['完成了', '完了', 'Finished'],
  '{a} of {b} 话': ['{a} of {b} 話', '{a} / {b} 話', '{a} of {b} eps'],
  '看过第 {n} 话': ['看過第 {n} 話', '第 {n} 話を視聴', 'Watched ep {n}'],
  更多: ['更多', 'もっと見る', 'More'],
  没有更多了: ['沒有更多了', 'これ以上ありません', 'No more'],
  '时间胶囊需要登录 bgm;镜像站点无此功能': ['時間膠囊需要登入 bgm;鏡像站點無此功能', 'タイムカプセルは bgm ログインが必要です(ミラーでは利用不可)', 'Time capsule needs bgm sign-in and is unavailable on the mirror'],
  '（{n} 分）': ['（{n} 分）', '({n} 点)', '({n})'],
  还没有记录: ['還沒有記錄', 'まだ記録がありません', 'Nothing yet'],
  统计: ['統計', '統計', 'Stats'],
  追番统计: ['追番統計', '視聴統計', 'Watch stats'],
  搁置: ['擱置', '保留', 'On hold'],
  '共 {n} 部': ['共 {n} 部', '全 {n} 作品', '{n} shows'],
  '更新于 {t}': ['更新於 {t}', '{t} 更新', 'updated {t}'],
  刷新: ['重新整理', '更新', 'Refresh'],
  '正在拉取全部收藏…': ['正在拉取全部收藏…', '全収蔵を取得中…', 'Fetching your full collection…'],
  '登录 bgm 账号后可统计全部历史收藏;现在只统计本机记录的当季追番。': [
    '登入 bgm 帳號後可統計全部歷史收藏;現在只統計本機記錄的當季追番。',
    'bgmにログインすると全履歴を集計できます。今はこの端末に記録された今期分のみです。',
    'Sign in to bgm to include your whole history; showing only this device’s current-season records for now.',
  ],
  '约 {n} 集': ['約 {n} 集', '約 {n} 話', '~{n} eps'],
  追番年数: ['追番年數', '視聴歴', 'Years'],
  '{n} 年': ['{n} 年', '{n} 年', '{n} yrs'],
  '自 {y} 年起': ['自 {y} 年起', '{y} 年から', 'since {y}'],
  平均打分: ['平均打分', '平均評価', 'My avg'],
  '站均 {s}': ['站均 {s}', 'サイト平均 {s}', 'site avg {s}'],
  每季追番: ['每季追番', 'シーズン別', 'Per season'],
  每年追番: ['每年追番', '年別', 'Per year'],
  '点击柱子跳到该季归档(2014 年起)': ['點擊柱子跳到該季歸檔(2014 年起)', 'クリックでそのシーズンのアーカイブへ(2014年〜)', 'Click a bar to open that season’s archive (2014+)'],
  换季对比: ['換季對比', 'シーズン比較', 'Season vs season'],
  本季: ['本季', '今期', 'This season'],
  上季: ['上季', '前期', 'Last season'],
  完走率: ['完走率', '完走率', 'Finish rate'],
  '完走率 = 看过 ÷ (看过 + 抛弃)': ['完走率 = 看過 ÷ (看過 + 拋棄)', '完走率 = 見た ÷ (見た + 切った)', 'Finish rate = done ÷ (done + dropped)'],
  评分分布: ['評分分布', '評価分布', 'Rating spread'],
  '打过分 {n} 部': ['打過分 {n} 部', '評価済 {n} 作品', '{n} rated'],
  题材偏好: ['題材偏好', 'ジャンル傾向', 'Genre taste'],
  年度足迹: ['年度足跡', '年別の記録', 'By year'],
  年份: ['年份', '年', 'Year'],
  均分: ['均分', '平均', 'Avg'],
  最高分: ['最高分', '最高評価', 'Top pick'],
  '我的神作(9 分以上)': ['我的神作(9 分以上)', '神作(9点以上)', 'My 9+ picks'],
  暂无数据: ['暫無資料', 'データなし', 'No data'],
  '拉取失败:{e}': ['拉取失敗:{e}', '取得失敗:{e}', 'Fetch failed: {e}'],
  '数据来自你的 Bangumi 收藏': ['資料來自你的 Bangumi 收藏', 'あなたのBangumi収蔵から集計', 'From your Bangumi collection'],
  '收藏太多,超出 4000 部的部分未计入': ['收藏太多,超出 4000 部的部分未計入', '収蔵が多すぎるため 4000 作品以降は未集計', 'Library too large: entries beyond 4000 were skipped'],
  '{n} 部': ['{n} 部', '{n} 作品', '{n}'],
  // ── 顶栏 / 工具栏 ──
  番组课表: ['番組課表', '番組時間割', 'Bangumi Timetable'],
  '(当季)': ['(當季)', '(今期)', ' (current)'],
  本季在播: ['本季在播', '今期放送中', 'This season:'],
  该季收录: ['該季收錄', 'この期の収録', 'That season:'],
  部: ['部', '作品', ''],
  在看: ['在看', '視聴中', 'Watching'],
  '欠了 {n} 集没看': ['欠了 {n} 集沒看', '未視聴 {n} 話', '{n} eps unwatched'],
  切换季度: ['切換季度', 'シーズン切替', 'Switch season'],
  色彩模式: ['色彩模式', 'カラーテーマ', 'Color theme'],
  语言: ['語言', '言語', 'Language'],
  设置: ['設定', '設定', 'Settings'],
  关于: ['關於', 'このサイトについて', 'About'],
  'Bangumi 各域名登录互不相通,选常用的': [
    'Bangumi 各域名登入互不相通,選常用的',
    'Bangumi 各ドメインのログインは独立しています',
    'Bangumi domains have separate logins',
  ],
  日: ['日', '日', 'Day'],
  周: ['週', '週', 'Week'],
  月: ['月', '月', 'Month'],
  全部: ['全部', 'すべて', 'All'],
  我的课表: ['我的課表', 'マイ時間割', 'Mine'],
  想看: ['想看', '見たい', 'Plan'],
  看过: ['看過', '視聴済み', 'Done'],
  抛弃: ['拋棄', '中断', 'Dropped'],
  筛选: ['篩選', '絞り込み', 'Filter'],
  '范围 / 产地 / 口碑 / 来源 / 题材': [
    '範圍 / 產地 / 口碑 / 來源 / 題材',
    '範囲 / 制作国 / 評価 / 原作 / ジャンル',
    'Scope / Region / Rating / Source / Genre',
  ],
  范围: ['範圍', '範囲', 'Scope'],
  口碑: ['口碑', '評価', 'Rating'],
  来源: ['來源', '原作', 'Source'],
  题材: ['題材', 'ジャンル', 'Genre'],
  本季新番: ['本季新番', '今期の新作', 'New'],
  上季续播: ['上季續播', '前期から継続', 'Continuing'],
  长期放送: ['長期放送', '長期放送', 'Long-running'],
  本季新开播: ['本季新開播', '今期スタート', 'Started this season'],
  '上季开播、本季继续(季初已播 ≤20 集)': [
    '上季開播、本季繼續(季初已播 ≤20 集)',
    '前期開始で継続中(期首時点 ≤20 話)',
    'Started last season (≤20 eps at season start)',
  ],
  '年番/多年番(季初已播 >20 集)': [
    '年番/多年番(季初已播 >20 集)',
    '年間アニメなど(期首時点 >20 話)',
    'Year-long+ shows (>20 eps at season start)',
  ],
  展开: ['展開', '展開する', 'Expand'],
  收起: ['收起', '折りたたむ', 'Collapse'],
  产地: ['產地', '制作国', 'Region'],
  日本: ['日本', '日本', 'Japan'],
  中国: ['中國', '中国', 'China'],
  其他地区: ['其他地區', 'その他の地域', 'Other regions'],
  未知: ['未知', '不明', 'Unknown'],
  '有实锤的日本动画(bangumi-data/yuc 收录,或 bgm 官方产地标注)': [
    '有實錘的日本動畫(bangumi-data/yuc 收錄,或 bgm 官方產地標註)',
    '確証のある日本アニメ(bangumi-data/yuc 収録、または bgm 公式の制作国タグ)',
    'Confirmed Japanese anime (listed in bangumi-data/yuc, or officially tagged on bgm)',
  ],
  '国创(bgm 官方产地标注)': [
    '國創(bgm 官方產地標註)',
    '中国アニメ(bgm 公式の制作国タグ)',
    'Chinese animation (official bgm region tag)',
  ],
  '欧美/韩国等海外作品': [
    '歐美/韓國等海外作品',
    '欧米/韓国などの海外作品',
    'Western / Korean and other overseas works',
  ],
  '暂无可靠产地信号,不硬归类;每日自动复查,有实锤后自动归位': [
    '暫無可靠產地信號,不硬歸類;每日自動複查,有實錘後自動歸位',
    '確かな制作国情報がまだない作品。無理に分類せず毎日再確認、確証が出たら自動で振り分け',
    'No reliable region signal yet — not force-classified; rechecked daily and re-filed once confirmed',
  ],
  不限: ['不限', '指定なし', 'Any'],
  '按评分人数加权,小样本高分不虚高': [
    '按評分人數加權,小樣本高分不虛高',
    '評価人数で重み付け。少人数の高得点は上がりにくい',
    'Vote-weighted — tiny samples can’t inflate',
  ],
  清除筛选: ['清除篩選', '絞り込みをクリア', 'Clear filters'],
  '搜索标题 / 标签…': ['搜尋標題 / 標籤…', 'タイトル / タグを検索…', 'Search title / tag…'],
  本地时间: ['本地時間', '現地時間', 'Local'],
  日本时间: ['日本時間', '日本時間', 'JST'],
  时区: ['時區', 'タイムゾーン', 'Time zone'],
  收起侧栏: ['收起側欄', 'サイドパネルを閉じる', 'Collapse panel'],
  展开侧栏: ['展開側欄', 'サイドパネルを開く', 'Expand panel'],
  '数据加载失败:': ['資料載入失敗:', 'データの読み込みに失敗:', 'Failed to load: '],
  请检查网络后: ['請檢查網路後', 'ネットワークを確認して', 'Check your network, then '],
  重试: ['重試', '再試行', 'retry'],
  '正在拉取本季放送表…': ['正在拉取本季放送表…', '今期の放送表を取得中…', 'Loading this season…'],
  '正在加载 {s} 归档…': ['正在載入 {s} 歸檔…', '{s} のアーカイブを読み込み中…', 'Loading {s} archive…'],
  日视图仅当季可用: ['日檢視僅當季可用', '日表示は今期のみ', 'Day view is current-season only'],

  // ── 周/日/月导航 ──
  上周: ['上週', '先週', 'Prev'],
  下周: ['下週', '次週', 'Next'],
  本周: ['本週', '今週', 'This week'],
  回到本周: ['回到本週', '今週へ戻る', 'Back to this week'],
  前一天: ['前一天', '前日', 'Prev'],
  后一天: ['後一天', '翌日', 'Next'],
  回到今天: ['回到今天', '今日へ戻る', 'Back to today'],
  前天: ['前天', '一昨日', '2 days ago'],
  昨天: ['昨天', '昨日', 'Yesterday'],
  今天: ['今天', '今日', 'Today'],
  明天: ['明天', '明日', 'Tomorrow'],
  后天: ['後天', '明後日', 'In 2 days'],
  上月: ['上月', '前月', 'Prev'],
  下月: ['下月', '翌月', 'Next'],
  回到本月: ['回到本月', '今月へ戻る', 'Back to this month'],
  回到季首月: ['回到季首月', '期首の月へ', 'Season’s first month'],
  未定: ['未定', '未定', 'TBA'],
  未提供精确时间: ['未提供精確時間', '正確な時刻情報なし', 'No exact time'],
  '这一天没有更新。': ['這一天沒有更新。', 'この日は更新なし。', 'Nothing airs this day.'],
  当前时刻: ['當前時刻', '現在時刻', 'Now'],

  // ── 相对时间 ──
  马上: ['馬上', 'まもなく', 'soon'],
  刚刚: ['剛剛', 'たった今', 'just now'],
  '{n} 分钟后': ['{n} 分鐘後', '{n}分後', 'in {n} min'],
  '{n} 分钟前': ['{n} 分鐘前', '{n}分前', '{n} min ago'],
  '{n} 小时后': ['{n} 小時後', '{n}時間後', 'in {n} h'],
  '{n} 小时前': ['{n} 小時前', '{n}時間前', '{n} h ago'],
  '{n} 天后': ['{n} 天後', '{n}日後', 'in {n} d'],
  '{n} 天前': ['{n} 天前', '{n}日前', '{n} d ago'],

  // ── 卡片 ──
  '{n}话': ['{n}話', '{n}話', 'Ep {n}'],
  '{a}-{b}话': ['{a}-{b}話', '{a}〜{b}話', 'Ep {a}–{b}'],
  最终话: ['最終話', '最終回', 'Finale'],
  '看到 / 已播': ['看到 / 已播', '視聴 / 放送済み', 'watched / aired'],
  白天: ['白天', '昼間', 'Day'],
  课表: ['課表', '番組表', 'Timetable'],
  前瞻: ['前瞻', '次期', 'Preview'],
  讨论会: ['討論會', '座談会', 'Discuss'],
  搜索: ['搜尋', '検索', 'Search'],
  页面: ['頁面', 'ページ', 'Pages'],
  '载入中…': ['載入中…', '読み込み中…', 'Loading…'],
  '这一页没能打开,可能是网站刚更新,或者网络断了。': ['這一頁沒能打開,可能是網站剛更新,或者網路斷了。', 'ページを開けませんでした。サイトが更新されたか、通信が切れた可能性があります。', 'This page could not be opened — the site may have just been updated, or you may be offline.'],
  显示哪些番: ['顯示哪些番', '表示する作品', 'Which shows'],
  看这一天: ['看這一天', 'この日を見る', 'Open this day'],
  '{n} 部撞档': ['{n} 部撞檔', '{n} 作品かぶり', '{n} clash'],
  本周没有更新: ['本週沒有更新', '今週は更新なし', 'No new episode this week'],
  已完结: ['已完結', '放送終了', 'Finished'],
  本季已完结: ['本季已完結', '今期の放送終了', 'Finished this season'],
  下次时间未定: ['下次時間未定', '次回未定', 'Next date TBA'],
  '下次 {d}': ['下次 {d}', '次回 {d}', 'Next {d}'],
  '全{n}集': ['全{n}集', '全{n}話', '{n} eps'],
  '落后{n}': ['落後{n}', '{n}話遅れ', '{n} behind'],
  '友{n}': ['友{n}', '友{n}', 'F{n}'],
  续: ['續', '続', 'Cont.'],
  长期: ['長期', '長期', 'Long'],
  '先行{n}': ['先行{n}', '先行{n}', 'Early {n}'],
  流媒体: ['串流', '配信', 'Stream'],
  '上季开始播出,本季继续': ['上季開始播出,本季繼續', '前期から継続放送中', 'Continuing from last season'],
  '长期放送(本季开始前已播超过 20 集)': [
    '長期放送(本季開始前已播超過 20 集)',
    '長期放送(期首までに20話以上)',
    'Long-running (>20 eps before this season)',
  ],
  '仅 {n} 人评分,分数仅供参考': [
    '僅 {n} 人評分,分數僅供參考',
    '評価{n}人のみ。参考程度に',
    'Only {n} votes — take with a grain of salt',
  ],

  // ── 详情页 ──
  放送: ['放送', '放送', 'Broadcast'],
  '(日本时间,具体时刻未知)': ['(日本時間,具體時刻未知)', '(日本時間・時刻未定)', ' (JST, exact time unknown)'],
  我的番组课表: ['我的番組課表', 'マイ番組表', 'My anime timetable'],
  放送时间未知: ['放送時間未知', '放送時間不明', 'Air time unknown'],
  下一次更新: ['下一次更新', '次回更新', 'Next:'],
  '第 {n} 集': ['第 {n} 集', '第{n}話', 'Ep {n}'],
  '第 {a}-{b} 集': ['第 {a}-{b} 集', '第{a}-{b}話', 'Ep {a}–{b}'],
  已播出: ['已播出', '放送済み', 'Aired'],
  集: ['集', '話', 'eps'],
  '/ 全 {n} 集': ['/ 全 {n} 集', '/ 全{n}話', '/ {n} total'],
  放送校正: ['放送校正', '放送情報の補正', 'Air-time fixes'],
  '(本机覆盖中)': ['(本機覆蓋中)', '(この端末で上書き中)', ' (local override)'],
  '(来自季度增强数据)': ['(來自季度增強資料)', '(シーズン拡張データ)', ' (from season data)'],
  '✎ 校正放送信息(先行/提前放送等)': [
    '✎ 校正放送資訊(先行/提前放送等)',
    '✎ 放送情報を補正(先行配信など)',
    '✎ Fix air info (early releases etc.)',
  ],
  前: ['前', '最初の', 'First'],
  '集已整批放出,时刻(本地时间,留空=开播时刻)': [
    '集已整批放出,時刻(本地時間,留空=開播時刻)',
    '話まで一括公開済み。時刻(現地時間・空欄=初回時刻)',
    'eps released in batch, at (local time; empty = premiere)',
  ],
  常规周更从第: ['常規週更從第', '通常の週次更新は第', 'Weekly from ep'],
  '集起,该集播出于': ['集起,該集播出於', '話から。その話の放送は', ', that ep airs at'],
  总集数: ['總集數', '全話数', 'Total eps'],
  备注: ['備註', 'メモ', 'Note'],
  '如:1~6 集 7/4 全网先行': ['如:1~6 集 7/4 全網先行', '例:1〜6話は7/4に先行配信', 'e.g. eps 1–6 early on 7/4'],
  依据链接: ['依據連結', '根拠リンク', 'Source link'],
  '官网公告 / yuc 页面 URL': ['官網公告 / yuc 頁面 URL', '公式告知 / yuc ページURL', 'Official notice / yuc URL'],
  保存到本机: ['儲存到本機', 'この端末に保存', 'Save locally'],
  清除校正: ['清除校正', '補正をクリア', 'Clear fixes'],
  取消: ['取消', 'キャンセル', 'Cancel'],
  '校正只保存在本机浏览器。想让它成为站点默认:把下面 JSON 交给 refresh-data skill 合并进 enhance.json 后重新部署。': [
    '校正只保存在本機瀏覽器。想讓它成為站點預設:把下面 JSON 交給 refresh-data skill 合併進 enhance.json 後重新部署。',
    '補正はこの端末にのみ保存されます。サイト既定にするには、下のJSONをenhance.jsonへマージして再デプロイしてください。',
    'Fixes are saved locally. To make them the site default, merge the JSON below into enhance.json and redeploy.',
  ],
  追番状态: ['追番狀態', '視聴状態', 'My status'],
  评价: ['評價', '評価', 'Rating & notes'],
  '(请谨慎评价)': ['(請謹慎評價)', '(慎重に)', ' (use sparingly)'],
  我的评价: ['我的評價', '自分の評価', 'My rating'],
  不忍直视: ['不忍直視', '見るに堪えない', 'Unwatchable'],
  很差: ['很差', 'とても悪い', 'Very bad'],
  差: ['差', '悪い', 'Bad'],
  较差: ['較差', 'やや悪い', 'Below avg'],
  不过不失: ['不過不失', '可もなく不可もなく', 'Average'],
  还行: ['還行', 'まあまあ', 'Fine'],
  推荐: ['推薦', 'おすすめ', 'Good'],
  力荐: ['力薦', '強くおすすめ', 'Great'],
  神作: ['神作', '神作', 'Superb'],
  超神作: ['超神作', '超神作', 'Masterpiece'],
  '标签(空格或逗号隔开,至多 10 个)': [
    '標籤(空格或逗號隔開,至多 10 個)',
    'タグ(スペース/カンマ区切り・最大10個)',
    'Tags (space/comma separated, max 10)',
  ],
  常用: ['常用', 'よく使われる', 'Popular'],
  我的: ['我的', '自分の', 'Mine'],
  '吐槽(随收藏同步到 bgm)': ['吐槽(隨收藏同步到 bgm)', 'コメント(bgmへ同期)', 'Comment (syncs to bgm)'],
  保存: ['儲存', '保存', 'Save'],
  仅自己可见: ['僅自己可見', '自分のみ表示', 'Private'],
  已保存: ['已儲存', '保存済み', 'Saved'],
  进度: ['進度', '進捗', 'Progress'],
  '落后 {n} 集': ['落後 {n} 集', '{n}話遅れ', '{n} eps behind'],
  补到已播: ['補到已播', '放送分まで既読', 'Catch up'],
  看了一集: ['看了一集', '1話見た', '+1 ep'],
  好友进度: ['好友進度', 'フレンドの進捗', 'Friends’ progress'],
  '看到第 {n} 集': ['看到第 {n} 集', '第{n}話まで視聴', 'at ep {n}'],
  链接: ['連結', 'リンク', 'Links'],
  官网: ['官網', '公式サイト', 'Official site'],
  内嵌预览: ['內嵌預覽', '埋め込み再生', 'Inline PV'],
  收起预览: ['收起預覽', 'プレビューを閉じる', 'Hide PV'],
  'PV 预览': ['PV 預覽', 'PVプレビュー', 'PV preview'],
  简介: ['簡介', 'あらすじ', 'Synopsis'],
  '{n} 人评分': ['{n} 人評分', '{n}人が評価', '{n} votes'],
  '(人数少,仅供参考)': ['(人數少,僅供參考)', '(少人数・参考値)', ' (few votes)'],
  '排名 #{n}': ['排名 #{n}', '順位 #{n}', 'Rank #{n}'],
  '{n} 人在看': ['{n} 人在看', '{n}人が視聴中', '{n} watching'],
  '长期放送(已播 {n} 集)': ['長期放送(已播 {n} 集)', '長期放送(既に{n}話)', 'Long-running ({n} eps aired)'],
  关闭: ['關閉', '閉じる', 'Close'],
  '筛选「{t}」': ['篩選「{t}」', '「{t}」で絞り込み', 'Filter “{t}”'],
  '[依据]': ['[依據]', '[根拠]', '[source]'],

  // ── 侧栏速览 ──
  '拖动调宽,拖到最窄即收起': ['拖動調寬,拖到最窄即收起', 'ドラッグで幅調整。最小で収納', 'Drag to resize; smallest collapses'],
  '点击课表里的番剧卡片,详情会在这里展开。': [
    '點擊課表裡的番劇卡片,詳情會在這裡展開。',
    '時間割のカードをクリックすると、ここに詳細が表示されます。',
    'Click a card in the timetable to see details here.',
  ],
  '标记「在看 / 想看」后,这里会变成你的补番清单和更新日程。': [
    '標記「在看 / 想看」後,這裡會變成你的補番清單和更新日程。',
    '「視聴中 / 見たい」を付けると、ここが積みリストと更新予定になります。',
    'Mark shows as Watching / Plan to see your backlog and schedule here.',
  ],
  补番清单: ['補番清單', '積み消化リスト', 'Backlog'],
  '(欠 {n} 集)': ['(欠 {n} 集)', '(残り{n}話)', ' ({n} eps)'],
  '没有落后的番,轻松。': ['沒有落後的番,輕鬆。', '遅れなし。快適。', 'All caught up.'],
  我的更新日程: ['我的更新日程', '更新スケジュール', 'My schedule'],
  '⚡ 撞档提醒': ['⚡ 撞檔提醒', '⚡ 時間帯かぶり', '⚡ Conflicts'],
  共同在追: ['共同在追', '一緒に視聴中', 'Watching together'],
  '等 {n} 部': ['等 {n} 部', 'など{n}作品', ' … {n} titles'],
  好友动态: ['好友動態', 'フレンドの動き', 'Friend activity'],
  本季新番高分: ['本季新番高分', '今期新作の高評価', 'Top rated this season'],
  今天更新: ['今天更新', '今日の更新', 'Airing today'],
  最受期待: ['最受期待', '期待の作品', 'Most wanted'],
  该季高分: ['該季高分', 'この期の高評価', 'Top rated'],
  '按评分人数加权排序,少量人打出的高分不虚高': [
    '按評分人數加權排序,少量人打出的高分不虛高',
    '評価人数で重み付けした順位です',
    'Sorted by vote-weighted score',
  ],
  '加权 {n}': ['加權 {n}', '重み付け {n}', 'weighted {n}'],
  '{n}人': ['{n}人', '{n}人', '{n}'],
  补齐: ['補齊', '追いつく', 'Catch up'],
  '看到{n}': ['看到{n}', '{n}話まで', 'at {n}'],
  '· 点日期看当天': ['· 點日期看當天', '· 日付クリックでその日へ', ' · click a date'],
  '追番更新日 · 描边 = 今天': ['追番更新日 · 描邊 = 今天', '更新日 · 枠=今日', 'Update days · outline = today'],
  ' · 填充 = 当前所在日': [' · 填充 = 當前所在日', ' · 塗り=表示中の日', ' · filled = selected'],
  '{mo} 月 {d} 日有追番更新': ['{mo} 月 {d} 日有追番更新', '{mo}月{d}日に更新あり', 'Updates on {mo}/{d}'],

  // ── 设置 ──
  主题: ['主題', 'テーマ', 'Theme'],
  Bangumi深色: ['Bangumi深色', 'Bangumiダーク', 'Bangumi dark'],
  深色: ['深色', 'ダーク', 'Dark'],
  高对比深色: ['高對比深色', 'ハイコントラスト', 'High contrast'],
  白色: ['白色', 'ライト', 'Light'],
  周起始: ['週起始', '週の開始', 'Week starts'],
  深夜表记: ['深夜表記', '深夜表記', 'Late night'],
  凌晨归前日: ['凌晨歸前日', '深夜は前日扱い', 'Fold late night'],
  按实际日期: ['按實際日期', '実際の日付', 'Actual date'],
  '{h}:00 前(表记到 {e}:59)': ['{h}:00 前(表記到 {e}:59)', '{h}:00まで(〜{e}:59表記)', 'Before {h}:00 (up to {e}:59)'],
  几点之前算前一天的深夜档: ['幾點之前算前一天的深夜檔', '何時までを前日の深夜枠とするか', 'Cutoff hour for late night'],
  好友: ['好友', 'フレンド', 'Friends'],
  'bgm 用户名(个人页 URL 尾段)': ['bgm 使用者名(個人頁 URL 尾段)', 'bgmユーザー名(プロフィールURL末尾)', 'bgm username (end of profile URL)'],
  添加: ['新增', '追加', 'Add'],
  用户不存在或收藏不公开: ['使用者不存在或收藏不公開', 'ユーザー不在か収蔵が非公開', 'User not found or private'],
  拉取失败: ['拉取失敗', '取得失敗', 'Fetch failed'],
  导出: ['匯出', '書き出し', 'Export'],
  '📅 导出我的追番日历(.ics)': ['📅 匯出我的追番日曆(.ics)', '📅 視聴カレンダー(.ics)を書き出す', '📅 Export my calendar (.ics)'],
  备份: ['備份', 'バックアップ', 'Backup'],
  '⤓ 导出追番数据': ['⤓ 匯出追番資料', '⤓ データ書き出し', '⤓ Export data'],
  '⤒ 导入': ['⤒ 匯入', '⤒ 読み込み', '⤒ Import'],
  数据: ['資料', 'データ', 'Data'],
  清缓存并刷新: ['清快取並重新整理', 'キャッシュ削除して再読込', 'Clear cache & reload'],
  '导入将覆盖本机的追番记录与设置(备份含 {n} 部追番状态),确定?': [
    '匯入將覆蓋本機的追番記錄與設定(備份含 {n} 部追番狀態),確定?',
    '読み込むと、この端末の記録と設定を上書きします({n}作品分)。続行しますか?',
    'Importing will overwrite local data & settings ({n} tracked shows). Continue?',
  ],
  '导入将覆盖本机的追番记录与设置(备份含 {n} 部追番状态)。当前已连接 Bangumi 账号,导入后会与 bgm.tv 逐项比较,保留较新的一方。确定导入?': [
    '匯入將覆蓋本機的追番記錄與設定(備份含 {n} 部追番狀態)。目前已連接 Bangumi 帳號,匯入後會與 bgm.tv 逐項比較,保留較新的一方。確定匯入?',
    '読み込むと、この端末の記録と設定を上書きします({n}作品分)。Bangumi アカウントに接続中のため、読み込み後に bgm.tv と項目ごとに比較し、新しい方を残します。読み込みますか?',
    'Importing will overwrite local data & settings ({n} tracked shows). You are connected to Bangumi, so each item is then compared with bgm.tv and the newer one is kept. Import?',
  ],
  '备份属于账号 @{a},当前连接的是 @{b}。请先断开账号再导入。': [
    '備份屬於帳號 @{a},目前連接的是 @{b}。請先斷開帳號再匯入。',
    'このバックアップは @{a} のものですが、接続中のアカウントは @{b} です。切断してから読み込んでください。',
    'This backup belongs to @{a}, but you are connected as @{b}. Disconnect first, then import.',
  ],
  浏览器存储空间不足: ['瀏覽器儲存空間不足', 'ブラウザの保存容量が不足しています', 'Browser storage is full'],
  '导入失败:{e}': ['匯入失敗:{e}', '読み込み失敗:{e}', 'Import failed: {e}'],
  不是有效的备份文件: ['不是有效的備份檔案', '有効なバックアップではありません', 'Not a valid backup file'],

  // ── 加载、筛选与导出的提示 ──
  '网络连接失败': ['網路連線失敗', 'ネットワークに接続できません', 'network error'],
  '登录校验未通过,请重新登录': ['登入校驗未通過,請重新登入', 'ログインの検証に失敗しました。もう一度ログインしてください', 'sign-in check failed, please sign in again'],
  '暂无可导出的放送。日历只包含在看和想看的番剧之后的更新。': ['暫無可匯出的放送。日曆只包含在看和想看的番劇之後的更新。', '書き出せる放送がありません。カレンダーには「見てる」「見たい」作品の今後の更新だけが入ります。', 'Nothing to export. The calendar only contains upcoming episodes of shows you are watching or plan to watch.'],
  '未能读取放送校正数据,部分番剧的时间可能不准确。请稍后刷新页面。': ['未能讀取放送校正資料,部分番劇的時間可能不準確。請稍後重新整理頁面。', '放送時刻の補正データを読み込めませんでした。一部作品の時刻が正しくない可能性があります。しばらくしてからページを再読み込みしてください。', 'Air-time corrections could not be loaded, so some times may be wrong. Please reload the page later.'],
  '未找到符合条件的番剧,{n} 部被筛选条件隐藏。': ['未找到符合條件的番劇,{n} 部被篩選條件隱藏。', '条件に合う作品がありません。{n}作品が絞り込みで非表示です。', 'No matching shows. {n} hidden by the current filters.'],
  '标签不超过 {n} 个': ['標籤不超過 {n} 個', 'タグは{n}個まで', '{n} tags at most'],
  '{n} 部条目未能读取,以下结果不含这些条目': ['{n} 部條目未能讀取,以下結果不含這些條目', '{n}作品を読み込めませんでした。以下の結果には含まれていません', '{n} shows could not be loaded and are not included below'],
  '对方收藏较多,每种状态只统计最近 1000 部': ['對方收藏較多,每種狀態只統計最近 1000 部', '件数が多いため、状態ごとに直近1000作品だけを集計しています', 'Large collection: only the latest 1000 shows of each status are counted'],
  '未能读取时间线,请稍后重试': ['未能讀取時間線,請稍後重試', 'タイムラインを読み込めませんでした。しばらくしてから再試行してください', 'The timeline could not be loaded. Try again later'],
  '镜像站点不提供时间线': ['鏡像站點不提供時間線', 'ミラーサイトではタイムラインを利用できません', 'The timeline is not available on the mirror'],
  '完成率 = 看过 ÷ (看过 + 抛弃)': ['完成率 = 看過 ÷ (看過 + 拋棄)', '完走率 = 見た ÷ (見た + 中断)', 'Finish rate = done ÷ (done + dropped)'],
  '全 {n} 集': ['全 {n} 集', '全{n}話', '{n} eps'],

  '登录 bgm 账号后可统计全部历史收藏;现在只统计本机的追番记录。': ['登入 bgm 帳號後可統計全部歷史收藏;現在只統計本機的追番記錄。', 'bgm にログインすると全履歴を集計できます。現在はこの端末の記録だけを集計しています。', 'Sign in to bgm for your full history. Only records on this device are counted now.'],
  '每种收藏状态最多统计 4000 部,其余未计入': ['每種收藏狀態最多統計 4000 部,其餘未計入', '集計は状態ごとに4000作品までです。残りは含まれていません', 'At most 4000 shows of each status are counted'],
  '开播到看完,按收藏更新时间估算': ['開播到看完,按收藏更新時間估算', '放送開始から完走まで(コレクション更新日から推定)', 'premiere to finish, estimated from the collection update time'],

  // ── 本机与 bgm.tv 不一致,由用户选择 ──
  '{n} 项追番记录在本机和 bgm.tv 上不一致,无法判断哪一方较新,请在设置中选择。': ['{n} 項追番記錄在本機和 bgm.tv 上不一致,無法判斷哪一方較新,請在設定中選擇。', 'この端末と bgm.tv で内容が異なり、どちらが新しいか判断できない項目が{n}件あります。設定で選択してください。', '{n} items differ between this device and bgm.tv, and it is unclear which is newer. Choose in Settings.'],
  '《{name}》的{field}不一致:': ['《{name}》的{field}不一致:', '「{name}」の{field}が一致しません:', '"{name}": {field} differs:'],
  '保留本机:{v}': ['保留本機:{v}', 'この端末を残す:{v}', 'Keep local: {v}'],
  '保留 bgm.tv:{v}': ['保留 bgm.tv:{v}', 'bgm.tv を残す:{v}', 'Keep bgm.tv: {v}'],
  评分: ['評分', '評価', 'rating'],
  标签: ['標籤', 'タグ', 'tags'],
  吐槽: ['吐槽', 'コメント', 'comment'],
  '{n} 分': ['{n} 分', '{n}点', '{n}/10'],
  未收藏: ['未收藏', '未登録', 'Not collected'],
  未评分: ['未評分', '未評価', 'No rating'],
  '(空)': ['(空)', '(なし)', '(empty)'],
  '生成个人令牌(建议选一年有效期)粘贴连接。令牌只保存在本机浏览器,不进备份文件,可随时吊销。连接后,应用内的追番改动会写回 bgm.tv,bgm.tv 上的改动会定期拉取。两边不一致时保留较新的一方,无法判断的由你选择。bgm 的「搁置」在课表按未追显示;本地取消追番不会删除 bgm 收藏。': [
    '產生個人權杖(建議選一年有效期)貼上連接。權杖只保存在本機瀏覽器,不進備份檔案,可隨時吊銷。連接後,應用內的追番改動會寫回 bgm.tv,bgm.tv 上的改動會定期拉取。兩邊不一致時保留較新的一方,無法判斷的由你選擇。bgm 的「擱置」在課表按未追顯示;本地取消追番不會刪除 bgm 收藏。',
    '個人トークン(有効期限1年を推奨)を発行して貼り付けます。トークンはこのブラウザにのみ保存され、バックアップには含まれず、いつでも失効できます。接続後、ここでの変更は bgm.tv に反映され、bgm.tv 側の変更は定期的に取得されます。食い違う場合は新しい方を残し、判断できないものは選択していただきます。bgm の「保留」は時間割では未登録として表示されます。ここで解除しても bgm の記録は削除されません。',
    'Create a personal token (one-year validity recommended) and paste it here. It stays in this browser, is never included in backups, and can be revoked any time. Once connected, changes made here are pushed to bgm.tv and changes on bgm.tv are pulled regularly. When the two differ, the newer one is kept; if that cannot be determined, you choose. "On hold" shows as untracked here, and untracking locally never deletes your bgm entry.',
  ],

  // ── Bangumi 账号 ──
  '粘贴访问令牌(token)': ['貼上存取權杖(token)', 'アクセストークンを貼り付け', 'Paste access token'],
  连接: ['連接', '接続', 'Connect'],
  '验证中…': ['驗證中…', '確認中…', 'Verifying…'],
  '用 Bangumi 登录': ['用 Bangumi 登入', 'Bangumiでログイン', 'Sign in with Bangumi'],
  或: ['或', 'または', 'or'],
  '↻ 立即同步': ['↻ 立即同步', '↻ 今すぐ同期', '↻ Sync now'],
  '同步中…': ['同步中…', '同期中…', 'Syncing…'],
  断开: ['斷開', '切断', 'Disconnect'],
  '令牌已失效或被吊销,请生成新令牌后重新粘贴。': [
    '權杖已失效或被吊銷,請生成新權杖後重新貼上。',
    'トークンが無効です。新しく発行して貼り直してください。',
    'Token invalid or revoked — create a new one and paste it again.',
  ],
  '登录已过期,请重新登录。': ['登入已過期,請重新登入。', 'ログインの期限が切れました。再ログインしてください。', 'Session expired — sign in again.'],
  令牌无效或已过期: ['權杖無效或已過期', 'トークンが無効か期限切れです', 'Token invalid or expired'],
  '距开播 {n} 天': ['距開播 {n} 天', '開始まで {n} 日', '{n} days to go'],
  网络放送: ['網路放送', '配信', 'Streaming'],
  日期待定: ['日期待定', '日程未定', 'Date TBA'],
  首播: ['首播', '初回', 'Premiere'],
  '(下季)': ['(下季)', '(次期)', ' (next)'],
  下季新番: ['下季新番', '次期の新作', 'Next season'],
  时刻未定: ['時刻未定', '時刻未定', 'Time TBA'],
  '放送时刻待 bangumi-data 收录后自动补上': ['放送時刻待 bangumi-data 收錄後自動補上', '放送時刻は bangumi-data 収録後に自動反映', 'Air time fills in automatically once bangumi-data has it'],
  '{n} 人想看': ['{n} 人想看', '{n} 人が見たい', '{n} want to watch'],
  'bgm 想看人数': ['bgm 想看人數', 'bgm の「見たい」数', 'bgm wish count'],
  深夜: ['深夜', '深夜', 'Late night'],
  'B站番剧': ['B站番劇', 'bilibili アニメ', 'bilibili anime'],
  'B站搜索': ['B站搜尋', 'bilibili 検索', 'bilibili search'],
  '在 B 站番剧区搜索(正版引进)': ['在 B 站番劇區搜尋(正版引進)', 'bilibili のアニメ枠で検索(正規配信)', 'Search bilibili anime section (licensed)'],
  '在 B 站全站搜索': ['在 B 站全站搜尋', 'bilibili 全体を検索', 'Search all of bilibili'],
  '{s} 新番讨论会': ['{s} 新番討論會', '{s} 新作座談会', '{s} discussion'],
  '已过 {n} 部': ['已過 {n} 部', '{n} 作品済み', '{n} reviewed'],
  '想看 {a} · 观望 {b} · 跳过 {c}': ['想看 {a} · 觀望 {b} · 跳過 {c}', '見たい {a} · 保留 {b} · スキップ {c}', 'wish {a} · maybe {b} · skip {c}'],
  观望: ['觀望', '保留', 'Maybe'],
  跳过: ['跳過', 'スキップ', 'Skip'],
  上一部: ['上一部', '前へ', 'Previous'],
  下一部: ['下一部', '次へ', 'Next'],
  按首播日: ['按首播日', '放送日順', 'By premiere'],
  按期待: ['按期待', '期待順', 'By wish'],
  系列构成: ['系列構成', 'シリーズ構成', 'Series composition'],
  人物设定: ['人物設定', 'キャラクターデザイン', 'Character design'],
  声优: ['聲優', '声優', 'Cast'],
  '期待 {n}': ['期待 {n}', '期待 {n}', '{n} wish'],
  我: ['我', '自分', 'Me'],
  大家: ['大家', 'みんな', 'Everyone'],
  还没标: ['還沒標', '未登録', 'Not yet'],
  暂无简介: ['暫無簡介', 'あらすじなし', 'No synopsis'],
  '制作/声优载入中…': ['製作/聲優載入中…', '制作・声優 読み込み中…', 'Loading staff & cast…'],
  'bgm.tv 暂时没给出制作信息': ['bgm.tv 暫時沒給出製作資訊', 'bgm.tv から制作情報を取得できません', 'bgm.tv returned no staff info for now'],
  暂无下季数据: ['暫無下季資料', '次期データなし', 'No next-season data yet'],
  '点行跳转,← → 翻页;点 = 每个人的态度(我 · 好友)': ['點行跳轉,← → 翻頁;點 = 每個人的態度(我 · 好友)', '行をクリックで移動、← → でページ送り。点 = 各人の態度(自分・フレンド)', 'Click a row to jump, ← → to page; dots = each person (me · friends)'],
  '在「设置 → 好友」里填上 bgm 用户名,这里会显示他们的想看': ['在「設定 → 好友」裡填上 bgm 使用者名,這裡會顯示他們的想看', '「設定 → フレンド」に bgm ユーザー名を入れると「見たい」がここに出ます', 'Add friends\' bgm usernames in Settings → Friends to see their wishes here'],
  '名单来自 bangumi-data 与 yuc.wiki 新番表,封面/期待/简介/制作/声优来自 bgm.tv;好友的想看来自其 bgm 公开收藏,每天更新一次。想看会同步到你的 bgm 收藏,观望/跳过只存本机。': ['名單來自 bangumi-data 與 yuc.wiki 新番表,封面/期待/簡介/製作/聲優來自 bgm.tv;好友的想看來自其 bgm 公開收藏,每天更新一次。想看會同步到你的 bgm 收藏,觀望/跳過只存本機。', '作品リストは bangumi-data と yuc.wiki の新作表、表紙・期待数・あらすじ・制作・声優は bgm.tv より。フレンドの「見たい」は bgm の公開収蔵から日次更新。「見たい」は bgm に同期、保留/スキップは端末内のみ。', 'Lineup from bangumi-data and the yuc.wiki season table; covers, wish counts, synopsis, staff and cast from bgm.tv. Friends\' wishes come from their public bgm collections, refreshed daily. Wish syncs to your bgm collection; maybe/skip stay on this device.'],
  开房间: ['開房間', 'ルームを作る', 'Open a room'],
  关闭房间: ['關閉房間', 'ルームを閉じる', 'Close room'],
  复制链接: ['複製連結', 'リンクをコピー', 'Copy link'],
  已复制: ['已複製', 'コピーしました', 'Copied'],
  '{n} 人在线': ['{n} 人在線', '{n} 人参加中', '{n} online'],
  '房间 {code}': ['房間 {code}', 'ルーム {code}', 'Room {code}'],
  房间已过期或已关闭: ['房間已過期或已關閉', 'ルームは期限切れか閉じられました', 'Room expired or closed'],
  '开房间失败:{e}': ['開房間失敗:{e}', 'ルーム作成に失敗:{e}', 'Could not open a room: {e}'],
  '关闭房间?参会者将无法再投票。': ['關閉房間?參會者將無法再投票。', 'ルームを閉じますか?参加者は投票できなくなります。', 'Close the room? Participants will no longer be able to vote.'],
  '镜像站没有房间服务,请用 bgmtimetable.com 打开': ['鏡像站沒有房間服務,請用 bgmtimetable.com 打開', 'ミラーサイトにはルーム機能がありません。bgmtimetable.com で開いてください', 'The mirror has no room service — open bgmtimetable.com instead'],
  复制这个链接发给大家: ['複製這個連結發給大家', 'このリンクをみんなに送ってください', 'Copy this link and share it'],
  '开一个房间,大家用手机链接投票': ['開一個房間,大家用手機連結投票', 'ルームを作ると、みんながスマホのリンクから投票できます', 'Open a room so everyone can vote from a phone link'],
  'bgm 想看': ['bgm 想看', 'bgm 見たい', 'bgm wish'],
  主持人: ['主持人', '司会', 'Host'],
  你的昵称: ['你的暱稱', 'ニックネーム', 'Your nickname'],
  大家认得出你的名字: ['大家認得出你的名字', 'みんなにわかる名前で', 'A name everyone recognizes'],
  进入房间: ['進入房間', '入室', 'Join room'],
  '不用登录,昵称只存在你的手机上;主持人翻页时这里会自动跟着切。': ['不用登入,暱稱只存在你的手機上;主持人翻頁時這裡會自動跟著切。', 'ログイン不要。ニックネームは端末内のみ。司会がページを送ると自動で切り替わります。', 'No sign-in needed; your nickname stays on this device. The page follows the host automatically.'],
  房间不存在或已过期: ['房間不存在或已過期', 'ルームが存在しないか期限切れです', 'Room not found or expired'],
  房间人数已满: ['房間人數已滿', 'ルームが満員です', 'Room is full'],
  房间已结束: ['房間已結束', 'ルームは終了しました', 'The room has ended'],
  出错了: ['出錯了', 'エラー', 'Something went wrong'],
  '等待主持人开始…': ['等待主持人開始…', '司会の開始を待っています…', 'Waiting for the host…'],
  '第 {i} / {n} 部': ['第 {i} / {n} 部', '{i} / {n} 作品目', '{i} / {n}'],
  扫码进入房间: ['掃碼進入房間', 'QR コードで入室', 'Scan to join'],
  '扫码或打开链接,填昵称即可投票': ['掃碼或打開連結,填暱稱即可投票', 'QR コードを読むかリンクを開き、ニックネームを入れて投票', 'Scan or open the link, enter a nickname and vote'],
  共识榜: ['共識榜', 'みんなの結論', 'Consensus'],
  '{s} 新番共识榜': ['{s} 新番共識榜', '{s} 新作みんなの結論', '{s} consensus board'],
  本季共识榜: ['本季共識榜', '今期みんなの結論', 'Season consensus'],
  '按大家的票分层:都想看 / 有人想看 / 观望 / 跳过': ['按大家的票分層:都想看 / 有人想看 / 觀望 / 跳過', 'みんなの票で分類:全員見たい / 誰か見たい / 保留 / スキップ', 'Grouped by votes: everyone / someone / maybe / skip'],
  都想看: ['都想看', '全員見たい', 'Everyone wants'],
  有人想看: ['有人想看', '誰かが見たい', 'Someone wants'],
  '未过 {n} 部': ['未過 {n} 部', '未確認 {n} 作品', '{n} not reviewed'],
  '{n} 人参与:{names}': ['{n} 人參與:{names}', '{n} 人参加:{names}', '{n} people: {names}'],
  复制文本: ['複製文字', 'テキストをコピー', 'Copy text'],
  复制下面的文字: ['複製下面的文字', '下のテキストをコピー', 'Copy the text below'],
  导出图片: ['匯出圖片', '画像で保存', 'Export image'],
  '导出中…': ['匯出中…', '書き出し中…', 'Exporting…'],
  还没有人表态: ['還沒有人表態', 'まだ誰も投票していません', 'No votes yet'],
  // 讨论会和投票房间
  未连接: ['未連線', '未接続', 'Disconnected'],
  'Bangumi 想看': ['Bangumi 想看', 'bgm 見たい', 'bgm wish'],
  '{n} 人参与：{names}': ['{n} 人參與：{names}', '{n} 人参加:{names}', '{n} people: {names}'],
  '{s} 新番投票结果': ['{s} 新番投票結果', '{s} 新作の投票結果', '{s} voting results'],
  '“想看”将同步至 Bangumi 收藏，“观望”和“跳过”仅保存在本机。好友数据每日更新。': [
    '「想看」將同步至 Bangumi 收藏，「觀望」和「跳過」僅儲存在本機。好友資料每日更新。',
    '「見たい」は Bangumi の収蔵に同期されます。「保留」と「スキップ」はこの端末にのみ保存されます。フレンドのデータは毎日更新されます。',
    '“Wish” syncs to your Bangumi collection; “maybe” and “skip” stay on this device. Friends’ data updates daily.',
  ],
  '全 {n} 话': ['全 {n} 話', '全{n}話', '{n} eps'],
  全员想看: ['全員想看', '全員見たい', 'Everyone wants'],
  '关闭房间？关闭后投票记录将被删除，无法恢复。': ['關閉房間？關閉後投票記錄將被刪除，無法復原。', 'ルームを閉じますか？投票の記録は削除され、元に戻せません。', 'Close the room? All votes will be deleted and cannot be restored.'],
  创建房间: ['建立房間', 'ルームを作る', 'Open a room'],
  '创建房间后，参与者可通过链接投票，我的选择对房间内所有人可见': [
    '建立房間後，參與者可透過連結投票，我的選擇對房間內所有人可見',
    'ルームを作ると参加者がリンクから投票できます。自分の選択はルーム内の全員に表示されます',
    'Participants vote through a link. Your choices are visible to everyone in the room.',
  ],
  '创建房间过于频繁，请稍后重试': ['建立房間過於頻繁，請稍後重試', 'ルームの作成回数が多すぎます。しばらくしてから再試行してください', 'Too many rooms created. Try again later.'],
  参与者: ['參與者', '参加者', 'Participants'],
  哔哩哔哩搜索: ['嗶哩嗶哩搜尋', 'bilibili 検索', 'bilibili search'],
  哔哩哔哩番剧: ['嗶哩嗶哩番劇', 'bilibili アニメ', 'bilibili anime'],
  '在“设置 > 好友”中添加好友后，可显示好友想看的番剧': [
    '在「設定 > 好友」中新增好友後，可顯示好友想看的番劇',
    '「設定 → フレンド」に bgm ユーザー名を入れると「見たい」がここに出ます',
    "Add friends' bgm usernames in Settings → Friends to see their wishes here",
  ],
  复制以下文本: ['複製以下文字', '下のテキストをコピー', 'Copy the text below'],
  复制房间链接: ['複製房間連結', 'ルームのリンクをコピー', 'Copy the room link'],
  '已投票 {n} 部': ['已投票 {n} 部', '投票済み {n} 作品', '{n} voted'],
  '已选择 {n} 部': ['已選擇 {n} 部', '選択済み {n} 作品', '{n} marked'],
  我的选择: ['我的選擇', '自分の選択', 'My choice'],
  房间已关闭: ['房間已關閉', 'ルームは終了しました', 'The room has ended'],
  '房间开启期间，我的选择对房间内所有人可见。“想看”将同步至 Bangumi 收藏。好友数据每日更新。': [
    '房間開啟期間，我的選擇對房間內所有人可見。「想看」將同步至 Bangumi 收藏。好友資料每日更新。',
    'ルームを開いている間、自分の選択はルーム内の全員に表示されます。「見たい」は Bangumi の収蔵に同期されます。フレンドのデータは毎日更新されます。',
    'While the room is open, your choices are visible to everyone in it. “Wish” syncs to your Bangumi collection. Friends’ data updates daily.',
  ],
  '扫描二维码或打开链接，输入昵称后即可投票': ['掃描 QR 碼或開啟連結，輸入暱稱後即可投票', 'QR コードを読むかリンクを開き、ニックネームを入れて投票', 'Scan or open the link, enter a nickname and vote'],
  扫描二维码进入房间: ['掃描 QR 碼進入房間', 'QR コードで入室', 'Scan to join'],
  '投票尚未送达，正在重试…': ['投票尚未送達，正在重試…', '投票を送信できていません。再試行しています…', 'Vote not sent yet. Retrying…'],
  投票结果: ['投票結果', '投票結果', 'Results'],
  '按 ← → 键切换番剧。圆点依次表示我和好友的选择。': [
    '按 ← → 鍵切換番劇。圓點依序表示我和好友的選擇。',
    '行をクリックで移動、← → でページ送り。点 = 各人の態度(自分・フレンド)',
    'Click a row to jump, ← → to page; dots = each person (me · friends)',
  ],
  按想看人数: ['依想看人數', '期待順', 'By wish'],
  按首播日期: ['依首播日期', '放送日順', 'By premiere'],
  '无法关闭房间，请检查网络连接后重试': ['無法關閉房間，請檢查網路連線後重試', 'ルームを閉じられません。ネットワークを確認して再試行してください', 'Unable to close the room. Check your connection and try again.'],
  '无法创建房间：{e}': ['無法建立房間：{e}', 'ルーム作成に失敗:{e}', 'Could not open a room: {e}'],
  无法加载制作和声优信息: ['無法載入製作和聲優資訊', '制作・声優情報を読み込めません', 'Unable to load staff and cast'],
  '无法加载好友的收藏：{names}': ['無法載入好友的收藏：{names}', 'フレンドの収蔵を読み込めません:{names}', 'Unable to load collections of: {names}'],
  '无法加载简介': ['無法載入簡介', 'あらすじを読み込めません', 'Unable to load the synopsis'],
  '无法连接房间，请检查网络连接后重试': ['無法連線至房間，請檢查網路連線後重試', 'ルームに接続できません。ネットワークを確認して再試行してください', 'Unable to reach the room. Check your connection and try again.'],
  '无法连接房间：{e}': ['無法連線至房間：{e}', 'ルームに接続できません:{e}', 'Unable to reach the room: {e}'],
  '无需登录。昵称和投票对房间内所有人可见，房间 24 小时无活动后自动删除。': [
    '無需登入。暱稱和投票對房間內所有人可見，房間 24 小時無活動後自動刪除。',
    'ログインは不要です。ニックネームと投票はルーム内の全員に表示され、24時間操作がないとルームは自動的に削除されます。',
    'No sign-in needed. Your nickname and votes are visible to everyone in the room. Rooms are deleted after 24 hours of inactivity.',
  ],
  昵称: ['暱稱', 'ニックネーム', 'Nickname'],
  '昵称“{nick}”已被使用。如果是你之前在此房间使用的昵称，可以继续使用；否则请更换昵称。': [
    '暱稱「{nick}」已被使用。如果是你之前在此房間使用的暱稱，可以繼續使用；否則請更換暱稱。',
    '「{nick}」は使用されています。以前このルームで自分が使っていた場合は引き続き使えます。それ以外は別のニックネームを入力してください。',
    '“{nick}” is taken. If you used it in this room before, you can keep using it; otherwise choose another nickname.',
  ],
  '昵称“{nick}”已被使用，请更换昵称': ['暱稱「{nick}」已被使用，請更換暱稱', '「{nick}」は使用中です。別のニックネームを入力してください', '“{nick}” is taken. Choose another nickname.'],
  '暂无可讨论的番剧': ['暫無可討論的番劇', '話し合う作品がまだありません', 'No shows to discuss yet'],
  暂无投票: ['暫無投票', 'まだ誰も投票していません', 'No votes yet'],
  '最多 16 个字符': ['最多 16 個字元', '16文字まで', 'Up to 16 characters'],
  '未投票 {n} 部': ['未投票 {n} 部', '未投票 {n} 作品', '{n} not voted'],
  '正在加载制作和声优信息…': ['正在載入製作和聲優資訊…', '制作・声優 読み込み中…', 'Loading staff & cast…'],
  '正在导出…': ['正在匯出…', '書き出し中…', 'Exporting…'],
  '正在等待主持人开始…': ['正在等待主持人開始…', '司会の開始を待っています…', 'Waiting for the host…'],
  '此昵称已在其他设备上使用，请重新进入房间': ['此暱稱已在其他裝置上使用，請重新進入房間', 'このニックネームは別の端末で使われています。もう一度入室してください', 'This nickname is in use on another device. Join again.'],
  '第 {i} 部，共 {n} 部': ['第 {i} 部，共 {n} 部', '{i} / {n} 作品目', '{i} / {n}'],
  '继续使用此昵称': ['繼續使用此暱稱', 'このニックネームを使う', 'Keep this nickname'],
  '距下一部开播 {n} 天': ['距下一部開播 {n} 天', '次の放送開始まで {n} 日', '{n} days to the next premiere'],
  '{d} 先行放出': ['{d} 先行放出', '{d} 先行配信', 'early release {d}'],
  '连接已断开，正在重新连接…': ['連線已中斷，正在重新連線…', '接続が切れました。再接続しています…', 'Disconnected. Reconnecting…'],
  部分想看: ['部分想看', '誰かが見たい', 'Someone wants'],
  '部分操作尚未送达，正在重试…': ['部分操作尚未送達，正在重試…', '一部の操作を送信できていません。再試行しています…', 'Some changes not sent yet. Retrying…'],
  '镜像站点不支持房间功能，请访问 bgmtimetable.com': [
    '鏡像站點不支援房間功能，請造訪 bgmtimetable.com',
    'ミラーサイトにはルーム機能がありません。bgmtimetable.com で開いてください',
    'The mirror has no room service — open bgmtimetable.com instead',
  ],
  '验证失败,请检查网络后重试': ['驗證失敗,請檢查網路後重試', '確認に失敗。ネットワークをご確認ください', 'Verification failed — check your network'],
  'bgm.tv 接口暂时不可用,请稍后再试': ['bgm.tv 介面暫時無法使用,請稍後再試', 'bgm.tv API が一時的に利用できません。しばらくしてからお試しください', 'bgm.tv API is temporarily unavailable — try again later'],
  '无法连接 bgm.tv': ['無法連接 bgm.tv', 'bgm.tv に接続できません', 'cannot reach bgm.tv'],
  '浏览器存储空间不足,无法切换账号。请清理浏览器存储空间后重试。': [
    '瀏覽器儲存空間不足,無法切換帳號。請清理瀏覽器儲存空間後重試。',
    'ブラウザの保存容量が不足し、アカウントを切り替えられません。保存領域を空けてから再試行してください。',
    'Browser storage is full, so the account cannot be switched. Free up storage and try again.',
  ],
  '已写回 {n} 条': ['已寫回 {n} 條', '{n}件を反映済み', '{n} pushed'],
  '{n} 条待写回': ['{n} 條待寫回', '{n}件が反映待ち', '{n} waiting to push'],
  '《{name}》写回失败:{e}': ['《{name}》寫回失敗:{e}', '「{name}」を反映できません:{e}', 'Could not push "{name}": {e}'],
  '另有 {n} 条写回失败': ['另有 {n} 條寫回失敗', 'ほか{n}件を反映できません', '{n} more could not be pushed'],
  '{n} 条改动未能写回 bgm.tv,原因见设置。': ['{n} 條改動未能寫回 bgm.tv,原因見設定。', '{n}件の変更を bgm.tv に反映できませんでした。理由は設定を参照してください。', '{n} changes could not be pushed to bgm.tv. See Settings for details.'],
  'bgm 的章节列表只有 {n} 集': ['bgm 的章節列表只有 {n} 集', 'bgm のエピソード一覧は{n}話までです', 'bgm lists only {n} episodes'],
  '每种收藏状态最多同步 4000 部,其余未同步': ['每種收藏狀態最多同步 4000 部,其餘未同步', '同期は状態ごとに4000作品までです。残りは同期していません', 'Only the latest 4000 shows of each status are synced'],
  '浏览器存储空间不足,最近的改动未保存。请在设置中导出追番数据,再清理浏览器存储空间。': [
    '瀏覽器儲存空間不足,最近的改動未儲存。請在設定中匯出追番資料,再清理瀏覽器儲存空間。',
    'ブラウザの保存容量が不足し、直近の変更を保存できませんでした。設定から記録を書き出し、保存領域を空けてください。',
    'Browser storage is full and your latest changes were not saved. Export your data in Settings, then free up storage.',
  ],
  '已同步 {t}': ['已同步 {t}', '同期済み {t}', 'Synced {t}'],
  '同步失败:{e}': ['同步失敗:{e}', '同期失敗:{e}', 'Sync failed: {e}'],
  '令牌已失效,请重新连接': ['權杖已失效,請重新連接', 'トークンが無効です。再接続してください', 'Token invalid — reconnect'],
  '登录已过期,请重新登录': ['登入已過期,請重新登入', 'ログイン期限切れ。再ログインしてください', 'Session expired — sign in again'],
  'Bangumi 登录失败:{e}': ['Bangumi 登入失敗:{e}', 'Bangumiログイン失敗:{e}', 'Bangumi sign-in failed: {e}'],
  '「用 Bangumi 登录」跳转 bgm.tv 授权(需在 bgm.tv 域名下登录过),令牌 7 天有效、自动续期。 ': [
    '「用 Bangumi 登入」跳轉 bgm.tv 授權(需在 bgm.tv 網域登入過),權杖 7 天有效、自動續期。 ',
    '「Bangumiでログイン」はbgm.tvの認可ページへ移動します(bgm.tvでのログインが必要)。トークンは7日有効・自動更新。 ',
    '“Sign in with Bangumi” opens bgm.tv authorization (you must be logged in on bgm.tv). Tokens last 7 days and auto-renew. ',
  ],
  也可在: ['也可在', 'または', 'Or create a personal token at '],
  '生成个人令牌(建议选一年有效期)粘贴连接。令牌只保存在本机浏览器,不进备份文件,可随时吊销。 连接后:应用内的追番改动即时写回 bgm.tv;bgm.tv 侧的改动每半小时拉取合并(以 bgm 为准)。 首次连接会双向合并(状态本机优先、进度取较大值)。bgm 的「搁置」在课表按未追显示; 本地取消追番不会删除 bgm 收藏。': [
    '生成個人權杖(建議選一年有效期)貼上連接。權杖只保存在本機瀏覽器,不進備份檔案,可隨時吊銷。 連接後:應用內的追番改動即時寫回 bgm.tv;bgm.tv 側的改動每半小時拉取合併(以 bgm 為準)。 首次連接會雙向合併(狀態本機優先、進度取較大值)。bgm 的「擱置」在課表按未追顯示; 本地取消追番不會刪除 bgm 收藏。',
    'で個人トークンを発行(有効期間1年推奨)して貼り付け。トークンはこの端末にのみ保存され、バックアップには含まれず、いつでも失効できます。接続後:アプリ内の変更は即時bgm.tvへ反映、bgm.tv側の変更は30分ごとに取得・マージ(bgm優先)。初回は双方向マージ(ステータスは端末優先・進捗は大きい方)。bgmの「保留」は未追跡扱い。ローカルで追跡解除してもbgmの収蔵は消えません。',
    'and paste it here (1-year validity recommended). The token stays in this browser only, is excluded from backups, and can be revoked anytime. Once connected: in-app changes push to bgm.tv instantly; bgm-side changes merge every 30 min (bgm wins). First connect does a two-way merge (local status wins, higher progress wins). bgm’s “on hold” shows as untracked; untracking locally never deletes bgm collections.',
  ],
  '数据来源:Bangumi 官方 API(每 6 小时缓存)· bangumi-data 数据集(随站点每日更新)· 每集精确时刻来自': [
    '資料來源:Bangumi 官方 API(每 6 小時快取)· bangumi-data 資料集(隨站點每日更新)· 每集精確時刻來自',
    'データ:Bangumi公式API(6時間キャッシュ)・bangumi-data(サイトと共に毎日更新)・各話の正確な時刻は',
    'Data: official Bangumi API (6 h cache) · bangumi-data (shipped with the site, refreshed daily) · per-episode exact times from ',
  ],
  '(经其开发者 API 每日同步,致谢其编辑者社区)· 可选的 yuc.wiki 增强数据由 AI 辅助的 refresh-data skill 人工触发生成,不做自动抓取。': [
    '(經其開發者 API 每日同步,致謝其編輯者社群)· 可選的 yuc.wiki 增強資料由 AI 輔助的 refresh-data skill 人工觸發生成,不做自動抓取。',
    '(開発者APIで日次同期。編集者コミュニティに感謝)・yuc.wiki拡張データはAI支援のrefresh-dataスキルで手動生成。自動クロールはしません。',
    ' (synced daily via its developer API — thanks to its editors) · optional yuc.wiki enrichment is generated manually via an AI-assisted skill; no automated scraping.',
  ],
  '追番状态与进度保存在本机浏览器(localStorage);连接 Bangumi 账号(上方一键登录或个人令牌)后与 bgm.tv 收藏双向同步。': [
    '追番狀態與進度保存在本機瀏覽器(localStorage);連接 Bangumi 帳號(上方一鍵登入或個人權杖)後與 bgm.tv 收藏雙向同步。',
    '視聴データはこの端末(localStorage)に保存。Bangumiアカウント接続で bgm.tv と双方向同期します。',
    'Tracking data lives in this browser (localStorage); connect a Bangumi account above for two-way sync with bgm.tv.',
  ],
  '好友进度读取的是对方在 bgm.tv 上公开的收藏,仅"在看"状态,缓存 1 小时。': [
    '好友進度讀取的是對方在 bgm.tv 上公開的收藏,僅"在看"狀態,快取 1 小時。',
    'フレンドの進捗は bgm.tv の公開収蔵(視聴中のみ)を1時間キャッシュで取得します。',
    'Friends’ progress reads their public bgm.tv collections (watching only), cached 1 h.',
  ],

  // ── 关于 ──
  '像课表一样追番。': ['像課表一樣追番。', '時間割のようにアニメを追いかける。', 'Track anime like a class timetable.'],
  '版本 {v}': ['版本 {v}', 'バージョン {v}', 'Version {v}'],
  'GitHub 仓库': ['GitHub 倉庫', 'GitHubリポジトリ', 'GitHub repo'],
  '🐛 反馈问题': ['🐛 回報問題', '🐛 不具合・要望を報告', '🐛 Report an issue'],
  '用得不顺、数据不对、想要新功能,都欢迎': [
    '用得不順、資料不對、想要新功能,都歡迎',
    '不具合・データの誤り・要望など何でもどうぞ',
    'Bugs, wrong data, feature ideas — all welcome',
  ],
  更新历史: ['更新歷史', '更新履歴', 'Changelog'],
  '数据来自 Bangumi、bangumi-data、番組維基(bgm.wiki)与 yuc.wiki,感谢各社区的维护者。': [
    '資料來自 Bangumi、bangumi-data、番組維基(bgm.wiki)與 yuc.wiki,感謝各社群的維護者。',
    'データは Bangumi・bangumi-data・番組維基(bgm.wiki)・yuc.wiki より。各コミュニティに感謝します。',
    'Data from Bangumi, bangumi-data, bgm.wiki and yuc.wiki — thanks to their maintainers.',
  ],
  '以 MIT 协议开源': ['以 MIT 授權開源', 'MITライセンスで公開', 'Open source under MIT'],
}

/** 取译文;缺译回落简中。{k} 占位符统一替换。 */
export function t(key: string, vars?: Record<string, string | number>): string {
  let s = key
  if (cur !== 'zh-Hans') {
    const e = DICT[key]
    if (e) s = e[cur === 'zh-Hant' ? 0 : cur === 'ja' ? 1 : 2]
  }
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v))
  return s
}

// ── 星期与日期格式(各语言习惯不同,不走字典) ──────────────────────

const WD_SHORT: Record<Lang, string[]> = {
  'zh-Hans': ['', '一', '二', '三', '四', '五', '六', '日'],
  'zh-Hant': ['', '一', '二', '三', '四', '五', '六', '日'],
  ja: ['', '月', '火', '水', '木', '金', '土', '日'],
  en: ['', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'],
}
const WD_EN = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MONTH_EN = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH_EN_FULL = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** 单字/双字星期(表头、迷你月历) */
export const wdShort = (wd: number) => WD_SHORT[cur][wd] ?? ''

/** 完整星期:周一 / 週一 / 月曜 / Mon */
export function wdFull(wd: number): string {
  if (cur === 'ja') return `${WD_SHORT.ja[wd]}曜`
  if (cur === 'en') return WD_EN[wd]
  return `${cur === 'zh-Hant' ? '週' : '周'}${WD_SHORT[cur][wd]}`
}

/** 每周五 / 毎週金曜 / Every Fri */
export function everyWd(wd: number): string {
  if (cur === 'ja') return `毎週${WD_SHORT.ja[wd]}曜`
  if (cur === 'en') return `Every ${WD_EN[wd]}`
  return `每${wdFull(wd)}`
}

/** 7月10日(周五) / 7月10日(金) / Jul 10 (Fri) */
export function fmtMDW(mo: number, d: number, wd: number): string {
  if (cur === 'ja') return `${mo}月${d}日(${WD_SHORT.ja[wd]})`
  if (cur === 'en') return `${MONTH_EN[mo]} ${d} (${WD_EN[wd]})`
  return `${mo}月${d}日(${wdFull(wd)})`
}

/** 2026 年 7 月 / 2026年7月 / July 2026 */
export function monthTitle(y: number, mo: number): string {
  if (cur === 'ja') return `${y}年${mo}月`
  if (cur === 'en') return `${MONTH_EN_FULL[mo]} ${y}`
  return `${y} 年 ${mo} 月`
}

/** 季度标签:2026年7月 / 2026年7月 / Jul 2026 */
export function seasonLabel(y: number, mo: number): string {
  if (cur === 'en') return `${MONTH_EN[mo]} ${y}`
  return `${y}年${mo}月`
}

// ── 番剧标题多语言(数据来自 bangumi-data titleTranslate,不是界面字典) ──

interface Named {
  nameCn: string
  nameJp: string
  nameHant?: string
  nameEn?: string
}

/** 主标题按界面语言:日语→原名;EN→英译,缺则回落原名;繁中→繁译,缺则回落简中 */
export function displayName(s: Named): string {
  switch (cur) {
    case 'ja':
      return s.nameJp
    case 'en':
      return s.nameEn ?? s.nameJp
    case 'zh-Hant':
      return s.nameHant ?? s.nameCn
    default:
      return s.nameCn
  }
}

/** 副标题(详情页/宽卡片的第二行):与主标题不同的那个名字 */
export function subName(s: Named): string | null {
  const main = displayName(s)
  const alt = main === s.nameJp ? s.nameCn : s.nameJp
  return alt && alt !== main ? alt : null
}
