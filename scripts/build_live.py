"""
生成前端首屏数据包 public/data/live.json(每日 CI 跑,也可本地跑)。

  python3 scripts/build_live.py            # 增量:只补缺失和过期的条目信息
  python3 scripts/build_live.py --all      # 全部重拉

为什么要它:以前每个访客都要自己下载 bangumi-data 全集(传输 1.1 MB、解开 8 MB),
再逐条向 bgm 官方 API 要封面。现在由 CI 每天替所有人要一次,裁成几十 KB 随站点发布;
bgm 接口挂掉时,课表也能靠里面昨天的放送表照常打开。

内容:
  items     bangumi-data 裁剪(精确时刻 / 周期 / 播放平台),字段与 src/lib/bangumiData.ts 的 BdItem 一致
  calendar  bgm 每周放送表快照,字段与 src/lib/api.ts 的 CalItem 一致;calendar_at 是它的拉取时间,拉不到时沿用旧的
  subjects  课表上会出现的条目:{e 集数, i 封面, w 想看人数, r 评分, n 评分人数, g 题材, s 改编来源, t 拉取日期}

数据源:scripts/cache/bangumi-data.json(CI 先从 jsDelivr 拉好)+ bgm 官方 API(间隔 0.4 秒)。
"""

from __future__ import annotations

import argparse
import html
import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

from bake_season import BD_CACHE, ONAIR_SITES, OUT_DIR, UA, parse_bd_time, period_days

API = "https://api.bgm.tv"
OUT = OUT_DIR / "live.json"
ENHANCE = OUT_DIR / "enhance.json"
SLEEP = 0.4
MAX_FETCH = 120  # 单次运行最多拉多少条,留给日常增量绰绰有余;首跑用 --all

# 与 src/lib/merge.ts buildShows 的取用范围一致:开播前 100 天 ~ 开播后 30 天的新条目 + 仍在播的长篇
AHEAD, BEHIND = timedelta(days=100), timedelta(days=30)

# bgm 官方分类标签(meta_tags)→ 改编来源,措辞与 yuc 增强数据统一
SOURCE = {"漫画改": "漫画改编动画", "小说改": "小说改编动画", "游戏改": "游戏改编动画", "原创": "原创动画"}
# 不算题材的分类标签:载体、产地、受众
NOT_GENRE = {
    "TV", "WEB", "OVA", "剧场版", "动态漫画", "短片", "其他", "泡面番", "日本", "中国", "美国", "韩国", "欧美", "英国", "法国",
    "德国", "加拿大", "俄罗斯", "中国香港", "中国台湾", "意大利", "西班牙", "泰国", "马来西亚", "澳大利亚",
    "影视改", "少年向", "少女向", "青年向", "子供向", "女性向", "BL", "GL", "R18",
}
MAX_REAL_EPS = 104  # 话数超过两年量的是还在涨的长寿番(航海王 1155),不能当"总集数"用


def api_get(path: str):
    req = urllib.request.Request(f"{API}{path}", headers={"User-Agent": UA, "Accept": "application/json"})
    for last in (False, True):
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return json.loads(resp.read())
        except urllib.error.HTTPError:
            raise  # 服务器明确回绝(404 等),重试没有意义
        except OSError:  # 断流、超时:再试一次
            if last:
                raise
            time.sleep(2)


def https(url: str | None) -> str | None:
    return url.replace("http://", "https://", 1) if url else None


def ms(dt: datetime) -> int:
    return int(dt.timestamp() * 1000)


def text(s: str | None) -> str | None:
    """上游的名称是转义过的(威尔什&amp;榭达)"""
    return html.unescape(s) if s else s


def drop_empty(d: dict) -> dict:
    return {k: v for k, v in d.items() if v not in (None, "", 0, [])}


def trim_items(raw: dict, now: datetime, keep_ids: set[int], fixes: dict | None = None) -> list[dict]:
    """bangumi-data → BdItem。已完结两个月以上、又不在放送表里的不会再上课表,不带。"""
    site_meta = raw.get("siteMeta") or {}
    lo, hi = now - timedelta(days=400), now + timedelta(days=120)
    out = []
    for it in raw.get("items") or []:
        if it.get("type") not in ("tv", "web"):
            continue
        begin, end = parse_bd_time(it.get("begin")), parse_bd_time(it.get("end"))
        if begin is None or begin > hi or (end and end < now and begin < lo):
            continue
        bgm_id, sites, seen = 0, [], set()
        for s in it.get("sites") or []:
            if s.get("site") == "bangumi":
                bgm_id = int(s.get("id") or 0)
            label = ONAIR_SITES.get(s.get("site") or "")
            if not label:
                continue
            tpl = (site_meta.get(s["site"]) or {}).get("urlTemplate") or ""
            url = s.get("url") or (tpl.replace("{{id}}", str(s["id"])) if tpl and s.get("id") else None)
            if url and url not in seen:
                seen.add(url)
                sites.append({"site": label, "url": url})
        if not bgm_id or (end and end < now - timedelta(days=60) and bgm_id not in keep_ids):
            continue
        parts = (it.get("broadcast") or "").split("/")
        anchor = parse_bd_time(parts[1]) if len(parts) == 3 else None
        # 上游首播日期写错的(见 watch.py review_dates):连同周更锚点一起平移;上游已经改过就不再动它
        fix = (fixes or {}).get(str(bgm_id))
        if fix and parse_bd_time(fix["was"]) == begin:
            shift = parse_bd_time(fix["at"]) - begin
            begin, anchor = begin + shift, anchor and anchor + shift
            if begin > hi:
                continue
        names = it.get("titleTranslate") or {}
        first = lambda k: (names.get(k) or [None])[0]  # noqa: E731
        item = drop_empty({
            "title": text(it.get("title")),
            "titleCn": text(first("zh-Hans")),
            "titleHant": text(first("zh-Hant")),
            "titleEn": text(first("en")),
            "broadcastAt": ms(anchor) if anchor and anchor != begin else None,
            "origin": it.get("lang") if it.get("lang") not in (None, "ja") else None,
            "officialSite": it.get("officialSite"),
        })
        # 0 在这两个字段里有意义(未完结 / 只放一次),不能被 drop_empty 吃掉
        out.append({"bgmId": bgm_id, **item, "begin": ms(begin), "end": ms(end) if end else 0,
                    "periodDays": period_days(it.get("broadcast")), "sites": sites})
    out.sort(key=lambda x: (x["begin"], x["bgmId"]))
    return out


def trim_calendar(raw: list) -> list[dict]:
    return [
        drop_empty({
            "id": it["id"],
            "name": text(it.get("name")),
            "nameCn": text(it.get("name_cn") or it.get("name")),
            "weekday": day["weekday"]["id"],
            "score": (it.get("rating") or {}).get("score"),
            "rank": it.get("rank"),
            "total": (it.get("rating") or {}).get("total"),
            "doing": (it.get("collection") or {}).get("doing"),
            "image": https((it.get("images") or {}).get("common") or (it.get("images") or {}).get("medium")),
        })
        for day in raw
        for it in day.get("items") or []
    ]


def trim_subject(raw: dict, today: str) -> dict:
    meta = raw.get("meta_tags") or []
    eps = raw.get("eps") or 0
    images = raw.get("images") or {}
    return {
        **drop_empty({
            # 只认条目填写的话数;章节表条数(total_episodes)混着 SP,长寿番还会一直涨
            "e": eps if eps <= MAX_REAL_EPS else None,
            "d": raw.get("date"),  # 官方写的首播日期,给 watch.py 每天比对
            "i": https(images.get("common") or images.get("medium")),
            "w": (raw.get("collection") or {}).get("wish"),
            "r": (raw.get("rating") or {}).get("score"),
            "n": (raw.get("rating") or {}).get("total"),
            "g": [t for t in meta if t not in NOT_GENRE and t not in SOURCE],
            "s": next((SOURCE[t] for t in meta if t in SOURCE), None),
        }),
        "t": today,
    }


def calendar_snapshot(old: dict, now: str) -> tuple[list, str | None]:
    """每周放送表和它的拉取时间。接口出错时沿用上次的,时间也沿用,不写成现在"""
    try:
        return trim_calendar(api_get("/calendar")), now
    except Exception as e:  # noqa: BLE001  bgm 偶发吐 HTML 错误页
        at = old.get("calendar_at") or old.get("generated_at")
        print(f"::warning::bgm /calendar 拉取失败,沿用 {at} 的快照:{type(e).__name__}: {e}", file=sys.stderr)
        return old.get("calendar") or [], at


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    parser.add_argument("--all", action="store_true", help="无视已有条目信息,全部重拉")
    args = parser.parse_args()
    if not BD_CACHE.is_file():
        print(f"!! 缺 bangumi-data 缓存({BD_CACHE}),先跑 bgm_dataset.fetch_dataset()", file=sys.stderr)
        sys.exit(1)

    now = datetime.now(timezone.utc)
    today = now.date().isoformat()
    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.is_file() else {}

    stamp = now.isoformat(timespec="seconds").replace("+00:00", "Z")
    calendar, calendar_at = calendar_snapshot(old, stamp)

    cal_ids = {c["id"] for c in calendar}
    fixes = json.loads(ENHANCE.read_text(encoding="utf-8")).get("begin") if ENHANCE.is_file() else None
    items = trim_items(json.loads(BD_CACHE.read_text(encoding="utf-8")), now, cal_ids, fixes)

    on_board = set(cal_ids)
    not_started = set()
    for it in items:
        begin = datetime.fromtimestamp(it["begin"] / 1000, tz=timezone.utc)
        recent = now - BEHIND <= begin <= now + AHEAD
        airing = begin < now and (not it["end"] or it["end"] >= ms(now))  # 结束日期可以提前填,不代表已经播完
        if recent or airing:
            on_board.add(it["bgmId"])
        if begin > now:
            not_started.add(it["bgmId"])

    # 已有条目信息一周内有效;没开播的看"想看人数",两天一更
    subjects = {k: v for k, v in (old.get("subjects") or {}).items() if int(k) in on_board}

    def age(sid: int) -> float:
        t = (subjects.get(str(sid)) or {}).get("t")
        return 9999 if args.all or not t else (now.date() - datetime.fromisoformat(t).date()).days

    todo = sorted((s for s in on_board if age(s) >= (2 if s in not_started else 7)), key=lambda s: (-age(s), s))
    batch = todo if args.all else todo[:MAX_FETCH]
    failed = 0
    for sid in batch:
        try:
            subjects[str(sid)] = trim_subject(api_get(f"/v0/subjects/{sid}"), today)
        except Exception as e:  # noqa: BLE001  单条失败留着旧值,明天再试
            failed += 1
            print(f"  ?? {sid}: {e}", file=sys.stderr)
        time.sleep(SLEEP)

    # 一条一行:每日提交的 diff 小,仓库历史不膨胀
    row = lambda x: json.dumps(x, ensure_ascii=False, separators=(",", ":"))  # noqa: E731
    subj = [f'{json.dumps(k)}:{row(subjects[k])}' for k in sorted(subjects, key=int)]
    OUT.write_text(
        f'{{"v":1,"generated_at":{json.dumps(stamp)},"calendar_at":{json.dumps(calendar_at)},\n'
        f'"items":[\n{",\n".join(map(row, items))}\n],\n'
        f'"calendar":[\n{",\n".join(map(row, calendar))}\n],\n'
        f'"subjects":{{\n{",\n".join(subj)}\n}}}}\n',
        encoding="utf-8",
    )
    no_cover = sum(1 for s in on_board if not (subjects.get(str(s)) or {}).get("i"))
    print(
        f"[live] items {len(items)} · calendar {len(calendar)} · subjects {len(subjects)}"
        f"(本次拉取 {len(batch) - failed},失败 {failed},剩 {len(todo) - len(batch)} 条明天补;无封面 {no_cover})"
    )
    print(f"[live] wrote {OUT} ({OUT.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
