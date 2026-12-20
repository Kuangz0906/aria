"""m0_redact 的单元测试。样本全是虚构的凭证，形状仿照 qqmusic_api 的 Credential 导出。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import m0_redact as r  # noqa: E402

FAKE_CREDENTIAL = {
    "openid": "OPENID_XYZ",
    "refresh_token": "RT_XYZ",
    "access_token": "AT_XYZ",
    "expired_at": 1900000000,
    "musicid": 123456789,
    "musickey": "W_X_abcdef",
    "unionid": "",
    "str_musicid": "",
    "refresh_key": "RK_XYZ",
    "musickeyCreateTime": 1700000000,
    "keyExpiresIn": 7776000,
    "encryptUin": "EUIN_XYZ",
    "loginType": 1,
}

FAKE_VKEY = {
    "expiration": 7200,
    "data": [
        {
            "mid": "00abc",
            "filename": "M50000abc.mp3",
            "purl": "M50000abc.mp3?vkey=ZZZ",
            "vkey": "ZZZ",
            "ekey": "",
            "result": 0,
        }
    ],
}


class RedactCredentialTest(unittest.TestCase):
    def test_every_credential_field_is_masked(self):
        out = r.redact(FAKE_CREDENTIAL)
        for key in ("openid", "refresh_token", "access_token", "musicid", "musickey", "refresh_key", "encryptUin"):
            with self.subTest(key=key):
                self.assertEqual(out[key], "<redacted>")

    def test_empty_and_non_credential_fields_survive(self):
        out = r.redact(FAKE_CREDENTIAL)
        self.assertEqual(out["unionid"], "")
        self.assertEqual(out["expired_at"], 1900000000)
        self.assertEqual(out["musickeyCreateTime"], 1700000000)
        self.assertEqual(out["loginType"], 1)

    def test_no_secret_text_anywhere_in_the_output(self):
        rendered = str(r.redact(FAKE_CREDENTIAL))
        for secret in ("OPENID_XYZ", "RT_XYZ", "AT_XYZ", "123456789", "W_X_abcdef", "RK_XYZ", "EUIN_XYZ"):
            with self.subTest(secret=secret):
                self.assertNotIn(secret, rendered)

    def test_nested_dict_under_a_credential_key_is_masked(self):
        out = r.redact({"cookies": [{"value": "abc123", "domain": ".qq.com"}]})
        self.assertEqual(out["cookies"][0]["value"], "<redacted>")
        self.assertEqual(out["cookies"][0]["domain"], "<redacted>")

    def test_int_and_list_credential_values(self):
        self.assertEqual(r.redact({"musicid": 42})["musicid"], "<redacted>")
        self.assertEqual(r.redact({"musicid": 0})["musicid"], 0)
        self.assertEqual(r.redact({"uin": ["1", "2"]})["uin"], ["<redacted>", "<redacted>"])

    def test_key_matching_ignores_case_and_separators(self):
        self.assertEqual(r.redact({"MusicKey": "x"})["MusicKey"], "<redacted>")
        self.assertEqual(r.redact({"encrypt_uin": "x"})["encrypt_uin"], "<redacted>")

    def test_plain_data_is_untouched(self):
        data = {"name": "晴天", "songnum": 12, "list": [1, "a", None], "nested": {"ok": True}}
        self.assertEqual(r.redact(data), data)


class RedactSignatureTest(unittest.TestCase):
    def test_signature_keeps_its_length(self):
        out = r.redact(FAKE_VKEY)
        self.assertEqual(out["data"][0]["vkey"], "<redacted len=3>")
        self.assertEqual(out["data"][0]["purl"], f"<redacted len={len(FAKE_VKEY['data'][0]['purl'])}>")

    def test_signature_response_keeps_the_useful_fields(self):
        out = r.redact(FAKE_VKEY)
        self.assertEqual(out["expiration"], 7200)
        self.assertEqual(out["data"][0]["mid"], "00abc")
        self.assertEqual(out["data"][0]["result"], 0)
        self.assertEqual(out["data"][0]["ekey"], "")

    def test_empty_signature_stays_empty(self):
        self.assertEqual(r.redact({"vkey": ""})["vkey"], "")


class RedactUrlTest(unittest.TestCase):
    def test_query_is_removed_but_its_length_is_kept(self):
        query = "vkey=ABC123&fromtag=1"
        out = r.redact_url(f"https://host.qq.com/a/M500x.mp3?{query}")
        self.assertEqual(out, f"https://host.qq.com/a/M500x.mp3?<redacted len={len(query)}>")

    def test_url_without_query_is_unchanged(self):
        self.assertEqual(r.redact_url("https://host/a.jpg"), "https://host/a.jpg")

    def test_non_url_text_is_unchanged(self):
        self.assertEqual(r.redact_url("just text"), "just text")


class MaskUinTest(unittest.TestCase):
    def test_keeps_first_and_last_two_digits(self):
        self.assertEqual(r.mask_uin(123456789), "12*****89")

    def test_short_values_are_fully_masked(self):
        self.assertEqual(r.mask_uin(123), "<redacted>")
        self.assertEqual(r.mask_uin("1234"), "<redacted>")


class SniffTest(unittest.TestCase):
    def test_audio_formats(self):
        cases = [
            (b"ID3\x04\x00\x00\x00\x00\x00\x00", "mp3"),
            (b"\xff\xfb\x90\x64\x00" + b"\x00" * 11, "mp3"),
            (b"fLaC\x00\x00\x00\x22" + b"\x00" * 8, "flac"),
            (b"\x00\x00\x00\x20ftypM4A \x00" + b"\x00" * 4, "m4a"),
            (b"OggS\x00\x02\x00\x00" + b"\x00" * 8, "ogg"),
            (b"<!DOCTYPE html><html>", "unknown"),
            (b"", "unknown"),
        ]
        for head, expected in cases:
            with self.subTest(head=head[:8]):
                self.assertEqual(r.sniff_audio(head), expected)

    def test_image_formats(self):
        self.assertEqual(r.sniff_image(b"\xff\xd8\xff\xe0\x00\x10JFIF"), "jpeg")
        self.assertEqual(r.sniff_image(b"\x89PNG\r\n\x1a\n\x00\x00"), "png")
        self.assertEqual(r.sniff_image(b"<html>"), "unknown")


class CountLyricTest(unittest.TestCase):
    def test_counts_timestamped_lines_without_returning_text(self):
        text = "[ti:歌名]\n[ar:歌手]\n[00:01.50]第一句\n[00:05]第二句\n无时间轴的一行\n[01:02.250]第三句"
        out = r.count_lyric(text)
        self.assertEqual(out["lines"], 6)
        self.assertEqual(out["timestamped_lines"], 3)
        self.assertEqual(out["first_ms"], 1500)
        self.assertNotIn("第一句", str(out))

    def test_empty_lyric(self):
        self.assertEqual(r.count_lyric(""), {"lines": 0, "timestamped_lines": 0, "first_ms": None})


if __name__ == "__main__":
    unittest.main()
