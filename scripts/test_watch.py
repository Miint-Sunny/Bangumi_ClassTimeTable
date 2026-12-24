"""数据巡检的测试:python3 -m unittest discover -s scripts -p 'test_*.py'(不联网,不问 AI)"""
import http.server
import tempfile
import threading
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

import watch


class Season(unittest.TestCase):
    def test_only_around_the_premiere(self):
        self.assertEqual(watch.due_seasons(date(2026, 11, 16)), [])
        self.assertEqual(watch.due_seasons(date(2026, 11, 17)), ["202701"])
        self.assertEqual(watch.due_seasons(date(2027, 1, 22)), ["202701"])
        self.assertEqual(watch.due_seasons(date(2027, 1, 23)), [])
        self.assertEqual(watch.due_seasons(date(2026, 10, 1)), ["202610"])


class Page(unittest.TestCase):
    """没更新时服务器只回 304;同一天不重复取"""

    def setUp(self):
        self.asked = asked = []

        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                asked.append(self.headers.get("If-Modified-Since"))
                fresh = self.headers.get("If-Modified-Since") == "Wed, 23 Dec 2026 19:36:09 GMT"
                self.send_response(304 if fresh else 200)
                self.send_header("Last-Modified", "Wed, 23 Dec 2026 19:36:09 GMT")
                self.end_headers()
                if not fresh:
                    self.wfile.write(b"<html>page</html>")

            def log_message(self, *a):
                pass

        self.server = http.server.HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.dir = tempfile.TemporaryDirectory()
        real = watch.urllib.request.Request
        port = self.server.server_port
        for p in (mock.patch.object(watch, "CACHE", Path(self.dir.name)),
                  mock.patch.object(watch.urllib.request, "Request", lambda url, **k: real(url.replace("https://yuc.wiki", f"http://127.0.0.1:{port}"), **k))):
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(self.dir.cleanup)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def test_conditional_and_once_a_day(self):
        f, note = watch.fetch_page("202701", date(2026, 12, 24), False)
        self.assertEqual((f.read_bytes(), note), (b"<html>page</html>", "已更新"))
        self.assertEqual(watch.fetch_page("202701", date(2026, 12, 24), False)[1], "用留底")
        f, note = watch.fetch_page("202701", date(2026, 12, 25), False)
        self.assertEqual((f.read_bytes(), note), (b"<html>page</html>", "没有更新"))
        self.assertEqual(self.asked, [None, "Wed, 23 Dec 2026 19:36:09 GMT"], "两天只请求两次,第二次带上了版本")


class Dates(unittest.TestCase):
    """2026-12-24 实例:数据集把 2027 年 1 月的首播写成 2026 年,没开播的番排进了课表,显示已到 51 话"""

    today = date(2026, 12, 24)
    wrong = {"begin": watch.datetime.fromisoformat("2026-01-07T16:23:00+00:00").timestamp() * 1000}

    def test_year_typo(self):
        at, why = watch.date_conflict(self.wrong, date(2027, 1, 8), date(2027, 1, 8), False, self.today)
        self.assertEqual((at.isoformat(), why), ("2027-01-07T16:23:00+00:00", "数据集写 2026-01-07,Bangumi 写 2027-01-08,新番表写 2027-01-08"))
        self.assertIsNotNone(watch.date_conflict(self.wrong, date(2027, 1, 8), None, False, self.today)[0], "官方日期还没到、也不在放送表里")

    def test_leave_the_rest_to_people(self):
        self.assertIsNone(watch.date_conflict(self.wrong, date(2026, 1, 8), None, True, self.today), "对得上")
        self.assertIsNone(watch.date_conflict(self.wrong, date(2027, 1, 8), None, True, self.today)[0], "正在放送表里,不能当成没开播")
        self.assertIsNone(watch.date_conflict(self.wrong, date(2026, 3, 8), None, False, self.today)[0], "不是年份写错")
        self.assertIsNone(watch.date_conflict(self.wrong, date(2022, 7, 25), None, False, self.today), "《百妖谱·京师篇》:国内早就播过,日本电视台现在才播")

    def test_build_live_applies_until_upstream_is_fixed(self):
        import build_live
        item = lambda y: {"type": "tv", "title": "ヒストリエ &amp; X", "begin": f"{y}-01-07T16:23:00.000Z", "end": "", "broadcast": f"R/{y}-01-07T16:23:00.000Z/P7D", "sites": [{"site": "bangumi", "id": "619074"}]}  # noqa: E731
        fix = {"619074": {"at": "2027-01-07T16:23:00Z", "was": "2026-01-07T16:23:00Z"}}
        now = watch.datetime(2026, 12, 24, tzinfo=watch.timezone.utc)
        for y in (2026, 2027):
            out = build_live.trim_items({"items": [item(y)]}, now, set(), fix)[0]
            self.assertEqual((out["begin"], out["title"]), (int(watch.datetime(2027, 1, 7, 16, 23, tzinfo=watch.timezone.utc).timestamp() * 1000), "ヒストリエ & X"))


class Calendar(unittest.TestCase):
    old = {"calendar": [{"id": 1}], "calendar_at": "2026-12-20T22:20:00Z", "generated_at": "2026-12-23T22:20:00Z"}

    def test_old_snapshot_keeps_its_own_time(self):
        """放送表拉不到时沿用上次的,时间也要是上次的,不能写成现在"""
        import build_live
        now = "2026-12-24T22:20:00Z"
        with mock.patch.object(build_live, "api_get", side_effect=OSError("502")):
            self.assertEqual(build_live.calendar_snapshot(self.old, now), ([{"id": 1}], "2026-12-20T22:20:00Z"))
            self.assertEqual(build_live.calendar_snapshot({"calendar": [{"id": 1}], "generated_at": "2026-12-23T22:20:00Z"}, now)[1], "2026-12-23T22:20:00Z", "以前的文件没有单独的时间")
        with mock.patch.object(build_live, "api_get", return_value=[]):
            self.assertEqual(build_live.calendar_snapshot(self.old, now), ([], now))

    def test_report_mentions_a_stale_snapshot(self):
        self.assertIsNone(watch.stale_days("2026-12-23T22:20:00Z", date(2026, 12, 24)))
        self.assertEqual(watch.stale_days("2026-12-20T22:20:00Z", date(2026, 12, 24)), 4)
        self.assertIsNone(watch.stale_days(None, date(2026, 12, 24)), "旧文件没有记录")


class Verdict(unittest.TestCase):
    item = {"k": 1, "first": "2027-01-08", "candidates": [{"id": 10, "date": "2027-01-08"}, {"id": 11, "date": "2026-01-09"}, {"id": 12, "date": None}]}

    def settle(self, a, b):
        return watch.settle(self.item, [a, b], "id", watch.check_match)[0]

    def test_both_sure_and_equal(self):
        yes = lambda i, sure=True: {"id": i, "sure": sure, "reason": ""}  # noqa: E731
        self.assertEqual(self.settle(yes(10), yes(10)), 10)
        self.assertEqual(self.settle(yes(12), yes(12)), 12, "候选没有日期时不核对日期")
        self.assertIsNone(self.settle(yes(10), yes(12)), "结论不同")
        self.assertIsNone(self.settle(yes(10), yes(10, False)), "有一个没把握")
        self.assertIsNone(self.settle(yes(10), None), "有一个没回答")
        self.assertIsNone(self.settle(yes(99), yes(99)), "编号不在候选里")
        self.assertIsNone(self.settle(yes(11), yes(11)), "首播日期差一年")
        self.assertIsNone(self.settle(yes(None), yes(None)), "都认为没有合适的")

    def test_adopted_answers_are_not_asked_again(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(watch, "CACHE", Path(d)), \
             mock.patch.object(watch, "ask", return_value=[{"k": 1, "id": 10, "sure": True, "reason": "标题一致"}, {"k": 5, "id": 10, "sure": True}]) as ask:
            for _ in range(2):
                self.assertEqual(watch.judge("match", "", [self.item], "id", watch.check_match), {1: (10, "标题一致")})
            self.assertEqual(ask.call_count, len(watch.MODELS), "第二次用留底")

    def test_doubtful_answers_are_not_asked_until_yes(self):
        """第一次没把握,第二次(换了口气)有把握:仍以第一次为准,留给人看"""
        first, later = [{"k": 1, "id": 10, "sure": False}], [{"k": 1, "id": 10, "sure": True}]
        n = len(watch.MODELS)
        with tempfile.TemporaryDirectory() as d, mock.patch.object(watch, "CACHE", Path(d)), mock.patch.object(watch, "ask", side_effect=[None] * n + [first] * n + [later] * n) as ask:
            run = lambda: watch.judge("match", "", [self.item], "id", watch.check_match)[1][0]  # noqa: E731
            self.assertIsNone(run(), "没收到回答")
            self.assertIsNone(run(), "收到了,但没把握")
            self.assertIsNone(run())
            self.assertEqual(ask.call_count, 2 * n, "没收到回答才重问;没把握的不重问")

    def test_skipping_ai_keeps_earlier_answers(self):
        """--no-ai:不再问,但以前的结论照用"""
        with tempfile.TemporaryDirectory() as d, mock.patch.object(watch, "CACHE", Path(d)), \
             mock.patch.object(watch, "ask", return_value=[{"k": 1, "id": 10, "sure": True, "reason": "标题一致"}]) as ask:
            watch.judge("match", "", [self.item], "id", watch.check_match)
            asked = ask.call_count
            got = watch.judge("match", "", [self.item, self.item | {"k": 2, "first": "2027-01-09"}], "id", watch.check_match, use_ai=False)
            self.assertEqual((got, ask.call_count), ({1: (10, "标题一致")}, asked), "问过的照用,没问过的没有结论")

    def test_marks_without_a_new_answer_stay(self):
        """跳过 AI、或 AI 没有回答时,文件里已有的标记不能被清掉;有了新结论才改"""
        old = {str(k): {"by": "ai", "at": "2026-12-01", "reason": "旧"} for k in (1, 2, 3)}
        live = {"once": [({"k": 4}, "只有一话")], "open": {"1"}}
        got = watch.merge_once(old, live, date(2026, 12, 24))
        self.assertEqual({k: v["reason"] for k, v in got.items()}, {"1": "旧", "4": "只有一话"}, "2 有了新结论,3 已不在列表里")

    def test_broken_reply_is_no_answer(self):
        for out in ("", "抱歉,无法判断", "[{坏的", '{"k":1}'):
            with mock.patch.object(watch.subprocess, "run", return_value=mock.Mock(stdout=out)):
                self.assertIsNone(watch.ask("m", "low", "x"))


if __name__ == "__main__":
    unittest.main()
