"""mfr_qq_sidecar 的纯函数测试。不联网，不启动服务。样本都是虚构的。"""

import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import mfr_qq_sidecar as sidecar  # noqa: E402
import qqmusic_api as q  # noqa: E402
from pydantic import ValidationError  # noqa: E402


def make_file(flac=0, mp3_320=0, mp3_128=0):
    return SimpleNamespace(size_flac=flac, size_320mp3=mp3_320, size_128mp3=mp3_128, media_mid="media-1")


class ResolveQualityTest(unittest.TestCase):
    def test_auto_picks_lossless_when_present(self):
        song = SimpleNamespace(mid="rec0001", file=make_file(flac=30_000_000, mp3_320=9_000_000, mp3_128=3_000_000))
        self.assertEqual(sidecar.resolve_quality(song, "auto"), "lossless")

    def test_auto_falls_back_to_high_then_standard(self):
        high_only = SimpleNamespace(mid="rec0001", file=make_file(mp3_320=9_000_000, mp3_128=3_000_000))
        standard_only = SimpleNamespace(mid="rec0002", file=make_file(mp3_128=3_000_000))
        self.assertEqual(sidecar.resolve_quality(high_only, "auto"), "high")
        self.assertEqual(sidecar.resolve_quality(standard_only, "auto"), "standard")

    def test_explicit_high_falls_back_to_standard_when_320_missing(self):
        song = SimpleNamespace(mid="rec0001", file=make_file(mp3_128=3_000_000))
        self.assertEqual(sidecar.resolve_quality(song, "high"), "standard")

    def test_hires_maps_to_lossless(self):
        full = SimpleNamespace(mid="rec0001", file=make_file(flac=30_000_000, mp3_320=9_000_000, mp3_128=3_000_000))
        self.assertEqual(sidecar.resolve_quality(full, "hires"), "lossless")
        high_only = SimpleNamespace(mid="rec0002", file=make_file(mp3_320=9_000_000, mp3_128=3_000_000))
        self.assertEqual(sidecar.resolve_quality(high_only, "hires"), "high")

    def test_explicit_lossless_unavailable_falls_back_to_high(self):
        song = SimpleNamespace(mid="rec0001", file=make_file(mp3_320=9_000_000, mp3_128=3_000_000))
        self.assertEqual(sidecar.resolve_quality(song, "lossless"), "high")

    def test_explicit_standard_does_not_go_up_to_lossless(self):
        song = SimpleNamespace(mid="rec0001", file=make_file(flac=30_000_000))
        with self.assertRaises(sidecar.SidecarFailure) as caught:
            sidecar.resolve_quality(song, "standard")
        self.assertEqual(caught.exception.kind, "unplayable")
        self.assertEqual(caught.exception.extra, {"trackId": "rec0001"})

    def test_no_file_sizes_is_unplayable_failure_with_track_id(self):
        song = SimpleNamespace(mid="rec0009", file=make_file())
        with self.assertRaises(sidecar.SidecarFailure) as caught:
            sidecar.resolve_quality(song, "auto")
        failure = caught.exception
        self.assertEqual(failure.kind, "unplayable")
        self.assertEqual(failure.status, 422)
        self.assertEqual(failure.extra, {"trackId": "rec0009"})
        status, body = sidecar.failure_response(failure)
        self.assertEqual(status, 422)
        self.assertEqual(
            body,
            {"error": {"kind": "unplayable", "message": "曲目不可播放：rec0009", "trackId": "rec0009"}},
        )


class TrackPayloadTest(unittest.TestCase):
    def make_song(self, **overrides):
        fields = {
            "mid": "rec0001",
            "name": "录制曲目一",
            "status": 0,
            "interval": 214,
            "singer": [SimpleNamespace(name="录制歌手")],
            "album": SimpleNamespace(name="录制专辑"),
            "file": make_file(mp3_320=9_000_000, mp3_128=3_000_000),
            "cover_url": lambda size: f"https://fake.invalid/cover/rec0001.png?size={size}",
        }
        fields.update(overrides)
        return SimpleNamespace(**fields)

    def test_maps_fields_and_cover_size(self):
        payload = sidecar.track_payload(self.make_song(), order=2)
        self.assertEqual(
            payload,
            {
                "remoteId": "rec0001",
                "name": "录制曲目一",
                "artists": ["录制歌手"],
                "album": "录制专辑",
                "coverUrl": "https://fake.invalid/cover/rec0001.png?size=300",
                "durationMs": 214_000,
                "playable": True,
                "order": 2,
            },
        )

    def test_playable_flag_requires_status_zero_and_an_audio_file(self):
        self.assertTrue(sidecar.track_payload(self.make_song(), order=0)["playable"])
        self.assertFalse(sidecar.track_payload(self.make_song(status=1), order=0)["playable"])
        self.assertFalse(sidecar.track_payload(self.make_song(file=make_file()), order=0)["playable"])

    def test_is_playable_matches_the_listing_rule(self):
        self.assertTrue(sidecar.is_playable(self.make_song()))
        self.assertFalse(sidecar.is_playable(self.make_song(status=1)))
        self.assertFalse(sidecar.is_playable(self.make_song(file=make_file())))
        self.assertFalse(sidecar.is_playable(self.make_song(file=make_file(mp3_320=1), status=-1)))

    def test_remember_song_skips_empty_and_evicts_oldest(self):
        cache: dict[str, object] = {}
        sidecar.remember_song(cache, self.make_song(mid=""))
        self.assertEqual(cache, {})
        sidecar.remember_song(cache, self.make_song(mid="a"), limit=2)
        sidecar.remember_song(cache, self.make_song(mid="b"), limit=2)
        sidecar.remember_song(cache, self.make_song(mid="a"), limit=2)
        self.assertEqual(list(cache.keys()), ["a", "b"])
        sidecar.remember_song(cache, self.make_song(mid="c"), limit=2)
        self.assertEqual(list(cache.keys()), ["b", "c"])

    def test_artists_fall_back_when_no_names(self):
        for singers in ([], [SimpleNamespace(name="")], [SimpleNamespace(name="  ")]):
            with self.subTest(singers=singers):
                payload = sidecar.track_payload(self.make_song(singer=singers), order=0)
                self.assertEqual(payload["artists"], ["未知歌手"])

    def test_artists_skip_empty_names(self):
        singers = [SimpleNamespace(name="录制歌手"), SimpleNamespace(name=""), SimpleNamespace(name="合唱")]
        payload = sidecar.track_payload(self.make_song(singer=singers), order=1)
        self.assertEqual(payload["artists"], ["录制歌手", "合唱"])
        self.assertEqual(payload["order"], 1)


class ParsePlaylistIdTest(unittest.TestCase):
    def test_created(self):
        self.assertEqual(sidecar.parse_playlist_id("created:201:9001"), ("created", 201, 9001))

    def test_collected(self):
        self.assertEqual(sidecar.parse_playlist_id("collected:7001"), ("collected", 0, 7001))

    def test_malformed(self):
        for value in [
            "",
            "created",
            "created:201",
            "created:201:9001:extra",
            "created:abc:9001",
            "created:201:abc",
            "created:-1:9001",
            "collected",
            "collected:",
            "collected:abc",
            "collected:1:2",
            "other:1:2",
            ":201:9001",
        ]:
            with self.subTest(value=value):
                self.assertIsNone(sidecar.parse_playlist_id(value))


class BuildUrlTest(unittest.TestCase):
    def test_purl_with_its_own_signature_is_used_as_is(self):
        url = sidecar.build_url(["https://cdn.example/"], "M500x.mp3?vkey=ZZZ", "ZZZ")
        self.assertEqual(url, "https://cdn.example/M500x.mp3?vkey=ZZZ")

    def test_vkey_is_appended_when_purl_has_none(self):
        url = sidecar.build_url(["https://cdn.example"], "M500x.mp3", "ZZZ")
        self.assertEqual(url, "https://cdn.example/M500x.mp3?vkey=ZZZ")

    def test_non_http_hosts_are_skipped_and_fallback_is_used(self):
        self.assertEqual(sidecar.build_url([], "a.mp3", "V"), sidecar.FALLBACK_CDN + "a.mp3?vkey=V")
        self.assertEqual(
            sidecar.build_url(["ftp://x/", "https://ok/"], "a.mp3", "V"),
            "https://ok/a.mp3?vkey=V",
        )


class ClassifyExceptionTest(unittest.TestCase):
    def assertFailure(self, failure, kind, status):
        self.assertEqual(failure.kind, kind)
        self.assertEqual(failure.status, status)
        self.assertTrue(failure.message)

    def test_credential_invalid_is_not_logged_in(self):
        failure = sidecar.classify_exception(q.CredentialInvalidError("credential broken"))
        self.assertFailure(failure, "notLoggedIn", 401)

    def test_credential_expired_is_not_logged_in(self):
        failure = sidecar.classify_exception(q.CredentialExpiredError(code=1000))
        self.assertFailure(failure, "notLoggedIn", 401)
        self.assertEqual(failure.extra, {})

    def test_bad_credential_json_is_not_logged_in(self):
        for raw in ("{not-json", "[1,2]", '"text"'):
            with self.subTest(raw=raw):
                with self.assertRaises(ValidationError) as caught:
                    q.Credential.model_validate_json(raw)
                failure = sidecar.classify_exception(caught.exception)
                self.assertFailure(failure, "notLoggedIn", 401)

    def test_rate_limited(self):
        failure = sidecar.classify_exception(q.RatelimitedError(code=5000))
        self.assertFailure(failure, "rateLimited", 429)
        self.assertEqual(failure.extra, {"retryAfterMs": None})
        status, body = sidecar.failure_response(failure)
        self.assertEqual(status, 429)
        self.assertEqual(body["error"]["kind"], "rateLimited")
        self.assertIsNone(body["error"]["retryAfterMs"])

    def test_network_error_classes_become_network(self):
        errors = [
            q.NetworkError("offline secret detail"),
            q.TimeoutNetworkError("timeout secret detail"),
            q.HTTPError("gateway secret detail", 503),
            q.ApiDataError("payload secret detail"),
        ]
        for error in errors:
            with self.subTest(error=type(error).__name__):
                failure = sidecar.classify_exception(error)
                self.assertFailure(failure, "network", 502)
                self.assertNotIn("secret", failure.message)

    def test_other_cgi_error_keeps_only_the_numeric_code(self):
        error = q.CgiApiException("raw response SECRET-RAW", code=104401, data={"raw": "SECRET-RAW"})
        failure = sidecar.classify_exception(error)
        self.assertFailure(failure, "network", 502)
        self.assertIn("QQ 音乐接口返回错误", failure.message)
        self.assertIn("104401", failure.message)
        self.assertNotIn("SECRET-RAW", failure.message)
        self.assertEqual(failure.extra, {})

    def test_other_api_error_keeps_only_the_numeric_code(self):
        error = q.ApiException("raw SECRET-RAW", code=77, data={"raw": "SECRET-RAW"})
        failure = sidecar.classify_exception(error)
        self.assertFailure(failure, "network", 502)
        self.assertIn("QQ 音乐接口返回错误", failure.message)
        self.assertIn("77", failure.message)
        self.assertNotIn("SECRET-RAW", failure.message)

    def test_unknown_exception_is_internal_network_error(self):
        failure = sidecar.classify_exception(RuntimeError("secret boom"))
        self.assertFailure(failure, "network", 502)
        self.assertEqual(failure.message, "QQ 侧车内部错误")
        self.assertNotIn("secret", failure.message)

    def test_sidecar_failure_passes_through_unchanged(self):
        original = sidecar.unplayable_failure("rec0004")
        self.assertIs(sidecar.classify_exception(original), original)


class FailureResponseTest(unittest.TestCase):
    def test_unauthorized(self):
        failure = sidecar.SidecarFailure("network", "sidecar unauthorized", 401)
        self.assertEqual(
            sidecar.failure_response(failure),
            (401, {"error": {"kind": "network", "message": "sidecar unauthorized"}}),
        )

    def test_not_logged_in(self):
        status, body = sidecar.failure_response(q.CredentialInvalidError("bad"))
        self.assertEqual(status, 401)
        self.assertEqual(
            body,
            {"error": {"kind": "notLoggedIn", "message": sidecar.NOT_LOGGED_IN_MESSAGE}},
        )

    def test_unplayable_carries_track_id(self):
        status, body = sidecar.failure_response(sidecar.unplayable_failure("rec0004"))
        self.assertEqual(status, 422)
        self.assertEqual(
            body,
            {"error": {"kind": "unplayable", "message": "曲目不可播放：rec0004", "trackId": "rec0004"}},
        )

    def test_rate_limited_has_null_retry_after(self):
        status, body = sidecar.failure_response(q.RatelimitedError(code=5000))
        self.assertEqual(status, 429)
        self.assertEqual(body["error"]["kind"], "rateLimited")
        self.assertIn("retryAfterMs", body["error"])
        self.assertIsNone(body["error"]["retryAfterMs"])

    def test_network(self):
        status, body = sidecar.failure_response(q.NetworkError("offline"))
        self.assertEqual(status, 502)
        self.assertEqual(
            body,
            {"error": {"kind": "network", "message": sidecar.NETWORK_MESSAGE}},
        )


if __name__ == "__main__":
    unittest.main()
