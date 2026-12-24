# 番组课表 · Bangumi ClassTimetable

**像课表一样追番。** Bangumi(bgm.tv)当季番剧的日、周、月课表,记录追番进度,
并与 Bangumi 收藏双向同步。

**👉 正式站点:[bgmtimetable.com](https://bgmtimetable.com/)**
(可安装为 PWA;GitHub Pages [镜像](https://miint-sunny.github.io/Bangumi_ClassTimeTable/) 同步更新)

## 功能

### 课表

- **周课表**:一张表,左侧是时刻列,一个放送时刻一行,粉线标出当前时间,打开时定位到
  当前时间。每部番剧显示封面、片名和一行信息;首播和最终话在封面上有角标。本周无更新、
  本季已完结和放送时间未知的番剧列在表下。可以前后翻周,或点日期范围从月历中选择
- **日课表**:上方按星期切换,下方按时刻列出片名、话数、评分和观看进度。手机打开时默认显示日课表
- **月课表**:月历。桌面每部番剧一行片名,手机显示封面;点日期进入当天的日课表
- 归档季和下季前瞻只有周课表和月课表
- **颜色表示追番状态**:粉色在看,橙色想看,灰色看过,抛弃的封面变为黑白;
  深粉表示已播出、未观看
- 时区可切换本地时间和日本时间;凌晨时段默认把 2:00 之前的放送计入前一天,时间可在设置中调整
- 手机上周课表七天一屏,只显示封面
- 详情和更新日程在右侧栏中,课表让出位置;侧栏可以拖宽或收起。窄屏下详情以弹窗显示

### 追番与同步

- **Bangumi 账号同步**:一键登录(OAuth)或使用[访问令牌](https://next.bgm.tv/demo/access-token)。
  状态、进度、评分、标签、吐槽、私密六项分别比较,保留较新的内容;无法判断时进度取较大值、
  标签合并、私密取“私密”,状态、评分、吐槽在设置中选择,超过 3 项可以一次处理
- 断网时的修改保存在本机,恢复后上传;上传失败会在课表上方提示,原因见设置
- 在本站取消追番不会删除 Bangumi 收藏,之后的同步也不会恢复它;在 Bangumi 上重新标记后恢复显示。
  Bangumi 中标为“搁置”的番剧不计入“我的课表”
- 收藏面板:十星评分、标签、吐槽、仅自己可见
- 侧栏列出未观看的话数(可逐话标记或一次补齐)、更新日程、时间冲突、共同追番和好友动态
- 好友进度来自对方公开的“在看”收藏
- 导出追番日历(.ics);导出和导入追番数据备份

### 筛选和其他页面

- 筛选:范围(本季新番、上季续播、长期放送)、产地、评分(按评分人数加权)、来源、题材;
  另可按“我的课表”“在看”“想看”查看,按标题或标签搜索
- 季度归档:2014 年起的历史季度,使用随站点发布的静态数据
- 下季前瞻:下季作品收录达到 8 部后自动出现,显示放送时间、封面和想看人数
- **讨论会**:逐部讨论新番。主持人可以开房间,参与者用手机扫码或打开链接投票
  (想看、观望、跳过),不需要账号;投票结果可以复制或导出图片
- **统计**:收藏概况、时间胶囊、观看习惯、题材和评分分析、制作与声优排行、好友对比

### 数据

- 放送时间以 bangumi-data 为基础,用 [番組維基 bgm.wiki](https://bgm.wiki) 的每话时刻校正;
  周、日、月课表、详情和日历导出使用同一套时间
- 详情页有放送校正编辑器,用于修正先行放送、延期等情况;修改保存在本机,生成的 JSON 可以复制提交
- 少于 10 人评分的分数会标注“仅供参考”

### 界面

- 四个主题:Bangumi 深色、深色、高对比度、浅色;首次访问跟随系统
- 四种语言:简中、繁中、日本語、EN;首次访问跟随浏览器
- 键盘:`←/→` 翻页,`Home` 回到今天,`D/W/M` 切换日、周、月
- 可安装为 PWA,断网时打开上次的课表

## 反馈

使用问题、数据错误和功能建议请
[**提交 Issue**](https://github.com/Miint-Sunny/Bangumi_ClassTimeTable/issues/new)。
站内“关于”窗口的“反馈问题”可以直接打开。放送时间错误可以先用详情页的校正编辑器修正,
再把生成的 JSON 附在 Issue 中。

## 数据来源与流量原则

| 来源 | 用途 | 方式 |
| --- | --- | --- |
| 每日数据包 `public/data/live.json` | 首屏:下面三项的裁剪与快照 | 每日 CI 跑 `scripts/build_live.py` 生成,随站点发布 |
| Bangumi 官方 API `/calendar` | 每周放送骨架、评分、封面 | 先用数据包里的快照出图,再由前端直连更新,缓存 6h |
| bangumi-data 数据集 | 精确放送时刻、周期、播放平台 | CI 每日从 jsDelivr 拉取裁剪;数据包停更 5 天以上才由前端自己下载 |
| Bangumi API `/v0/subjects` | 封面、集数、题材;简介、热门标签 | 前几项 CI 增量拉取(一周一更);其余打开详情时懒加载,缓存 7 天 |
| Bangumi API `/v0/users/*/collections` | 好友公开进度 | 缓存 1h |
| Bangumi API 收藏读写(仅登录后) | 自己的追番双向同步 | Bearer 认证;打开页面时和之后每半小时比较一次,拉取结果缓存 1h;写回逐条进行 |
| [番組維基 bgm.wiki](https://bgm.wiki)(每集精确时刻) | `enhance.json` 的 `air.epDates` | 经其**开发者 API**(token 认证)每日 CI 同步,数据由其编辑者社区维护,特此致谢 |
| yuc.wiki(可选增强:标签/PV/改编来源) | `public/data/enhance.json` | 允许自动读取,须有 AI 复核:只取季度页一张网页,不取图片;只在开播前 45 天到开播后 21 天之间,每天至多一次,页面未更新不下载 |

所有远端响应均本地缓存,正常使用一天只产生个位数 API 请求。
**yuc.wiki 只按上表的范围读取,不放宽;bgm 数据只走官方接口,不抓取 bgm.tv 网页。**

## 自部署

**Cloudflare Workers(推荐,含 OAuth 一键登录)**:静态站点与 OAuth 令牌代理
同域名,`npm run deploy` 一条命令发布 + 自动绑定域名(www 自动 301 回裸域),
发布前会跑测试,并在本地落后远端 `main` 时停止;日常发版以推送 `main` 为准。
设好 `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` 两个 secret 后,
推 main 与每日数据更新都会自动部署。完整步骤和发版出错后的退回方法见 [worker/README.md](worker/README.md)。

**GitHub Pages(纯静态镜像)**:Settings → Pages 选 "GitHub Actions" 即可,
`deploy.yml` 每次 push main 自动构建发布,每日数据更新也会派发镜像重建,
与主站保持同步。镜像上 OAuth 按钮自动隐藏(回调域名不匹配),
个人令牌登录不受影响;但镜像没有 Worker,bgm 官方接口跨站故障时
(如 2026-09 的 `/v0` 对跨站 Origin 一律 502)只有主站能靠同源转发继续登录与同步。

## 开发

Node 版本以根目录 `.nvmrc` 为准(CI 也读这个文件),安全更新时改这一处即可。

```bash
npm install
npm run dev     # http://localhost:5173
npm test        # 放送时间、同步、讨论会房间、统计和译文
python3 -m unittest discover -s scripts -p 'test_*.py'   # 数据巡检
python3 scripts/test_data_scripts.py   # 数据脚本
npm run build   # 产物在 dist/,纯静态
```

换季:当季与下季前瞻都自动跟随,刚结束的一季由 `season-archive.yml` 归档。
yuc 的 PV 和更细的标签是可选增强,在 Claude Code 里运行 `/refresh-data` 按提示导入。
手动归档(只需 Python 标准库;缺少 bangumi-data 数据集时自动下载到 `scripts/cache/`):

```bash
python3 scripts/bake_season.py 202607   # 可一次传多个 YYYYMM
```

解析另存的 yuc 页面(`scripts/yuc_scrape.py`)另需 Python 依赖,建议安装在虚拟环境中:

```bash
python3 -m venv .venv
.venv/bin/pip install -r scripts/requirements.txt
```

## 路线图

- [x] 换季对比(统计页)
- [ ] 「搁置」状态(目前课表按未追显示)

## 协议

[MIT](LICENSE) · 数据归各来源所有,致谢 Bangumi、bangumi-data、番組維基与
yuc.wiki 的维护者们。
