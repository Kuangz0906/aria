# S40 取流与点播

实现契约（2026-12-21）。本切片让墙上的卡片可点播：点一张可播放的卡片，它立即成为焦点并开始出声；取流走本地服务 `POST /api/tracks/:id/stream`，地址缓存到过期为止；音频按 S03 的结论由浏览器直连 CDN（封面才走 `/api/cover` 代理）。所有改动先满足本契约，再写实现与验证。

## 服务端

### `server/src/playback/url-cache.ts`（新增）

按「曲目 id + 请求音质」缓存取流结果，纯内存、无外部依赖、时间可注入。

```ts
import type { Quality, ResolvedQuality } from '../../../shared/src/domain.ts';

export interface CachedStreamUrl {
  url: string;
  expiresAt: number;
  quality: ResolvedQuality;
}

export interface StreamUrlCache {
  get(trackId: string, quality: Quality): CachedStreamUrl | null;
  set(trackId: string, quality: Quality, stream: CachedStreamUrl): void;
  clear(): void;
  size(): number;
}

export interface CreateStreamUrlCacheOptions {
  now?: () => number;
  maxEntries?: number;
}

export function createStreamUrlCache(options?: CreateStreamUrlCacheOptions): StreamUrlCache;
```

规则：

- 键为 `trackId` 与请求的 `quality`（`'auto'` 也作为独立键）。不同音质互不覆盖。
- 命中要求 `now() < expiresAt`；`now() >= expiresAt` 视为过期，删除并返回 `null`。
- `set` 时若 `expiresAt <= now()` 则不写入（避免放入立刻过期的条目）。
- 默认上限 256 条；`set` 前先清理已过期条目，仍超限时按写入先后淘汰最旧条目。
- `clear()` 清空；`size()` 返回当前条目数（含尚未清理的过期项，测试可用来观察）。

### `POST /api/tracks/:id/stream`（`server/src/http/stream.ts`，新增）

依赖：`store: LibraryStore`、`vault: Vault`、`registry: ProviderRegistry`、`cache?: StreamUrlCache`（缺省新建）、`now?: () => number`（透传给缓存与校验，便于测试）。在 `server/src/index.ts` 挂载到根路径。

请求体可省略、为空串，或为 JSON `{ "quality"?: Quality }`；`quality` 缺省为 `'auto'`。`Quality = 'auto' | 'standard' | 'high' | 'lossless' | 'hires'`。

处理顺序与错误：

| 情况 | 状态 | 响应体 |
| --- | --- | --- |
| 请求体不是合法 JSON、不是对象，或 `quality` 不在取值内 | 400 | `{ "error": "invalidRequest" }` |
| 曲库损坏／不可读 | 500 | `{ "error": "libraryUnavailable", "message": string }` |
| 曲库中没有该 `id` | 404 | `{ "error": "trackNotFound" }` |
| 曲目 `playable === false` | 422 | `{ "error": { "kind": "unplayable", "message": "该歌曲不可播放" } }`（不访问保险箱与适配器） |
| 保险箱损坏／不可读 | 500 | `{ "error": "vaultUnavailable", "message": string }` |
| 没有 `provider` 匹配且 `status === 'ok'` 的账号，或取不到凭证 | 401 | `{ "error": { "kind": "notLoggedIn", "message": "请先绑定账号" } }` |
| 该平台没有注册适配器 | 404 | `{ "error": "providerUnavailable" }` |
| 缓存命中（未过期） | 200 | `StreamUrl`，不调用适配器 |
| 适配器抛 `ProviderError` | 401 / 422 / 429 / 502 | `{ "error": { "kind": "notLoggedIn" \| "unplayable" \| "rateLimited" \| "network", "message": string } }` |
| 适配器抛其他错误 | 502 | `{ "error": { "kind": "network", "message": "取流失败，请稍后重试" } }`（不回显内部错误文本） |
| 成功 | 200 | `{ "url": string, "expiresAt": number, "quality": ResolvedQuality }`，写入缓存 |

- 取流调用 `adapter.getStreamUrl(credential, track.id, quality)`；返回的 `StreamUrl` 原样作为 200 响应体并写入缓存。
- 同一 `trackId` + `quality` 在 `expiresAt` 之前重复请求必须返回同一份缓存结果（相同 `url` 与 `expiresAt`），不再调用适配器。
- 凭证只留在服务端内存，不进入响应、缓存键或日志。

### `server/src/index.ts`（修改）

创建一份进程内 `StreamUrlCache` 与 `createStreamRoute({ store: libraryStore, vault, registry, cache })` 并挂载。

## 前端

### `WallTrack.playable`（`web/src/wall/layout.ts`、`web/src/wall/data.ts`，修改）

`WallTrack` 增加 `playable: boolean`。`toWallTrack` / `parseWallLibrary` 从 `LibraryTrack.playable` 原样映射；`playable` 缺失或不是布尔值的条目按既有容错规则跳过。`?fixture=2000` 夹具全部 `playable: true`。

### `web/src/api/stream.ts`（新增）

```ts
import type { ResolvedQuality } from '../../../shared/src/domain.ts';

export interface StreamInfo {
  url: string;
  expiresAt: number;
  quality: ResolvedQuality;
}

export type StreamFailureReason = 'unplayable' | 'unauthorized' | 'network' | 'other';

export type StreamResult =
  | { ok: true; stream: StreamInfo }
  | { ok: false; reason: StreamFailureReason; message: string | null };

export async function requestStream(trackId: string, signal?: AbortSignal): Promise<StreamResult>;
```

- `POST /api/tracks/${encodeURIComponent(trackId)}/stream`，请求体 `{}`，超时 10 秒，`signal` 可取消。
- 200 且响应体含非空字符串 `url`、有限数字 `expiresAt`、合法 `ResolvedQuality`（`standard`/`high`/`lossless`/`hires`）时返回 `{ ok: true, stream }`。
- 422 且结构化错误 `kind === 'unplayable'` 返回 `reason: 'unplayable'`；401 返回 `reason: 'unauthorized'`；其余状态码或结构错误返回 `reason: 'other'`；`message` 取自结构化错误的 `message`，没有时为 `null`。
- 网络异常、超时或取消返回 `reason: 'network'`、`message: null`。

### `web/src/playback/audio.ts`（新增）

`<audio>` 播放控制器，单例式使用，不依赖 React。

```ts
export const PLAYBACK_STATE_EVENT = 'playback:state';

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'failed';

export interface PlaybackState {
  status: PlaybackStatus;
  trackId: string | null;
  message: string | null;
}

export interface PlaybackAudioElement {
  src: string;
  currentTime: number;
  preload: string;
  play(): Promise<void>;
  pause(): void;
  removeAttribute(name: string): void;
  load(): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  remove(): void;
}

export interface PlaybackController {
  play(trackId: string): Promise<boolean>;
  stop(): void;
  state(): PlaybackState;
  dispose(): void;
}

export function isPlaybackState(value: unknown): value is PlaybackState;

export function createPlaybackController(options?: {
  fetchStream?: (trackId: string) => Promise<StreamResult>;
  createAudio?: () => PlaybackAudioElement;
  dispatch?: (state: PlaybackState) => void;
}): PlaybackController;
```

（实现注：`createAudio` 用结构类型 `PlaybackAudioElement` 而非 `HTMLAudioElement`，默认实现创建 `<audio data-mfr-audio>`，Node 单测注入假元素。`isPlaybackState` 供 `App.tsx` 在读取 `CustomEvent.detail` 时校验。）

行为：

- 首次 `play` 时创建 `<audio data-mfr-audio>`（`preload = 'auto'`），挂到 `document.body`（`hidden`），`dispose` 时暂停、清空 `src` 并移除。允许注入 `createAudio` 供单测替代。
- `play(trackId)`：
  1. 递增内部序号作为当前请求令牌；状态置 `loading`（`trackId` 为新曲目，`message: null`）并派发。
  2. 调 `fetchStream(trackId)` 取地址。若返回时令牌已过期则丢弃结果、返回 `false`。
  3. 失败时状态置 `failed`，`message` 为：`unplayable` → `该歌曲不可播放`，`unauthorized` → `请先绑定账号`，`network` → `网络异常，请检查连接`，`other` → `取流失败，请稍后重试`；派发并返回 `false`。
  4. 成功时先 `pause()`，设置 `audio.src = stream.url`、`currentTime = 0`，调用 `audio.play()`。`play()` 拒绝且令牌有效时置 `failed`（`message: '播放失败'`）并返回 `false`。
  5. 返回值在 `play()` 成功且令牌仍有效时为 `true`。
- 状态 `playing` 只在 `<audio>` 的媒体 `playing` 事件触发时置为 `playing` 并派发；`error` 事件置 `failed`（`message: '无法播放该音频'`）；`ended` 事件置 `idle`（`trackId: null`）。
- 每次状态变化都通过 `dispatch` 派发：默认在 `window` 上派发 `CustomEvent<PlaybackState>('playback:state', { detail })`。`state()` 返回当前状态副本。
- `stop()`：递增序号取消在途请求，`pause()`、移除 `src`、状态置 `idle` 并派发。

### `web/src/wall/pick.ts`（新增）

纯函数，把射线命中的实例索引映射为墙面语义：

```ts
import type { WallLayout, WallTrack } from './layout.ts';

export type WallPick =
  | { kind: 'track'; index: number; track: WallTrack }
  | { kind: 'fill' }
  | { kind: 'missing' };

export function pickInstance(layout: WallLayout, instanceId: number | null | undefined): WallPick;
```

- `instanceId` 不是整数或超出 `layout.poses` 范围（含 `null`/`undefined`）→ `{ kind: 'missing' }`。
- 对应 `pose.fill` 或 `pose.track === null` → `{ kind: 'fill' }`。
- 否则 `{ kind: 'track', index: pose.index, track: pose.track }`。

### 墙面点选与接线（`web/src/wall/scene.ts`、`web/src/wall/cards.ts`、`web/src/App.tsx`、`web/src/app.css`，修改）

- `mountWall(container, initialTracks, options?: { onPick?: (pick: WallPick) => void })`。
- 主指针按下只记录起点；位移不足 5px 并在同一画布抬起时，才在 `pointerup` 位置射线拾取。用 `pickInstance(layout, hit.instanceId)` 判定；`kind === 'track'` 时调用 `setFocusAt(index)`（目标焦点与 `FOCUS_CHANGE_EVENT` 立即更新，墙面最多沿最短方向旋转一次并在 520ms 内归位），再调用 `options.onPick?.(pick)`；`fill`/`missing` 不触发 `onPick`。跨越 5px 的拖拽只转墙，不拾取、不播放；点击不再触发墙面波纹。
- 不可播放的曲目卡置灰：`cards.ts` 中 `!track.playable` 的卡底色改为无彩度深灰，封面层在 shader 中去饱和并压暗（新增实例属性），使整张卡呈灰暗状态；可播放卡保持原有平台色调。
- `App.tsx` 创建一个 `PlaybackController` 并传给 `mountWall` 的 `onPick`：
  - `kind === 'track'` 且 `track.playable` → 调 `controller.play(track.id)`（走 `POST /api/tracks/:id/stream` 与 `<audio>`）。
  - `kind === 'track'` 且 `!track.playable` → 不调用取流与播放，显示提示条（文案 `该歌曲不可播放`）。
  - 监听 `PLAYBACK_STATE_EVENT`：`status === 'failed'` 且 `message` 非空时显示提示条；`loading`/`playing`/`idle` 清掉旧提示。
  - 提示条：DOM 元素 `.wall-notice`（`role="status"`、`aria-live="polite"`），约 2.5 秒后自动消失。
  - `?fixture=2000` 视图不传 `onPick`（点击只改变焦点，不请求取流）。
- 提示条与控件不阻塞墙面点击；`.wall-notice` 样式写在 `web/src/app.css`。

## 验证契约

- 单元：`server/src/playback/url-cache.test.ts` 覆盖命中、过期边界、按 `trackId`/`quality` 分键、已过期结果不缓存、容量淘汰；`server/src/http/stream.test.ts` 覆盖 200 与缓存复用、过期后重新取流、不可播放 422、跨平台无账号 401、曲库/保险箱损坏 500、未知曲目 404、适配器缺失 404、提供方错误映射与非法请求 400；`web/src/wall/pick.test.ts` 覆盖 track/fill/missing；`web/src/wall/data.test.ts` 更新 `playable` 映射与校验；`web/src/playback/audio.test.ts` 覆盖取流失败文案、成功设 `src` 并播放、过期令牌丢弃、`playing` 事件置 playing。
- 实机：`verify.mjs app --scenario click-to-sound` 在真实 Chrome 中先走真实假登录与导入，直测真实服务 `POST /api/tracks/:id/stream`（200、同 `expiresAt` 的缓存命中、不可播放 422、未知曲目 404）；再以路由桩提供 12 首曲目（11 首可播放 + 1 首不可播放）并播放测试侧生成的 WAV 音调，真实鼠标点击 10 张不同的可播放卡片：每次点击后焦点立即变为所点卡片、`<audio>` 触发 `playing` 事件且 `currentTime` 前进、每次各发出一次取流请求；点置灰卡不发取流请求、不触发 `playing`，并出现 `该歌曲不可播放` 提示。点选到 `playing` 的 p95 不超过 2000 毫秒。
- 性能：指标为点选到出声。S03 基线为直连起播约 154ms（对照 wav）/ 95ms（flac），失败线 p95 > 2 秒。计划中的 `probe app --scenario click-to-sound` 命令行探针仍未实现，由验证脚本在页面内记录 `pointerdown` 与媒体 `playing` 事件时间戳；在证据里如实注明。
