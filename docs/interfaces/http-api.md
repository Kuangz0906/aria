# 本地服务 HTTP 接口

依据 2026-12-21 的 `server/src/http/*` 与 `server/src/library/importer.ts` 整理。行为如有变化，先改本文再改实现。

## 通用约定

- 基地址：`http://127.0.0.1:8787`（`MFR_SERVER_PORT` 可覆盖端口）。开发模式下 Vite 在 `http://127.0.0.1:5173` 代理 `/api` 到本地服务。
- 只监听 `127.0.0.1`，不提供远程访问；接口不设鉴权头，本机进程即信任边界。登录凭证只进 `data/vault` 的 `MFRV` 密文，不进入任何响应、日志或曲库文件。
- 除 `GET /api/cover` 返回图片二进制外，响应均为 `application/json; charset=UTF-8`。
- 字段类型以 `shared/src/domain.ts` 为准：`Provider = 'qq' | 'netease'`，`Account`、`Playlist`、`Track`、`LibraryTrack`。
- 错误响应有两种历史形状，新代码按所在路由理解：
  - 结构化：`{ "error": { "kind": string, "message": string } }`（登录、封面、曲目取流、`/api/playlists`、`/api/library/import` 的提供方错误）。
  - 简式：`{ "error": string, "message"?: string }`（曲库、保险箱、参数校验）。
- 时间戳均为 Unix 毫秒。时长 `durationMs` 为毫秒。

## 健康与能力

### `GET /api/health`

- 200：`{ "status": "ok", "service": "aria" }`
- 保险箱或曲库损坏时仍返回 200；具体路由各自报 500。

### `GET /api/providers`

- 200：`{ "providers": string[] }`。当前默认注册表返回 `["fake", "qq"]`；`fake` 的登录二维码只在 `MFR_DEV_FAKE_LOGIN=1` 时可用。

## 账号

### `GET /api/accounts`

- 200：`{ "accounts": Account[] }`
- 500：`{ "error": "vaultUnavailable", "message": string }`（保险箱损坏或不可读）

### `POST /api/dev/fake-login`

仅当进程以 `MFR_DEV_FAKE_LOGIN=1` 启动时注册，否则 404。

- 200：`{ "account": Account }`（写入假账号，已存在则覆盖）
- 500：`{ "error": "fakeLoginFailed", "kind"?: string }`

## 扫码登录

### `POST /api/login/qr`

请求体：`{ "provider": string }`（当前首版只接 `qq`；`netease` 暂缓）。

- 200：`{ "provider": string, "key": string, "qrImage": string, "expiresAt": number }`
  - `qrImage` 为可渲染的二维码图片 URL 或 data URL。
  - 同时在途登录最多 64 个，超出时淘汰最旧项；过期项在创建新码前清理。
- 400：`{ "error": "invalidRequest" }`
- 404：`{ "error": "providerUnavailable" }`（未知平台，或非开发态请求 `fake`）
- 401/422/429/502：`{ "error": { "kind": "notLoggedIn" | "unplayable" | "rateLimited" | "network", "message": string } }`
- 500：登录服务内部错误，`{ "error": { "kind": "network", "message": "登录服务内部错误" } }`

### `GET /api/login/qr/:key`

- 200（等待中/未找到/已失效）：`{ "status": "waiting" | "scanned" | "expired" | "failed" }`
- 200（已确认并落盘）：`{ "status": "confirmed", "account": Account }`
  - 先保存新账号，再删除同平台的其他账号；保存失败不删旧账号。
- 404：`{ "error": "providerUnavailable" }`
- 500：`{ "error": "vaultUnavailable", "message": string }`
- 401/422/429/502：同 `POST /api/login/qr` 的结构化错误。

## 歌单与曲库

### `GET /api/playlists`

读取当前所有 `status === "ok"` 账号的远端歌单（经提供方适配器）。

- 200：`{ "playlists": Playlist[] }`
- 401/422/429/502：结构化提供方错误
- 500：`{ "error": "vaultUnavailable", "message": string }`

### `GET /api/library`

本地曲库快照，是前端墙面与曲库总数的唯一数据源。

- 200：`LibrarySnapshot`

```json
{
  "playlists": [
    {
      "id": "qq:created:201",
      "provider": "qq",
      "accountId": "qq:10001",
      "remoteId": "created:201",
      "name": "通勤",
      "coverUrl": "https://...",
      "trackCount": 21,
      "enabled": true
    }
  ],
  "tracks": [
    {
      "id": "qq:track:1",
      "provider": "qq",
      "remoteId": "1",
      "name": "山海之间",
      "artists": ["第七日"],
      "album": "远行",
      "coverUrl": "https://...",
      "durationMs": 240000,
      "playable": true,
      "playlistIds": ["qq:created:201"],
      "order": 0,
      "playlistOrders": { "qq:created:201": 0 }
    }
  ],
  "updatedAt": 1797830000000
}
```

- 曲目按 `track.id`（含平台前缀）去重，多歌单歌曲保留 `playlistIds` 与 `playlistOrders`；`tracks` 数组顺序即进入曲库的顺序。
- 500：`{ "error": "libraryUnavailable", "message": string }`（`library.json` 损坏或不可读）

### `POST /api/library/import`

请求体：`{ "playlistIds": string[] }`（非空字符串数组；同一时刻只允许一个导入任务）。

- 202：`{ "jobId": string }`（任务已启动）
- 409：`{ "error": "importInProgress", "jobId": string }`（已有任务运行时返回其 id）
- 400：`{ "error": "invalidRequest" }`
- 401：`{ "error": { "kind": "notLoggedIn", "message": string } }`
- 404：`{ "error": "providerUnavailable" }`
- 500：`{ "error": "libraryUnavailable" | "vaultUnavailable", "message": string }`
- 401/422/429/502：结构化提供方错误（处理中抛出时）

### `GET /api/library/import/:jobId`

- 200：`ImportJob`

```json
{
  "jobId": "job-1",
  "status": "running",
  "totalPlaylists": 2,
  "donePlaylists": 1,
  "importedTracks": 21,
  "errors": [{ "playlistId": "qq:pl-3", "message": "歌单不存在" }],
  "startedAt": 1797830000000,
  "finishedAt": null
}
```

  - `status` 为 `running`、`done`、`failed`。单个歌单失败记入 `errors` 并继续其余歌单；全部失败时 `status` 为 `failed`。
  - 每个歌单拉取完即合并进曲库并落盘，因此任务运行中轮询 `GET /api/library` 能看到已入库的部分。
  - 保留最近 20 个任务。
- 404：`{ "error": "jobNotFound" }`

### `DELETE /api/library/playlists/:playlistId`

- 200：`{ "removedTracks": number, "library": LibrarySnapshot }`
  - 只删除不再属于任何剩余歌单的曲目。
- 404：`{ "error": "playlistNotFound" }`
- 500：`{ "error": "libraryUnavailable", "message": string }`

## 曲目取流

### `POST /api/tracks/:id/stream`

请求体可省略或为 `{ "quality"?: "auto" | "standard" | "high" | "lossless" | "hires" }`（缺省 `auto`）。详见 [stream-play.md](stream-play.md)。

- 200：`{ "url": string, "expiresAt": number, "quality": "standard" | "high" | "lossless" | "hires" }`
  - 同一 `id` 与 `quality` 在 `expiresAt` 之前返回缓存结果，不重复调用提供方适配器。
- 400：`{ "error": "invalidRequest" }`
- 401：`{ "error": { "kind": "notLoggedIn", "message": string } }`（未绑定可用账号或凭证缺失）
- 404：`{ "error": "trackNotFound" }`（曲库中没有该曲目）或 `{ "error": "providerUnavailable" }`
- 422：`{ "error": { "kind": "unplayable", "message": string } }`（曲目标记不可播放，或适配器拒绝）
- 401/422/429/502：结构化提供方错误
- 500：`{ "error": "libraryUnavailable" | "vaultUnavailable", "message": string }`
- 502：`{ "error": { "kind": "network", "message": string } }`（适配器网络失败或内部错误）

## 封面代理

### `GET /api/cover?url=<绝对 URL>&size=s|l`

- 200：图片二进制，`Content-Type` 透传，`Cache-Control: no-store`。首次请求取上游并写入 `data/cache/covers`，之后直接命中本地磁盘；详见 [S51 封面磁盘缓存](cover-cache.md)。
- `X-Aria-Cover-Cache`：`hit`、`miss` 或 `bypass`，分别表示磁盘命中、取上游后已写入、未写入。
- `size` 可省略，默认按小图处理；只接受 `s` 或 `l`。
- 8 秒超时。
- 400：`{ "error": { "kind": "invalidUrl", "message": string } }`，包括缺 `url`、非法 `size`、相对地址、非 `http(s)`、回环/私网/链路本地主机（`localhost`、`*.localhost`、`0.0.0.0`、`::`、`::1`、`0.0.0.0/8`、`10/8`、`127/8`、`172.16/12`、`192.168/16`、`169.254/16`）。
- 默认磁盘上限 500 MiB，可用 `MFR_COVER_CACHE_MAX_BYTES` 调整，`0` 关闭。
- 502：`{ "error": { "kind": "upstreamFailed", "message": string } }`（上游非 2xx 或网络失败）
