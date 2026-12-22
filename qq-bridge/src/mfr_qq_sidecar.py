"""QQ 音乐本机侧车。S20。

把 qqmusic-api-python 包成一个只监听 127.0.0.1 的 HTTP 服务，供 Node 适配器调用。
每个请求都要带 X-MFR-Token；日志不打印请求体、凭证或签名地址。

用法：
    python qq-bridge/src/mfr_qq_sidecar.py --port 0 --token <token> [--watch-stdin]

启动监听后向 stdout 打印一行 {"event":"listening","port":<port>}。
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import contextlib
import json
import os
import secrets
import sys
import threading
import time
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Awaitable, TypeVar

import uvicorn
from fastapi import Body, Depends, FastAPI, Header, Request
from fastapi.responses import JSONResponse
from pydantic import ValidationError

import qqmusic_api as q
from qqmusic_api.modules.login_utils import QRCodeLoginSession
from qqmusic_api.models.login import QRCodeLoginEvents, QRLoginType
from qqmusic_api.modules.song import SongFileInfo, SongFileType

REPO = Path(__file__).resolve().parents[2]
DEFAULT_DEVICE_CACHE = REPO / "qq-bridge" / ".device-cache"
ENV_TOKEN = "MFR_QQ_SIDECAR_TOKEN"
HOST = "127.0.0.1"

QR_TIMEOUT_SECONDS = 180
MAX_LOGIN_SESSIONS = 20
MAX_TRACKS = 2000
SONG_CACHE_LIMIT = 2000
DEFAULT_EXPIRATION_SECONDS = 7200
COVER_SIZE = 800
FALLBACK_ARTIST = "未知歌手"
FALLBACK_CDN = "https://isure.stream.qqmusic.qq.com/"

NOT_LOGGED_IN_MESSAGE = "登录态无效或已过期，需要重新登录"
RATE_LIMITED_MESSAGE = "请求过于频繁，请稍后重试"
NETWORK_MESSAGE = "网络异常，请检查连接"
UNAUTHORIZED_MESSAGE = "sidecar unauthorized"
INTERNAL_MESSAGE = "QQ 侧车内部错误"

# 可播放音质，从高到低。每档对应 song.file 里的一个大小字段。
LEVELS: tuple[tuple[str, SongFileType, str], ...] = (
    ("lossless", SongFileType.FLAC, "size_flac"),
    ("high", SongFileType.MP3_320, "size_320mp3"),
    ("standard", SongFileType.MP3_128, "size_128mp3"),
)
RANK = {"standard": 0, "high": 1, "lossless": 2}
REQUESTED_QUALITIES = frozenset({"auto", "standard", "high", "lossless", "hires"})

_T = TypeVar("_T")

# 运行期状态，在 lifespan / _serve 里填。导入模块本身不联网、不监听。
_client: Any = None
_token: str = ""
_device_cache: Path = DEFAULT_DEVICE_CACHE
_sessions: dict[str, "LoginSession"] = {}
_login_tasks: dict[str, asyncio.Task[None]] = {}


class SidecarFailure(Exception):
    """按契约返回给 Node 的失败。status 是 HTTP 状态码，extra 并入 error 对象。"""

    def __init__(
        self,
        kind: str,
        message: str,
        status: int,
        extra: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.status = status
        self.extra = dict(extra or {})


def unplayable_failure(track_id: str) -> SidecarFailure:
    """曲目不可播放。"""
    return SidecarFailure("unplayable", f"曲目不可播放：{track_id}", 422, {"trackId": track_id})


def _unauthorized() -> SidecarFailure:
    return SidecarFailure("network", UNAUTHORIZED_MESSAGE, 401)


def classify_exception(error: BaseException) -> SidecarFailure:
    """把库异常和内部异常映射成契约里的失败。纯函数，不抛异常。"""
    if isinstance(error, SidecarFailure):
        return error
    if isinstance(error, (q.CredentialInvalidError, q.CredentialExpiredError, ValidationError)):
        return SidecarFailure("notLoggedIn", NOT_LOGGED_IN_MESSAGE, 401)
    if isinstance(error, q.RatelimitedError):
        return SidecarFailure("rateLimited", RATE_LIMITED_MESSAGE, 429, {"retryAfterMs": None})
    if isinstance(error, (q.NetworkError, q.HTTPError, q.ApiDataError)):
        return SidecarFailure("network", NETWORK_MESSAGE, 502)
    if isinstance(error, (q.CgiApiException, q.ApiException)):
        code = getattr(error, "code", -1)
        return SidecarFailure("network", f"QQ 音乐接口返回错误（code={code}）", 502)
    return SidecarFailure("network", INTERNAL_MESSAGE, 502)


def failure_response(error: BaseException | SidecarFailure) -> tuple[int, dict[str, Any]]:
    """失败的 (HTTP 状态码, JSON 体)。"""
    failure = error if isinstance(error, SidecarFailure) else classify_exception(error)
    body = {"error": {"kind": failure.kind, "message": failure.message, **failure.extra}}
    return failure.status, body


def build_url(hosts: list[str], purl: str, vkey: str) -> str:
    """拼出完整播放地址。purl 自带签名时直接用，否则补上 vkey。"""
    host = next(
        (item if item.endswith("/") else item + "/" for item in hosts if item.startswith("http")),
        FALLBACK_CDN,
    )
    path = purl if "vkey=" in purl else f"{purl}?vkey={vkey}"
    return host + path


def parse_playlist_id(playlist_id: str) -> tuple[str, int, int] | None:
    """解析远端歌单 id。

    返回 ("created", dirid, id) 或 ("collected", 0, id)；格式不对返回 None。
    """
    if not isinstance(playlist_id, str):
        return None
    parts = playlist_id.split(":")
    if len(parts) == 3 and parts[0] == "created" and parts[1].isdigit() and parts[2].isdigit():
        return "created", int(parts[1]), int(parts[2])
    if len(parts) == 2 and parts[0] == "collected" and parts[1].isdigit():
        return "collected", 0, int(parts[1])
    return None


def _file_size(song: Any, field_name: str) -> int:
    file = getattr(song, "file", None)
    if file is None:
        return 0
    value = getattr(file, field_name, 0)
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def available_levels(song: Any) -> list[str]:
    """歌曲实际拥有的音质，从高到低。"""
    return [name for name, _, size_field in LEVELS if _file_size(song, size_field) > 0]


def resolve_quality(song: Any, requested: str, track_id: str | None = None) -> str:
    """按请求音质挑出实际能用的档位。一档都没有时抛 unplayable。"""
    target_id = track_id if track_id is not None else str(getattr(song, "mid", "") or "")
    available = available_levels(song)
    if not available:
        raise unplayable_failure(target_id)

    wanted = requested if requested in REQUESTED_QUALITIES else "auto"
    if wanted == "auto":
        return available[0]
    if wanted == "hires":
        wanted = "lossless"
    if wanted in available:
        return wanted
    ceiling = RANK[wanted]
    for level in available:
        if RANK[level] <= ceiling:
            return level
    raise unplayable_failure(target_id)


def is_playable(song: Any) -> bool:
    """曲目可播放：状态正常且至少有一档音质文件。曲目列表与取流共用这一条规则。"""
    return getattr(song, "status", None) == 0 and any(
        _file_size(song, size_field) > 0 for _, _, size_field in LEVELS
    )


def remember_song(cache: dict[str, Any], song: Any, limit: int = SONG_CACHE_LIMIT) -> None:
    """把曲目详情记进有界缓存，取流时省掉一次详情请求。"""
    mid = getattr(song, "mid", "") or ""
    if not isinstance(mid, str) or not mid or mid in cache:
        return
    if len(cache) >= limit:
        cache.pop(next(iter(cache)))
    cache[mid] = song


def track_payload(song: Any, order: int) -> dict[str, Any]:
    """把库里的 Song 变成契约里的曲目对象。"""
    singers = getattr(song, "singer", None) or []
    artists = []
    for singer in singers:
        name = getattr(singer, "name", "")
        if isinstance(name, str) and name.strip():
            artists.append(name)
    if not artists:
        artists = [FALLBACK_ARTIST]
    album = getattr(song, "album", None)
    playable = is_playable(song)
    return {
        "remoteId": song.mid,
        "name": song.name,
        "artists": artists,
        "album": getattr(album, "name", "") or "",
        "coverUrl": song.cover_url(COVER_SIZE),
        "durationMs": int(getattr(song, "interval", 0) or 0) * 1000,
        "playable": playable,
        "order": order,
    }


@dataclass
class LoginSession:
    """一次扫码登录的内存状态。凭证只在内存里，日志和响应之外的地方都不落盘。"""

    key: str
    qr_image: str
    expires_at: int
    status: str = "waiting"
    credential: str | None = field(default=None, repr=False)


def _require_client() -> Any:
    if _client is None:
        raise SidecarFailure("network", INTERNAL_MESSAGE, 502)
    return _client


async def _call(awaitable: Awaitable[_T]) -> _T:
    """执行库调用，把库异常映射成 SidecarFailure。"""
    try:
        return await awaitable
    except SidecarFailure:
        raise
    except Exception as error:  # noqa: BLE001
        raise classify_exception(error) from None


async def _collect_songs(request: Any, limit: int) -> list[Any]:
    """按页拉取歌单歌曲，最多 limit 首。"""
    songs: list[Any] = []
    try:
        async for page in request.paginate():
            songs.extend(getattr(page, "songs", None) or [])
            if len(songs) >= limit:
                break
    except SidecarFailure:
        raise
    except Exception as error:  # noqa: BLE001
        raise classify_exception(error) from None
    return songs[:limit]


def _field(body: dict[str, Any] | None, name: str) -> str:
    if not isinstance(body, dict):
        return ""
    value = body.get(name)
    return value if isinstance(value, str) else ""


def _parse_credential(body: dict[str, Any] | None) -> Any:
    raw = _field(body, "credential")
    if not raw:
        raise SidecarFailure("notLoggedIn", NOT_LOGGED_IN_MESSAGE, 401)
    try:
        return q.Credential.model_validate_json(raw)
    except ValidationError as error:
        raise classify_exception(error) from None


async def _watch_login(session: Any, record: LoginSession) -> None:
    """后台消费扫码事件流，只更新会话状态，不记录任何事件内容。"""
    try:
        async for item in session:
            event = item.event
            if event == QRCodeLoginEvents.CONF:
                record.status = "scanned"
            elif event == QRCodeLoginEvents.TIMEOUT:
                record.status = "expired"
            elif event == QRCodeLoginEvents.REFUSE:
                record.status = "failed"
            elif event == QRCodeLoginEvents.DONE:
                if item.credential is not None:
                    record.credential = item.credential.model_dump_json()
                    record.status = "confirmed"
                else:
                    record.status = "failed"
        if record.status not in ("confirmed", "expired", "failed"):
            record.status = "failed"
    except asyncio.CancelledError:
        raise
    except Exception:  # noqa: BLE001
        record.status = "failed"


async def _lifespan(_: FastAPI):
    global _client
    async with q.Client(device_path=str(_device_cache)) as client:
        _client = client
        try:
            yield
        finally:
            _client = None
            tasks = list(_login_tasks.values())
            _login_tasks.clear()
            _sessions.clear()
            for task in tasks:
                task.cancel()
            for task in tasks:
                try:
                    await task
                except (asyncio.CancelledError, Exception):  # noqa: BLE001
                    pass


def _require_token(x_mfr_token: str | None = Header(default=None, alias="X-MFR-Token")) -> None:
    if not _token or x_mfr_token is None:
        raise _unauthorized()
    if not secrets.compare_digest(x_mfr_token.encode("utf-8"), _token.encode("utf-8")):
        raise _unauthorized()


def create_app() -> FastAPI:
    application = FastAPI(
        title="mfr-qq-sidecar",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=_lifespan,
        dependencies=[Depends(_require_token)],
    )

    @application.exception_handler(SidecarFailure)
    async def _on_sidecar_failure(_: Request, exc: SidecarFailure) -> JSONResponse:
        status, content = failure_response(exc)
        return JSONResponse(status_code=status, content=content)

    song_cache: dict[str, Any] = {}

    @application.get("/health")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    @application.post("/login/qr")
    async def create_login_qr(_: dict[str, Any] | None = Body(default=None)) -> dict[str, Any]:
        client = _require_client()
        session = QRCodeLoginSession(
            api=client.login,
            login_type=QRLoginType.MOBILE,
            timeout_seconds=QR_TIMEOUT_SECONDS,
        )
        qr = await _call(session.get_qrcode())
        key = secrets.token_hex(8)
        record = LoginSession(
            key=key,
            qr_image=f"data:{qr.mimetype};base64,{base64.b64encode(qr.data).decode('ascii')}",
            expires_at=(int(time.time()) + QR_TIMEOUT_SECONDS) * 1000,
        )
        while len(_sessions) >= MAX_LOGIN_SESSIONS:
            oldest = next(iter(_sessions))
            _sessions.pop(oldest, None)
            stale = _login_tasks.pop(oldest, None)
            if stale is not None and not stale.done():
                stale.cancel()
        _sessions[key] = record
        task = asyncio.create_task(_watch_login(session, record))
        _login_tasks[key] = task

        def _forget(done: asyncio.Task[None], session_key: str = key) -> None:
            if _login_tasks.get(session_key) is done:
                _login_tasks.pop(session_key, None)

        task.add_done_callback(_forget)
        return {"key": record.key, "qrImage": record.qr_image, "expiresAt": record.expires_at}

    @application.get("/login/qr/{key}")
    async def poll_login_qr(key: str) -> dict[str, Any]:
        record = _sessions.get(key)
        if record is None:
            return {"status": "expired"}
        if record.status == "confirmed":
            if record.credential is None:
                return {"status": "failed"}
            return {"status": "confirmed", "credential": record.credential}
        return {"status": record.status}

    @application.post("/profile")
    async def get_profile(body: dict[str, Any] | None = Body(default=None)) -> dict[str, Any]:
        credential = _parse_credential(body)
        client = _require_client()
        client.credential = credential
        vip = await _call(client.execute(client.user.get_vip_info(credential=credential)))
        homepage = await _call(
            client.execute(client.user.get_homepage(credential.encrypt_uin, credential=credential))
        )
        base = homepage.base_info
        return {
            "remoteId": str(credential.musicid),
            "nickname": base.name,
            "avatarUrl": base.avatar,
            "vip": bool(vip.svip or vip.star or vip.ystar),
        }

    @application.post("/playlists")
    async def list_playlists(body: dict[str, Any] | None = Body(default=None)) -> dict[str, Any]:
        credential = _parse_credential(body)
        client = _require_client()
        client.credential = credential
        created = await _call(
            client.execute(client.user.get_created_songlist(credential.musicid, credential=credential))
        )
        collected = await _call(
            client.user.get_fav_songlist(credential.encrypt_uin, num=50, credential=credential).collect_items()
        )
        playlists: list[dict[str, Any]] = []
        for item in getattr(created, "playlists", None) or []:
            playlists.append(
                {
                    "remoteId": f"created:{item.dirid}:{item.id}",
                    "name": item.title,
                    "coverUrl": item.picurl,
                    "trackCount": int(item.songnum or 0),
                }
            )
        for item in collected or []:
            playlists.append(
                {
                    "remoteId": f"collected:{item.id}",
                    "name": item.title,
                    "coverUrl": item.picurl,
                    "trackCount": int(item.songnum or 0),
                }
            )
        return {"accountRemoteId": str(credential.musicid), "playlists": playlists}

    @application.post("/playlist/tracks")
    async def list_playlist_tracks(body: dict[str, Any] | None = Body(default=None)) -> dict[str, Any]:
        credential = _parse_credential(body)
        parsed = parse_playlist_id(_field(body, "playlistId"))
        if parsed is None:
            return {"tracks": []}
        client = _require_client()
        client.credential = credential
        kind, dirid, songlist_id = parsed
        if kind == "created":
            request = client.songlist.get_detail(songlist_id, dirid=dirid, num=100)
        else:
            request = client.songlist.get_detail(songlist_id, num=100)
        songs = await _collect_songs(request, MAX_TRACKS)
        for song in songs:
            remember_song(song_cache, song)
        return {"tracks": [track_payload(song, order) for order, song in enumerate(songs)]}

    @application.post("/stream")
    async def get_stream(body: dict[str, Any] | None = Body(default=None)) -> dict[str, Any]:
        credential = _parse_credential(body)
        track_id = _field(body, "trackId")
        requested = _field(body, "quality") or "auto"
        if not track_id:
            raise unplayable_failure(track_id)
        client = _require_client()
        client.credential = credential
        song = song_cache.get(track_id)
        if song is None:
            detail = await _call(client.execute(client.song.get_detail(track_id)))
            song = getattr(detail, "track", None)
            if song is None or not getattr(song, "mid", ""):
                raise unplayable_failure(track_id)
            remember_song(song_cache, song)
        if not is_playable(song):
            raise unplayable_failure(track_id)
        level = resolve_quality(song, requested, track_id)
        file_type = FILE_TYPE_BY_LEVEL[level]
        dispatch = await _call(client.execute(client.song.get_cdn_dispatch()))
        hosts = [
            item
            for item in (getattr(dispatch, "sip", None) or [])
            if isinstance(item, str) and item.startswith("http")
        ]
        info = SongFileInfo(
            mid=song.mid,
            file_type=file_type,
            song_type=song.type,
            media_mid=song.file.media_mid,
        )
        response = await _call(
            client.execute(client.song.get_song_urls([info], file_type, credential=credential))
        )
        entries = getattr(response, "data", None) or []
        entry = entries[0] if entries else None
        if entry is None or not getattr(entry, "purl", "") or getattr(entry, "result", 0) != 0:
            raise unplayable_failure(track_id)
        url = build_url(hosts, entry.purl, getattr(entry, "vkey", "") or "")
        expiration = getattr(response, "expiration", 0) or DEFAULT_EXPIRATION_SECONDS
        expires_at = (int(time.time()) + int(expiration)) * 1000
        return {"url": url, "expiresAt": expires_at, "quality": level}

    @application.post("/lyrics")
    async def get_lyrics(body: dict[str, Any] | None = Body(default=None)) -> dict[str, Any]:
        credential = _parse_credential(body)
        track_id = _field(body, "trackId")
        if not track_id:
            raise unplayable_failure(track_id)
        client = _require_client()
        client.credential = credential
        try:
            lyric = await client.execute(client.lyric.get_lyric(track_id, trans=True))
        except SidecarFailure:
            raise
        except q.CgiApiException:
            raise unplayable_failure(track_id) from None
        except Exception as error:  # noqa: BLE001
            raise classify_exception(error) from None
        text = getattr(lyric, "lyric", "") or ""
        if not text.strip():
            return {"kind": "none"}
        translation = (getattr(lyric, "trans", "") or "").strip() or None
        return {"kind": "lyrics", "lrc": text, "translation": translation}

    return application


FILE_TYPE_BY_LEVEL: dict[str, SongFileType] = {name: file_type for name, file_type, _ in LEVELS}
app = create_app()


def _bound_port(server: uvicorn.Server, fallback: int) -> int:
    for srv in getattr(server, "servers", None) or []:
        for sock in getattr(srv, "sockets", None) or []:
            try:
                return int(sock.getsockname()[1])
            except OSError:
                continue
    return fallback


async def _announce(server: uvicorn.Server, fallback_port: int) -> None:
    while not server.started:
        if server.should_exit:
            return
        await asyncio.sleep(0.01)
    port = _bound_port(server, fallback_port)
    line = json.dumps({"event": "listening", "port": port}, ensure_ascii=True, separators=(",", ":"))
    print(line, flush=True)


def _request_exit(server: uvicorn.Server) -> None:
    server.should_exit = True


def _watch_stdin(loop: asyncio.AbstractEventLoop, server: uvicorn.Server) -> None:
    """读到 stdin 的 EOF 就关停服务，父进程消失时子进程跟着退出。"""
    try:
        stream = getattr(sys.stdin, "buffer", sys.stdin)
        if stream is None:
            return
        while True:
            chunk = stream.read(4096)
            if not chunk:
                break
    except Exception:  # noqa: BLE001
        pass
    finally:
        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(_request_exit, server)


async def _serve(args: argparse.Namespace, token: str) -> int:
    global _token, _device_cache
    _token = token
    _device_cache = Path(args.device_cache) if args.device_cache else DEFAULT_DEVICE_CACHE
    config = uvicorn.Config(
        app,
        host=HOST,
        port=args.port,
        access_log=False,
        log_level="warning",
        lifespan="on",
    )
    server = uvicorn.Server(config)
    loop = asyncio.get_running_loop()
    if args.watch_stdin:
        threading.Thread(
            target=_watch_stdin,
            args=(loop, server),
            name="mfr-stdin-watch",
            daemon=True,
        ).start()
    announcer = asyncio.create_task(_announce(server, args.port))
    try:
        await server.serve()
    finally:
        announcer.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await announcer
    return 0


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="QQ 音乐本机侧车")
    parser.add_argument("--port", type=int, default=0, help="监听端口。0 表示随机端口")
    parser.add_argument("--token", default=None, help="X-MFR-Token 的取值。默认读环境变量 MFR_QQ_SIDECAR_TOKEN")
    parser.add_argument("--device-cache", default=str(DEFAULT_DEVICE_CACHE), help="设备缓存文件路径")
    parser.add_argument("--watch-stdin", action="store_true", help="stdin 关闭时退出")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    token = (args.token or os.environ.get(ENV_TOKEN) or "").strip()
    if not token:
        print(
            json.dumps({"event": "error", "message": "缺少 --token 或 MFR_QQ_SIDECAR_TOKEN"}, ensure_ascii=True),
            file=sys.stderr,
            flush=True,
        )
        return 2
    return asyncio.run(_serve(args, token))


if __name__ == "__main__":
    sys.exit(main())
