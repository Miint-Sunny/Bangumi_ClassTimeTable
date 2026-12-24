"""
烘焙季度静态数据包 public/data/season-YYYYMM.json,供前端归档浏览。

  python scripts/bake_season.py 202410 202501 202504 202507 202510 202601 202604 202607

数据源:
  - bangumi-data 数据集(scripts/cache/bangumi-data.json,缺少时自动下载)
  - 可选 data/YYYYQx.aligned.json(yuc 增强:标签/PV/精确时段,并补 bd 缺失的番)
  - Bangumi 官方 /v0/subjects/{id}(封面/评分/集数;磁盘缓存,0.35s 限速,重跑零请求)

跑完自动重建 public/data/seasons.json 清单。
拉不到的条目沿用旧归档里的值;拉不到的超过一成就非零退出,不写任何文件。
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

from make_enhance import _iso_date

UA = "Miint-Sunny/Bangumi_ClassTimeTable (+https://github.com/Miint-Sunny/Bangumi_ClassTimeTable)"
ROOT = Path(__file__).resolve().parent.parent
CACHE_SUBJ = Path(__file__).resolve().parent / "cache" / "subjects"
BD_CACHE = Path(__file__).resolve().parent / "cache" / "bangumi-data.json"
OUT_DIR = ROOT / "public" / "data"

JST = timezone(timedelta(hours=9))

# 与 src/lib/bangumiData.ts 的 ONAIR_SITES 对应
ONAIR_SITES = {
    "acfun": "AcFun", "bilibili": "哔哩哔哩", "bilibili_hk_mo_tw": "B站港澳台",
    "bilibili_hk_mo": "B站港澳", "bilibili_tw": "B站台湾", "youku": "优酷",
    "qq": "腾讯视频", "iqiyi": "爱奇艺", "mgtv": "芒果TV", "nicovideo": "Niconico",
    "netflix": "Netflix", "gamer": "巴哈动画疯", "gamer_hk": "巴哈(港)",
    "muse_hk": "木棉花(港)", "ani_one": "Ani-One", "crunchyroll": "Crunchyroll",
    "prime": "Prime Video", "abema": "ABEMA", "disneyplus": "Disney+", "unext": "U-NEXT",
}


def season_start(yyyymm: str) -> datetime:
    return datetime(int(yyyymm[:4]), int(yyyymm[4:]), 1, tzinfo=JST)


def iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z").replace(".000000", ".000")


def parse_bd_time(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None


def period_days(broadcast: str | None) -> int:
    m = re.search(r"P(\d+)D", broadcast or "")
    return int(m.group(1)) if m else 7


def bgm_id_and_sites(item: dict, site_meta: dict) -> tuple[int, list[dict]]:
    """bangumi-data 条目的 bgm 编号(没有则为 0)和播放平台链接。"""
    bgm_id, sites, seen = 0, [], set()
    for s in item.get("sites") or []:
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
    return bgm_id, sites


def yuc_date(start_date: str | None, season: str) -> datetime | None:
    """yuc 的 '7/6' → JST 当日 0 点;年份规则与 make_enhance 相同。"""
    if not re.match(r"^\d{1,2}/\d{1,2}$", start_date or ""):
        return None
    try:
        return datetime.fromisoformat(_iso_date(start_date, season)).replace(tzinfo=JST)
    except ValueError:
        return None


def yuc_begin(day: datetime | None, time_str: str | None) -> datetime | None:
    """首播日 + '25:00'(JST) → datetime。时间未知就不给 begin,让前端归"未定"行。"""
    tm = re.match(r"^(\d{1,2}):(\d{2})$", (time_str or "").strip())
    if day is None or not tm:
        return None
    return day + timedelta(hours=int(tm.group(1)), minutes=int(tm.group(2)))


SLEEP = float(__import__("os").environ.get("BAKE_SLEEP", "0.35"))
REFRESH_SUBJECTS = False  # --refresh-subjects:无视磁盘缓存重拉(季末重烘取终局评分/集数)

# 一季里拉不到的条目超过这个比例就放弃本次烘焙。现有归档包缺封面的最多 5%
# (202007:40 部缺 2 部),接口整体故障时则几乎全缺,取 10% 能把两种情况分开。
MAX_MISS_RATIO = 0.10
# 这些字段取自官方接口,拉不到时从旧归档里同一条目取回
SUBJECT_FIELDS = ("image", "score", "rank", "ratingTotal", "epsTotal", "nameCn")


def fetch_subject(sid: int) -> dict:
    CACHE_SUBJ.mkdir(parents=True, exist_ok=True)
    f = CACHE_SUBJ / f"{sid}.json"
    if f.is_file() and not REFRESH_SUBJECTS:
        return json.loads(f.read_text(encoding="utf-8"))
    req = urllib.request.Request(
        f"https://api.bgm.tv/v0/subjects/{sid}", headers={"User-Agent": UA}
    )
    trimmed: dict = {}
    cacheable = False  # 只缓存确定结果(成功 / 404 条目不存在);限速、超时等瞬时错误下次重试
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                raw = json.loads(resp.read())
            trimmed = {
                "name": raw.get("name"),
                "name_cn": raw.get("name_cn"),
                "eps": raw.get("eps") or raw.get("total_episodes") or None,  # 章节表条数混着 SP,优先用条目写的话数
                "score": (raw.get("rating") or {}).get("score") or None,
                "rank": (raw.get("rating") or {}).get("rank") or None,
                "ratingTotal": (raw.get("rating") or {}).get("total") or None,
                "image": (raw.get("images") or {}).get("common") or None,
                "date": raw.get("date"),
            }
            cacheable = True
            break
        except urllib.error.HTTPError as e:
            if e.code == 404:
                print(f"  !! subject {sid}: HTTP 404(条目不存在/受限)")
                cacheable = True
                break
            print(f"  !! subject {sid}: HTTP {e.code}(第 {attempt + 1} 次)")
            if e.code in (429, 500, 502, 503, 504) and attempt < 2:
                time.sleep(5 * (attempt + 1))
                continue
            break
        except Exception as e:  # noqa: BLE001
            print(f"  !! subject {sid}: {e}(第 {attempt + 1} 次)")
            if attempt < 2:
                time.sleep(3)
                continue
    if cacheable:
        f.write_text(json.dumps(trimmed, ensure_ascii=False), encoding="utf-8")
    time.sleep(SLEEP)
    return trimmed


def find_aligned(yyyymm: str) -> Path | None:
    yr, mo = yyyymm[:4], int(yyyymm[4:])
    q = (mo - 1) // 3 + 1
    p = ROOT / "data" / f"{yr}Q{q}.aligned.json"
    return p if p.is_file() else None


def region_of(lang: str | None, marked: str | None) -> str | None:
    """与 src/lib/merge.ts 的 regionOf 相同:None = 日本;bangumi-data 的 lang 优先于 enhance.json 的判定。"""
    if lang and lang != "ja":
        return "cn" if lang.startswith("zh") else "xx"
    if not marked or marked == "ja":
        return None
    return "unknown" if marked == "ja?" else marked


def bake(yyyymm: str, bd_items: list[dict], enhance_air: dict[str, dict],
         regions: dict[str, str] | None = None) -> None:
    ss = season_start(yyyymm)
    lo, hi = ss - timedelta(days=14), ss + timedelta(days=92)
    shows: dict[int, dict] = {}
    langs: dict[int, str | None] = {}

    # ── bangumi-data:季度窗口内开播的 tv/web ──
    for it in bd_items:
        if it.get("type") not in ("tv", "web"):
            continue
        begin = parse_bd_time(it.get("begin"))
        if begin is None or not (lo <= begin < hi):
            continue
        bgm_id, sites = bgm_id_and_sites(it, bd_items_meta)
        if not bgm_id:
            continue
        end = parse_bd_time(it.get("end"))
        langs[bgm_id] = it.get("lang")
        shows[bgm_id] = {
            "id": bgm_id,
            "nameCn": (it.get("titleTranslate") or {}).get("zh-Hans", [None])[0] or it.get("title"),
            "nameJp": it.get("title"),
            "begin": iso(begin),
            "end": iso(end),
            "periodDays": period_days(it.get("broadcast")),
            "officialSite": it.get("officialSite") or None,
            "sites": sites,
        }

    # ── yuc aligned:标签/PV/时段增强,并补 bd 缺失的当季番 ──
    aligned = find_aligned(yyyymm)
    if aligned:
        ydata = json.loads(aligned.read_text(encoding="utf-8"))
        for s in ydata.get("shows", []):
            bgm = s.get("bangumi") or {}
            sid = int(bgm.get("id") or 0)
            if not sid:
                continue
            entry = shows.get(sid)
            is_seasonal = s.get("span_type") in ("seasonal", "streaming") or bool(s.get("start_date"))
            if entry is None:
                if not is_seasonal:
                    continue  # yuc 的跨季续播行,归属其原季数据包
                day = yuc_date(s.get("start_date"), yyyymm)
                begin = yuc_begin(day, s.get("time"))
                entry = shows[sid] = {
                    "id": sid,
                    "nameCn": s.get("title"),
                    "nameJp": s.get("title_jp") or s.get("title"),
                    "begin": iso(begin),
                    "end": None,
                    "periodDays": 7,
                    "officialSite": s.get("official_url") or None,
                    "sites": [],
                    "airWeekdayJst": s.get("day_of_week"),
                }
                if begin is None and day is not None:
                    # 只知道日期(网络一次性放送等):记下首播日,星期用于周表的"时刻未定"行
                    entry["firstAirDate"] = day.date().isoformat()
                    entry["airWeekdayJst"] = entry["airWeekdayJst"] or day.isoweekday()
            if s.get("tags"):
                entry["tags"] = s["tags"]
            if s.get("pv_url"):
                entry["pv"] = s["pv_url"]
            if s.get("source_type"):
                entry["sourceType"] = s["source_type"]
            if s.get("span_type") == "streaming":
                entry["streaming"] = True
        print(f"[{yyyymm}] merged yuc {aligned.name}")

    if not shows:
        sys.exit(f"[{yyyymm}] 数据集和对齐表中没有本季条目,未写入任何文件。请确认季度是否正确。")

    # ── 当季 enhance.json 里人工判读的 air 校正(仅当季匹配时) ──
    for sid_str, air in enhance_air.items():
        sid = int(sid_str)
        if sid in shows:
            shows[sid]["air"] = air

    for sid, entry in shows.items():
        region = region_of(langs.get(sid), (regions or {}).get(str(sid)))
        if region:
            entry["region"] = region

    # ── 官方 subject API:封面/评分/集数 ──
    out_path = OUT_DIR / f"season-{yyyymm}.json"
    old: dict[int, dict] = {}
    if out_path.is_file():
        old = {s["id"]: s for s in json.loads(out_path.read_text(encoding="utf-8"))["shows"]}
    miss = 0
    max_miss = int(len(shows) * MAX_MISS_RATIO)
    for sid, entry in shows.items():
        info = fetch_subject(sid)
        if not info:
            miss += 1
            if miss > max_miss:
                sys.exit(f"[{yyyymm}] 条目信息读取失败超过上限({max_miss}/{len(shows)}),已放弃本次烘焙,{out_path.name} 未改动")
            prev = old.get(sid, {})
            entry.update({k: prev[k] for k in SUBJECT_FIELDS if k in prev})
            continue
        entry["image"] = info.get("image")
        entry["score"] = info.get("score")
        entry["rank"] = info.get("rank")
        entry["ratingTotal"] = info.get("ratingTotal")
        entry["epsTotal"] = info.get("eps")
        if info.get("name_cn"):
            entry["nameCn"] = info["name_cn"]

    out = {
        "season": yyyymm,
        "generated_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "shows": sorted(shows.values(), key=lambda x: (x.get("begin") or "9999", x["id"])),
    }
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"[{yyyymm}] wrote {out_path.name}: {len(shows)} shows ({miss} subject misses)")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    parser.add_argument("seasons", nargs="+", help="YYYYMM …")
    parser.add_argument("--refresh-subjects", action="store_true",
                        help="无视 subject 缓存重拉封面/评分/集数(季末重烘用)")
    args = parser.parse_args()
    # 先整体校验:别的月份会被当成季度写进菜单,一个参数不对就整批不做
    bad = [s for s in args.seasons if not re.fullmatch(r"\d{4}(01|04|07|10)", s)]
    if bad:
        parser.error(f"季度参数无效: {', '.join(bad)}。请使用 YYYYMM 格式,月份为 01、04、07 或 10。本次未写入任何文件。")
    global REFRESH_SUBJECTS
    REFRESH_SUBJECTS = args.refresh_subjects

    if not BD_CACHE.is_file():
        from bgm_dataset import fetch_dataset

        try:
            fetch_dataset(BD_CACHE)
        except RuntimeError as e:
            sys.exit(f"无法下载 bangumi-data 数据集。请检查网络连接后重试。{e}")
    raw = json.loads(BD_CACHE.read_text(encoding="utf-8"))
    global bd_items_meta
    bd_items_meta = raw.get("siteMeta") or {}
    bd_items = raw.get("items") or raw

    enhance_air: dict[str, dict] = {}
    regions: dict[str, str] = {}
    enh_path = OUT_DIR / "enhance.json"
    if enh_path.is_file():
        enh = json.loads(enh_path.read_text(encoding="utf-8"))
        for k, v in (enh.get("entries") or {}).items():
            if v.get("air"):
                enhance_air[k] = v["air"]
        regions = enh.get("regions") or {}

    for yyyymm in args.seasons:
        bake(yyyymm, bd_items, enhance_air, regions)

    manifest = sorted(
        (p.stem.removeprefix("season-") for p in OUT_DIR.glob("season-*.json")),
        reverse=True,
    )
    (OUT_DIR / "seasons.json").write_text(
        json.dumps({"seasons": manifest}, ensure_ascii=False), encoding="utf-8"
    )
    print(f"[manifest] seasons.json: {manifest}")


if __name__ == "__main__":
    main()
