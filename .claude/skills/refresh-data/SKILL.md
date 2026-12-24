---
name: refresh-data
description: AI 辅助刷新番组课表的 yuc.wiki 增强数据(标签/PV/改编来源)。当用户说"刷新数据"、"更新增强数据"、"导入 yuc"、"换季了"时使用。也用于查看每日核对的结果。
---

# 刷新增强数据(yuc.wiki)

> 每集精确时刻由 `.github/workflows/refresh-data.yml` 每天从 bgm.wiki 同步,首屏数据包由 `scripts/build_live.py` 每天生成。
> 换季导入和每日核对由 `scripts/watch.py` 完成。本文写怎么运行它,以及它做不了、仍要人判读的部分。

## 对来源网站的约束(用户 2026-12-24 同意自动获取,条件是有 AI 监督)

- yuc.wiki 只取季度页一张网页,不取图片。只在开播前 45 天到开播后 21 天之间,每天至多一次,页面没更新就不下载。这些写在 `watch.py` 里,不要放宽。
- bgm 只用官方接口,不抓 bgm.tv 网页。
- AI 走本机 `pi` 的 casa,数据会完全分享给对方:只发番剧标题、日期这类公开信息,不发账号、追番记录和个人规则。

## 流程

1. 准备数据集:`python3 -c "import sys; sys.path.insert(0,'scripts'); from bgm_dataset import fetch_dataset; fetch_dataset()"`。解析网页需要 `pip install beautifulsoup4`。
2. 出报告,不改数据:`python3 scripts/watch.py`。报告同时存在 `scripts/cache/watch/`。
3. 看报告里“需要人工确认”的条目,把结论写进 `data/confirmed.json`。人的结论优先于 AI。
4. 写入:`python3 scripts/watch.py --apply`,再运行 `python3 scripts/build_live.py` 让日期纠正进入数据包。

5. **判读放送校正(air 字段)——这一步是 AI 的核心价值**:
   enhance.json 每个条目带有 `yuc` 原始信息(start_date/time/broadcast_text/notes)。
   通读一遍,把其中的**不规则放送**翻译成结构化的 `air` 字段(AirFix,定义见
   `src/types.ts`),典型两类:

   - "先行放送6集" / "1~6话先行配信"(整批提前,之后周更回归):
     ```json
     "air": { "advanceEps": 6, "advanceAt": "2026-07-04T15:00:00.000Z",
              "anchorEp": 7, "anchorAt": "2026-08-15T15:00:00.000Z",
              "note": "1~6 集 7/4 全网先行,第 7 集起 8/15 每周六更新",
              "source": "https://yuc.wiki/202607" }
     ```
   - "1~3话先行" 后从第 4 集正常周更:
     ```json
     "air": { "advanceEps": 3, "advanceAt": "<先行时刻ISO>",
              "anchorEp": 4, "anchorAt": "<第4集时刻ISO>", "note": "1~3 先行" }
     ```
   规则语义:已播集数 = max(线性推导, 先行批, 锚点推导);anchorEp/anchorAt 定义
   "从第 N 集起,以该时刻为锚每周期一集"。时刻一律 ISO UTC(JST 时间减 9 小时)。

   **查证方法(按可信度排序)**:官网 ON AIR 页 > 官方 X/推特公告 > yuc 备注 >
   bgm.tv 讨论区。把依据 URL 写进 `source`,把人话结论写进 `note`。
   拿不准就不写 air —— 宁缺勿错,错误的校正比没有校正更糟。
6. **合并用户的本机校正**:用户可在应用详情页"校正放送信息"里自行修正,
   界面会给出一段 `{ "<id>": { "air": {...} } }` JSON。收到这样的 JSON 时,
   把它合并进 enhance.json 对应条目(人工复核 note/source 是否齐全)。
7. **验证**:`npm run dev` 打开页面,点一部有校正的番,确认详情页出现 📌 备注、
   "已播出 N 集"符合实际、周/日/月视图位置正确。

## 换季检查清单

- [ ] `watch.py` 报告里“需要人工确认”已清空
- [ ] “首播日期比对”里已纠正的条目看过一遍
- [ ] yuc notes/broadcast_text 已通读,先行放送等特例已写成 air 校正(带 note + source)
- [ ] enhance.json 的 season 字段是新季度
- [ ] 若部署了网站,重新构建发布
