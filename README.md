# 番组课表 · Bangumi ClassTimetable

**像课表一样追番。** bangumi.tv 当季新番的日 / 周 / 月三视图课表,带追番进度与
bgm 账号双向同步。

**👉 正式站点:[bgmtimetable.com](https://bgmtimetable.com/)**
(可安装为 PWA;GitHub Pages [镜像](https://miint-sunny.github.io/Bangumi_ClassTimeTable/) 同步更新)

## 功能

### 三个视图

- **周视图**:真·课表。18 点以后一小时一行,卡片自己标时刻;白天档和时刻未定的
  收成封面墙,在追的始终是大卡片;打开停在"现在"。停更和已完结的收在表下
- **日视图**:单日时间轴,标出当前时刻,卡片显示距播出的时间,可前后翻天;右侧追番速览在面板够宽时排成两列
- **月视图**:封面月历,在追的写出集数和片名,已播自动变灰;下季也能用它看开播日
- 首播 / 最终话在封面上有角标;手机上七天课表一屏放下
- 时区一键切换(日本 ⇄ 本地,跨日自动落对格子);深夜表记边界可自定义
  (默认凌晨 2:00 前归前日,表记 24+ 小时制),"今天"的归属跟随深夜日界
- 翻页/切视图用 View Transitions 交叉淡化,视图区与侧栏独立快照,不闪不残影

### 追番与同步

- **Bangumi 账号双向同步**:OAuth 一键登录(或粘贴[个人令牌](https://next.bgm.tv/demo/access-token))
  ——应用内改状态/进度/评分/标签即时写回 bgm 收藏,bgm 侧改动定期拉取合并;
  首次连接双向合并(状态本机优先、进度取较大值),离线改动进队列断网不丢
- **bgm 式收藏面板**:十星评分(官方文案:不忍直视 ~ 超神作)、标签
  (常用/我的标签一键选)、吐槽、仅自己可见
- **进度即作业**:在看的番在格子上显示「看到/已播」集数,落后标红,详情页另显示全部集数;
  顶栏汇总"欠了 N 集没看";补番清单一键 +1 / 补齐
- **好友进度**:填 bgm 用户名看好友(公开收藏)的进度;共同在追、好友动态
- 撞档提醒(⚡ 同时段两部在追)、个性化 ICS 日历导出、我的课表过滤、
  数据备份导入导出
- **跨季自动分级**:上季续播(半年番下半,金色垫底 + 续)与长期放送
  (年番/柯南们,季初已播 >20 集,冷色垫底 + 长期)自动区分
- **筛选面板**:范围(新番/续播/长期多选)· 产地(日本/中国/其他地区/未知,
  拿不准的诚实标未知、每日复查)· 口碑(按评分人数加权的分数下限)·
  改编来源 · 题材标签(均带当季数量),详情页点标签直接落入筛选;选择跨会话记住

### 数据可信

- **评分按人数加权**(IMDb 式贝叶斯收缩):三五个人打的 10.0 不再霸榜,
  小众好番也不被误伤;评分人数直接展示,不足 10 人的分数降调标注
- **放送校正(AirFix)**:先行整批放出、1~3 先行后周更等不规则放送精确建模,
  集数进度、三视图、ICS 全部感知;详情页内置校正编辑器,自己查证即改即生效,
  生成的 JSON 可整段选中复制,贡献回站点
- **每集精确时刻**:经 [番組維基 bgm.wiki](https://bgm.wiki) 开发者 API 每日
  CI 同步(自动清洗海外延迟档、校验通过直接上线),年番休播漂移、一举多话、
  先行世界首映都对得上;课表格位按近五周实播定位,不被季初首映带偏

### 其他

- 季度归档:顶栏切到任意历史季度(静态数据包,零 API 请求),2014 年起
- 下季前瞻:bangumi-data 收录够 8 部下季番后自动出现,讨论会用的也是这份名单
- 四主题(Bangumi 深色 / 深色 / 高对比深色 / 白色),首访跟随系统偏好
- 界面四语言(简中 / 繁中 / 日本語 / EN),首访跟随浏览器语言;
  站内「关于」窗口含版本信息与更新历史
- 键盘快捷键:`←/→` 翻页,`Home` 回今天,`D/W/M` 切视图
- 右侧常驻面板:详情就地展开、可拖宽、拖到最窄收起;迷你月历点日期跳日视图
- 全站动效只动 transform/opacity(不卡顿),尊重"减弱动态效果";
  弹窗轻磨砂(Liquid Glass 式)

## 反馈

用得不顺、数据不对、想要新功能 →
[**提一个 Issue**](https://github.com/Miint-Sunny/Bangumi_ClassTimeTable/issues/new)。
站内「关于」窗口的「反馈问题」也能直达。放送时间错误可先用详情页的校正编辑器自查自纠,
把生成的 JSON 贴进 Issue 就是一份完整的修正报告。

## 数据来源与流量原则

| 来源 | 用途 | 方式 |
| --- | --- | --- |
| 每日数据包 `public/data/live.json` | 首屏:下面三项的裁剪与快照 | 每日 CI 跑 `scripts/build_live.py` 生成,随站点发布 |
| Bangumi 官方 API `/calendar` | 每周放送骨架、评分、封面 | 先用数据包里的快照出图,再由前端直连更新,缓存 6h |
| bangumi-data 数据集 | 精确放送时刻、周期、播放平台 | CI 每日从 jsDelivr 拉取裁剪;数据包停更 5 天以上才由前端自己下载 |
| Bangumi API `/v0/subjects` | 封面、集数、题材;简介、热门标签 | 前几项 CI 增量拉取(一周一更);其余打开详情时懒加载,缓存 7 天 |
| Bangumi API `/v0/users/*/collections` | 好友公开进度 | 缓存 1h |
| Bangumi API 收藏读写(仅登录后) | 自己的追番双向同步 | Bearer 认证;写回逐条慢速,拉取缓存 1h |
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
npm test        # 排期引擎与换季逻辑
python3 scripts/test_data_scripts.py   # 数据脚本出错时不覆盖已有数据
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
