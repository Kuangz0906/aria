"""m0_qq_chain 里不联网的部分。样本全是虚构数据。"""

import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import m0_qq_chain as chain  # noqa: E402


class BuildUrlTest(unittest.TestCase):
    def test_purl_with_its_own_signature_is_used_as_is(self):
        url = chain.build_url(["https://cdn.example/"], "M500x.mp3?vkey=ZZZ", "ZZZ")
        self.assertEqual(url, "https://cdn.example/M500x.mp3?vkey=ZZZ")

    def test_vkey_is_appended_when_purl_has_none(self):
        url = chain.build_url(["https://cdn.example"], "M500x.mp3", "ZZZ")
        self.assertEqual(url, "https://cdn.example/M500x.mp3?vkey=ZZZ")

    def test_non_http_hosts_are_skipped_and_fallback_is_used(self):
        self.assertEqual(chain.build_url([], "a.mp3", "V"), chain.FALLBACK_CDN + "a.mp3?vkey=V")
        self.assertEqual(chain.build_url(["ftp://x/", "https://ok/"], "a.mp3", "V"), "https://ok/a.mp3?vkey=V")


class PickPlaylistTest(unittest.TestCase):
    def setUp(self):
        self.playlists = [
            SimpleNamespace(id=0, dirid=201, songnum=0),
            SimpleNamespace(id=715, dirid=0, songnum=42),
            SimpleNamespace(id=900, dirid=0, songnum=5),
        ]

    def test_takes_first_playlist_with_songs_when_unspecified(self):
        self.assertEqual(chain.pick_playlist(self.playlists, None).id, 715)

    def test_matches_by_id(self):
        self.assertEqual(chain.pick_playlist(self.playlists, 900).id, 900)

    def test_unknown_id_gives_none(self):
        self.assertIsNone(chain.pick_playlist(self.playlists, 123))


class AvailableQualitiesTest(unittest.TestCase):
    def test_lists_only_qualities_with_a_file_from_high_to_low(self):
        song = SimpleNamespace(file=SimpleNamespace(size_flac=0, size_320mp3=9_000_000, size_128mp3=3_000_000))
        self.assertEqual(chain.available_qualities(song), ["mp3_320", "mp3_128"])


class QrExtensionTest(unittest.TestCase):
    def test_follows_the_mimetype(self):
        self.assertEqual(chain.qr_extension("image/png"), ".png")
        self.assertEqual(chain.qr_extension("image/jpeg"), ".jpg")
        self.assertEqual(chain.qr_extension(""), ".png")


class RenderDocTest(unittest.TestCase):
    def test_failure_keeps_finished_steps_and_marks_the_rest_unexecuted(self):
        result = {
            "provider": "qq",
            "lib": "qqmusic-api-python 0.9.1",
            "login_type_requested": "mobile",
            "ok": False,
            "failed_step": "songs",
            "failed_reason": "没有找到歌单",
            "steps": {
                "login": {"ok": True, "reused": False, "musickey_len": 96, "key_expires_in_s": 7776000, "login_ms": 4100},
                "playlists": {"ok": True, "ms": 320, "created_count": 3, "fav_count": 1,
                              "created": [{"id": 715, "title": "SECRET_TITLE", "songnum": 42}]},
            },
        }
        doc = chain.render_doc(result)
        self.assertIn("| 2 歌单列表 | 通过 | 320 |", doc)
        self.assertIn("| 3 歌曲列表 | 失败 | - | 没有找到歌单 |", doc)
        self.assertIn("| 4 播放地址 | 未执行 |", doc)
        self.assertNotIn("SECRET_TITLE", doc)

    def test_success_renders_the_stream_evidence(self):
        probe = {"status": 206, "content_type": "audio/mpeg", "format": "mp3", "bytes_read": 65536, "ms": 210,
                 "accept_ranges": "bytes", "head_hex": "fffb9064"}
        result = {
            "lib": "x", "login_type_requested": "mobile", "ok": True, "total_ms": 9000, "steps": {
                "login": {"ok": True, "reused": False, "musickey_len": 96, "key_expires_in_s": 7776000, "login_ms": 4000},
                "account": {"ok": True, "svip": 0, "vip": 1, "music_level": 9},
                "playlists": {"ok": True, "ms": 300, "created_count": 3, "fav_count": 1, "created": []},
                "songs": {"ok": True, "ms": 1200, "source": "created", "pages": 1, "songs_per_sec": 35.0, "with_audio_file": 40},
                "stream": {"ok": True, "ms": 500, "attempts": [
                    {"quality": "flac", "purl_len": 0, "probe": {"format": "unknown"}},
                    {"quality": "mp3_320", "expiration_s": 7200, "probe": probe, "probe_cors": {"cors_allow_origin": None}}]},
                "cover_and_lyric": {"ok": True, "ms": 250, "cover": {"status": 200, "content_type": "image/jpeg", "format": "jpeg"},
                                    "lyric": {"lines": 60, "timestamped_lines": 45}},
            },
        }
        doc = chain.render_doc(result)
        self.assertIn("五步全部通过", doc)
        self.assertIn("音质 mp3_320，HTTP 206，audio/mpeg，文件头判定 mp3", doc)
        self.assertIn("CORS 头 无", doc)
        self.assertIn("歌词 45 行带时间戳", doc)
        self.assertNotIn("未执行", doc)


if __name__ == "__main__":
    unittest.main()
