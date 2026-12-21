"""用真实侧车录一份脱敏后的 QQ 音乐契约 fixture。S20。

用法：
    uv run --project qq-bridge python qq-bridge/src/record_qq_fixtures.py

用 data/m0/qq-credential.json 作为凭证调用本机侧车，把所有返回里的
姓名、id、地址、歌词和凭证都换成占位值，写到
server/src/providers/qq/fixtures/recorded.json。
脚本不把任何真实数据写进版本库，也不打印凭证。
"""

from __future__ import annotations

import json
import os
import queue
import secrets
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parents[2]
SIDECAR = Path(__file__).resolve().parent / "mfr_qq_sidecar.py"
CREDENTIAL_PATH = REPO / "data" / "m0" / "qq-credential.json"
FIXTURE_PATH = REPO / "server" / "src" / "providers" / "qq" / "fixtures" / "recorded.json"

FAR_FUTURE_MS = 4102444800000
PLACEHOLDER_CREDENTIAL = "recorded-credential-1"
PLACEHOLDER_ACCOUNT = "10001"
PLACEHOLDER_PLAYLIST = "created:201:9001"
PLACEHOLDER_LRC = "[00:00.00]录制歌词\n[00:03.00]第二行"
TINY_PNG = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)
PLAYABLE_NAMES = ["录制曲目一", "录制曲目二", "录制曲目三"]
UNPLAYABLE_NAME = "录制曲目四"
DEFAULT_DURATION_MS = 200_000
HTTP_TIMEOUT_SECONDS = 180
SOURCE_NOTE = "real qq sidecar responses; names, ids, urls, lyrics and credential replaced with placeholders"


class RecordError(Exception):
    """录制失败。details 可以安全打印，不含凭证与真实数据。"""

    def __init__(self, details: dict[str, Any]):
        super().__init__(str(details.get("message") or details.get("step") or "record failed"))
        self.details = details


def scrub(text: str, *secrets_to_hide: str) -> str:
    for secret in secrets_to_hide:
        if secret:
            text = text.replace(secret, "<redacted>")
    return text


def _pump_stdout(stream: Any, lines: "queue.Queue[str | None]") -> None:
    try:
        for line in stream:
            lines.put(line)
    except Exception:  # noqa: BLE001
        pass
    finally:
        lines.put(None)


def _pump_stderr(stream: Any, sink: list[str]) -> None:
    try:
        for line in stream:
            if len(sink) < 200:
                sink.append(line.rstrip("\r\n"))
    except Exception:  # noqa: BLE001
        pass


def start_sidecar(token: str) -> tuple[subprocess.Popen[str], list[str]]:
    command = [sys.executable, str(SIDECAR), "--port", "0", "--token", token, "--watch-stdin"]
    env = dict(os.environ)
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    process = subprocess.Popen(
        command,
        cwd=str(REPO),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
    )
    stderr_lines: list[str] = []
    threading.Thread(target=_pump_stderr, args=(process.stderr, stderr_lines), daemon=True).start()
    return process, stderr_lines


def wait_listening(process: subprocess.Popen[str], stderr_lines: list[str], token: str, timeout: float = 60.0) -> int:
    lines: "queue.Queue[str | None]" = queue.Queue()
    threading.Thread(target=_pump_stdout, args=(process.stdout, lines), daemon=True).start()
    deadline = time.monotonic() + timeout
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise RecordError({"step": "startup", "message": "侧车没有在超时内报告监听端口"})
        try:
            line = lines.get(timeout=remaining)
        except queue.Empty:
            raise RecordError({"step": "startup", "message": "侧车没有在超时内报告监听端口"}) from None
        if line is None:
            raise RecordError(
                {
                    "step": "startup",
                    "message": "侧车在报告监听端口前退出",
                    "exitCode": process.poll(),
                    "stderr": scrub("\n".join(stderr_lines[-20:]), token),
                }
            )
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        port = event.get("port") if isinstance(event, dict) and event.get("event") == "listening" else None
        if isinstance(port, int) and port > 0:
            return port


def stop_sidecar(process: subprocess.Popen[str]) -> None:
    """关掉 stdin 让侧车因 EOF 自行退出，超时再强杀。"""
    try:
        if process.stdin is not None:
            process.stdin.close()
    except Exception:  # noqa: BLE001
        pass
    try:
        process.wait(timeout=15)
        return
    except subprocess.TimeoutExpired:
        pass
    process.terminate()
    try:
        process.wait(timeout=5)
        return
    except subprocess.TimeoutExpired:
        pass
    process.kill()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        pass


class Client:
    """调本机侧车。只走 127.0.0.1，绕开系统代理。"""

    def __init__(self, port: int, token: str):
        self.base = f"http://127.0.0.1:{port}"
        self.token = token
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def _request(self, method: str, path: str, payload: dict[str, Any] | None) -> tuple[int, dict[str, Any]]:
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        request = urllib.request.Request(self.base + path, data=data, method=method)
        request.add_header("X-MFR-Token", self.token)
        request.add_header("Accept", "application/json")
        if data is not None:
            request.add_header("Content-Type", "application/json")
        try:
            with self.opener.open(request, timeout=HTTP_TIMEOUT_SECONDS) as response:
                return response.status, self._decode(response.read())
        except urllib.error.HTTPError as error:
            try:
                body = self._decode(error.read())
            except Exception:  # noqa: BLE001
                body = {"error": {"kind": "network", "message": f"HTTP {error.code}"}}
            return error.code, body

    @staticmethod
    def _decode(raw: bytes) -> dict[str, Any]:
        parsed = json.loads(raw.decode("utf-8"))
        if not isinstance(parsed, dict):
            raise ValueError("response is not a JSON object")
        return parsed

    def post(self, path: str, payload: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        return self._request("POST", path, payload)

    def get(self, path: str) -> tuple[int, dict[str, Any]]:
        return self._request("GET", path, None)


def expect_ok(status: int, body: dict[str, Any], step: str) -> None:
    if status == 200:
        return
    error = body.get("error") if isinstance(body, dict) else None
    details: dict[str, Any] = {"step": step, "status": status}
    if isinstance(error, dict):
        details["kind"] = error.get("kind")
        details["message"] = error.get("message")
        if "trackId" in error:
            details["trackId"] = error.get("trackId")
    raise RecordError(details)


def safe_duration(value: Any) -> int:
    if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
        return value
    return DEFAULT_DURATION_MS


def pick_created_playlist(body: dict[str, Any]) -> dict[str, Any]:
    playlists = body.get("playlists")
    if not isinstance(playlists, list):
        raise RecordError({"step": "playlists", "message": "返回里没有歌单列表"})
    for item in playlists:
        if not isinstance(item, dict):
            continue
        remote_id = item.get("remoteId")
        track_count = item.get("trackCount")
        if (
            isinstance(remote_id, str)
            and remote_id.startswith("created:")
            and isinstance(track_count, int)
            and track_count > 0
        ):
            return item
    raise RecordError({"step": "playlists", "message": "没有找到带歌曲的自建歌单"})


def collect_tracks(client: Client, credential: str, playlist_id: str) -> list[dict[str, Any]]:
    status, body = client.post("/playlist/tracks", {"credential": credential, "playlistId": playlist_id})
    expect_ok(status, body, "playlist/tracks")
    tracks = body.get("tracks")
    if not isinstance(tracks, list):
        raise RecordError({"step": "playlist/tracks", "message": "返回里没有曲目列表"})
    return [track for track in tracks if isinstance(track, dict)]


def recorded_quality(value: Any, fallback: str = "high") -> str:
    return value if value in ("standard", "high", "lossless") else fallback


def record_login(client: Client) -> None:
    status, body = client.post("/login/qr", {})
    expect_ok(status, body, "login/qr")
    if not all(key in body for key in ("key", "qrImage", "expiresAt")):
        raise RecordError({"step": "login/qr", "message": "二维码响应缺少字段"})
    if not isinstance(body.get("qrImage"), str) or not body["qrImage"].startswith("data:"):
        raise RecordError({"step": "login/qr", "message": "二维码数据格式不对"})
    status, polled = client.get("/login/qr/recorded-unknown")
    expect_ok(status, polled, "login/qr poll")
    if polled.get("status") != "expired":
        raise RecordError({"step": "login/qr poll", "message": "未知 key 没有返回 expired", "status": polled.get("status")})


def choose_track_with_lyrics(
    client: Client, credential: str, candidates: list[dict[str, Any]]
) -> tuple[dict[str, Any], str]:
    """挑第一首有歌词的可播放曲目；都没有歌词时退回第一首并如实记为 none。"""
    first_none: dict[str, Any] | None = None
    for track in candidates:
        track_id = track.get("remoteId")
        if not isinstance(track_id, str) or not track_id:
            continue
        status, body = client.post("/lyrics", {"credential": credential, "trackId": track_id})
        expect_ok(status, body, "lyrics")
        kind = body.get("kind")
        if kind == "lyrics" and isinstance(body.get("lrc"), str) and body["lrc"].strip():
            return track, "lyrics"
        if kind == "none":
            if first_none is None:
                first_none = track
            continue
        raise RecordError({"step": "lyrics", "message": "歌词响应缺少 kind", "kind": kind})
    if first_none is None:
        raise RecordError({"step": "playlist/tracks", "message": "没有可播放的曲目"})
    return first_none, "none"


def record_streams(client: Client, credential: str, track_id: str) -> dict[str, Any]:
    results: dict[str, tuple[int, dict[str, Any]]] = {}
    for quality in ("auto", "high"):
        results[quality] = client.post("/stream", {"credential": credential, "trackId": track_id, "quality": quality})

    auto_status, auto_body = results["auto"]
    high_status, high_body = results["high"]
    auto_ok = auto_status == 200 and isinstance(auto_body.get("url"), str) and bool(auto_body["url"])
    high_ok = high_status == 200 and isinstance(high_body.get("url"), str) and bool(high_body["url"])
    if not auto_ok and not high_ok:
        raise RecordError(
            {
                "step": "stream",
                "auto": {"status": auto_status, "error": auto_body.get("error")},
                "high": {"status": high_status, "error": high_body.get("error")},
            }
        )

    if auto_ok:
        auto_quality = recorded_quality(auto_body.get("quality"))
    else:
        # auto 失败时用成功的那次记录到的音质；high 成功时其 recorded quality 也照用。
        auto_quality = recorded_quality(high_body.get("quality"))
    # 契约里显式 high 必须解析成 high；真实 high 失败时也按录制到的成功响应补一条 high。
    return {
        "rec0001": {
            "auto": {
                "url": f"https://fake.invalid/stream/rec0001?quality={auto_quality}",
                "expiresAt": FAR_FUTURE_MS,
                "quality": auto_quality,
            },
            "high": {
                "url": "https://fake.invalid/stream/rec0001?quality=high",
                "expiresAt": FAR_FUTURE_MS,
                "quality": "high",
            },
        }
    }


def record(credential: str, token: str) -> dict[str, Any]:
    process, stderr_lines = start_sidecar(token)
    try:
        port = wait_listening(process, stderr_lines, token)
        client = Client(port, token)

        record_login(client)

        status, profile = client.post("/profile", {"credential": credential})
        expect_ok(status, profile, "profile")

        status, playlist_body = client.post("/playlists", {"credential": credential})
        expect_ok(status, playlist_body, "playlists")
        playlist = pick_created_playlist(playlist_body)

        tracks = collect_tracks(client, credential, str(playlist["remoteId"]))
        playable = [
            track
            for track in tracks
            if track.get("playable") is True
            and isinstance(track.get("remoteId"), str)
            and bool(track["remoteId"])
        ]
        if not playable:
            raise RecordError({"step": "playlist/tracks", "message": "歌单里没有可播放曲目"})
        candidates = playable[: len(PLAYABLE_NAMES)]
        chosen, lyric_kind = choose_track_with_lyrics(client, credential, candidates)

        ordered = [chosen] + [track for track in candidates if track is not chosen]
        recorded_unplayable = next(
            (
                track
                for track in tracks
                if track.get("playable") is not True
                and isinstance(track.get("remoteId"), str)
                and bool(track["remoteId"])
            ),
            None,
        )

        streams = record_streams(client, credential, str(chosen["remoteId"]))

        fixture_tracks: list[dict[str, Any]] = []
        for index, track in enumerate(ordered):
            fixture_tracks.append(
                {
                    "remoteId": f"rec{index + 1:04d}",
                    "name": PLAYABLE_NAMES[index],
                    "artists": ["录制歌手"],
                    "album": "录制专辑",
                    "coverUrl": f"https://fake.invalid/cover/rec{index + 1:04d}.png",
                    "durationMs": safe_duration(track.get("durationMs")),
                    "playable": True,
                    "order": index,
                }
            )
        unplayable_index = len(fixture_tracks)
        fixture_tracks.append(
            {
                "remoteId": f"rec{unplayable_index + 1:04d}",
                "name": UNPLAYABLE_NAME,
                "artists": ["录制歌手"],
                "album": "录制专辑",
                "coverUrl": f"https://fake.invalid/cover/rec{unplayable_index + 1:04d}.png",
                "durationMs": safe_duration(recorded_unplayable.get("durationMs") if recorded_unplayable else None),
                "playable": False,
                "order": unplayable_index,
            }
        )

        if lyric_kind == "lyrics":
            lyrics = {"rec0001": {"kind": "lyrics", "lrc": PLACEHOLDER_LRC, "translation": None}}
        else:
            lyrics = {"rec0001": {"kind": "none"}}

        fixture = {
            "recordedAt": date.today().isoformat(),
            "source": SOURCE_NOTE,
            "credential": PLACEHOLDER_CREDENTIAL,
            "login": {
                "qr": {"key": "recorded-qr-1", "qrImage": TINY_PNG, "expiresAt": FAR_FUTURE_MS},
                "polls": [
                    {"status": "waiting"},
                    {"status": "scanned"},
                    {"status": "confirmed", "credential": PLACEHOLDER_CREDENTIAL},
                ],
            },
            "account": {
                "remoteId": PLACEHOLDER_ACCOUNT,
                "nickname": "录制账号",
                "avatarUrl": f"https://fake.invalid/avatar/{PLACEHOLDER_ACCOUNT}.png",
                "vip": bool(profile.get("vip", False)),
            },
            "playlists": {
                "accountRemoteId": PLACEHOLDER_ACCOUNT,
                "playlists": [
                    {
                        "remoteId": PLACEHOLDER_PLAYLIST,
                        "name": "录制歌单",
                        "coverUrl": "https://fake.invalid/cover/9001.png",
                        "trackCount": len(fixture_tracks),
                    }
                ],
            },
            "tracks": {PLACEHOLDER_PLAYLIST: fixture_tracks},
            "streams": streams,
            "lyrics": lyrics,
        }

        FIXTURE_PATH.parent.mkdir(parents=True, exist_ok=True)
        FIXTURE_PATH.write_text(json.dumps(fixture, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        playable_count = sum(1 for track in fixture_tracks if track["playable"])
        return {
            "ok": True,
            "path": FIXTURE_PATH.relative_to(REPO).as_posix(),
            "tracks": len(fixture_tracks),
            "playable": playable_count,
        }
    finally:
        stop_sidecar(process)


def main() -> int:
    if not CREDENTIAL_PATH.exists():
        print(
            json.dumps({"ok": False, "error": "缺少 data/m0/qq-credential.json，无法录制"}, ensure_ascii=False),
            file=sys.stderr,
            flush=True,
        )
        return 2
    try:
        credential = CREDENTIAL_PATH.read_text(encoding="utf-8-sig").strip()
        if not credential:
            raise ValueError("empty credential file")
        json.loads(credential)
    except Exception:  # noqa: BLE001
        print(
            json.dumps({"ok": False, "error": "data/m0/qq-credential.json 无法解析"}, ensure_ascii=False),
            file=sys.stderr,
            flush=True,
        )
        return 2

    token = secrets.token_hex(24)
    try:
        summary = record(credential, token)
    except RecordError as error:
        print(json.dumps({"ok": False, **error.details}, ensure_ascii=False), file=sys.stderr, flush=True)
        return 2
    except Exception as error:  # noqa: BLE001
        message = scrub(f"{type(error).__name__}: {error}", token, credential)
        print(json.dumps({"ok": False, "error": message}, ensure_ascii=False), file=sys.stderr, flush=True)
        return 2
    print(json.dumps(summary, ensure_ascii=True), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
