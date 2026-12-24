"""
数据巡检:取数据 → 程序检查 → AI 复核 → 出报告。在装有 pi 的电脑上每天跑一次。

  python3 scripts/watch.py              # 只出报告,不改数据
  python3 scripts/watch.py --apply      # 把通过核对的结果写进 data/ 和 public/data/enhance.json
  python3 scripts/watch.py --offline    # 只用留底,不联网(AI 除外)

分工:
  程序  取页面、解析、按标题匹配、挑出可疑条目、核对 AI 的回答、写文件
  AI    只回答程序答不了的判断题,从给出的候选里选;编号不在候选里、日期对不上的,一律不采用
  两个型号各判一遍,都有把握而且一致才采用;其余列进报告,等人确认
  材料没变就不再问:存疑的条目每天重问一遍,迟早会碰上一次“有把握”,等于问到它同意为止
  人的结论写在 data/confirmed.json,优先于 AI:{"match": {"202701/猫与龙 第2期": 703539}, "once": {"733809": true}}

对来源网站的约束:
  yuc.wiki  只取季度页一张网页,不取图片;只在开播前 45 天到开播后 21 天之间,每天至多一次,没更新就不下载
  bgm       只用官方接口,只查没对上的,间隔 0.5 秒,结果留底不重复查
发给 AI 的只有番剧标题、日期这类公开信息。
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from align import enrich
from bake_season import UA as PROJECT_UA
from bgm_dataset import DEFAULT_CACHE, bangumi_subject_id, build_title_indexes, filter_by_season, load_dataset, match_show
from make_enhance import _iso_date

ROOT = Path(__file__).resolve().parent.parent
CACHE = Path(__file__).resolve().parent / "cache" / "watch"
ENHANCE = ROOT / "public" / "data" / "enhance.json"
LIVE = ROOT / "public" / "data" / "live.json"
CONFIRMED = ROOT / "data" / "confirmed.json"  # 人工确认过的,进仓库
UA = os.environ.get("WATCH_UA") or PROJECT_UA
JST = timezone(timedelta(hours=9))

BEFORE, AFTER = timedelta(days=45), timedelta(days=21)
MIN_SHOWS = 20  # 季度页解析出的部数少于这个,多半是页面改版了,不能往下走
NEAR = timedelta(days=14)  # AI 选的条目,首播日期最多差这么多

# 型号:档位。两个型号都要有把握而且一致,才采用
MODELS = [m.rsplit(":", 1) for m in (os.environ.get("WATCH_MODELS") or "casa/gpt-6.3-astra:medium,casa/gpt-6.2-sol:medium").split(",")]
AI_TIMEOUT = 180
SYSTEM = "你是动画放送数据的核对员。只根据给出的材料判断,不编造;材料不足就写不确定。只输出要求的 JSON,不要解释,不要代码块。"


# ── 留底 ─────────────────────────────────────────────────────────

def load(name: str, default):
    f = CACHE / name
    return json.loads(f.read_text(encoding="utf-8")) if f.is_file() else default


def save(name: str, value) -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    tmp = CACHE / f".{name}.tmp"
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(CACHE / name)


# ── 季度页 ───────────────────────────────────────────────────────

def season_start(season: str) -> date:
    return date(int(season[:4]), int(season[4:]), 1)


def due_seasons(today: date) -> list[str]:
    """今天该看哪几季:开播前 45 天到开播后 21 天"""
    out = []
    for y in (today.year, today.year + 1):
        for m in (1, 4, 7, 10):
            start = date(y, m, 1)
            if start - BEFORE <= today <= start + AFTER:
                out.append(f"{y}{m:02d}")
    return out


def fetch_page(season: str, today: date, offline: bool) -> tuple[Path | None, str]:
    """季度页 → (本地文件, 说明)。当天取过就不再取;没更新时服务器只回 304,不传内容"""
    f = CACHE / f"yuc-{season}.html"
    state = load("state.json", {})
    seen = state.get(season) or {}
    if offline or seen.get("checked") == today.isoformat():
        return (f if f.is_file() else None), "用留底"
    req = urllib.request.Request(f"https://yuc.wiki/{season}/", headers={"User-Agent": UA})
    if f.is_file() and seen.get("modified"):
        req.add_header("If-Modified-Since", seen["modified"])
    note = "已更新"
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = resp.read()
            CACHE.mkdir(parents=True, exist_ok=True)
            f.write_bytes(body)
            seen["modified"] = resp.headers.get("Last-Modified")
    except urllib.error.HTTPError as e:
        e.close()
        if e.code not in (304, 404):
            raise
        note = "没有更新" if e.code == 304 else "页面还没发布"
    seen["checked"] = today.isoformat()
    state[season] = seen
    save("state.json", state)
    return (f if f.is_file() else None), note


# ── 对应 Bangumi 条目 ────────────────────────────────────────────

SUFFIX = re.compile(r"(第?\s*[0-9一二三四五六七八九十]+期|Part\.?\s*\d+|P\d+|第\d+クール|第\d+季|Season\s*\d+|\d+(?:st|nd|rd|th) Season|[0-9]+)\s*$", re.I)


def keyword(title: str) -> str:
    t = re.sub(r"\s+", " ", title).strip()
    for _ in range(2):
        t = SUFFIX.sub("", t).strip()
    return t or title


def search(kw: str, offline: bool) -> list[dict]:
    kept = load("search.json", {})
    if kw in kept:
        return kept[kw]
    if offline:
        return []
    req = urllib.request.Request(
        "https://api.bgm.tv/v0/search/subjects?limit=8",
        data=json.dumps({"keyword": kw, "filter": {"type": [2]}}).encode(),
        headers={"User-Agent": UA, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read()).get("data") or []
    kept[kw] = [{k: it.get(k) for k in ("id", "name", "name_cn", "date", "eps")} for it in data]
    save("search.json", kept)
    time.sleep(0.5)
    return kept[kw]


def begin_day(item: dict) -> date | None:
    """数据集条目的首播日(日本时间,深夜档归前一天)"""
    try:
        t = datetime.fromisoformat((item.get("begin") or "").replace("Z", "+00:00"))
    except ValueError:
        return None
    return (t.astimezone(JST) - timedelta(hours=5)).date()


def candidates(show: dict, first: date | None, items: list[dict], taken: set[int], offline: bool) -> list[dict]:
    """候选 = 官方搜索 + 数据集里首播只差一两天的;已经对上别的番的不再列"""
    out: dict[int, dict] = {}
    for kw in dict.fromkeys(keyword(t) for t in (show.get("title_jp"), show.get("title")) if t):
        for c in search(kw, offline):
            out.setdefault(int(c["id"]), c)
    for it in items if first else []:
        sid, day = bangumi_subject_id(it), begin_day(it)
        if sid and day and abs(day - first) <= timedelta(days=2):
            cn = (it.get("titleTranslate") or {}).get("zh-Hans") or [None]
            out.setdefault(int(sid), {"id": int(sid), "name": it.get("title"), "name_cn": cn[0], "date": day.isoformat(), "eps": None})
    return [c for i, c in out.items() if i not in taken]


# ── AI 复核 ──────────────────────────────────────────────────────

def ask(model: str, think: str, prompt: str) -> list | None:
    """问一次 pi。只带这段提示词:不带个人规则、工具、技能和会话"""
    cmd = ["pi", "--model", model, "--thinking", think, "--print", "--no-session", "--no-tools", "--no-context-files",
           "--no-skills", "--no-mcp", "--system-prompt", SYSTEM, prompt]
    try:
        # 不关标准输入,pi 会一直等下去
        out = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=AI_TIMEOUT).stdout
        found = re.search(r"\[.*\]", out, re.S)
        ans = json.loads(found.group(0)) if found else None
        return ans if isinstance(ans, list) else None
    except (subprocess.TimeoutExpired, json.JSONDecodeError, FileNotFoundError):
        return None


NO_REPLY = "有型号没有给出可用的回答"


def settle(item: dict, answers: list[dict | None], field: str, check) -> tuple[object, str]:
    """两份回答 → (采用的值, 理由)。不采用时值为 None,理由写明原因"""
    if any(a is None for a in answers):
        return None, NO_REPLY
    values = [a.get(field) for a in answers]
    if len({json.dumps(v) for v in values}) > 1:
        return None, "两个型号结论不同:" + " / ".join(str(v) for v in values)
    if values[0] is None:
        return None, "没有合适的候选:" + str(answers[0].get("reason") or "")
    if not all(a.get("sure") is True for a in answers):
        return None, f"结论是 {values[0]},但没有把握:" + str(answers[0].get("reason") or "")
    wrong = check(item, values[0])
    return (None, wrong) if wrong else (values[0], str(answers[0].get("reason") or ""))


def judge(kind: str, rule: str, items: list[dict], field: str, check, size: int = 10, use_ai: bool = True) -> dict[int, tuple[object, str]]:
    """逐条复核 → {k: (值, 理由)}。材料没变就用上次的结论,不管当时有没有采用;只有没收到回答的才重问。不用 AI 时只给以前问过的"""
    kept = load("judged.json", {})
    key = lambda it: kind + ":" + hashlib.sha256(json.dumps(it, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:16]  # noqa: E731
    out, todo = {}, []
    for it in items:
        old = kept.get(key(it))
        if old:
            out[it["k"]] = (old["value"], old["reason"])
        elif use_ai:
            todo.append(it)
    parts = [todo[i:i + size] for i in range(0, len(todo), size)]
    jobs = [(m, t, p) for m, t in MODELS for p in parts]
    with ThreadPoolExecutor(6) as pool:
        replies = list(pool.map(lambda j: ask(j[0], j[1], rule + json.dumps(j[2], ensure_ascii=False)), jobs))
    by: dict[tuple[str, int], dict] = {}
    for (m, _, part), reply in zip(jobs, replies):
        known = {it["k"] for it in part}
        for a in reply or []:
            if isinstance(a, dict) and a.get("k") in known:
                by[(m, a["k"])] = a
    for it in todo:
        value, reason = settle(it, [by.get((m, it["k"])) for m, _ in MODELS], field, check)
        out[it["k"]] = (value, reason)
        if reason != NO_REPLY:
            kept[key(it)] = {"value": value, "reason": reason, "at": date.today().isoformat()}
    save("judged.json", kept)
    return out


MATCH_RULE = """把新番表里的每一部,对应到 candidates 里的 Bangumi 条目。
规则:
- 必须是同一部作品的同一季、同一部分。只是同系列、前一季、剧场版、原作或衍生短片,都不算,填 null。
- first 是首播日期。候选的 date 和它相差很多时,不要选;候选没有 date 时,凭标题和季数判断。
- program_guess 是程序按标题近似得出的,可能是错的。
- 拿不准时 sure 填 false。
输出 JSON 数组,每部一项:{"k":编号,"id":候选的 id 或 null,"sure":true 或 false,"reason":"不超过 25 字"}
材料:
"""

ONCE_RULE = """下面是本周动画放送表里“时间未定”的条目,只知道是周几,没有具体时刻。判断每一条属于哪一类:
- series:按周连续更新的动画(含短篇动画、国产动画、欧美动画)
- once:只放一次的内容,如特别篇、剧场版、OVA、单支音乐影像、活动记录影像、宣传片
- unsure:材料不足
只看给出的字段。eps 为 null 表示没有填写,不能单独作为依据。不要因为没听说过就判断。
输出 JSON 数组,每条一项:{"k":编号,"kind":"series|once|unsure","sure":true 或 false,"reason":"不超过 20 字"}
材料:
"""


def check_match(item: dict, sid) -> str | None:
    c = next((c for c in item["candidates"] if c["id"] == sid), None)
    if c is None:
        return f"选了候选之外的编号 {sid}"
    try:
        gap = abs(date.fromisoformat(c.get("date") or "") - date.fromisoformat(item["first"] or ""))
    except ValueError:
        return None  # 有一边没有日期,无从核对
    return f"首播日期相差 {gap.days} 天" if gap > NEAR else None


def confirmed(kind: str) -> dict:
    return (json.loads(CONFIRMED.read_text(encoding="utf-8")) if CONFIRMED.is_file() else {}).get(kind) or {}


# ── 换季导入 ─────────────────────────────────────────────────────

def import_season(season: str, page: Path, offline: bool, use_ai: bool) -> dict:
    """季度页 → 对应好 Bangumi 条目的新番表。返回 {data, auto, ai, ask}"""
    from yuc_scrape import scrape  # 只有这里要用 beautifulsoup4

    data = scrape(page.read_text(encoding="utf-8"), season, source_url=f"https://yuc.wiki/{season}")
    shows = data["shows"]
    if len(shows) < MIN_SHOWS:
        raise RuntimeError(f"{season} 只解析出 {len(shows)} 部,页面可能改版了")
    items = filter_by_season(load_dataset(DEFAULT_CACHE), season)
    index = build_title_indexes(items)
    auto, weak, taken = [], [], set()
    for k, s in enumerate(shows):
        item, how = match_show(s, index, season_year=int(season[:4]))
        s["bangumi"] = enrich(item, how) if item else None
        sid = int(s["bangumi"]["id"]) if s["bangumi"] and s["bangumi"].get("id") else None
        # 标题完全相同、也没有和别的番撞上同一条,才直接算数
        if sid and how in ("exact_zh", "exact_ja") and sid not in taken:
            taken.add(sid)
            auto.append(s)
        else:
            weak.append((k, s, sid))
    todo = []
    for k, s, guess in weak:
        first = _iso_date(s.get("start_date"), season)
        cands = candidates(s, date.fromisoformat(first) if first else None, items, taken, offline)
        todo.append({"k": k, "title": s["title"], "title_jp": s.get("title_jp"), "first": first, "broadcast": s.get("broadcast_text"),
                     "source": s.get("source_type"), "official": s.get("official_url"), "program_guess": guess, "candidates": cands})
        s["bangumi"] = None
    said = confirmed("match")
    for it in todo:  # 人确认过的直接用
        if sid := said.get(f"{season}/{it['title']}"):
            taken.add(int(sid))
            shows[it["k"]]["bangumi"] = {"id": str(sid), "url": f"https://bgm.tv/subject/{sid}", "type": "tv", "title_ja": it["title_jp"],
                                         "title_zh_hans": [], "begin": None, "matched_by": "human"}
    todo = [it for it in todo if not shows[it["k"]]["bangumi"]]
    verdict = judge("match", MATCH_RULE, todo, "id", check_match, size=8, use_ai=use_ai)
    ai, human = [], []
    for it in todo:
        sid, reason = verdict.get(it["k"], (None, "没有经过 AI 复核"))
        s = shows[it["k"]]
        if sid is None or sid in taken:
            human.append((s, reason if sid is None else f"条目 {sid} 已对应到另一部"))
            continue
        taken.add(sid)
        c = next(c for c in it["candidates"] if c["id"] == sid)
        s["bangumi"] = {"id": str(sid), "url": f"https://bgm.tv/subject/{sid}", "type": "tv", "title_ja": c.get("name"),
                        "title_zh_hans": [c["name_cn"]] if c.get("name_cn") else [], "begin": None, "matched_by": "ai", "reason": reason}
        ai.append((s, sid, c, reason))
    return {"data": data, "auto": auto, "ai": ai, "ask": human}


# ── 首播日期比对 ─────────────────────────────────────────────────

def official_dates(ids: list[int], live: dict, offline: bool) -> dict[int, date]:
    """Bangumi 官方条目写的首播日期:数据包里带着就直接用,没有的才去查,结果留底"""
    kept, out = load("official.json", {}), {}
    for sid in ids:
        d = (live["subjects"].get(str(sid)) or {}).get("d") or kept.get(str(sid))
        if d is None and not offline:
            req = urllib.request.Request(f"https://api.bgm.tv/v0/subjects/{sid}", headers={"User-Agent": UA, "Accept": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=15) as resp:
                    d = kept[str(sid)] = json.loads(resp.read()).get("date") or ""
            except OSError:
                pass  # 这次查不到,明天再说
            time.sleep(0.5)
        try:
            out[sid] = date.fromisoformat(d or "")
        except ValueError:
            continue
    save("official.json", kept)
    return out


def date_conflict(item: dict, official: date, table: date | None, on_air: bool, today: date) -> tuple[datetime | None, str] | None:
    """
    数据集的首播日和官方条目对不上 → (纠正后的时刻, 说明);对得上返回 None。
    只有年份写错(月日相同、差一年)而且另有旁证时才自动纠正:新番表也是官方那个日期,
    或者官方写的还没到、这部也确实不在本周放送表里。其余交给人看。
    """
    begin = datetime.fromtimestamp(item["begin"] / 1000, timezone.utc)
    ours = (begin.astimezone(JST) - timedelta(hours=5)).date()
    gap = (official - ours).days
    if abs(gap) <= NEAR.days:
        return None
    text = f"数据集写 {ours},Bangumi 写 {official}" + (f",新番表写 {table}" if table else "")
    typo = 360 <= abs(gap) <= 372
    if gap < 0 and not typo:
        return None  # 国产动画先在国内播、后上日本电视台:官方写的是前者,课表要的是后者,都没错
    backed = (table is not None and abs((table - official).days) <= 2) or (official > today and not on_air)
    if not (typo and backed):
        return None, text
    return begin.replace(year=begin.year + (1 if gap > 0 else -1)), text


def review_dates(seasons: list, today: date, offline: bool) -> dict:
    live = json.loads(LIVE.read_text(encoding="utf-8"))
    on_air = {c["id"] for c in live["calendar"]}
    table = {int(s["bangumi"]["id"]): date.fromisoformat(d) for season, _, r in seasons if r for s in r["data"]["shows"]
             if s.get("bangumi") and (d := _iso_date(s.get("start_date"), season))}
    old = (datetime.combine(today, datetime.min.time(), timezone.utc) - timedelta(days=30)).timestamp() * 1000
    # 开播超过一个月、没写完结、却不在 Bangumi 本周放送表里的最可疑;数据包带着官方日期的顺便都比一遍
    doubt = [i for i in live["items"] if (not i["end"] and i["begin"] < old and i["bgmId"] not in on_air) or i["bgmId"] in table
             or (live["subjects"].get(str(i["bgmId"])) or {}).get("d")]
    official = official_dates([i["bgmId"] for i in doubt], live, offline)
    fixed, ask = [], []
    for i in doubt:
        found = i["bgmId"] in official and date_conflict(i, official[i["bgmId"]], table.get(i["bgmId"]), i["bgmId"] in on_air, today)
        if found:
            (fixed if found[0] else ask).append((i, *found))
    return {"checked": len(official), "fixed": fixed, "ask": ask}


# ── 每日核对 ─────────────────────────────────────────────────────

def stale_days(at: str | None, today: date) -> int | None:
    """放送表快照有几天没更新;两天以内算正常"""
    days = (today - datetime.fromisoformat(at).date()).days if at else 0
    return days if days > 2 else None


def review_live(use_ai: bool) -> dict:
    live, enh = json.loads(LIVE.read_text(encoding="utf-8")), json.loads(ENHANCE.read_text(encoding="utf-8"))
    dated = {i["bgmId"] for i in live["items"]}
    subj, region = live["subjects"], enh.get("regions") or {}
    todo = [{"k": c["id"], "cn": c.get("nameCn"), "jp": c.get("name"), "eps": (subj.get(str(c["id"])) or {}).get("e"),
             "genres": (subj.get(str(c["id"])) or {}).get("g") or [], "region": region.get(str(c["id"]), "ja")}
            for c in live["calendar"] if c["id"] not in dated]
    verdict = judge("once", ONCE_RULE, todo, "kind", lambda _i, v: None if v in ("series", "once") else "材料不足", size=12, use_ai=use_ai)
    said = confirmed("once")
    for it in todo:
        if str(it["k"]) in said:
            verdict[it["k"]] = ("once" if said[str(it["k"])] else "series", "人工确认")
    once = [(it, verdict[it["k"]][1]) for it in todo if verdict.get(it["k"], (None,))[0] == "once"]
    unanswered = {str(it["k"]) for it in todo if verdict.get(it["k"], (None, NO_REPLY))[1] == NO_REPLY}
    names = [(i.get("bgmId") or i.get("id"), v) for i in live["items"] + live["calendar"] for f in ("title", "titleCn", "titleEn", "name", "nameCn")
             if (v := i.get(f)) and html.unescape(v) != v]
    return {"checked": len(todo), "once": once, "open": unanswered, "names": sorted(set(names)), "calendar_at": live.get("calendar_at")}


# ── 主流程 ───────────────────────────────────────────────────────

def report(today: date, seasons: list, live: dict, dates: dict) -> str:
    out = [f"# 数据巡检 {today}", ""]
    for season, note, r in seasons:
        out += [f"## {season[:4]} 年 {int(season[4:])} 月番(yuc.wiki,{note})", ""]
        if r is None:
            out += ["页面还没有内容。", ""]
            continue
        total = len(r["data"]["shows"])
        out += [f"共 {total} 部:程序直接对上 {len(r['auto'])} 部,AI 对上 {len(r['ai'])} 部,需要人工确认 {len(r['ask'])} 部。", ""]
        if r["ask"]:
            out += ["### 需要人工确认", "", f"确认后写进 data/confirmed.json 的 match,键是 `{season}/片名`,值是 Bangumi 编号。", ""]
            out += [f"- {s['title']}({s.get('start_date')}):{why}" for s, why in r["ask"]] + [""]
        if r["ai"]:
            out += ["### AI 对上的", ""] + [f"- {s['title']} → [{c.get('name_cn') or c.get('name')}](https://bgm.tv/subject/{sid}):{why}" for s, sid, c, why in r["ai"]] + [""]
    out += ["## 首播日期比对", "", f"核对 {dates['checked']} 部。", ""]
    out += [f"- 已纠正 {i.get('titleCn') or i['title']}(https://bgm.tv/subject/{i['bgmId']}):{why}" for i, _, why in dates["fixed"]]
    out += [f"- 需要人工确认 {i.get('titleCn') or i['title']}(https://bgm.tv/subject/{i['bgmId']}):{why}" for i, _, why in dates["ask"]]
    if days := stale_days(live["calendar_at"], today):
        out += ["", f"**每周放送表已有 {days} 天没有更新**,请查看每日任务的日志。"]
    out += ["", "## 每日核对", "", f"时间未定的 {live['checked']} 条里,只放一次的 {len(live['once'])} 条:", ""]
    out += [f"- {it['cn']}(https://bgm.tv/subject/{it['k']}):{why}" for it, why in live["once"]] or ["- 无"]
    out += ["", "名称里有没解码的字符:", ""] + ([f"- {i} {v}" for i, v in live["names"]] or ["- 无"]) + [""]
    return "\n".join(out)


def merge_once(old: dict, live: dict, today: date) -> dict:
    """只放一次的标记:以这次的结论为准;这次没有结论的(跳过 AI、AI 没有回答)沿用已有标记"""
    new = {str(it["k"]): {"by": "ai", "at": today.isoformat(), "reason": why} for it, why in live["once"]}
    keep = {k: v for k, v in old.items() if k in live["open"]}
    return dict(sorted((keep | new).items(), key=lambda x: int(x[0])))


def apply(seasons: list, live: dict, dates: dict, today: date) -> list[str]:
    done = []
    for season, _, r in seasons:
        if not r:
            continue
        base = ROOT / "data" / f"{season[:4]}Q{(int(season[4:]) - 1) // 3 + 1}.aligned.json"
        base.write_text(json.dumps(r["data"], ensure_ascii=False, indent=2), encoding="utf-8")
        subprocess.run([sys.executable, str(Path(__file__).with_name("make_enhance.py")), str(base)], check=True)
        done.append(str(base.relative_to(ROOT)))
    enh = json.loads(ENHANCE.read_text(encoding="utf-8"))
    enh["once"] = merge_once(enh.get("once") or {}, live, today)
    iso = lambda t: t.strftime("%Y-%m-%dT%H:%M:%SZ")  # noqa: E731
    # was 是数据集当时的写法:上游改对以后这条自动失效,不会把对的又改错
    enh["begin"] = {str(i["bgmId"]): {"at": iso(at), "was": iso(datetime.fromtimestamp(i["begin"] / 1000, timezone.utc)), "by": "watch", "reason": why}
                    for i, at, why in dates["fixed"]} | {k: v for k, v in (enh.get("begin") or {}).items() if v.get("by") != "watch"}
    ENHANCE.write_text(json.dumps(enh, ensure_ascii=False, indent=1), encoding="utf-8")
    return done + [str(ENHANCE.relative_to(ROOT))]


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    p.add_argument("--apply", action="store_true", help="把通过核对的结果写进数据文件")
    p.add_argument("--offline", action="store_true", help="只用留底,不向来源网站请求")
    p.add_argument("--no-ai", action="store_true", help="不向 AI 提问,只用以前的结论")
    p.add_argument("--today", type=date.fromisoformat, default=datetime.now(JST).date(), help="按这一天运行,测试用")
    a = p.parse_args()

    seasons = []
    for season in due_seasons(a.today):
        page, note = fetch_page(season, a.today, a.offline)
        seasons.append((season, note, import_season(season, page, a.offline, not a.no_ai) if page else None))
    live = review_live(not a.no_ai)
    dates = review_dates(seasons, a.today, a.offline)
    text = report(a.today, seasons, live, dates)
    CACHE.mkdir(parents=True, exist_ok=True)
    (CACHE / f"report-{a.today}.md").write_text(text, encoding="utf-8")
    print(text)
    if a.apply:
        print("已写入:" + "、".join(apply(seasons, live, dates, a.today)))


if __name__ == "__main__":
    main()
