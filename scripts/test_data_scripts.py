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
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import align  # noqa: E402
import bake_season  # noqa: E402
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


if __name__ == "__main__":
    unittest.main()
