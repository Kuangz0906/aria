"""M0 验证脚本的脱敏与探测工具。只放纯函数，方便单元测试。"""

import re
from typing import Any
from urllib.parse import urlsplit, urlunsplit

# 值等同于登录态的键。命中就整值打码，不留长度。
CREDENTIAL_KEYS = frozenset(
    {
        "musicid",
        "str_musicid",
        "musickey",
        "encrypt_uin",
        "openid",
        "unionid",
        "refresh_token",
        "access_token",
        "refresh_key",
        "qq",
        "authst",
        "cookie",
        "cookies",
        "authorization",
        "guid",
        "qimei",
        "qimei36",
        "uin",
    }
)

# 值是签名的键。打码但保留长度，方便排查"有没有拿到"。
SIGNATURE_KEYS = frozenset({"vkey", "ekey", "purl"})


def _norm(key: str) -> str:
    """键名规范化。去掉分隔符并转小写，兼容 musickeyCreateTime 这类驼峰键。"""
    return re.sub(r"[^a-z0-9]", "", key.lower())


_CREDENTIAL_NORM = frozenset(_norm(k) for k in CREDENTIAL_KEYS)
_SIGNATURE_NORM = frozenset(_norm(k) for k in SIGNATURE_KEYS)


def _is_empty(value: Any) -> bool:
    """空值不打码，保留"本来就没有"这个信息。"""
    if value is None:
        return True
    if isinstance(value, str):
        return value == ""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return value == 0
    return False


def _mask_all(obj: Any) -> Any:
    """不看键名，打码所有非空叶子。用在凭证键下面，防止嵌套字典换键名漏出去。"""
    if isinstance(obj, dict):
        return {k: _mask_all(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_mask_all(v) for v in obj]
    return "<redacted>" if not _is_empty(obj) else obj


def redact_value(key: str, value: Any) -> Any:
    """按键名决定是否打码单个值。非凭证键原样返回。"""
    normalized = _norm(key)
    if normalized not in _CREDENTIAL_NORM and normalized not in _SIGNATURE_NORM:
        return value
    if isinstance(value, (list, tuple)):
        return [redact_value(key, v) for v in value]
    if _is_empty(value):
        return value
    if normalized in _SIGNATURE_NORM and isinstance(value, str):
        return f"<redacted len={len(value)}>"
    return _mask_all(value)


def redact(obj: Any, key: str = "") -> Any:
    """递归打码字典与列表里的凭证和签名。键名一旦命中，整棵子树都按打码处理。"""
    if _norm(key) in _CREDENTIAL_NORM or _norm(key) in _SIGNATURE_NORM:
        return redact_value(key, obj)
    if isinstance(obj, dict):
        return {k: redact(v, k) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [redact(v, key) for v in obj]
    return obj


def redact_url(url: str) -> str:
    """去掉地址里的查询串与片段，那里通常带签名。保留查询串的长度。"""
    parts = urlsplit(url)
    if not parts.scheme:
        return url
    kept = urlunsplit((parts.scheme, parts.netloc, parts.path, "", ""))
    if parts.query:
        return f"{kept}?<redacted len={len(parts.query)}>"
    return kept


def mask_uin(uin: int | str) -> str:
    """账号只留首尾各两位。太短就整值打码。"""
    text = str(uin)
    if len(text) <= 4:
        return "<redacted>"
    return f"{text[:2]}{'*' * (len(text) - 4)}{text[-2:]}"


def sniff_audio(head: bytes) -> str:
    """按文件头判断音频容器。只看开头几十字节，不保存音频。"""
    if head.startswith(b"fLaC"):
        return "flac"
    if head.startswith(b"ID3"):
        return "mp3"
    if head.startswith(b"OggS"):
        return "ogg"
    if len(head) >= 12 and head[4:8] == b"ftyp":
        return "m4a"
    if len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0:
        return "mp3"
    return "unknown"


def sniff_image(head: bytes) -> str:
    """按文件头判断图片格式。"""
    if head.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if head[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if head.startswith(b"RIFF") and head[8:12] == b"WEBP":
        return "webp"
    return "unknown"


def _stamp_ms(match: re.Match[str]) -> int:
    """把 `[mm:ss.xx]` 的时间戳换成毫秒。小数部分按位数解释，两位是百分秒，三位是毫秒。"""
    total = (int(match.group(1)) * 60 + int(match.group(2))) * 1000
    fraction = match.group(3)
    if fraction:
        total += round(int(fraction) * 1000 / (10 ** len(fraction)))
    return total


def count_lyric(text: str) -> dict[str, Any]:
    """统计歌词的结构，不返回歌词正文。"""
    timestamp = re.compile(r"\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]")
    lines = text.splitlines()
    stamped = [line for line in lines if timestamp.match(line)]
    first = timestamp.search(stamped[0]) if stamped else None
    return {
        "lines": len(lines),
        "timestamped_lines": len(stamped),
        "first_ms": _stamp_ms(first) if first else None,
    }
