"""数据脚本的回归检查:出错时不得覆盖已有数据。离线运行,只用标准库。

  python3 scripts/test_data_scripts.py
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import align  # noqa: E402
import bake_season  # noqa: E402
import bgmwiki_sync  # noqa: E402
import build_live  # noqa: E402
import make_enhance  # noqa: E402

OLD = '{"season":"202607","generated_at":"x","shows":[{"id":1,"image":"old"}]}'


def bd_item(sid: int) -> dict:
    return {"type": "tv", "title": f"T{sid}", "begin": "2026-07-05T15:00:00.000Z",
            "sites": [{"site": "bangumi", "id": str(sid)}]}


def run(main, *argv) -> int:
    """运行脚本入口,返回退出码;输出丢弃。"""
    with mock.patch.object(sys, "argv", ["x", *map(str, argv)]), \
            contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        try:
            main()
        except SystemExit as e:
            return e.code if isinstance(e.code, int) else 1
    return 0


class Guards(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.pack = self.dir / "season-202607.json"
        self.pack.write_text(OLD)
        (self.dir / "bd.json").write_text(json.dumps({"items": [bd_item(i) for i in range(1, 11)]}))
        for name, value in (("OUT_DIR", self.dir), ("ROOT", self.dir), ("BD_CACHE", self.dir / "bd.json")):
            patcher = mock.patch.object(bake_season, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_bake_keeps_archive_when_api_is_down(self):
        with mock.patch.object(bake_season, "fetch_subject", return_value={}):
            self.assertNotEqual(run(bake_season.main, "202607"), 0)
        self.assertEqual(self.pack.read_text(), OLD)

    def test_bake_rejects_non_quarter_month_before_writing(self):
        with mock.patch.object(bake_season, "fetch_subject", return_value={"eps": 12}):
            self.assertNotEqual(run(bake_season.main, "202607", "202612"), 0)
        self.assertEqual(self.pack.read_text(), OLD)
        self.assertFalse((self.dir / "season-202612.json").exists())

    def test_make_enhance_keeps_broken_file(self):
        (self.dir / "a.json").write_text('{"season":"202607","shows":[]}')
        out = self.dir / "enhance.json"
        out.write_text('{"entries": {')
        self.assertNotEqual(run(make_enhance.main, self.dir / "a.json", "--out", out), 0)
        self.assertEqual(out.read_text(), '{"entries": {')

    def test_align_keeps_output_when_input_is_empty(self):
        (self.dir / "yuc.json").write_text('{"season":"202607","shows":[]}')
        out = self.dir / "aligned.json"
        out.write_text("previous")
        code = run(align.main, self.dir / "yuc.json", "--dataset", self.dir / "bd.json", "--out", out)
        self.assertNotEqual(code, 0)
        self.assertEqual(out.read_text(), "previous")

class Postponed(unittest.TestCase):
    """放送延期、取消后,尚未发生的旧预告时间不再保留;已经放送过的仍取最早时刻"""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.enhance = Path(tmp.name) / "enhance.json"
        self.now = datetime.now(timezone.utc).replace(microsecond=0)
        for name, value in (("ENHANCE", self.enhance), ("BD_CACHE", Path(tmp.name) / "none.json")):
            patcher = mock.patch.object(bgmwiki_sync, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def at(self, days: float) -> str:
        return bgmwiki_sync.iso(int((self.now + timedelta(days=days)).timestamp() * 1000))

    def sync(self, old: dict, events: list[tuple[int, int, float]]) -> dict:
        """old = {条目: {集: 相对现在的天数}};events = [(条目, 集, 天数)]。返回写回后的 {条目: {集: 时刻}}"""
        self.enhance.write_text(json.dumps({"entries": {
            str(bid): {"air": {"epDates": {str(ep): self.at(d) for ep, d in eps.items()}}} for bid, eps in old.items()}}))
        got = [{"bgmId": bid, "episodeSort": ep, "eventTsMs": bgmwiki_sync.iso_ms(self.at(d))} for bid, ep, d in events]
        with mock.patch.object(bgmwiki_sync, "fetch_events", return_value=got), \
                mock.patch.dict("os.environ", {"BGM_WIKI_TOKEN": "test"}):
            self.assertEqual(run(bgmwiki_sync.main), 0)
        entries = json.loads(self.enhance.read_text())["entries"]
        return {int(k): {int(ep): v for ep, v in (e.get("air") or {}).get("epDates", {}).items()} for k, e in entries.items()}

    def test_later_forecast_replaces_the_old_one(self):
        self.assertEqual(self.sync({1: {3: 2}}, [(1, 3, 9)]), {1: {3: self.at(9)}})

    def test_forecast_gone_from_the_window_is_dropped(self):
        self.assertEqual(self.sync({1: {3: 2, 4: 9}}, [(1, 3, 2)]), {1: {3: self.at(2)}})
        # 整部番在窗口里没有任何场次时同样撤掉;其他番有场次,说明窗口读到了
        self.assertEqual(self.sync({1: {3: 2}, 2: {1: 1}}, [(2, 1, 1)]).get(1, {}), {})

    def test_aired_times_and_times_outside_the_window_stay(self):
        got = self.sync({1: {1: -20, 2: -3, 9: 40}}, [(1, 2, 4)])
        self.assertEqual(got, {1: {1: self.at(-20), 2: self.at(-3), 9: self.at(40)}})

    def test_empty_window_changes_nothing(self):
        self.assertEqual(self.sync({1: {3: 2}}, []), {1: {3: self.at(2)}})


class AiringWithEndDate(unittest.TestCase):
    """仍在放送、但上游已经填了将来结束日期的番,和没填结束日期的一样收进数据包"""

    def test_long_runner_is_kept(self):
        now = datetime(2026, 12, 24, tzinfo=timezone.utc)
        item = {**bd_item(1), "begin": "2025-04-05T15:00:00.000Z", "end": "2027-03-27T15:00:00.000Z"}
        done = {**bd_item(2), "begin": "2025-04-05T15:00:00.000Z", "end": "2025-09-27T15:00:00.000Z"}
        got = build_live.trim_items({"items": [item, done]}, now, {1, 2})
        self.assertEqual([x["bgmId"] for x in got], [1])

    def test_gets_subject_info(self):
        now = datetime.now(timezone.utc)
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            item = {**bd_item(1), "begin": (now - timedelta(days=90)).isoformat(), "end": (now + timedelta(days=60)).isoformat()}
            (d / "bd.json").write_text(json.dumps({"items": [item]}))
            asked = []

            def api(path):
                asked.append(path)
                return [] if path == "/calendar" else {}

            with mock.patch.object(build_live, "BD_CACHE", d / "bd.json"), mock.patch.object(build_live, "OUT", d / "live.json"), \
                    mock.patch.object(build_live, "ENHANCE", d / "none.json"), mock.patch.object(build_live, "api_get", api), \
                    mock.patch.object(build_live, "SLEEP", 0):
                self.assertEqual(run(build_live.main), 0)
        self.assertIn("/v0/subjects/1", asked)


if __name__ == "__main__":
    unittest.main()
