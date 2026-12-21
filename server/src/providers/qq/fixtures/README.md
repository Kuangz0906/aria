# QQ 契约测试用录制 fixture

`recorded.json` 是 2026-12-21 用 M0 的真实凭证调用本机侧车录制、脱敏后得到的响应样本，供 Node 契约测试复放。

- 所有昵称、账号 id、歌单与歌曲的 id/名称、封面与播放地址、歌词、凭证都换成了占位值，不含真实数据。
- 只保留少量录制数值（时长、会员标记）。歌单的 `trackCount` 与 `tracks` 里保留的曲目数一致。
- 额外补了一首不可播放曲目 `rec0004`，让契约里 `unplayable` 分支有数据可测；如果真实录制结果里本来就有不可播放曲目，则直接用它。
- `expiresAt` 都是 4102444800000 这类远期占位值，fixture 不会过期；`login.qr.qrImage` 是一张 1x1 占位 PNG。

重新录制（需要 `data/m0/qq-credential.json`，该目录不进版本库）：

```bash
uv run --project qq-bridge python qq-bridge/src/record_qq_fixtures.py
```

脚本只写脱敏后的占位值，失败时不落盘。不要把真实凭证、真实歌单名、歌曲名、歌词或签名地址提交进版本库。
