"""M0 技术验证。浏览器可播性探针，对应 PLAN.md 的 S03。

用 data/m0 里已保存的凭证，为 S02 测过的那首歌取 FLAC 与 MP3 两档地址，在一个只监听回环地址的
页面上用真实的 `<audio>` 播放、拖动进度，并测封面的跨域读取。页面把结果回传，本脚本按浏览器分别
落盘，并生成证据文档 docs/m0/playability.md。

带签名的地址只经回环地址传给页面。不写访问日志，落盘的只有地址形态。

用法：
    uv run --project qq-bridge python tools/validate/browser-play/serve.py [--port 8803]
然后用浏览器打开 http://127.0.0.1:8803/?engine=<名字> 。无头模式加 &hold=1，配合 --dump-dom。
"""

from __future__ import annotations

import argparse
import asyncio
import io
import json
import math
import struct
import sys
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
sys.path.insert(0, str(REPO / "qq-bridge" / "src"))

from m0_qq_chain import build_url, redact_url  # noqa: E402
from m0_redact import redact  # noqa: E402

import qqmusic_api as q  # noqa: E402
from qqmusic_api.modules.song import SongFileInfo, SongFileType  # noqa: E402

LEVELS: list[tuple[str, SongFileType]] = [("flac", SongFileType.FLAC), ("mp3_128", SongFileType.MP3_128)]
PLAY_TESTS = ("control_wav", "flac_http", "mp3_128_http", "flac_https", "mp3_128_https")
# PRD §10 指定的浏览器。结论只从这些引擎的结果里推。
TARGET_ENGINES = ("chrome", "edge")
OUT_DIR = REPO / "data" / "m0"
RESULT_PATH = OUT_DIR / "playability.json"
DOC_PATH = REPO / "docs" / "m0" / "playability.md"
RESULT_READY = threading.Event()
# 1x1 的不透明 PNG，作同源图片的对照。
CONTROL_PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000141a9c1a2e70000000049454e44ae426082"
)


def control_wav(seconds: int = 4) -> bytes:
    """生成一段正弦波。同源的本机音频，用来排除"这个浏览器根本播不了音频"。"""
    rate = 22050
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(b"".join(struct.pack("<h", int(8000 * math.sin(2 * math.pi * 440 * i / rate))) for i in range(rate * seconds)))
    return buffer.getvalue()


async def resolve() -> dict[str, Any]:
    """取两档播放地址和封面地址。复用 S02 留下的凭证、歌单和歌曲。"""
    result = json.loads((OUT_DIR / "qq-result.json").read_text(encoding="utf-8"))
    credential = q.Credential.model_validate_json((OUT_DIR / "qq-credential.json").read_text(encoding="utf-8"))
    song_mid = result["steps"]["stream"]["song_mid"]
    songs_step = result["steps"]["songs"]

    async with q.Client(credential=credential, device_path=str(REPO / "qq-bridge" / ".device-cache")) as client:
        if songs_step["source"] == "fav":
            request = client.user.get_fav_song(credential.encrypt_uin, num=100, credential=credential)
        else:
            request = client.songlist.get_detail(songs_step["source_id"], num=100)
        async for page in request.paginate():
            break
        song = next((item for item in page.songs if item.mid == song_mid), None)
        if song is None:
            raise SystemExit(f"S02 测过的歌 {song_mid} 不在歌单第一页里")

        dispatch = await client.execute(client.song.get_cdn_dispatch())
        hosts = [item for item in (dispatch.sip or []) if item.startswith("http")]
        urls: dict[str, str] = {}
        for name, file_type in LEVELS:
            info = SongFileInfo(mid=song.mid, file_type=file_type, song_type=song.type, media_mid=song.file.media_mid)
            response = await client.execute(client.song.get_song_urls([info], file_type, credential=credential))
            entry = response.data[0] if response.data else None
            urls[name] = build_url(hosts, entry.purl, entry.vkey) if entry and entry.purl else ""
    return {"song_mid": song_mid, "urls": urls, "cover_url": song.cover_url(800)}


def judge_play(record: dict[str, Any] | None) -> bool:
    """一次播放测试算通过的条件。收到 playing 事件，且两秒内进度至少推进了 0.9 秒。"""
    record = record or {}
    playing = record.get("playing") or {}
    progress = record.get("progress") or {}
    return playing.get("outcome") == "playing" and progress.get("advanced", 0) >= 0.9


def judge_seek(record: dict[str, Any] | None) -> bool:
    """一次拖动测试算通过的条件。收到 seeked 事件，落点正确，并且还在播。"""
    seek = (record or {}).get("seek") or {}
    if seek.get("outcome") != "seeked" or not seek.get("keptPlaying"):
        return False
    return abs(float(seek.get("currentTime", -1)) - float(seek.get("target", -2))) < 1.0


def summarize(results: dict[str, Any]) -> dict[str, Any]:
    """把一个浏览器回传的原始记录归纳成几项事实。"""
    plays = results.get("play", {})
    images = results.get("images", {})
    return {
        "control_plays": judge_play(plays.get("control_wav")),
        "audio_direct_levels": [key for key in ("flac_http", "mp3_128_http") if judge_play(plays.get(key))],
        "seek": any(judge_seek(plays.get(key)) for key in ("flac_http", "mp3_128_http")),
        "https": {key: judge_play(plays.get(key)) for key in ("flac_https", "mp3_128_https") if key in plays},
        "cover_plain_loads": (images.get("cover_plain") or {}).get("outcome") == "load",
        "cover_cors_readable": (images.get("cover_cors") or {}).get("corsReadable") is True,
        "audio_fetch_cors": (results.get("fetchCors") or {}).get("ok") is True,
    }


def decide(summary: dict[str, Any]) -> list[str]:
    """由事实推出对后续切片有影响的决定。对照音频播不了时，这个浏览器的结果不构成证据。"""
    if not summary["control_plays"]:
        return ["这个浏览器连本机的对照音频都播不了。它的播放测试不构成证据，结论看 Chrome 与 Edge 的那一节。"]
    lines: list[str] = []
    direct = summary["audio_direct_levels"]
    if direct:
        lines.append(f"音频走直连。`<audio>` 能播放 {' 与 '.join(direct)}，并推进进度。")
    else:
        lines.append("音频须经本地服务转发。这个浏览器无法直接播放平台地址。")
    lines.append("拖动进度可用。平台地址支持 Range，拖动后继续播放。" if summary["seek"] else "拖动进度不可用，S40 需要经本地服务转发才能拖动。")
    if summary["https"] and all(summary["https"].values()):
        lines.append("地址支持 https。页面跑在 https 或打包后的安全上下文里也能直连。")
    elif summary["https"]:
        lines.append("地址不支持 https。页面一旦跑在 https 或打包后的安全上下文里，http 媒体会被当作混合内容拦截，届时须经本地服务转发。")
    if summary["cover_cors_readable"]:
        lines.append("封面可以直连。浏览器能跨域读取封面像素，贴图不会污染画布。")
    elif summary["cover_plain_loads"]:
        lines.append("封面须经本地服务代理。普通 `<img>` 能加载，但浏览器不允许跨域读像素，直接做贴图会失败。")
    else:
        lines.append("封面在浏览器里加载失败，连普通 `<img>` 都不行。必须经本地服务代理。")
    if summary["audio_fetch_cors"]:
        lines.append("脚本能跨域读取音频。频谱分析不需要转发。")
    else:
        lines.append("脚本不能跨域读取音频。做频谱分析时须经本地服务转发。")
    return lines


def _state_text(record: dict[str, Any]) -> str:
    state = record.get("state") or {}
    return (
        f"readyState {state.get('readyState', '-')}，networkState {state.get('networkState', '-')}，"
        f"已缓冲 {state.get('bufferedEnd', '-')} 秒，收到 {record.get('progressEvents', '-')} 次 progress"
    )


def address_shape(key: str, shapes: dict[str, Any]) -> str:
    """一个测试用的地址形态。测试名是"档位_协议"，地址按档位存。"""
    if key == "control_wav":
        return "本机 /control.wav"
    level, _, scheme = key.rpartition("_")
    shape = shapes.get("urls", {}).get(level, "-")
    if shape != "-" and scheme == "https":
        shape = "https://" + shape.split("://", 1)[-1]
    return shape


def render_doc(store: dict[str, Any]) -> str:
    """从各浏览器回传的记录生成证据文档。不含签名、歌单名、歌曲名与账号。"""
    engines = store.get("engines", {})
    lines = [
        "# M0 验证。浏览器可播性",
        "",
        "由 `tools/validate/browser-play/serve.py` 从真实浏览器回传的记录生成，不手写。不含签名、歌单名、歌曲名与账号。",
        "",
        "## 结论",
        "",
    ]
    targets = {name: entry for name, entry in engines.items() if name in TARGET_ENGINES}
    if not targets:
        lines.append("- 还没有 Chrome 或 Edge 的结果。下面的内容只是过程记录。")
    for name, entry in targets.items():
        lines.append(f"### {name}")
        lines.extend(f"- {line}" for line in decide(summarize(entry["results"])))
        lines.append("")
    lines += ["## 各浏览器的记录", ""]
    for name, entry in engines.items():
        results = entry["results"]
        shapes = entry["shapes"]
        plays = results.get("play", {})
        images = results.get("images", {})
        lines += [
            f"### {name}",
            "",
            f"| 项目 | 内容 |",
            "| --- | --- |",
            f"| User-Agent | {results.get('userAgent', '-')} |",
            f"| 页面可见性 | {results.get('visibility', '-')} |",
            f"| 测试页来源 | http://127.0.0.1:{shapes.get('port', '-')}，音频静音播放 |",
            f"| 歌曲 mid | {shapes.get('song_mid', '-')} |",
            "",
            "| 测试 | 地址形态 | 元数据 | 结果 | 起播 ms | 2 秒内进度推进 s | 拖动 |",
            "| --- | --- | --- | --- | --- | --- | --- |",
        ]
        for key in PLAY_TESTS:
            record = plays.get(key)
            if record is None:
                lines.append(f"| {key} | - | 未执行 | - | - | - | - |")
                continue
            meta = record.get("metadata") or {}
            progress = record.get("progress") or {}
            seek = record.get("seek") or {}
            duration = f"时长 {float(meta['duration']):.0f}s" if meta.get("duration") is not None else "时长未知"
            outcome = (record.get("playing") or {}).get("outcome", "-")
            if meta.get("outcome") == "error":
                outcome = f"加载出错 {meta['error']}"
            seek_text = "-"
            if seek.get("outcome"):
                seek_text = (
                    f"{seek['outcome']}，{seek.get('ms', '-')} ms，落点 {float(seek.get('currentTime') or 0):.1f}s，"
                    f"{'继续播放' if seek.get('keptPlaying') else '停止'}"
                )
            address = address_shape(key, shapes)
            lines.append(
                f"| {key} | {address} | {meta.get('outcome', '-')}，{duration} | {outcome} | "
                f"{(record.get('playing') or {}).get('ms', '-')} | {progress.get('advanced', '-')} | {seek_text} |"
            )
        lines += ["", "封面与跨域。", "", "| 测试 | 结果 |", "| --- | --- |"]
        for key, label in (("cover_plain", "封面，普通 img"), ("cover_cors", "封面，crossOrigin 读像素"), ("control_png", "对照图片，同源读像素")):
            record = images.get(key) or {}
            extra = f"，宽 {record.get('width')} px，{record.get('ms')} ms" if record.get("outcome") == "load" else ""
            if key != "cover_plain":
                extra += "，像素可读" if record.get("corsReadable") else "，像素不可读"
            lines.append(f"| {label} | {record.get('outcome', '未执行')}{extra} |")
        fetch = results.get("fetchCors") or {}
        lines.append(f"| 脚本跨域 fetch 音频 | {'成功，HTTP ' + str(fetch.get('status')) if fetch.get('ok') else '失败，' + str(fetch.get('error', '-'))} |")
        stalled = [key for key in PLAY_TESTS if key in plays and not judge_play(plays[key])]
        if stalled:
            lines += ["", "没播起来的测试，结束时的状态。", ""]
            for key in stalled:
                lines.append(f"- {key}：{_state_text(plays[key])}。事件：{'，'.join((plays[key].get('trace') or [])[::2][:14])}")
        lines.append("")
    lines += [
        "## 说明",
        "",
        "- 自动化运行时音频静音。解码与进度推进照常，只是不送到扬声器。",
        "- 对照组是本机生成的一段正弦波。它播不了，说明问题在浏览器环境而不在平台地址。",
        "- https 测试是把同一地址的协议换成 https 再播，用来判断打包后能否继续直连。",
        "- 有一处没有查明的异常。最早一次在内置浏览器里的运行，四个平台音频测试都在拿到元数据后等不到起播而超时。"
        "之后在内置浏览器里又跑了 3 次（含全新标签页），结果与上表一致，没有复现。上表是最后一次运行的记录。",
        "",
    ]
    return "\n".join(lines)


def sanitize(payload: dict[str, Any], config: dict[str, Any], port: int) -> tuple[dict[str, Any], dict[str, Any]]:
    """回传记录只保留地址形态。签名不落盘。"""
    shapes = {
        "port": port,
        "song_mid": config.get("song_mid"),
        "urls": {key: redact_url(value) for key, value in (config.get("urls") or {}).items()},
        "cover_url": redact_url(config.get("cover_url", "")),
    }
    return redact(payload), shapes


def save_result(payload: dict[str, Any], config: dict[str, Any], port: int) -> dict[str, Any]:
    """按浏览器合并结果，落盘并重新生成文档。"""
    store = json.loads(RESULT_PATH.read_text(encoding="utf-8")) if RESULT_PATH.exists() else {"engines": {}}
    cleaned, shapes = sanitize(payload, config, port)
    store["engines"][str(cleaned.get("engine") or "unknown")] = {"results": cleaned, "shapes": shapes}
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    DOC_PATH.parent.mkdir(parents=True, exist_ok=True)
    RESULT_PATH.write_text(json.dumps(store, ensure_ascii=False, indent=2), encoding="utf-8")
    DOC_PATH.write_text(render_doc(store), encoding="utf-8")
    RESULT_READY.set()
    return store


class Handler(BaseHTTPRequestHandler):
    config: dict[str, Any] = {}
    port = 0

    def log_message(self, *args: Any) -> None:  # noqa: D102
        return  # 地址里带签名，不记录访问日志。

    def _send(self, code: int, body: bytes, content_type: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code: int, value: Any) -> None:
        self._send(code, json.dumps(value, ensure_ascii=True).encode("utf-8"), "application/json; charset=utf-8")

    def _send_audio(self, body: bytes) -> None:
        """对照音频要和平台地址处于同一条件，所以支持 Range。否则浏览器没法在它上面拖动。"""
        start, end, status = 0, len(body) - 1, 200
        range_header = self.headers.get("Range") or ""
        if range_header.startswith("bytes="):
            first, _, last = range_header[6:].partition("-")
            if first.isdigit():
                start = min(int(first), end)
                end = min(int(last), end) if last.isdigit() else end
                status = 206
        self.send_response(status)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{len(body)}")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body[start : end + 1])

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html"):
            self._send(200, (HERE / "index.html").read_bytes(), "text/html; charset=utf-8")
        elif path == "/config":
            self._json(200, self.config)
        elif path == "/control.wav":
            self._send_audio(control_wav())
        elif path == "/control.png":
            self._send(200, CONTROL_PNG, "image/png")
        elif path == "/hold":
            RESULT_READY.clear()  # 每个页面各自等自己的结果，不能沿用上一轮留下的标志。
            RESULT_READY.wait(timeout=75)  # 无头模式靠它把 load 事件压后到结果回传之后。
            self._send(200, CONTROL_PNG, "image/png")
        else:
            self._send(404, b"not found", "text/plain; charset=utf-8")

    def do_POST(self) -> None:  # noqa: N802
        if self.path.split("?", 1)[0] != "/result":
            self._send(404, b"not found", "text/plain; charset=utf-8")
            return
        length = int(self.headers.get("Content-Length") or 0)
        payload = json.loads(self.rfile.read(length) or b"{}")
        store = save_result(payload, self.config, self.port)
        print(json.dumps({"status": "result-saved", "engine": payload.get("engine"), "engines": sorted(store["engines"])}, ensure_ascii=True), flush=True)
        self._json(200, {"ok": True})


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="M0 技术验证。浏览器可播性探针。")
    parser.add_argument("--port", type=int, default=8803)
    parser.add_argument("--render-only", action="store_true", help="不联网。用 data/m0 里已保存的结果重新生成证据文档")
    args = parser.parse_args(argv)
    if args.render_only:
        store = json.loads(RESULT_PATH.read_text(encoding="utf-8"))
        DOC_PATH.write_text(render_doc(store), encoding="utf-8")
        print(json.dumps({"status": "rendered", "doc": str(DOC_PATH), "engines": sorted(store.get("engines", {}))}, ensure_ascii=True), flush=True)
        return 0
    Handler.config = asyncio.run(resolve())
    Handler.port = args.port
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(json.dumps({"status": "serving", "url": f"http://127.0.0.1:{args.port}/", "levels": sorted(k for k, v in Handler.config["urls"].items() if v)}, ensure_ascii=True), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
