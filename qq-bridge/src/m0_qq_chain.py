"""M0 技术验证。QQ 音乐全链路，对应 PLAN.md 的 S02。

五步：扫码登录，歌单列表，歌曲列表，播放地址，封面与歌词。

每一步向 stdout 打一行脱敏后的 JSON 事件，并追加到 data/m0/qq-events.jsonl。
凭证只写进 data/，这个目录不进版本库。脚本不下载，不保存音频。

用法：
    uv run --project qq-bridge python qq-bridge/src/m0_qq_chain.py [--login-type mobile|qq|wx]

退出码：0 全部通过。2 某一步失败。3 二维码过期。4 用户拒绝登录。
"""

from __future__ import annotations

import argparse
import asyncio
import json
import mimetypes
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))

from m0_redact import (  # noqa: E402
    count_lyric,
    mask_uin,
    redact,
    redact_url,
    sniff_audio,
    sniff_image,
)

import qqmusic_api as q  # noqa: E402
from qqmusic_api.models.login import QRCodeLoginEvents, QRLoginType  # noqa: E402
from qqmusic_api.modules.login_utils import QRCodeLoginSession  # noqa: E402
from qqmusic_api.modules.song import SongFileInfo, SongFileType  # noqa: E402

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/138.0.0.0 Safari/537.36"
)
# 模拟浏览器页面的来源，用来探测防盗链。取值与开发态的前端一致。
LOCAL_ORIGIN = "http://127.0.0.1:5173"
# 音质从高到低试。每档对应歌曲 file 里的一个大小字段，为 0 表示没有这个文件。
QUALITIES: list[tuple[str, SongFileType, str]] = [
    ("flac", SongFileType.FLAC, "size_flac"),
    ("mp3_320", SongFileType.MP3_320, "size_320mp3"),
    ("mp3_128", SongFileType.MP3_128, "size_128mp3"),
]
FALLBACK_CDN = "https://isure.stream.qqmusic.qq.com/"
PROBE_BYTES = 65536
LONG_TOKEN = re.compile(r"[A-Za-z0-9_\-]{24,}")
STEP_NAMES = {"login": "1 扫码登录", "account": "1b 账号权益", "playlists": "2 歌单列表",
              "songs": "3 歌曲列表", "stream": "4 播放地址", "cover_and_lyric": "5 封面与歌词"}


class ChainError(Exception):
    """某一步失败。code 是退出码。"""

    def __init__(self, step: str, message: str, code: int = 2):
        super().__init__(message)
        self.step = step
        self.message = message
        self.code = code


class Events:
    """把事件同时写到 stdout 和本地日志。所有字段先脱敏。"""

    def __init__(self, log_path: Path):
        self.log_path = log_path
        self.started = time.perf_counter()

    def emit(self, step: str, status: str, **data: Any) -> None:
        event = {
            "step": step,
            "status": status,
            "t_ms": round((time.perf_counter() - self.started) * 1000),
            **redact(data),
        }
        line = json.dumps(event, ensure_ascii=True)
        print(line, flush=True)
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        with self.log_path.open("a", encoding="utf-8") as handle:
            handle.write(line + "\n")

    def elapsed_ms(self) -> int:
        return round((time.perf_counter() - self.started) * 1000)


def safe_error(error: BaseException) -> str:
    """把异常变成一行可以写进日志的文字。抹掉长得像令牌的片段。"""
    text = f"{type(error).__name__}: {error}"
    return LONG_TOKEN.sub("<token>", text)[:300]


def probe_http(url: str, sniff: Any, *, origin: bool = False) -> dict[str, Any]:
    """对地址发一次浏览器式的媒体请求，读开头若干字节就丢掉。

    默认带上页面的 Referer，和 `<audio>` 播放时浏览器发出的请求一致。
    origin 为真时额外带 Origin 头，用响应里有没有 CORS 头来判断跨域脚本能否读取。
    """
    headers = {"User-Agent": USER_AGENT, "Accept": "*/*", "Referer": f"{LOCAL_ORIGIN}/"}
    if origin:
        headers["Origin"] = LOCAL_ORIGIN
    headers["Range"] = f"bytes=0-{PROBE_BYTES - 1}"
    request = urllib.request.Request(url, headers=headers)
    started = time.perf_counter()

    def elapsed() -> int:
        return round((time.perf_counter() - started) * 1000)

    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            body = response.read(PROBE_BYTES)
            return {
                "status": response.status,
                "ms": elapsed(),
                "content_type": response.headers.get("Content-Type"),
                "content_range": response.headers.get("Content-Range"),
                "accept_ranges": response.headers.get("Accept-Ranges"),
                "cors_allow_origin": response.headers.get("Access-Control-Allow-Origin"),
                "host": urlsplit(response.geturl()).netloc,
                "bytes_read": len(body),
                "head_hex": body[:12].hex(),
                "format": sniff(body),
            }
    except urllib.error.HTTPError as error:
        content_type = error.headers.get("Content-Type") if error.headers else None
        return {"status": error.code, "ms": elapsed(), "content_type": content_type, "error": str(error.reason)[:120]}
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        return {"status": None, "ms": elapsed(), "error": safe_error(error)}


def available_qualities(song: Any) -> list[str]:
    """按歌曲 file 里的大小字段，列出它实际拥有的音质，从高到低。"""
    return [name for name, _, size_field in QUALITIES if getattr(song.file, size_field, 0) > 0]


def build_url(hosts: list[str], purl: str, vkey: str) -> str:
    """拼出完整播放地址。purl 自带签名时直接用，否则补上 vkey。"""
    host = next((item if item.endswith("/") else item + "/" for item in hosts if item.startswith("http")), FALLBACK_CDN)
    path = purl if "vkey=" in purl else f"{purl}?vkey={vkey}"
    return host + path


def pick_playlist(playlists: list[Any], wanted_id: int | None) -> Any | None:
    """按 id 选歌单。不指定时取第一个有歌的。"""
    if wanted_id is not None:
        return next((item for item in playlists if item.id == wanted_id), None)
    return next((item for item in playlists if item.songnum > 0), None)


def qr_extension(mimetype: str) -> str:
    guessed = mimetypes.guess_extension(mimetype) if mimetype else None
    return guessed if guessed in (".png", ".jpg", ".jpeg", ".gif") else ".png"


def save_qr(data: bytes, mimetype: str, out_dir: Path) -> Path:
    """保存二维码原图，并另存一张放大 4 倍的，方便对着屏幕扫。"""
    for stale in out_dir.glob("qq-qr*"):
        stale.unlink()
    qr_path = out_dir / f"qq-qr{qr_extension(mimetype)}"
    qr_path.write_bytes(data)
    try:
        import io

        from PIL import Image

        with Image.open(io.BytesIO(data)) as image:
            if image.width < 480:
                large = image.resize((image.width * 4, image.height * 4), Image.Resampling.NEAREST)
                large.save(out_dir / "qq-qr-large.png")
    except Exception:  # noqa: BLE001。放大只是便利，失败不影响主流程。
        pass
    return qr_path


async def login(client: q.Client, args: argparse.Namespace, out_dir: Path, events: Events) -> tuple[q.Credential, dict[str, Any]]:
    """第一步，扫码登录。已有凭证且未过期时可以直接复用。"""
    cred_path = out_dir / "qq-credential.json"
    if args.reuse_credential and cred_path.exists():
        saved = q.Credential.model_validate_json(cred_path.read_text(encoding="utf-8"))
        if saved.is_valid() and not saved.is_expired():
            info = {"ok": True, "reused": True, "uin": mask_uin(saved.musicid), "musickey_len": len(saved.musickey)}
            events.emit("login", "reused", **info)
            return saved, info

    login_type = QRLoginType(args.login_type)
    session = QRCodeLoginSession(api=client.login, login_type=login_type, timeout_seconds=args.timeout)
    qr = await session.get_qrcode()
    qr_path = save_qr(qr.data, qr.mimetype, out_dir)
    events.emit("login", "waiting", login_type=login_type.value, qr_path=str(qr_path), timeout_s=args.timeout)

    async for item in session:
        if item.event == QRCodeLoginEvents.CONF:
            events.emit("login", "scanned")
        elif item.event == QRCodeLoginEvents.TIMEOUT:
            raise ChainError("login", "二维码已过期，没有扫", code=3)
        elif item.event == QRCodeLoginEvents.REFUSE:
            raise ChainError("login", "手机上拒绝了登录", code=4)
        elif item.event == QRCodeLoginEvents.DONE and item.credential is not None:
            credential = item.credential
            cred_path.write_text(credential.model_dump_json(), encoding="utf-8")
            info = {
                "ok": True,
                "reused": False,
                "login_ms": events.elapsed_ms(),
                "uin": mask_uin(credential.musicid),
                "musickey_len": len(credential.musickey),
                "key_expires_in_s": credential.key_expires_in,
                "login_type": credential.login_type,
            }
            events.emit("login", "done", **info)
            return credential, info
    raise ChainError("login", "登录流程没有返回凭证就结束了")


async def run(args: argparse.Namespace, result: dict[str, Any]) -> None:
    """跑完五步，把每一步的证据写进 result["steps"]。失败时抛 ChainError，已完成的步骤留在 result 里。"""
    out_dir = REPO / args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    events = Events(out_dir / "qq-events.jsonl")
    steps = result["steps"]

    async with q.Client(device_path=str(REPO / "qq-bridge" / ".device-cache")) as client:
        # 第一步，扫码登录
        credential, steps["login"] = await login(client, args, out_dir, events)
        client.credential = credential

        vip = await client.execute(client.user.get_vip_info(credential=credential))
        userinfo = getattr(vip, "userinfo", None)
        steps["account"] = {
            "ok": True,
            "svip": int(vip.svip or 0),
            "vip": int(vip.star or 0),
            "youth_vip": int(vip.ystar or 0),
            "music_level": getattr(userinfo, "music_level", None),
        }
        events.emit("account", "done", **steps["account"])

        # 第二步，歌单列表
        started = time.perf_counter()
        created = await client.execute(client.user.get_created_songlist(credential.musicid, credential=credential))
        collected = await client.user.get_fav_songlist(credential.encrypt_uin, num=50, credential=credential).collect_items()
        summary = [
            {"id": item.id, "dirid": item.dirid, "songnum": item.songnum, "title": item.title[:10]}
            for item in created.playlists
        ]
        steps["playlists"] = {
            "ok": True,
            "ms": round((time.perf_counter() - started) * 1000),
            "created_count": len(created.playlists),
            "created_total_reported": created.total,
            "fav_count": len(collected),
            "created": summary,
        }
        events.emit(
            "playlists",
            "done",
            ms=steps["playlists"]["ms"],
            created_count=len(created.playlists),
            fav_count=len(collected),
            first_created=summary[:8],
        )

        # 第三步，歌曲列表
        started = time.perf_counter()
        wanted_id = int(args.playlist) if args.playlist.isdigit() else None
        choice = pick_playlist(created.playlists, wanted_id)
        if args.playlist == "fav":
            request = client.user.get_fav_song(credential.encrypt_uin, num=100, credential=credential)
            source, source_id = "fav", 201
        elif choice is not None:
            request = client.songlist.get_detail(choice.id, dirid=choice.dirid, num=100)
            source, source_id = "created", choice.id
        else:
            raise ChainError("songs", f"没有找到歌单 {args.playlist!r}")
        pages = 0
        songs: list[Any] = []
        async for page in request.paginate():
            pages += 1
            songs.extend(page.songs)
            if len(songs) >= args.max_songs:
                break
        songs_ms = round((time.perf_counter() - started) * 1000)
        with_audio = [song for song in songs if available_qualities(song)]
        steps["songs"] = {
            "ok": len(songs) > 0,
            "ms": songs_ms,
            "source": source,
            "source_id": source_id,
            "pages": pages,
            "count": len(songs),
            "with_audio_file": len(with_audio),
            "songs_per_sec": round(len(songs) / (songs_ms / 1000), 1) if songs_ms else None,
        }
        events.emit("songs", "done", **steps["songs"])
        if not with_audio:
            raise ChainError("songs", f"取到 {len(songs)} 首歌，但没有一首带音频文件信息")

        # 第四步，播放地址。按账号拥有的最高音质开始试，探测到真音频为止。
        started = time.perf_counter()
        song = with_audio[min(args.song_index, len(with_audio) - 1)]
        dispatch = await client.execute(client.song.get_cdn_dispatch())
        hosts = [item for item in (dispatch.sip or []) if item.startswith("http")]
        attempts: list[dict[str, Any]] = []
        playable: dict[str, Any] | None = None
        for name, file_type, _ in QUALITIES:
            if name not in available_qualities(song):
                continue
            info = SongFileInfo(mid=song.mid, file_type=file_type, song_type=song.type, media_mid=song.file.media_mid)
            response = await client.execute(client.song.get_song_urls([info], file_type, credential=credential))
            entry = response.data[0] if response.data else None
            attempt: dict[str, Any] = {
                "quality": name,
                "result": getattr(entry, "result", None),
                "purl_len": len(entry.purl) if entry else 0,
                "expiration_s": response.expiration,
            }
            if entry and entry.purl:
                url = build_url(hosts, entry.purl, entry.vkey)
                attempt["url_shape"] = redact_url(url)
                if not args.no_probe:
                    attempt["probe"] = probe_http(url, sniff_audio)
                    attempt["probe_cors"] = probe_http(url, sniff_audio, origin=True)
                    probe = attempt["probe"]
                    if probe.get("status") in (200, 206) and probe.get("format") != "unknown":
                        playable = attempt
            attempts.append(attempt)
            if playable:
                break
        steps["stream"] = {
            "ok": playable is not None,
            "ms": round((time.perf_counter() - started) * 1000),
            "song_mid": song.mid,
            "song_index_in_playlist": songs.index(song),
            "available_qualities": available_qualities(song),
            "cdn_hosts": hosts[:3],
            "attempts": attempts,
        }
        events.emit("stream", "done" if playable else "failed", ms=steps["stream"]["ms"], song_mid=song.mid, attempts=attempts)
        if playable is None:
            raise ChainError("stream", "拿到了地址，但没有一次探测读到音频文件头" if attempts else "没有任何一档音质返回地址")

        # 第五步，封面与歌词
        started = time.perf_counter()
        cover_url = song.cover_url(800)
        cover = {"skipped": True} if args.no_probe else probe_http(cover_url, sniff_image)
        lyric = await client.execute(client.lyric.get_lyric(song.mid, trans=False))
        steps["cover_and_lyric"] = {
            "ok": bool(lyric.lyric) and (args.no_probe or cover.get("format") in ("jpeg", "png")),
            "ms": round((time.perf_counter() - started) * 1000),
            "cover_url_shape": redact_url(cover_url),
            "cover": cover,
            "lyric": count_lyric(lyric.lyric),
            "has_translation": bool(lyric.trans),
        }
        events.emit("cover_and_lyric", "done", **steps["cover_and_lyric"])

    result["total_ms"] = events.elapsed_ms()
    result["ok"] = all(step.get("ok") for step in steps.values())


def evidence(step_key: str, step: dict[str, Any]) -> str:
    """把一步的证据写成一句话。不含歌单名、歌曲名与账号。"""
    if step_key == "login":
        if step.get("reused"):
            return f"复用已有凭证，musickey 长度 {step.get('musickey_len', '-')}"
        return f"musickey 长度 {step.get('musickey_len', '-')}，有效期 {step.get('key_expires_in_s', '-')} 秒"
    if step_key == "account":
        return f"svip {step.get('svip')}，vip {step.get('vip')}，音乐等级 {step.get('music_level')}"
    if step_key == "playlists":
        return f"创建 {step.get('created_count', '-')} 个，收藏 {step.get('fav_count', '-')} 个"
    if step_key == "songs":
        return (
            f"来源 {step.get('source', '-')}，{step.get('pages', '-')} 页，"
            f"平均 {step.get('songs_per_sec', '-')} 首/秒，带音频文件 {step.get('with_audio_file', '-')} 首"
        )
    if step_key == "stream":
        best = next((a for a in step.get("attempts", []) if a.get("probe", {}).get("format", "unknown") != "unknown"), None)
        if not best:
            return "没有一次探测读到音频文件头"
        probe = best["probe"]
        return (
            f"音质 {best['quality']}，HTTP {probe.get('status')}，{probe.get('content_type')}，"
            f"文件头判定 {probe.get('format')}，文件总长 {(probe.get('content_range') or '/?').split('/')[-1]} 字节，"
            f"首 {probe.get('bytes_read')} 字节用时 {probe.get('ms')} ms，"
            f"Accept-Ranges 头 {probe.get('accept_ranges') or '未返回，但 Range 请求得到了 206'}，"
            f"CORS 头 {best.get('probe_cors', {}).get('cors_allow_origin') or '无'}，"
            f"地址有效期 {best.get('expiration_s')} 秒"
        )
    cover = step.get("cover", {})
    lyric = step.get("lyric", {})
    return (
        f"封面 HTTP {cover.get('status')}，{cover.get('content_type')}，判定 {cover.get('format')}。"
        f"歌词 {lyric.get('timestamped_lines', '-')} 行带时间戳，共 {lyric.get('lines', '-')} 行"
    )


def render_doc(result: dict[str, Any]) -> str:
    """从结果数据生成证据文档。"""
    steps = result["steps"]
    lines = [
        "# M0 验证。QQ 音乐全链路",
        "",
        "由 `qq-bridge/src/m0_qq_chain.py` 从实测数据生成，不手写。不含歌单名、歌曲名与账号。",
        "",
        "| 项目 | 内容 |",
        "| --- | --- |",
        f"| 结论 | {'五步全部通过' if result.get('ok') else '未全部通过，见失败步骤'} |",
        f"| 库 | {result.get('lib', '-')}，非官方 |",
        f"| 登录方式 | {result.get('login_type_requested', '-')} |",
        f"| 失败步骤 | {STEP_NAMES.get(result.get('failed_step') or '', result.get('failed_step')) or '无'} |",
        f"| 失败原因 | {result.get('failed_reason') or '无'} |",
        f"| 打开脚本到跑完 | {result.get('total_ms', '-')} ms |",
        "",
        "## 逐步证据",
        "",
        "| 步骤 | 结果 | 耗时 ms | 证据 |",
        "| --- | --- | --- | --- |",
    ]
    failed = result.get("failed_step")
    for key in ("login", "account", "playlists", "songs", "stream", "cover_and_lyric"):
        step = steps.get(key)
        if step is not None:
            ms = step.get("ms", step.get("login_ms", "-"))
            lines.append(f"| {STEP_NAMES[key]} | {'通过' if step.get('ok') else '失败'} | {ms} | {evidence(key, step)} |")
        elif key == failed:
            lines.append(f"| {STEP_NAMES[key]} | 失败 | - | {result.get('failed_reason') or '-'} |")
        else:
            lines.append(f"| {STEP_NAMES[key]} | 未执行 | - | 上一步失败后停止 |")
    lines += [
        "",
        "## 说明",
        "",
        "- 可播放的判定方式是对地址发一次带 `Range` 的请求，读开头 64KB，按文件头判断格式。读完即丢，不保存音频。",
        "- 凭证临时明文存放在 `data/m0/qq-credential.json`。该目录不进版本库。加密存储由 S13 实现。",
        "- 耗时只代表本机本次网络，是 S22 导入性能框的基线，不是承诺值。",
        "",
    ]
    return "\n".join(lines)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="M0 技术验证。QQ 音乐五步链路。")
    parser.add_argument("--login-type", choices=["mobile", "qq", "wx"], default="mobile", help="mobile 是用 QQ 音乐 App 扫码")
    parser.add_argument("--playlist", default="", help="歌单 id，或 fav 表示喜欢的音乐。不填取第一个有歌的歌单")
    parser.add_argument("--max-songs", type=int, default=300, help="最多拉取多少首歌")
    parser.add_argument("--song-index", type=int, default=0, help="用第几首带音频文件的歌来测取流")
    parser.add_argument("--timeout", type=int, default=180, help="等待扫码的秒数")
    parser.add_argument("--reuse-credential", action="store_true", help="data/m0 里有未过期的凭证时跳过扫码")
    parser.add_argument("--no-probe", action="store_true", help="只取地址，不发 HTTP 探测")
    parser.add_argument("--out-dir", default="data/m0", help="输出目录，相对仓库根")
    parser.add_argument("--render-only", action="store_true", help="不联网。用 out-dir 里已保存的结果重新生成证据文档")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    out_dir = REPO / args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    doc_path = REPO / "docs" / "m0" / "qq-chain.md"
    doc_path.parent.mkdir(parents=True, exist_ok=True)
    result_path = out_dir / "qq-result.json"
    if args.render_only:
        result = json.loads(result_path.read_text(encoding="utf-8"))
        doc_path.write_text(render_doc(result), encoding="utf-8")
        print(json.dumps({"step": "render", "status": "ok", "doc": str(doc_path)}, ensure_ascii=True), flush=True)
        return 0
    result: dict[str, Any] = {
        "provider": "qq",
        "lib": f"qqmusic-api-python {q.__version__}",
        "login_type_requested": args.login_type,
        "steps": {},
        "ok": False,
    }
    code = 0
    try:
        asyncio.run(run(args, result))
    except ChainError as error:
        result.update(failed_step=error.step, failed_reason=error.message)
        code = error.code
    except Exception as error:  # noqa: BLE001
        result.update(failed_step="unknown", failed_reason=safe_error(error))
        code = 2
    (out_dir / "qq-result.json").write_text(json.dumps(redact(result), ensure_ascii=False, indent=2), encoding="utf-8")
    doc_path.write_text(render_doc(result), encoding="utf-8")
    print(
        json.dumps(
            {
                "step": "chain",
                "status": "ok" if result.get("ok") else "failed",
                "failed_step": result.get("failed_step"),
                "failed_reason": result.get("failed_reason"),
                "steps_done": [key for key, step in result["steps"].items() if step.get("ok")],
                "total_ms": result.get("total_ms"),
            },
            ensure_ascii=True,
        ),
        flush=True,
    )
    return code


if __name__ == "__main__":
    sys.exit(main())
