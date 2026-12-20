"""browser-play 探针里不联网的部分。样本是虚构的页面回传记录。"""

import copy
import json
import sys
import tempfile
import unittest
import wave
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "tools" / "validate" / "browser-play"))

import serve  # noqa: E402


def played(advanced=1.9, seeked=True, seek_ms=420, outcome="playing"):
    record = {
        "metadata": {"outcome": "loadedmetadata", "duration": 245.0, "error": None},
        "playing": {"outcome": outcome, "ms": 310, "error": None},
        "progress": {"t1": 0.4, "t2": 1.3, "t3": 2.3, "advanced": advanced},
        "trace": ["loadstart@0", "loadedmetadata@180", "playing@310"],
        "progressEvents": 6,
        "state": {"readyState": 4, "networkState": 2, "bufferedEnd": 30.5},
    }
    if seeked:
        record["seek"] = {"outcome": "seeked", "ms": seek_ms, "target": 60, "currentTime": 60.05, "keptPlaying": True}
    return record


def stalled():
    return {
        "label": "x",
        "metadata": {"outcome": "loadedmetadata", "duration": 245.0, "error": None},
        "playing": {"outcome": "timeout", "ms": 12000, "error": None},
        "trace": ["loadstart@0", "loadedmetadata@150"],
        "progressEvents": 2,
        "state": {"readyState": 1, "networkState": 2, "bufferedEnd": 0.0},
    }


def results(direct=True, seek=True, https=True, cover_plain=True, cover_readable=False, fetch_ok=True, control=True):
    good = played(seeked=seek)
    return {
        "engine": "chrome",
        "userAgent": "TestBrowser/1",
        "visibility": "visible",
        "play": {
            "control_wav": played() if control else stalled(),
            "flac_http": copy.deepcopy(good) if direct else stalled(),
            "mp3_128_http": copy.deepcopy(good) if direct else stalled(),
            "flac_https": played(seeked=False) if https else stalled(),
            "mp3_128_https": played(seeked=False) if https else stalled(),
        },
        "images": {
            "cover_plain": {"outcome": "load" if cover_plain else "timeout", "width": 800 if cover_plain else 0},
            "cover_cors": {"outcome": "load" if cover_plain else "timeout", "width": 800 if cover_plain else 0, "corsReadable": cover_readable},
            "control_png": {"outcome": "load", "width": 1, "corsReadable": True},
        },
        "fetchCors": {"ok": fetch_ok, "status": 206} if fetch_ok else {"ok": False, "error": "TypeError: Failed to fetch"},
    }


class ControlWavTest(unittest.TestCase):
    def test_control_file_is_real_pcm_audio(self):
        data = serve.control_wav(seconds=1)
        with wave.open(__import__("io").BytesIO(data), "rb") as handle:
            self.assertEqual(handle.getnchannels(), 1)
            self.assertEqual(handle.getframerate(), 22050)
            self.assertEqual(handle.getnframes(), 22050)
            self.assertEqual(handle.getsampwidth(), 2)


class JudgeTest(unittest.TestCase):
    def test_playing_with_real_progress_passes(self):
        self.assertTrue(serve.judge_play(played()))

    def test_stalled_progress_fails(self):
        self.assertFalse(serve.judge_play(played(advanced=0.2)))

    def test_timeout_errors_and_missing_records_fail(self):
        self.assertFalse(serve.judge_play(played(outcome="timeout")))
        self.assertFalse(serve.judge_play(stalled()))
        self.assertFalse(serve.judge_play(None))
        self.assertFalse(serve.judge_seek(None))

    def test_seek_passes_only_when_it_lands_and_keeps_playing(self):
        self.assertTrue(serve.judge_seek(played()))
        wrong_spot = played()
        wrong_spot["seek"]["currentTime"] = 12.0
        self.assertFalse(serve.judge_seek(wrong_spot))
        stopped = played()
        stopped["seek"]["keptPlaying"] = False
        self.assertFalse(serve.judge_seek(stopped))


class DecideTest(unittest.TestCase):
    def test_everything_direct(self):
        text = "\n".join(serve.decide(serve.summarize(results(https=True, cover_readable=True))))
        self.assertIn("音频走直连", text)
        self.assertIn("拖动进度可用", text)
        self.assertIn("地址支持 https", text)
        self.assertIn("封面可以直连", text)
        self.assertIn("频谱分析不需要转发", text)

    def test_nothing_plays_means_relay(self):
        text = "\n".join(serve.decide(serve.summarize(results(direct=False, seek=False, https=False))))
        self.assertIn("音频须经本地服务转发", text)
        self.assertIn("拖动进度不可用", text)
        self.assertIn("混合内容", text)

    def test_cover_that_loads_but_is_not_readable_means_proxy(self):
        text = "\n".join(serve.decide(serve.summarize(results(cover_plain=True, cover_readable=False, fetch_ok=False))))
        self.assertIn("封面须经本地服务代理", text)
        self.assertIn("做频谱分析时须经本地服务转发", text)

    def test_cover_that_does_not_load_at_all(self):
        text = "\n".join(serve.decide(serve.summarize(results(cover_plain=False))))
        self.assertIn("连普通 `<img>` 都不行", text)

    def test_a_browser_that_cannot_play_the_control_is_not_evidence(self):
        lines = serve.decide(serve.summarize(results(direct=False, control=False)))
        self.assertEqual(len(lines), 1)
        self.assertIn("不构成证据", lines[0])

    def test_missing_tests_do_not_crash(self):
        summary = serve.summarize({"play": {}, "images": {}, "fetchCors": {}})
        self.assertFalse(summary["control_plays"])
        self.assertEqual(summary["audio_direct_levels"], [])
        self.assertTrue(serve.decide(summary))


class AddressShapeTest(unittest.TestCase):
    SHAPES = {
        "urls": {
            "flac": "http://cdn.example/F000fake.flac?<redacted len=27>",
            "mp3_128": "http://cdn.example/M500fake.mp3?<redacted len=27>",
        }
    }

    def test_levels_map_to_tests_and_https_swaps_the_scheme(self):
        self.assertEqual(serve.address_shape("flac_http", self.SHAPES), "http://cdn.example/F000fake.flac?<redacted len=27>")
        self.assertEqual(serve.address_shape("flac_https", self.SHAPES), "https://cdn.example/F000fake.flac?<redacted len=27>")
        self.assertEqual(serve.address_shape("mp3_128_https", self.SHAPES), "https://cdn.example/M500fake.mp3?<redacted len=27>")
        self.assertEqual(serve.address_shape("control_wav", self.SHAPES), "本机 /control.wav")
        self.assertEqual(serve.address_shape("flac_http", {"urls": {}}), "-")


class SanitizeRenderAndSaveTest(unittest.TestCase):
    CONFIG = {
        "song_mid": "00FAKE",
        "urls": {"flac": "http://cdn.example/F000fake.flac?vkey=SECRETSECRETSECRET&fromtag=1", "mp3_128": ""},
        "cover_url": "https://y.gtimg.cn/music/photo_new/T002R800x800M00000FAKE.jpg",
    }

    def test_shapes_never_carry_the_signature(self):
        _, shapes = serve.sanitize({"play": {}, "musickey": "SECRETKEY"}, self.CONFIG, 8803)
        self.assertNotIn("SECRETSECRETSECRET", str(shapes))
        self.assertIn("<redacted len=", shapes["urls"]["flac"])
        self.assertEqual(shapes["port"], 8803)
        self.assertEqual(shapes["song_mid"], "00FAKE")

    def test_secret_keys_in_the_payload_are_masked(self):
        cleaned, _ = serve.sanitize({"musickey": "SECRETKEY", "play": {}}, self.CONFIG, 8803)
        self.assertEqual(cleaned["musickey"], "<redacted>")

    def test_render_has_one_row_per_test_and_a_decision_per_target_browser(self):
        payload = results()
        payload["play"].pop("mp3_128_https")
        cleaned, shapes = serve.sanitize(payload, self.CONFIG, 8803)
        other = dict(payload, engine="zcode", userAgent="ZCode/1 Electron/44")
        doc = serve.render_doc({"engines": {"chrome": {"results": cleaned, "shapes": shapes}, "zcode": {"results": other, "shapes": shapes}}})
        for key in serve.PLAY_TESTS:
            self.assertIn(f"| {key} |", doc)
        self.assertIn("| mp3_128_https | - | 未执行 |", doc)
        self.assertIn("### chrome", doc)
        self.assertIn("封面须经本地服务代理", doc)
        query_len = len(self.CONFIG["urls"]["flac"].split("?", 1)[1])
        self.assertIn(f"| flac_https | https://cdn.example/F000fake.flac?<redacted len={query_len}> |", doc)
        self.assertIn("TestBrowser/1", doc)
        self.assertNotIn("vkey=SECRET", doc)
        self.assertIn("没有查明的异常", doc)

    def test_doc_says_so_when_no_target_browser_has_reported(self):
        cleaned, shapes = serve.sanitize(results(), self.CONFIG, 8803)
        doc = serve.render_doc({"engines": {"zcode": {"results": cleaned, "shapes": shapes}}})
        self.assertIn("还没有 Chrome 或 Edge 的结果", doc)

    def test_failed_tests_show_their_final_state(self):
        payload = results(direct=False)
        cleaned, shapes = serve.sanitize(payload, self.CONFIG, 8803)
        doc = serve.render_doc({"engines": {"chrome": {"results": cleaned, "shapes": shapes}}})
        self.assertIn("没播起来的测试", doc)
        self.assertIn("readyState 1", doc)

    def test_save_merges_engines_without_overwriting(self):
        original = (serve.OUT_DIR, serve.RESULT_PATH, serve.DOC_PATH)
        try:
            with tempfile.TemporaryDirectory() as tmp:
                serve.OUT_DIR = Path(tmp)
                serve.RESULT_PATH = Path(tmp) / "playability.json"
                serve.DOC_PATH = Path(tmp) / "playability.md"
                first = serve.save_result(dict(results(), engine="chrome"), self.CONFIG, 8803)
                second = serve.save_result(dict(results(direct=False, control=False), engine="edge"), self.CONFIG, 8803)
                self.assertEqual(sorted(first["engines"]), ["chrome"])
                self.assertEqual(sorted(second["engines"]), ["chrome", "edge"])
                on_disk = json.loads(serve.RESULT_PATH.read_text(encoding="utf-8"))
                self.assertTrue(on_disk["engines"]["chrome"]["results"]["play"]["flac_http"]["progress"]["advanced"] >= 0.9)
                self.assertNotIn("SECRETSECRETSECRET", serve.DOC_PATH.read_text(encoding="utf-8"))
        finally:
            serve.OUT_DIR, serve.RESULT_PATH, serve.DOC_PATH = original


if __name__ == "__main__":
    unittest.main()
