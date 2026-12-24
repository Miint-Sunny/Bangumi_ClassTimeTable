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
  星期与时段分布: ['星期與時段分布', '曜日 × 時間帯', 'Weekday × hour'],
  时段分布: ['時段分布', '1日の時間帯', 'Time of day'],
  '高峰时段 {h}:00': ['高峰時段 {h}:00', 'ピーク {h} 時', 'peak at {h}:00'],
  观看习惯: ['觀看習慣', '視聴リズム', 'Watch rhythm'],
  '最近一年，每格代表一天': ['最近一年，每格代表一天', '直近1年、1マス=1日', 'Last year, one cell per day'],
  '正在加载观看记录…': ['正在載入觀看記錄…', 'タイムラインを集計中…', 'Crunching the timeline…'],
  记录总数: ['記錄總數', 'アクション', 'Actions'],
  '活跃 {n} 天': ['活躍 {n} 天', '{n} 日活動', '{n} active days'],
  深夜观看占比: ['深夜觀看佔比', '深夜視聴の割合', 'Late-night share'],
  '0:00～5:00': ['0:00～5:00', '0:00〜5:00', '0:00–5:00'],
  每话观看间隔: ['每話觀看間隔', '1話あたりの間隔', 'Per-episode pace'],
  同一番剧相邻两话的间隔中位数: ['同一番劇相鄰兩話的間隔中位數', '同作品の連続2話の中央値間隔', 'median gap between consecutive eps of one show'],
  '{n} 小时': ['{n} 小時', '{n} 時間', '{n} h'],
  '{n} 天': ['{n} 天', '{n} 日', '{n} d'],
  连续追番周数: ['連續追番週數', '連続視聴週数', 'Week streak'],
  最长追番时间: ['最長追番時間', '最長追跡', 'Longest follow'],
  单日最多记录: ['單日最多記錄', '最も忙しい日', 'Busiest day'],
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
  与全站评分对比: ['與全站評分對比', 'サイト平均との比較', 'Compared with site scores'],
  平均评分差: ['平均評分差', '平均点との差', 'Average difference'],
  我的评分减去全站平均分: ['我的評分減去全站平均分', '自分の点−サイト平均の平均', 'mean of my score − site score'],
  与全站评分的相关系数: ['與全站評分的相關係數', 'サイト平均との相関', 'Correlation with site'],
  参与对比的番剧: ['參與對比的番劇', '比較可能な作品', 'Comparable shows'],
  '评分高于全站的番剧（我的评分 ≥ 8，相差 ≥ 1.5）': ['評分高於全站的番劇（我的評分 ≥ 8，相差 ≥ 1.5）', '平均より高く評価した作品(自分≥8、差≥1.5)', 'Rated above the site (me ≥ 8, by ≥ 1.5)'],
  '评分低于全站的番剧（我的评分 ≤ 5，相差 ≥ 2）': ['評分低於全站的番劇（我的評分 ≤ 5，相差 ≥ 2）', '平均より低く評価した作品(自分≤5、差≥2)', 'Rated below the site (me ≤ 5, by ≥ 2)'],
  抛弃统计: ['拋棄統計', '中断の統計', 'Dropped shows'],
  暂无抛弃的番剧: ['暫無拋棄的番劇', '中断した作品はありません', 'No dropped shows'],
  抛弃数量: ['拋棄數量', '切った本数', 'Dropped'],
  平均抛弃进度: ['平均拋棄進度', '平均で切る話数', 'Avg drop point'],
  '第 {n} 话': ['第 {n} 話', '第 {n} 話', 'ep {n}'],
  '{len} 话番剧的完成率': ['{len} 話番劇的完成率', '{len}話の完走率', 'Finish rate ({len} eps)'],
  抛弃时的进度分布: ['拋棄時的進度分布', '何話で切ったか', 'Dropped at episode'],
  '抛弃率最高的题材（至少 4 部）': ['拋棄率最高的題材（至少 4 部）', '切りやすいジャンル(4作以上)', 'Most-dropped genres (≥4 shows)'],
  当季观看与补看: ['當季觀看與補看', '新作追い vs 積み消化', 'New vs backlog'],
  当季观看率: ['當季觀看率', '新作追い率', 'Same-season rate'],
  '开播后 120 天内看完': ['開播後 120 天內看完', '放送開始から120日以内に完走', 'finished within 120 days of airing'],
  平均看完用时: ['平均看完用時', '平均遅れ', 'Avg lag'],
  从开播到看完: ['從開播到看完', '放送開始から完走まで', 'from airing to finish'],
  各年看完的番剧中往年番剧的数量: ['各年看完的番劇中往年番劇的數量', '各年に完走した作品のうち過去作の割合', 'Of shows finished each year, how many were backlog'],
  '看完 {n} 部，其中往年番剧 {m} 部': ['看完 {n} 部，其中往年番劇 {m} 部', '完走 {n} 本、うち過去作 {m} 本', '{n} finished, {m} from backlog'],
  当年新番: ['當年新番', 'その年の新作', 'Same-year shows'],
  往年番剧: ['往年番劇', '過去作', 'Backlog'],
  冷门程度: ['冷門程度', 'マイナー度', 'Obscurity index'],
  看过番剧的收藏人数中位数: ['看過番劇的收藏人數中位數', '視聴作品の収蔵者数の中央値', 'median collectors of shows you watched'],
  收藏人数最少的番剧: ['收藏人數最少的番劇', '視聴した中で最もマイナーな作品', 'The most obscure shows you watched'],
  '{n} 人': ['{n} 人', '{n} 人', '{n} people'],
  题材变化: ['題材變化', '嗜好の変化', 'Taste over time'],
  按首播年份统计看过和在看番剧的题材占比: ['依首播年份統計看過和在看番劇的題材佔比', '放送年ごとのジャンル比率(視聴/視聴中)', 'genre share of watched shows by airing year'],
  其他: ['其他', 'その他', 'Other'],
  '制作公司、导演和声优排行': ['製作公司、導演和聲優排行', '制作会社 / 監督 / 声優ランキング', 'Studios / directors / voice actors'],
  '将从 Bangumi 加载 {n} 部番剧的制作和角色信息，预计需要约 {m} 分钟，结果缓存 30 天': ['將從 Bangumi 載入 {n} 部番劇的製作和角色資訊，預計需要約 {m} 分鐘，結果快取 30 天', 'Bangumi から {n} 作品の制作・キャラクター情報を読み込みます。所要時間は約 {m} 分です。結果は 30 日間キャッシュされます', 'Loads staff and cast for {n} shows from Bangumi. This takes about {m} min. Results are cached for 30 days.'],
  '将从 Bangumi 加载 {n} 部番剧的制作和角色信息，预计不到 1 分钟，结果缓存 30 天': ['將從 Bangumi 載入 {n} 部番劇的製作和角色資訊，預計不到 1 分鐘，結果快取 30 天', 'Bangumi から {n} 作品の制作・キャラクター情報を読み込みます。所要時間は 1 分未満です。結果は 30 日間キャッシュされます', 'Loads staff and cast for {n} shows from Bangumi. This takes under a minute. Results are cached for 30 days.'],
  开始统计: ['開始統計', '集計開始', 'Compute'],
  '已加载 {a}/{b}': ['已載入 {a}/{b}', '取得済 {a} / {b}', 'Fetched {a} / {b}'],
  制作公司: ['製作公司', '制作会社', 'Studio'],
  导演: ['導演', '監督', 'Director'],
  '声优（主角、配角）': ['聲優（主角、配角）', '声優(主役/脇役)', 'Voice actors (main/supporting)'],
  最右列为我对这些番剧的平均评分: ['最右列為我對這些番劇的平均評分', '右端は自分がつけた平均点です', 'Right column: my average score for their shows'],
  好友对比: ['好友對比', 'フレンドとの重なり', 'Friend overlap'],
  '在“设置 > 好友”中添加好友后，可计算评分相似度': [
    '在「設定 > 好友」中新增好友後，可計算評分相似度',
    '「設定 → フレンド」にbgmのユーザー名を入れると嗜好の類似度を計算できます',
    'Add bgm usernames under Settings → Friends to compare taste',
  ],
  共同收藏: ['共同收藏', '共通の収蔵', 'Both collected'],
  共同看过: ['共同看過', '共に視聴', 'Both watched'],
  评分相似度: ['評分相似度', '嗜好の類似度', 'Taste match'],
  '共同评分 {n} 部': ['共同評分 {n} 部', '共通で評価 {n} 作品', '{n} rated by both'],
  样本不足: ['樣本不足', 'サンプル不足', 'too few'],
  计算: ['計算', '計算', 'Compute'],
  演示数据: ['演示資料', 'デモデータ', 'Demo data'],
  查看演示数据: ['查看演示資料', 'デモデータを見る', 'View demo data'],
  退出演示: ['退出演示', 'デモを終了', 'Exit demo'],
  '当前显示演示数据。登录 Bangumi 后显示你的收藏。': [
    '目前顯示演示資料。登入 Bangumi 後顯示你的收藏。',
    'デモデータを表示しています。Bangumi にログインすると自分の収蔵が表示されます。',
    'Showing demo data. Sign in to Bangumi to see your own collection.',
  ],
  返回课表: ['返回課表', '時間割へ戻る', 'Back to timetable'],
  平均分: ['平均分', '平均点', 'Avg score'],
  时间胶囊: ['時間膠囊', 'タイムカプセル', 'Time capsule'],
  收藏: ['收藏', '収蔵', 'Collected'],
  完成率: ['完成率', '完了率', 'Finish rate'],
  标准差: ['標準差', '標準偏差', 'Std dev'],
  评分数: ['評分數', '評価数', 'Rated'],
  '{a}/{b} 话': ['{a}/{b} 話', '{a} / {b} 話', '{a} of {b} eps'],
  '看过第 {n} 话': ['看過第 {n} 話', '第 {n} 話を視聴', 'Watched ep {n}'],
  更多: ['更多', 'もっと見る', 'More'],
  已显示全部记录: ['已顯示全部記錄', 'これ以上ありません', 'No more'],
  '登录 Bangumi 后可查看时间胶囊。镜像站点不支持此功能。': [
    '登入 Bangumi 後可查看時間膠囊。鏡像站點不支援此功能。',
    'タイムカプセルは bgm ログインが必要です(ミラーでは利用不可)',
    'Time capsule needs bgm sign-in and is unavailable on the mirror',
  ],
  '（{n} 分）': ['（{n} 分）', '({n} 点)', '({n})'],
  暂无记录: ['暫無記錄', 'まだ記録がありません', 'Nothing yet'],
  统计: ['統計', '統計', 'Stats'],
  追番统计: ['追番統計', '視聴統計', 'Watch stats'],
  搁置: ['擱置', '保留', 'On hold'],
  '共 {n} 部': ['共 {n} 部', '全 {n} 作品', '{n} shows'],
  '更新于 {t}': ['更新於 {t}', '{t} 更新', 'updated {t}'],
  刷新: ['重新整理', '更新', 'Refresh'],
  '正在加载全部收藏…': ['正在載入全部收藏…', '全収蔵を取得中…', 'Fetching your full collection…'],
  '当前仅统计本机记录的当季番剧。登录 Bangumi 后可统计全部收藏。': [
    '目前僅統計本機記錄的當季番劇。登入 Bangumi 後可統計全部收藏。',
    'bgmにログインすると全履歴を集計できます。今はこの端末に記録された今期分のみです。',
    'Sign in to bgm to include your whole history; showing only this device’s current-season records for now.',
  ],
  '共观看约 {n} 话': ['共觀看約 {n} 話', '視聴 約 {n} 話', '~{n} eps watched'],
  追番年数: ['追番年數', '視聴歴', 'Years'],
  '{n} 年': ['{n} 年', '{n} 年', '{n} yrs'],
  '自 {y} 年起': ['自 {y} 年起', '{y} 年から', 'since {y}'],
  平均打分: ['平均打分', '平均評価', 'My avg'],
  '全站平均分 {s}': ['全站平均分 {s}', 'サイト平均 {s}', 'site avg {s}'],
  每季追番数量: ['每季追番數量', 'シーズン別', 'Per season'],
  每年追番数量: ['每年追番數量', '年別', 'Per year'],
  '点击柱形可查看该季课表（2014 年起）': ['點擊柱形可查看該季課表（2014 年起）', 'クリックでそのシーズンのアーカイブへ(2014年〜)', 'Click a bar to open that season’s archive (2014+)'],
  季度对比: ['季度對比', 'シーズン比較', 'Season vs season'],
  本季: ['本季', '今期', 'This season'],
  上季: ['上季', '前期', 'Last season'],
  '完成率 = 看过 ÷（看过 + 抛弃）': ['完成率 = 看過 ÷（看過 + 拋棄）', '完了率 = 視聴済み ÷(視聴済み + 中断)', 'Finish rate = done ÷ (done + dropped)'],
  评分分布: ['評分分布', '評価分布', 'Rating spread'],
  '打过分 {n} 部': ['打過分 {n} 部', '評価済 {n} 作品', '{n} rated'],
  题材偏好: ['題材偏好', 'ジャンル傾向', 'Genre taste'],
  年度统计: ['年度統計', '年別の記録', 'By year'],
  年份: ['年份', '年', 'Year'],
  评分最高: ['評分最高', '最高評価', 'Top pick'],
  '高分番剧（9 分及以上）': ['高分番劇（9 分及以上）', '神作(9点以上)', 'My 9+ picks'],
  暂无数据: ['暫無資料', 'データなし', 'No data'],
  '无法加载收藏：{e}': ['無法載入收藏：{e}', '取得失敗:{e}', 'Fetch failed: {e}'],
  '数据来自你的 Bangumi 收藏': ['資料來自你的 Bangumi 收藏', 'あなたのBangumi収蔵から集計', 'From your Bangumi collection'],
  '收藏超过 4000 部，超出部分未计入统计': ['收藏超過 4000 部，超出部分未計入統計', '収蔵が多すぎるため 4000 作品以降は未集計', 'Library too large: entries beyond 4000 were skipped'],
  '{n} 部': ['{n} 部', '{n} 作品', '{n}'],
  // ── 顶栏 / 工具栏 ──
  番组课表: ['番組課表', '番組時間割', 'Bangumi Timetable'],
  '（当季）': ['（當季）', '(今期)', ' (current)'],
  本季在播: ['本季在播', '今期放送中', 'This season:'],
  该季收录: ['該季收錄', 'この期の収録', 'That season:'],
  部: ['部', '作品', ''],
  在看: ['在看', '視聴中', 'Watching'],
  '未观看 {n} 话': ['未觀看 {n} 話', '未視聴 {n}話', '{n} unwatched'],
  切换季度: ['切換季度', 'シーズン切替', 'Switch season'],
  主题: ['主題', 'テーマ', 'Theme'],
  语言: ['語言', '言語', 'Language'],
  设置: ['設定', '設定', 'Settings'],
  关于: ['關於', 'このサイトについて', 'About'],
  各域名的登录状态相互独立: ['各網域的登入狀態相互獨立', 'Bangumi 各ドメインのログインは独立しています', 'Bangumi domains have separate logins'],
  日: ['日', '日', 'Day'],
  周: ['週', '週', 'Week'],
  月: ['月', '月', 'Month'],
  全部: ['全部', 'すべて', 'All'],
  我的课表: ['我的課表', 'マイ時間割', 'Mine'],
  想看: ['想看', '見たい', 'Plan'],
  看过: ['看過', '視聴済み', 'Done'],
  抛弃: ['拋棄', '中断', 'Dropped'],
  筛选: ['篩選', '絞り込み', 'Filter'],
  '按范围、产地、评分、来源或题材筛选': ['依範圍、產地、評分、來源或題材篩選', '範囲 / 制作国 / 評価 / 原作 / ジャンル', 'Scope / Region / Rating / Source / Genre'],
  范围: ['範圍', '範囲', 'Scope'],
  评分: ['評分', '評価', 'Rating'],
  来源: ['來源', '原作', 'Source'],
  题材: ['題材', 'ジャンル', 'Genre'],
  本季新番: ['本季新番', '今期の新作', 'New'],
  上季续播: ['上季續播', '前期から継続', 'Continuing'],
  长期放送: ['長期放送', '長期放送', 'Long-running'],
  本季开播: ['本季開播', '今期スタート', 'Started this season'],
  '上季开播，本季继续播出，本季开始前已播出不超过 20 话': ['上季開播，本季繼續播出，本季開始前已播出不超過 20 話', '前期開始で継続中(期首時点 ≤20 話)', 'Started last season (≤20 eps at season start)'],
  '本季开始前已播出超过 20 话': ['本季開始前已播出超過 20 話', '年間アニメなど(期首時点 >20 話)', 'Year-long+ shows (>20 eps at season start)'],
  展开: ['展開', '展開する', 'Expand'],
  收起: ['收起', '折りたたむ', 'Collapse'],
  产地: ['產地', '制作国', 'Region'],
  日本: ['日本', '日本', 'Japan'],
  中国: ['中國', '中国', 'China'],
  其他地区: ['其他地區', 'その他の地域', 'Other regions'],
  未知: ['未知', '不明', 'Unknown'],
  已确认产地为日本: ['已確認產地為日本', '制作国が日本と確認できた作品', 'Confirmed as Japanese'],
  已确认产地为中国: ['已確認產地為中國', '制作国が中国と確認できた作品', 'Confirmed as Chinese'],
  '欧美、韩国等其他地区': ['歐美、韓國等其他地區', '欧米/韓国などの海外作品', 'Western / Korean and other overseas works'],
  '产地尚未确认，数据每日更新': ['產地尚未確認，資料每日更新', '制作国は未確認。データは毎日更新されます', 'Region not confirmed yet; data updates daily'],
  不限: ['不限', '指定なし', 'Any'],
  按评分人数加权计算: ['依評分人數加權計算', '評価人数で重み付け', 'Weighted by number of votes'],
  清除筛选: ['清除篩選', '絞り込みをクリア', 'Clear filters'],
  搜索标题或标签: ['搜尋標題或標籤', 'タイトルまたはタグを検索', 'Search title or tag'],
  本地时间: ['本地時間', '現地時間', 'Local'],
  日本时间: ['日本時間', '日本時間', 'JST'],
  时区: ['時區', 'タイムゾーン', 'Time zone'],
  收起侧栏: ['收起側欄', 'サイドパネルを閉じる', 'Collapse panel'],
  展开侧栏: ['展開側欄', 'サイドパネルを開く', 'Expand panel'],
  '无法加载课表数据。请检查网络连接后重试。': [
    '無法載入課表資料。請檢查網路連線後重試。',
    '時間割データを読み込めません。ネットワークを確認して再試行してください。',
    'Unable to load the timetable. Check your connection and try again.',
  ],
  '详细信息：{e}': ['詳細資訊：{e}', '詳細:{e}', 'Details: {e}'],
  重试: ['重試', '再試行', 'Retry'],
  '正在加载本季课表…': ['正在載入本季課表…', '今期の放送表を取得中…', 'Loading this season…'],
  '正在加载 {s}课表…': ['正在載入 {s}課表…', '{s} のアーカイブを読み込み中…', 'Loading {s} archive…'],
  日视图仅支持当季: ['日檢視僅支援當季', '日表示は今期のみ', 'Day view is current-season only'],

  // ── 周/日/月导航 ──
  上周: ['上週', '先週', 'Prev'],
  下周: ['下週', '次週', 'Next'],
  本周: ['本週', '今週', 'This week'],
  返回本周: ['返回本週', '今週へ戻る', 'Back to this week'],
  前一天: ['前一天', '前日', 'Prev'],
  后一天: ['後一天', '翌日', 'Next'],
  返回今天: ['返回今天', '今日へ戻る', 'Back to today'],
  前天: ['前天', '一昨日', '2 days ago'],
  昨天: ['昨天', '昨日', 'Yesterday'],
  今天: ['今天', '今日', 'Today'],
  明天: ['明天', '明日', 'Tomorrow'],
  后天: ['後天', '明後日', 'In 2 days'],
  上月: ['上月', '前月', 'Prev'],
  下月: ['下月', '翌月', 'Next'],
  返回本月: ['返回本月', '今月へ戻る', 'Back to this month'],
  返回季度首月: ['返回季度首月', '期首の月へ', 'Season’s first month'],
  未定: ['未定', '未定', 'TBA'],
  具体时间未定: ['具體時間未定', '正確な時刻情報なし', 'No exact time'],
  当天无更新: ['當天無更新', 'この日は更新なし。', 'Nothing airs this day.'],
  当前时间: ['目前時間', '現在時刻', 'Now'],

  // ── 相对时间 ──
  '1 分钟内': ['1 分鐘內', '1分以内', 'within 1 min'],
  刚刚: ['剛剛', 'たった今', 'just now'],
  '{n} 分钟后': ['{n} 分鐘後', '{n}分後', 'in {n} min'],
  '{n} 分钟前': ['{n} 分鐘前', '{n}分前', '{n} min ago'],
  '{n} 小时后': ['{n} 小時後', '{n}時間後', 'in {n} h'],
  '{n} 小时前': ['{n} 小時前', '{n}時間前', '{n} h ago'],
  '{n} 天后': ['{n} 天後', '{n}日後', 'in {n} d'],
  '{n} 天前': ['{n} 天前', '{n}日前', '{n} d ago'],

  // ── 卡片 ──
  '{n} 话': ['{n} 話', '{n}話', 'Ep {n}'],
  '{a}～{b} 话': ['{a}～{b} 話', '{a}〜{b}話', 'Ep {a}–{b}'],
  完结: ['完結', '最終回', 'Finale'],
  '已看话数/已播出话数': ['已看話數/已播出話數', '視聴 / 放送済み', 'watched / aired'],
  白天: ['白天', '昼間', 'Day'],
  课表: ['課表', '番組表', 'Timetable'],
  前瞻: ['前瞻', '次期', 'Preview'],
  讨论会: ['討論會', '座談会', 'Discuss'],
  搜索: ['搜尋', '検索', 'Search'],
  页面: ['頁面', 'ページ', 'Pages'],
  '正在加载…': ['正在載入…', '読み込み中…', 'Loading…'],
  '无法打开此页面。请检查网络连接，然后刷新页面。': [
    '無法開啟此頁面。請檢查網路連線，然後重新整理頁面。',
    'ページを開けませんでした。通信状況を確認して、再読み込みしてください。',
    'Unable to open this page. Check your connection, then reload.',
  ],
  显示范围: ['顯示範圍', '表示する作品', 'Which shows'],
  查看当天: ['查看當天', 'この日を見る', 'Open this day'],
  '{n} 部时间冲突': ['{n} 部時間衝突', '{n} 作品かぶり', '{n} clash'],
  本周无更新: ['本週無更新', '今週は更新なし', 'No new episode this week'],
  已完结: ['已完結', '放送終了', 'Finished'],
  本季已完结: ['本季已完結', '今期の放送終了', 'Finished this season'],
  下次更新时间未定: ['下次更新時間未定', '次回未定', 'Next date TBA'],
  '下次更新 {d}': ['下次更新 {d}', '次回 {d}', 'Next {d}'],
  '全 {n} 话': ['全 {n} 話', '全{n}話', '{n} eps'],
  '好友 {n}': ['好友 {n}', '友{n}', 'F{n}'],
  续播: ['續播', '続', 'Cont.'],
  长期: ['長期', '長期', 'Long'],
  '先行 {n} 话': ['先行 {n} 話', '先行{n}', 'Early {n}'],
  流媒体: ['串流', '配信', 'Stream'],
  '上季开播，本季继续播出': ['上季開播，本季繼續播出', '前期から継続放送中', 'Continuing from last season'],
  '长期放送，本季开始前已播出超过 20 话': ['長期放送，本季開始前已播出超過 20 話', '長期放送(期首までに20話以上)', 'Long-running (>20 eps before this season)'],
  '仅 {n} 人评分，评分仅供参考': ['僅 {n} 人評分，評分僅供參考', '評価{n}人のみ。参考程度に', 'Only {n} votes — take with a grain of salt'],

  // ── 详情页 ──
  放送: ['放送', '放送', 'Broadcast'],
  '（日本时间，具体时间未定）': ['（日本時間，具體時間未定）', '(日本時間・時刻未定)', ' (JST, exact time unknown)'],
  放送时间未定: ['放送時間未定', '放送時間不明', 'Air time unknown'],
  下次更新: ['下次更新', '次回更新', 'Next:'],
  '第 {a}～{b} 话': ['第 {a}～{b} 話', '第{a}-{b}話', 'Ep {a}–{b}'],
  已播出: ['已播出', '放送済み', 'Aired'],
  话: ['話', '話', 'eps'],
  '/ 全 {n} 话': ['/ 全 {n} 話', '/ 全{n}話', '/ {n} total'],
  放送信息校正: ['放送資訊校正', '放送情報の補正', 'Air-time fixes'],
  '（使用本机数据）': ['（使用本機資料）', '(この端末で上書き中)', ' (local override)'],
  '（使用站点数据）': ['（使用站點資料）', '(シーズン拡張データ)', ' (from season data)'],
  校正放送信息: ['校正放送資訊', '放送情報を補正', 'Correct air info'],
  先行放出的话数: ['先行放出的話數', '最初の', 'First'],
  '放出时间（本地时间，默认为开播时间）': ['放出時間（本地時間，預設為開播時間）', '話まで一括公開済み。時刻(現地時間・空欄=初回時刻)', 'eps released in batch, at (local time; empty = premiere)'],
  每周更新的起始话数: ['每週更新的起始話數', '通常の週次更新は第', 'Weekly from ep'],
  '该话播出时间（本地时间）': ['該話播出時間（本地時間）', '話から。その話の放送は', ', that ep airs at'],
  总话数: ['總話數', '全話数', 'Total eps'],
  备注: ['備註', 'メモ', 'Note'],
  '第 1～6 话于 7月4日先行放出': ['第 1～6 話於 7月4日先行放出', '例:1〜6話は7/4に先行配信', 'e.g. eps 1–6 early on 7/4'],
  来源链接: ['來源連結', '根拠リンク', 'Source link'],
  '官网公告或 yuc.wiki 页面的链接': ['官網公告或 yuc.wiki 頁面的連結', '公式告知 / yuc ページURL', 'Official notice / yuc URL'],
  保存到本机: ['儲存到本機', 'この端末に保存', 'Save locally'],
  清除校正: ['清除校正', '補正をクリア', 'Clear fixes'],
  取消: ['取消', 'キャンセル', 'Cancel'],
  '校正仅保存在本机浏览器中。如需更新站点数据，请将以下 JSON 合并到 enhance.json 后重新部署。': [
    '校正僅儲存在本機瀏覽器中。如需更新站點資料，請將以下 JSON 合併到 enhance.json 後重新部署。',
    '補正はこの端末にのみ保存されます。サイト既定にするには、下のJSONをenhance.jsonへマージして再デプロイしてください。',
    'Fixes are saved locally. To make them the site default, merge the JSON below into enhance.json and redeploy.',
  ],
  追番状态: ['追番狀態', '視聴状態', 'My status'],
  评价: ['評價', '評価', 'Rating & notes'],
  '（请谨慎评价）': ['（請謹慎評價）', '(慎重に)', ' (use sparingly)'],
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
  '标签，用空格或逗号分隔，最多 10 个': ['標籤，用空格或逗號分隔，最多 10 個', 'タグ(スペース/カンマ区切り・最大10個)', 'Tags (space/comma separated, max 10)'],
  常用: ['常用', 'よく使われる', 'Popular'],
  我的: ['我的', '自分の', 'Mine'],
  '吐槽，保存后同步至 Bangumi': ['吐槽，儲存後同步至 Bangumi', 'コメント(bgmへ同期)', 'Comment (syncs to bgm)'],
  保存: ['儲存', '保存', 'Save'],
  仅自己可见: ['僅自己可見', '自分のみ表示', 'Private'],
  已保存: ['已儲存', '保存済み', 'Saved'],
  观看进度: ['觀看進度', '進捗', 'Progress'],
  全部标为已看: ['全部標為已看', '放送分まで視聴済みにする', 'Mark all aired as watched'],
  '将第 {n} 话标为已看': ['將第 {n} 話標為已看', '第{n}話を視聴済みにする', 'Mark ep {n} as watched'],
  好友进度: ['好友進度', 'フレンドの進捗', 'Friends’ progress'],
  '已看至第 {n} 话': ['已看至第 {n} 話', '第{n}話まで視聴', 'at ep {n}'],
  链接: ['連結', 'リンク', 'Links'],
  官网: ['官網', '公式サイト', 'Official site'],
  页内播放: ['頁內播放', 'ページ内で再生', 'Play here'],
  收起播放器: ['收起播放器', 'プレビューを閉じる', 'Hide PV'],
  'PV': ['PV', 'PV', 'PV'],
  简介: ['簡介', 'あらすじ', 'Synopsis'],
  '{n} 人评分': ['{n} 人評分', '{n}人が評価', '{n} votes'],
  '（评分人数较少，仅供参考）': ['（評分人數較少，僅供參考）', '(少人数・参考値)', ' (few votes)'],
  '排名 #{n}': ['排名 #{n}', '順位 #{n}', 'Rank #{n}'],
  '{n} 人在看': ['{n} 人在看', '{n}人が視聴中', '{n} watching'],
  '长期放送（已播出 {n} 话）': ['長期放送（已播出 {n} 話）', '長期放送(既に{n}話)', 'Long-running ({n} eps aired)'],
  关闭: ['關閉', '閉じる', 'Close'],
  '筛选标签“{t}”': ['篩選標籤「{t}」', '「{t}」で絞り込み', 'Filter “{t}”'],
  查看来源: ['查看來源', '出典を見る', 'View source'],

  // ── 侧栏速览 ──
  '拖动可调整宽度，拖至最窄时收起': ['拖動可調整寬度，拖至最窄時收起', 'ドラッグで幅調整。最小で収納', 'Drag to resize; smallest collapses'],
  '点击课表中的番剧可查看详情。': ['點擊課表中的番劇可查看詳情。', '時間割のカードをクリックすると、ここに詳細が表示されます。', 'Click a card in the timetable to see details here.'],
  '将番剧标为“在看”或“想看”后，此处显示未观看的话数和更新日程。': [
    '將番劇標為「在看」或「想看」後，此處顯示未觀看的話數和更新日程。',
    '「視聴中 / 見たい」を付けると、ここが積みリストと更新予定になります。',
    'Mark shows as Watching / Plan to see your backlog and schedule here.',
  ],
  未观看: ['未觀看', '未視聴', 'Unwatched'],
  暂无未观看的番剧: ['暫無未觀看的番劇', '未視聴の作品はありません', 'Nothing unwatched'],
  更新日程: ['更新日程', '更新スケジュール', 'My schedule'],
  时间冲突: ['時間衝突', '時間帯の重複', 'Time conflicts'],
  共同追番: ['共同追番', '一緒に視聴中', 'Watching together'],
  '等 {n} 部': ['等 {n} 部', 'など{n}作品', ' … {n} titles'],
  好友动态: ['好友動態', 'フレンドの動き', 'Friend activity'],
  本季新番评分排行: ['本季新番評分排行', '今期新作の高評価', 'Top rated this season'],
  今日更新: ['今日更新', '今日の更新', 'Airing today'],
  想看人数排行: ['想看人數排行', '期待の作品', 'Most wanted'],
  该季评分排行: ['該季評分排行', 'この期の高評価', 'Top rated'],
  按评分人数加权排序: ['依評分人數加權排序', '評価人数で重み付けした順位です', 'Sorted by vote-weighted score'],
  '加权评分 {n}': ['加權評分 {n}', '重み付け {n}', 'weighted {n}'],
  '· 点击日期查看当天': ['· 點擊日期查看當天', '· 日付クリックでその日へ', ' · click a date'],
  '追番更新日 · 描边：今天': ['追番更新日 · 描邊：今天', '更新日 · 枠=今日', 'Update days · outline = today'],
  ' · 填充：选中日期': [' · 填充：選取日期', ' · 塗り=表示中の日', ' · filled = selected'],
  '{mo}月{d}日有追番更新': ['{mo}月{d}日有追番更新', '{mo}月{d}日に更新あり', 'Updates on {mo}/{d}'],

  // ── 设置 ──
  'Bangumi 深色': ['Bangumi 深色', 'Bangumiダーク', 'Bangumi dark'],
  深色: ['深色', 'ダーク', 'Dark'],
  高对比度: ['高對比度', 'ハイコントラスト', 'High contrast'],
  浅色: ['淺色', 'ライト', 'Light'],
  每周起始日: ['每週起始日', '週の開始', 'Week starts'],
  凌晨时段: ['凌晨時段', '深夜の扱い', 'Late night'],
  计入前一天: ['計入前一天', '深夜は前日扱い', 'Fold late night'],
  按实际日期: ['按實際日期', '実際の日付', 'Actual date'],
  '{h}:00 之前（最晚显示为 {e}:59）': ['{h}:00 之前（最晚顯示為 {e}:59）', '{h}:00まで(〜{e}:59表記)', 'Before {h}:00 (up to {e}:59)'],
  计入前一天的截止时间: ['計入前一天的截止時間', '何時までを前日の深夜枠とするか', 'Cutoff hour for late night'],
  好友: ['好友', 'フレンド', 'Friends'],
  'Bangumi 用户名': ['Bangumi 使用者名稱', 'Bangumi のユーザー名', 'Bangumi username'],
  添加: ['新增', '追加', 'Add'],
  用户不存在或收藏未公开: ['使用者不存在或收藏未公開', 'ユーザー不在か収蔵が非公開', 'User not found or private'],
  无法加载: ['無法載入', '取得失敗', 'Fetch failed'],
  导出: ['匯出', '書き出し', 'Export'],
  '导出追番日历（.ics）': ['匯出追番日曆（.ics）', '視聴カレンダー(.ics)を書き出す', 'Export calendar (.ics)'],
  备份: ['備份', 'バックアップ', 'Backup'],
  导出追番数据: ['匯出追番資料', 'データを書き出す', 'Export data'],
  '导入追番数据…': ['匯入追番資料…', 'データを読み込む…', 'Import data…'],
  缓存: ['快取', 'キャッシュ', 'Cache'],
  清除缓存并刷新: ['清除快取並重新整理', 'キャッシュ削除して再読込', 'Clear cache & reload'],
  '导入追番数据？本机现有的追番记录和设置将被覆盖，且无法恢复。备份中包含 {n} 部番剧的追番状态。': [
    '匯入追番資料？本機現有的追番記錄和設定將被覆蓋，且無法復原。備份中包含 {n} 部番劇的追番狀態。',
    'データを読み込みますか？この端末の記録と設定は上書きされ、元に戻せません。バックアップには {n} 作品分が含まれます。',
    'Import data? Your current records and settings on this device will be overwritten and cannot be restored. The backup contains {n} tracked shows.',
  ],
  '无法导入追番数据：{e}': ['無法匯入追番資料：{e}', '読み込み失敗:{e}', 'Import failed: {e}'],
  文件不是有效的备份: ['檔案不是有效的備份', '有効なバックアップではありません', 'Not a valid backup file'],

  // ── Bangumi 账号 ──
  访问令牌: ['存取權杖', 'アクセストークン', 'Access token'],
  登录: ['登入', 'ログイン', 'Sign in'],
  '正在验证…': ['正在驗證…', '確認中…', 'Verifying…'],
  '使用 Bangumi 登录': ['使用 Bangumi 登入', 'Bangumiでログイン', 'Sign in with Bangumi'],
  或: ['或', 'または', 'or'],
  立即同步: ['立即同步', '今すぐ同期', 'Sync now'],
  '正在同步…': ['正在同步…', '同期中…', 'Syncing…'],
  退出登录: ['登出', 'ログアウト', 'Sign out'],
  '令牌已失效，请重新生成令牌后登录': ['權杖已失效，請重新產生權杖後登入', 'トークンが無効です。新しく発行して貼り直してください。', 'Token invalid or revoked — create a new one and paste it again.'],
  '登录已过期，请重新登录': ['登入已過期，請重新登入', 'ログインの期限が切れました。再ログインしてください。', 'Session expired — sign in again.'],
  令牌无效或已过期: ['權杖無效或已過期', 'トークンが無効か期限切れです', 'Token invalid or expired'],
  '距开播 {n} 天': ['距開播 {n} 天', '開始まで {n} 日', '{n} days to go'],
  网络放送: ['網路放送', '配信', 'Streaming'],
  日期待定: ['日期待定', '日程未定', 'Date TBA'],
  首播: ['首播', '初回', 'Premiere'],
  '（下季）': ['（下季）', '(次期)', ' (next)'],
  下季新番: ['下季新番', '次期の新作', 'Next season'],
  时间未定: ['時間未定', '時刻未定', 'Time TBA'],
  放送时间公布后自动更新: ['放送時間公布後自動更新', '放送時刻は公開後に自動反映', 'Air time will be added once announced'],
  '{n} 人想看': ['{n} 人想看', '{n} 人が見たい', '{n} want to watch'],
  'Bangumi 想看人数': ['Bangumi 想看人數', 'bgm の「見たい」数', 'bgm wish count'],
  深夜: ['深夜', '深夜', 'Late night'],
  哔哩哔哩番剧: ['嗶哩嗶哩番劇', 'bilibili アニメ', 'bilibili anime'],
  哔哩哔哩搜索: ['嗶哩嗶哩搜尋', 'bilibili 検索', 'bilibili search'],
  在哔哩哔哩番剧中搜索: ['在嗶哩嗶哩番劇中搜尋', 'bilibili のアニメ枠で検索(正規配信)', 'Search bilibili anime section (licensed)'],
  在哔哩哔哩全站搜索: ['在嗶哩嗶哩全站搜尋', 'bilibili 全体を検索', 'Search all of bilibili'],
  '{s} 新番讨论会': ['{s} 新番討論會', '{s} 新作座談会', '{s} discussion'],
  '已投票 {n} 部': ['已投票 {n} 部', '投票済み {n} 作品', '{n} voted'],
  '想看 {a} · 观望 {b} · 跳过 {c}': ['想看 {a} · 觀望 {b} · 跳過 {c}', '見たい {a} · 保留 {b} · スキップ {c}', 'wish {a} · maybe {b} · skip {c}'],
  观望: ['觀望', '保留', 'Maybe'],
  跳过: ['跳過', 'スキップ', 'Skip'],
  上一部: ['上一部', '前へ', 'Previous'],
  下一部: ['下一部', '次へ', 'Next'],
  按首播日期: ['依首播日期', '放送日順', 'By premiere'],
  按想看人数: ['依想看人數', '期待順', 'By wish'],
  系列构成: ['系列構成', 'シリーズ構成', 'Series composition'],
  人物设定: ['人物設定', 'キャラクターデザイン', 'Character design'],
  声优: ['聲優', '声優', 'Cast'],
  我的选择: ['我的選擇', '自分の選択', 'My choice'],
  参与者: ['參與者', '参加者', 'Participants'],
  暂无简介: ['暫無簡介', 'あらすじなし', 'No synopsis'],
  '正在加载制作和声优信息…': ['正在載入製作和聲優資訊…', '制作・声優 読み込み中…', 'Loading staff & cast…'],
  无法加载制作和声优信息: ['無法載入製作和聲優資訊', '制作・声優情報を読み込めません', 'Unable to load staff and cast'],
  暂无下季番剧: ['暫無下季番劇', '次期データなし', 'No next-season data yet'],
  '按 ← → 键切换番剧。圆点依次表示我和好友的选择。': [
    '按 ← → 鍵切換番劇。圓點依序表示我和好友的選擇。',
    '行をクリックで移動、← → でページ送り。点 = 各人の態度(自分・フレンド)',
    'Click a row to jump, ← → to page; dots = each person (me · friends)',
  ],
  '在“设置 > 好友”中添加好友后，可显示好友想看的番剧': [
    '在「設定 > 好友」中新增好友後，可顯示好友想看的番劇',
    '「設定 → フレンド」に bgm ユーザー名を入れると「見たい」がここに出ます',
    "Add friends' bgm usernames in Settings → Friends to see their wishes here",
  ],
  '“想看”将同步至 Bangumi 收藏，“观望”和“跳过”仅保存在本机。好友数据每日更新。': [
    '「想看」將同步至 Bangumi 收藏，「觀望」和「跳過」僅儲存在本機。好友資料每日更新。',
    '「見たい」は Bangumi の収蔵に同期されます。「保留」と「スキップ」はこの端末にのみ保存されます。フレンドのデータは毎日更新されます。',
    '“Wish” syncs to your Bangumi collection; “maybe” and “skip” stay on this device. Friends’ data updates daily.',
  ],
  创建房间: ['建立房間', 'ルームを作る', 'Open a room'],
  关闭房间: ['關閉房間', 'ルームを閉じる', 'Close room'],
  复制链接: ['複製連結', 'リンクをコピー', 'Copy link'],
  已复制: ['已複製', 'コピーしました', 'Copied'],
  '{n} 人在线': ['{n} 人在線', '{n} 人参加中', '{n} online'],
  '房间 {code}': ['房間 {code}', 'ルーム {code}', 'Room {code}'],
  房间已过期或已关闭: ['房間已過期或已關閉', 'ルームは期限切れか閉じられました', 'Room expired or closed'],
  '无法创建房间：{e}': ['無法建立房間：{e}', 'ルーム作成に失敗:{e}', 'Could not open a room: {e}'],
  '关闭房间？关闭后投票记录将被删除，无法恢复。': ['關閉房間？關閉後投票記錄將被刪除，無法復原。', 'ルームを閉じますか？投票の記録は削除され、元に戻せません。', 'Close the room? All votes will be deleted and cannot be restored.'],
  '镜像站点不支持房间功能，请访问 bgmtimetable.com': [
    '鏡像站點不支援房間功能，請造訪 bgmtimetable.com',
    'ミラーサイトにはルーム機能がありません。bgmtimetable.com で開いてください',
    'The mirror has no room service — open bgmtimetable.com instead',
  ],
  复制房间链接: ['複製房間連結', 'ルームのリンクをコピー', 'Copy the room link'],
  '创建房间后，参与者可通过链接投票': ['建立房間後，參與者可透過連結投票', 'ルームを作ると、みんながスマホのリンクから投票できます', 'Open a room so everyone can vote from a phone link'],
  'Bangumi 想看': ['Bangumi 想看', 'bgm 見たい', 'bgm wish'],
  主持人: ['主持人', '司会', 'Host'],
  昵称: ['暱稱', 'ニックネーム', 'Nickname'],
  '最多 16 个字符': ['最多 16 個字元', '16文字まで', 'Up to 16 characters'],
  进入房间: ['進入房間', '入室', 'Join room'],
  '无需登录。昵称和投票对房间内所有人可见，房间 24 小时无活动后自动删除。': [
    '無需登入。暱稱和投票對房間內所有人可見，房間 24 小時無活動後自動刪除。',
    'ログインは不要です。ニックネームと投票はルーム内の全員に表示され、24時間操作がないとルームは自動的に削除されます。',
    'No sign-in needed. Your nickname and votes are visible to everyone in the room. Rooms are deleted after 24 hours of inactivity.',
  ],
  房间不存在或已过期: ['房間不存在或已過期', 'ルームが存在しないか期限切れです', 'Room not found or expired'],
  房间人数已满: ['房間人數已滿', 'ルームが満員です', 'Room is full'],
  房间已关闭: ['房間已關閉', 'ルームは終了しました', 'The room has ended'],
  '无法连接房间：{e}': ['無法連線至房間：{e}', 'ルームに接続できません:{e}', 'Unable to reach the room: {e}'],
  '正在等待主持人开始…': ['正在等待主持人開始…', '司会の開始を待っています…', 'Waiting for the host…'],
  '第 {i} 部，共 {n} 部': ['第 {i} 部，共 {n} 部', '{i} / {n} 作品目', '{i} / {n}'],
  扫描二维码进入房间: ['掃描 QR 碼進入房間', 'QR コードで入室', 'Scan to join'],
  '扫描二维码或打开链接，输入昵称后即可投票': ['掃描 QR 碼或開啟連結，輸入暱稱後即可投票', 'QR コードを読むかリンクを開き、ニックネームを入れて投票', 'Scan or open the link, enter a nickname and vote'],
  投票结果: ['投票結果', '投票結果', 'Results'],
  '{s} 新番投票结果': ['{s} 新番投票結果', '{s} 新作の投票結果', '{s} voting results'],
  按投票结果分组: ['依投票結果分組', '投票結果で分類', 'Grouped by votes'],
  全员想看: ['全員想看', '全員見たい', 'Everyone wants'],
  部分想看: ['部分想看', '誰かが見たい', 'Someone wants'],
  '未投票 {n} 部': ['未投票 {n} 部', '未投票 {n} 作品', '{n} not voted'],
  '{n} 人参与：{names}': ['{n} 人參與：{names}', '{n} 人参加:{names}', '{n} people: {names}'],
  复制文本: ['複製文字', 'テキストをコピー', 'Copy text'],
  复制以下文本: ['複製以下文字', '下のテキストをコピー', 'Copy the text below'],
  导出图片: ['匯出圖片', '画像で保存', 'Export image'],
  '正在导出…': ['正在匯出…', '書き出し中…', 'Exporting…'],
  暂无投票: ['暫無投票', 'まだ誰も投票していません', 'No votes yet'],
  '无法验证令牌，请检查网络连接后重试': ['無法驗證權杖，請檢查網路連線後重試', '確認に失敗。ネットワークをご確認ください', 'Verification failed — check your network'],
  'Bangumi 服务暂不可用，请稍后重试': ['Bangumi 服務暫時無法使用，請稍後重試', 'bgm.tv API が一時的に利用できません。しばらくしてからお試しください', 'bgm.tv API is temporarily unavailable — try again later'],
  '上次同步：{t}': ['上次同步：{t}', '同期済み {t}', 'Synced {t}'],
  ' · 已上传 {n} 条更改': [' · 已上傳 {n} 筆變更', ' · {n}件を反映', ' · pushed {n}'],
  '无法同步：{e}': ['無法同步：{e}', '同期失敗:{e}', 'Sync failed: {e}'],
  '令牌已失效，请重新登录': ['權杖已失效，請重新登入', 'トークンが無効です。再接続してください', 'Token invalid — reconnect'],
  '无法登录 Bangumi：{e}': ['無法登入 Bangumi：{e}', 'Bangumiログイン失敗:{e}', 'Bangumi sign-in failed: {e}'],
  '使用 Bangumi 登录时，需先在 bgm.tv 域名下登录。': [
    '使用 Bangumi 登入時，需先在 bgm.tv 網域登入。',
    '「Bangumiでログイン」には、先に bgm.tv でのログインが必要です。',
    'To sign in with Bangumi, you must first be signed in at bgm.tv.',
  ],
  '访问令牌的生成页面：': ['存取權杖的產生頁面：', 'アクセストークンの発行ページ:', 'Create an access token at:'],
  '数据来自 Bangumi、bangumi-data、yuc.wiki 和': [
    '資料來自 Bangumi、bangumi-data、yuc.wiki 和',
    'データ:Bangumi、bangumi-data、yuc.wiki、',
    'Data from Bangumi, bangumi-data, yuc.wiki and ',
  ],
  '追番记录保存在本机浏览器中，清除浏览器数据后将丢失。登录 Bangumi 后可同步。': [
    '追番記錄儲存在本機瀏覽器中，清除瀏覽器資料後將遺失。登入 Bangumi 後可同步。',
    '視聴記録はこのブラウザに保存され、ブラウザのデータを消去すると失われます。Bangumi にログインすると同期できます。',
    'Records are stored in this browser and are lost if you clear its data. Sign in to Bangumi to sync them.',
  ],
  '好友进度来自对方在 Bangumi 公开的“在看”收藏，最多延迟 1 小时。': [
    '好友進度來自對方在 Bangumi 公開的「在看」收藏，最多延遲 1 小時。',
    'フレンドの進捗は Bangumi で公開されている「視聴中」から取得します。最大1時間の遅れがあります。',
    'Friends’ progress comes from their public “watching” list on Bangumi and may be up to 1 hour old.',
  ],

  // ── 关于 ──
  番剧放送课表与追番记录: ['番劇放送課表與追番記錄', 'アニメの放送時間割と視聴記録', 'Anime broadcast timetable and watch tracker'],
  '版本 {v}': ['版本 {v}', 'バージョン {v}', 'Version {v}'],
  'GitHub 仓库': ['GitHub 倉庫', 'GitHubリポジトリ', 'GitHub repo'],
  反馈问题: ['回報問題', '問題を報告', 'Report an issue'],
  报告问题或提出功能建议: ['回報問題或提出功能建議', '不具合の報告や機能の提案', 'Report a problem or suggest a feature'],
  更新记录: ['更新記錄', '更新履歴', 'Changelog'],
  '数据来自 Bangumi、bangumi-data、番組維基（bgm.wiki）与 yuc.wiki，感谢各社区的维护者。': [
    '資料來自 Bangumi、bangumi-data、番組維基（bgm.wiki）與 yuc.wiki，感謝各社群的維護者。',
    'データは Bangumi・bangumi-data・番組維基(bgm.wiki)・yuc.wiki より。各コミュニティに感謝します。',
    'Data from Bangumi, bangumi-data, bgm.wiki and yuc.wiki — thanks to their maintainers.',
  ],
  '基于 MIT 许可证开源': ['基於 MIT 授權條款開源', 'MITライセンスで公開', 'Open source under MIT'],
  '已选择 {n} 部': ['已選擇 {n} 部', '選択済み {n} 作品', '{n} marked'],
  加载更多: ['載入更多', 'さらに読み込む', 'Load more'],
  '无法连接房间，请检查网络连接后重试': ['無法連線至房間，請檢查網路連線後重試', 'ルームに接続できません。ネットワークを確認して再試行してください', 'Unable to reach the room. Check your connection and try again.'],
  '授权信息已失效，请重新登录': ['授權資訊已失效，請重新登入', '認可情報の期限が切れました。再ログインしてください', 'Authorization expired. Sign in again.'],
  话数: ['話數', '話数', 'Episode'],
  用户名为个人主页链接的末段: ['使用者名稱為個人主頁連結的末段', 'プロフィール URL の末尾がユーザー名です', 'The username is the last part of the profile URL'],
  '{a}～{b}': ['{a}～{b}', '{a}〜{b}', '{a} – {b}'],
  时刻: ['時刻', '時刻', 'Time'],
  片名: ['片名', 'タイトル', 'Title'],
  // ── 合并时补入:同步、备份、提示、统计、讨论会与房间 ──
  '暂无可导出的放送。日历仅包含在看和想看番剧的后续更新。': ['暫無可匯出的放送。行事曆僅包含在看和想看番劇的後續更新。', '書き出せる放送がありません。カレンダーに入るのは「見ている」「見たい」作品の今後の放送のみです。', 'Nothing to export yet. The calendar only includes future episodes of shows you watch or wish to watch.'],
  '网络连接失败': ['網路連線失敗', 'ネットワークに接続できません', 'network error'],
  'Bangumi 的章节列表只有 {n} 话': ['Bangumi 的章節列表只有 {n} 話', 'Bangumi の話数一覧には{n}話しかありません', 'Bangumi lists only {n} episodes'],
  '无法连接 Bangumi': ['無法連接 Bangumi', 'Bangumi に接続できません', 'Cannot reach Bangumi'],
  '浏览器存储空间不足，无法切换账号。请清理浏览器存储空间后重试。': ['瀏覽器儲存空間不足，無法切換帳號。請清理瀏覽器儲存空間後重試。', 'ブラウザの保存容量が不足しているため、アカウントを切り替えられません。容量を空けてから再試行してください。', 'Browser storage is full, so the account cannot be switched. Free up storage and retry.'],
  '已上传 {n} 条更改': ['已上傳 {n} 筆變更', '{n}件を反映', 'Uploaded {n} changes'],
  '{n} 条更改待上传': ['{n} 筆變更待上傳', '{n}件が未反映', '{n} changes waiting to upload'],
  '《{name}》上传失败：{e}': ['《{name}》上傳失敗：{e}', '「{name}」を反映できません：{e}', 'Could not upload “{name}”: {e}'],
  '另有 {n} 条更改上传失败': ['另有 {n} 筆變更上傳失敗', 'ほかに{n}件を反映できません', '{n} more changes failed to upload'],
  '每种收藏状态最多同步 4000 部，其余未同步': ['每種收藏狀態最多同步 4000 部，其餘未同步', '収蔵状態ごとに最大4000作品まで同期します。残りは同期されていません', 'Up to 4000 shows per status are synced; the rest are not'],
  '{n} 分': ['{n} 分', '{n}点', '{n}/10'],
  '未评分': ['未評分', '未評価', 'No rating'],
  '（空）': ['（空）', '（空）', '(empty)'],
  '未收藏': ['未收藏', '未登録', 'Not collected'],
  '标签': ['標籤', 'タグ', 'tags'],
  '吐槽': ['吐槽', 'コメント', 'comment'],
  '标签不超过 {n} 个': ['標籤不超過 {n} 個', 'タグは{n}個まで', '{n} tags at most'],
  '暂无可讨论的番剧': ['暫無可討論的番劇', '話し合う作品がまだありません', 'No shows to discuss yet'],
  '载入中…': ['載入中…', '読み込み中…', 'Loading…'],
  '创建房间过于频繁，请稍后重试': ['建立房間過於頻繁，請稍後重試', 'ルームの作成回数が多すぎます。しばらくしてから再試行してください', 'Too many rooms created. Try again later.'],
  '无法关闭房间，请检查网络连接后重试': ['無法關閉房間，請檢查網路連線後重試', 'ルームを閉じられません。ネットワークを確認して再試行してください', 'Unable to close the room. Check your connection and try again.'],
  '距下一部开播 {n} 天': ['距下一部開播 {n} 天', '次の放送開始まで {n} 日', '{n} days to the next premiere'],
  '{d} 先行放出': ['{d} 先行放出', '{d} 先行配信', 'early release {d}'],
  '无法加载简介': ['無法載入簡介', 'あらすじを読み込めません', 'Unable to load the synopsis'],
  '连接已断开，正在重新连接…': ['連線已中斷，正在重新連線…', '接続が切れました。再接続しています…', 'Disconnected. Reconnecting…'],
  '部分操作尚未送达，正在重试…': ['部分操作尚未送達，正在重試…', '一部の操作を送信できていません。再試行しています…', 'Some changes not sent yet. Retrying…'],
  '创建房间后，参与者可通过链接投票，我的选择对房间内所有人可见': ['建立房間後，參與者可透過連結投票，我的選擇對房間內所有人可見', 'ルームを作ると参加者がリンクから投票できます。自分の選択はルーム内の全員に表示されます', 'Participants vote through a link. Your choices are visible to everyone in the room.'],
  '无法加载好友的收藏：{names}': ['無法載入好友的收藏：{names}', 'フレンドの収蔵を読み込めません:{names}', 'Unable to load collections of: {names}'],
  '房间开启期间，我的选择对房间内所有人可见。“想看”将同步至 Bangumi 收藏。好友数据每日更新。': ['房間開啟期間，我的選擇對房間內所有人可見。「想看」將同步至 Bangumi 收藏。好友資料每日更新。', 'ルームを開いている間、自分の選択はルーム内の全員に表示されます。「見たい」は Bangumi の収蔵に同期されます。フレンドのデータは毎日更新されます。', 'While the room is open, your choices are visible to everyone in it. “Wish” syncs to your Bangumi collection. Friends’ data updates daily.'],
  '此昵称已在其他设备上使用，请重新进入房间': ['此暱稱已在其他裝置上使用，請重新進入房間', 'このニックネームは別の端末で使われています。もう一度入室してください', 'This nickname is in use on another device. Join again.'],
  '昵称“{nick}”已被使用，请更换昵称': ['暱稱「{nick}」已被使用，請更換暱稱', '「{nick}」は使用中です。別のニックネームを入力してください', '“{nick}” is taken. Choose another nickname.'],
  '未连接': ['未連線', '未接続', 'Disconnected'],
  '昵称“{nick}”已被使用。如果是你之前在此房间使用的昵称，可以继续使用；否则请更换昵称。': ['暱稱「{nick}」已被使用。如果是你之前在此房間使用的暱稱，可以繼續使用；否則請更換暱稱。', '「{nick}」は使用されています。以前このルームで自分が使っていた場合は引き続き使えます。それ以外は別のニックネームを入力してください。', '“{nick}” is taken. If you used it in this room before, you can keep using it; otherwise choose another nickname.'],
  '继续使用此昵称': ['繼續使用此暱稱', 'このニックネームを使う', 'Keep this nickname'],
  '投票尚未送达，正在重试…': ['投票尚未送達，正在重試…', '投票を送信できていません。再試行しています…', 'Vote not sent yet. Retrying…'],
  '其余 {n} 部': ['其餘 {n} 部', 'ほか{n}作品', '{n} more'],
  '备份属于账号 @{a}，当前登录的账号是 @{b}。请先退出登录，再导入。': ['備份屬於帳號 @{a}，目前登入的帳號是 @{b}。請先登出，再匯入。', 'このバックアップは @{a} のものですが、@{b} でログイン中です。ログアウトしてから読み込んでください。', 'This backup belongs to @{a}, but you are signed in as @{b}. Sign out, then import.'],
  '浏览器存储空间不足': ['瀏覽器儲存空間不足', 'ブラウザの保存容量が不足しています', 'Browser storage is full'],
  '账号': ['帳號', 'アカウント', 'Account'],
  '《{name}》的{field}不一致：': ['《{name}》的{field}不一致：', '「{name}」の{field}が一致しません：', '“{name}”: {field} differs:'],
  '保留本机：{v}': ['保留本機：{v}', 'この端末を残す：{v}', 'Keep this device: {v}'],
  '保留 Bangumi：{v}': ['保留 Bangumi：{v}', 'Bangumi を残す：{v}', 'Keep Bangumi: {v}'],
  '显示': ['顯示', '表示', 'Display'],
  '用户名': ['使用者名稱', 'ユーザー名', 'Username'],
  '数据': ['資料', 'データ', 'Data'],
  '导入追番数据？本机现有的追番记录和设置将被覆盖。导入后与 Bangumi 收藏逐项比较，保留较新的一方。备份中包含 {n} 部番剧的追番状态。': ['匯入追番資料？本機現有的追番記錄和設定將被覆蓋。匯入後與 Bangumi 收藏逐項比較，保留較新的一方。備份中包含 {n} 部番劇的追番狀態。', '視聴データを読み込みますか？この端末の記録と設定は上書きされます。読み込み後は Bangumi の収蔵と項目ごとに比較し、新しい方を残します。バックアップには{n}作品の状態が含まれます。', 'Import tracking data? Records and settings on this device will be overwritten, then compared item by item with your Bangumi collection, keeping the newer one. The backup holds status for {n} shows.'],
  '已看 {n} 话': ['已看 {n} 話', '{n}話視聴', '{n} watched'],
  '已播出 {n} 话': ['已播出 {n} 話', '{n}話放送済み', '{n} aired'],
  '已看': ['已看', '視聴済み', 'Watched'],
  '将第 {a}～{b} 话标为已看': ['將第 {a}～{b} 話標為已看', '第{a}～{b}話を視聴済みにする', 'Mark episodes {a}–{b} as watched'],
  '补齐': ['補齊', '追いつく', 'Catch up'],
  '从开播到看完，按收藏更新时间估算': ['從開播到看完，按收藏更新時間估算', '放送開始から視聴完了まで（収蔵の更新日時からの推定）', 'From premiere to finish, estimated from collection update times'],
  '{n} 部番剧的信息无法加载，以下结果不包含这些番剧': ['{n} 部番劇的資訊無法載入，以下結果不包含這些番劇', '{n}作品の情報を読み込めないため、以下の結果には含まれません', 'Could not load {n} shows; they are not included below'],
  '对方收藏较多，每种状态只统计最近 1000 部': ['對方收藏較多，每種狀態只統計最近 1000 部', '相手の収蔵が多いため、状態ごとに直近1000作品のみ集計しています', 'Large collection: only the latest 1000 per status are counted'],
  '当前仅统计本机的追番记录。登录 Bangumi 后可统计全部收藏。': ['目前僅統計本機的追番記錄。登入 Bangumi 後可統計全部收藏。', '現在はこの端末の記録のみを集計しています。Bangumi にログインすると全収蔵を集計できます。', 'Only records on this device are counted. Sign in to Bangumi to include your whole collection.'],
  '每种收藏状态最多统计 4000 部，其余未计入统计': ['每種收藏狀態最多統計 4000 部，其餘未計入統計', '収蔵状態ごとに最大4000作品まで集計します。残りは含まれません', 'Up to 4000 shows per status are counted; the rest are excluded'],
  '镜像站点不支持时间线': ['鏡像站點不支援時間軸', 'ミラーサイトではタイムラインを利用できません', 'The timeline is not available on the mirror site'],
  '无法加载时间线，请稍后重试': ['無法載入時間軸，請稍後重試', 'タイムラインを読み込めません。しばらくしてから再試行してください', 'Could not load the timeline. Try again later.'],
  '选择日期': ['選擇日期', '日付を選択', 'Choose a date'],
  '放送时间未知': ['放送時間未知', '放送時間不明', 'Air time unknown'],
  // ── 讨论会三栏版 ──
  '{n} 人参与': ['{n} 人參與', '{n} 人参加', '{n} people'],
  '“想看”将同步至 Bangumi 收藏，其余仅保存在本机。': ['「想看」將同步至 Bangumi 收藏，其餘僅儲存在本機。', '「見たい」は Bangumi の収蔵に同期され、それ以外はこの端末にのみ保存されます。', '“Plan” syncs to your Bangumi collection; the rest stays on this device.'],
  '对房间内所有人可见。“想看”将同步至 Bangumi 收藏。': ['對房間內所有人可見。「想看」將同步至 Bangumi 收藏。', 'ルーム内の全員に表示されます。「見たい」は Bangumi の収蔵に同期されます。', 'Visible to everyone in the room. “Plan” syncs to your Bangumi collection.'],
  '主持人正在讨论第 {i} 部': ['主持人正在討論第 {i} 部', '司会は {i} 作品目を紹介中', 'The host is on show {i}'],
  '全部番剧': ['全部番劇', '全作品', 'All shows'],
  '返回当前': ['返回目前', '現在の作品へ', 'Current show'],
  '前往': ['前往', '移動', 'Go'],
  '关闭房间？关闭后参与者无法继续投票，投票结果保留在本机。': ['關閉房間？關閉後參與者無法繼續投票，投票結果保留在本機。', 'ルームを閉じますか？参加者は投票できなくなります。投票結果はこの端末に残ります。', 'Close the room? Participants can no longer vote. Results stay on this device.'],
  '已投票 {a} 部，未投票 {b} 部': ['已投票 {a} 部，未投票 {b} 部', '投票済み {a}、未投票 {b}', '{a} voted, {b} left'],
  '我的投票': ['我的投票', '自分の投票', 'My votes'],
  '当前房间': ['目前房間', '現在のルーム', 'Current room'],
  '选择场次': ['選擇場次', '回を選択', 'Choose a session'],
  '想看人数': ['想看人數', '見たい人数', 'Wishes'],
  '首播日期': ['首播日期', '放送日', 'Premiere'],
  '未投票': ['未投票', '未投票', 'Not voted'],
  '未选择': ['未選擇', '未選択', 'Not chosen'],
  '离线': ['離線', 'オフライン', 'Offline'],
  '投票': ['投票', '投票', 'Votes'],
  '邀请': ['邀請', '招待', 'Invite'],
  '邀请参与者': ['邀請參與者', '参加者を招待', 'Invite participants'],
  '已进入 {n} 人': ['已進入 {n} 人', '{n} 人が入室', '{n} joined'],
  '开始讨论': ['開始討論', '話し合いを始める', 'Start'],
  '番剧': ['番劇', '作品', 'Show'],
  '令牌仅保存在本机浏览器中，不会写入备份文件。登录后，追番状态和进度与 Bangumi 收藏双向同步；两边不一致时逐项比较，保留较新的内容，无法判断时由你选择。在本站取消追番不会删除 Bangumi 收藏。Bangumi 中标为“搁置”的番剧不会显示在“我的课表”中。': ['權杖僅儲存在本機瀏覽器中，不會寫入備份檔案。登入後，追番狀態和進度與 Bangumi 收藏雙向同步；兩邊不一致時逐項比較，保留較新的內容，無法判斷時由你選擇。在本站取消追番不會刪除 Bangumi 收藏。Bangumi 中標為「擱置」的番劇不會顯示在「我的課表」中。', 'トークンはこのブラウザにのみ保存され、バックアップには含まれません。ログイン後、視聴状態と進捗は Bangumi の収蔵と双方向に同期します。食い違いは項目ごとに比較して新しい方を残し、判断できない場合は選択を求めます。このサイトで追跡をやめても Bangumi の収蔵は削除されません。Bangumi で「保留」の作品は「マイ時間割」に表示されません。', 'The token is stored only in this browser and is not included in backups. After signing in, status and progress sync both ways with your Bangumi collection. Differences are compared field by field and the newer value wins; if that cannot be told, you choose. Removing a show here does not delete it from Bangumi. Shows marked on hold on Bangumi do not appear in My timetable.'],
  标签至少需要两个字: ['標籤至少需要兩個字', 'タグは 2 文字以上にしてください', 'Tags need at least two characters'],
  'Bangumi 未接受此更改': ['Bangumi 未接受此變更', 'Bangumi はこの変更を受け付けませんでした', 'Bangumi did not accept this change'],
  详细信息: ['詳細資訊', '詳細', 'Details'],
  // ── 课表上方的提示 ──
  '浏览器存储空间不足，最近的改动未保存': ['瀏覽器儲存空間不足，最近的變更未儲存', 'ブラウザの保存容量が不足し、直近の変更は未保存です', 'Browser storage is full. Recent changes were not saved.'],
  '{n} 条更改未上传，{m} 项记录需要选择': ['{n} 筆變更未上傳，{m} 項記錄需要選擇', '未反映の変更 {n} 件、選択が必要な記録 {m} 件', 'Not uploaded: {n}. To resolve: {m}.'],
  '{n} 条更改未上传': ['{n} 筆變更未上傳', '{n} 件の変更が未反映です', 'Changes not uploaded: {n}'],
  '{n} 项记录需要选择': ['{n} 項記錄需要選擇', '{n} 件の記録は選択が必要です', 'Records to resolve: {n}'],
  查看: ['查看', '確認', 'View'],
  '放送校正数据未加载，部分时间可能不准确': ['放送校正資料未載入，部分時間可能不準確', '放送補正データが未読み込みのため、時刻が不正確な場合があります', 'Schedule fixes not loaded. Some times may be wrong.'],
  重新加载: ['重新載入', '再読み込み', 'Reload'],
  '{n} 部番剧因筛选条件未显示': ['{n} 部番劇因篩選條件未顯示', '{n} 作品が絞り込みで非表示です', 'Shows hidden by filters: {n}'],
  全部保留本机: ['全部保留本機', 'すべてこの端末の内容を使う', 'Keep all from this device'],
  '全部保留 Bangumi': ['全部保留 Bangumi', 'すべて Bangumi の内容を使う', 'Keep all from Bangumi'],
  '全部保留本机？{n} 项记录将以本机内容覆盖 Bangumi，无法撤销。': ['全部保留本機？{n} 項記錄將以本機內容覆蓋 Bangumi，無法復原。', 'すべてこの端末の内容を使いますか？{n} 件の記録で Bangumi を上書きします。元に戻せません。', 'Keep all from this device? {n} records will overwrite Bangumi. This cannot be undone.'],
  '全部保留 Bangumi？{n} 项记录将以 Bangumi 内容覆盖本机，无法撤销。': ['全部保留 Bangumi？{n} 項記錄將以 Bangumi 內容覆蓋本機，無法復原。', 'すべて Bangumi の内容を使いますか？{n} 件の記録でこの端末を上書きします。元に戻せません。', 'Keep all from Bangumi? {n} records will overwrite this device. This cannot be undone.'],
  '。yuc.wiki 的季度新番表经 AI 和人工复核后导入。': ['。yuc.wiki 的季度新番表經 AI 和人工複核後匯入。', '。yuc.wiki のシーズン新作表は、AI と人の確認を経て取り込んでいます。', '. The yuc.wiki season list is imported after review by AI and a person.'],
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
  return `${mo}月${d}日（${wdFull(wd)}）`
}

/** 人数:1800、1.2 万 / 1.8k */
export const fmtCount = (n: number): string => {
  if (cur === 'en') return n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n)
  return n >= 10000 ? `${(n / 10000).toFixed(1).replace(/\.0$/, '')} ${cur === 'zh-Hant' ? '萬' : '万'}` : String(n)
}

/** 括注:中文用全角括号 */
export const paren = (s: string) => (cur === 'zh-Hans' || cur === 'zh-Hant' ? `（${s}）` : ` (${s})`)

/** 2026年7月 / 2026年7月 / July 2026 */
export function monthTitle(y: number, mo: number): string {
  if (cur === 'ja') return `${y}年${mo}月`
  if (cur === 'en') return `${MONTH_EN_FULL[mo]} ${y}`
  return `${y}年${mo}月`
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
