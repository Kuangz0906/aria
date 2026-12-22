# S33 真实曲库上墙、补位与空状态

实现契约（2026-12-21）。本切片把 3D 墙从 `?fixture=2000` 的静态夹具接到真实曲库，并补齐卡片文字、装饰补位与未绑定账号引导。所有改动先满足本契约，再写实现与验证。2026-12-21 操作者在评审门要求去掉卡片右上角的 QQ 平台角标，因此卡片不再显示平台角标，其余契约不变。

## 数据源与边界

唯一数据源：`GET /api/library`（见 [http-api.md](http-api.md)）。前端不直接读 `data/library/library.json`，也不在客户端猜测曲库内容。

### `web/src/wall/data.ts`（新增）

纯映射与请求封装，无 React、无 Three.js。

```ts
import type { LibraryTrack } from '../../../shared/src/domain.ts';
import type { WallTrack } from './layout.ts';

export type WallLibraryResult =
  | { ok: true; tracks: WallTrack[]; total: number }
  | { ok: false; reason: 'network' | 'other' };

export function toWallTrack(track: LibraryTrack): WallTrack;
export function toWallTracks(tracks: readonly LibraryTrack[]): WallTrack[];
export async function fetchWallLibrary(signal?: AbortSignal): Promise<WallLibraryResult>;
```

字段映射：

| `LibraryTrack` | `WallTrack` | 规则 |
| --- | --- | --- |
| `id` | `id` | 原样 |
| `name` | `title` | 去首尾空白；空串时为 `未知歌曲` |
| `artists` | `artist` | 过滤空串后以 ` / ` 连接；没有可用歌手时为 `未知歌手` |
| `provider` | `platform` | `'qq'` 或 `'netease'` |
| `coverUrl` | `coverUrl` | 原样；空串保留为占位态，由卡片层显示占位 |
| `playable` | `playable` | 原样布尔值（S40 起） |
| `playlistIds` | `playlistIds` | 复制字符串数组（S24 起） |
| `playlistOrders` | `playlistOrders` | 复制歌单 ID 到有限数字顺序的映射（S24 起） |

`fetchWallLibrary` 约定：

- `GET /api/library`，超时 10 秒；`signal` 可取消。
- 顶层必须带 `tracks` 数组，否则 `{ ok: false, reason: 'other' }`。
- 逐项校验 `id`、`name`、`artists`、`provider`、`coverUrl`、`playable`（布尔）、`playlistIds`（字符串数组）与 `playlistOrders`（有限数字映射）；缺字段或类型不对的单项跳过，不拖垮整面墙。
- `tracks` 保持服务端顺序；`total` 为解析后的曲目数，与 `libraryTotal` 对齐。
- 网络异常/超时/取消为 `{ ok: false, reason: 'network' }`；非 2xx 或结构错误为 `{ ok: false, reason: 'other' }`。

### `web/src/wall/fill.ts`（新增）

补位数学纯函数，无副作用。5 行布局下，一圈至少 24 列，保证空墙或少量歌曲时相机仍在环内、视野被装饰墙包住。

```ts
export const WALL_ROWS = 5;
export const MIN_RING_COLUMNS = 24;

export function minimumWallColumns(trackCount: number): number;
export function decorativeFillCount(trackCount: number): number;
```

规则（`trackCount` 为负数按 0 处理）：

```
columns = max(MIN_RING_COLUMNS, ceil(trackCount / WALL_ROWS))   // trackCount = 0 时也是 24
fillCount = columns * WALL_ROWS - trackCount
```

例子：0 首 → 24 列、120 张补位；37 首 → 24 列、83 张补位；120 首 → 24 列、0 张补位；121 首 → 25 列、4 张补位；2000 首 → 400 列、0 张补位。

`web/src/wall/layout.ts` 的 `WallLayoutOptions` 增加可选 `minimumColumns?: number`（默认仍为 1，保持 S30 单测语义）。墙面调用 `computeWallLayout(tracks, { minimumColumns: minimumWallColumns(tracks.length) })`；`poses[index].fill` 继续表示 `index >= tracks.length`。

### `web/src/state/library.ts`（修改）

曲库 store 同时服务歌单抽屉与墙面：

```ts
interface LibraryStore {
  // 既有字段不变
  wallTracks: WallTrack[];      // 初始 []
  wallLoaded: boolean;          // 初始 false，首次请求落定后 true
  loadWall: () => Promise<void>; // 拉取 /api/library，更新 wallTracks 与 libraryTotal
}
```

- `loadWall()`：调用 `fetchWallLibrary()`；成功时更新 `wallTracks`、`libraryTotal = tracks.length`、`wallLoaded = true`；失败时保留旧 `wallTracks`，`wallLoaded = true`。
- 并发请求最新优先：用递增序号丢弃过期响应；慢请求不得覆盖更新的曲库快照。
- `refreshTotal()` 改为复用同一份完整快照（成功时同时更新 `wallTracks`、`libraryTotal`；失败重试规则不变），保证导入结束后的墙面与 `[data-total]` 一致。
- 导入运行中，每次轮询发现 `donePlaylists` 或 `importedTracks` 比上次增加时，后台拉取一次 `/api/library`，让墙随已入库部分增长；请求失败静默忽略，不打断导入轮询，也不显示错误。
- `loadPlaylists()` 里读取 `/api/library` 的结果同样写入 `wallTracks` / `libraryTotal`，并遵守既有的“导入完成后不被旧响应覆盖”规则。

### 墙面与 React 接线

- 正常视图（非 `?fixture=2000`）始终挂载一面墙：启动时用空曲库挂载，随后随 `wallTracks` 变化调用 `wallProbe.setTracks(tracks, { animate: true })`。
- 未绑定账号且账号列表已加载时，墙只显示装饰补位（不放真实曲目），中央显示引导卡。
- `?fixture=2000` 继续挂载 `FIXTURE_2000`，不显示真实曲库墙与引导卡，保证 S30–S32 脚本回归。
- 焦点信息条在 fixture 或有真实曲目时显示；空墙不显示。
- 墙面不显示左下角旋转滑块（2026-12-21 操作者要求移除）；旋转通过 `ArrowLeft`/`ArrowRight` 移动焦点并让墙转到位，脚本使用 `window.__wallProbe.setAngle`。此改动同时影响 S30/S31 原有的滑块交互与验证字段，验证 skill 已改为断言滑块不存在。

## 卡片呈现

- 正方形封面（沿用 `cardWidth = cardHeight = 1`）。
- 每张真实曲目卡（含封面未加载/加载失败的占位态）底部有由下向上的黑色渐变遮罩，遮罩上两行文字：歌名、歌手，单行且超长省略（CSS `text-overflow: ellipsis`）。文字由 DOM 覆盖层按卡片透视四边形投影，随墙面旋转、焦点放大与前移同步。
- 文字排版参照 Folia 的克制海报风格：歌名 18px、字重 600、行高 1.3、0.015em 字距；歌手 11.5px、字重 500、行高 1.35、72% 不透明度、0.06em 字距；左下内边距 18px，两行间距 6px，底部遮罩从 90% 不透明度平滑过渡到 60% 高度处透明。
- 卡片不显示平台角标（2026-12-21 操作者要求移除右上角的 QQ 角标，`netease` 的“云”角标一并移除）；`PRD.md` 与 `PLAN.md` 中的角标条款待后续同步。
- 文字亮度与卡片一致，按焦点角距离从 100% 衰减到 40%。
- 装饰补位卡是暗化唱片卡：无封面、无文字，使用暗色底与暗色音符/唱片记号。
- 占位卡（封面加载中或失败）保留平台主题色底与音符图标；封面淡入完成后音符不再盖在封面上。
- 不可播放的曲目卡（`playable === false`）呈置灰状态：底色为无彩度深灰，封面在着色器中降饱和并压暗；可播放卡保持平台色调（S40 起，详见 [stream-play.md](stream-play.md)）。

### 墙面探针（`window.__wallProbe`）

在既有字段外新增：

| 字段 | 含义 |
| --- | --- |
| `trackCount` | 真实曲目数（不含补位） |
| `fillCount` | 装饰补位卡数 |
| `labelCount` | 当前可见的卡片文字覆盖层数量 |
| `setTracks(tracks, options?)` | 用新曲目重建墙面；`options.animate` 默认 `false` 立即生效，`true` 时按曲目 ID 重排。优先保留同一焦点曲目，否则停在既有视角最近的可用列，并重新按视野加载封面 |

`cardCount` 保持为总卡数（真实曲目 + 补位）。

S24 新增的筛选、排序、隐藏状态、队列范围与重排探针字段见 [wall-filter-relayout.md](wall-filter-relayout.md)。

## 空状态与引导

- 未绑定账号：暗色装饰墙（全部为补位卡，24 列 × 5 行 = 120 张）加中央引导卡。
- 引导卡是真实按钮，可访问名称为 `绑定音乐账号`，显示主文案“绑定音乐账号”和一行说明；点击调用 `useAccountsStore.openBind()` 打开 S21 绑定弹窗。DOM 句柄：`button.wall-guide`。
- 账号列表加载完成前不显示引导卡，避免首屏闪烁。
- 绑定账号但曲库为空：显示暗色装饰墙，不显示绑定引导卡（顶栏“歌单”入口可导入）。

## 验证契约

- 单元：`fill.test.ts` 覆盖上面全部例子；`library.test.ts` 更新并补充墙面状态、导入中增长、最新响应覆盖规则；`data.test.ts` 覆盖字段映射与容错。
- 实机（真实 Chrome）：无账号打开页面看到引导卡 → 点击打开绑定弹窗；走假登录并导入一个歌单后，墙的 `trackCount` 等于 `GET /api/library` 的 `tracks.length`，页面可见卡片文字且无平台角标，补位数与 `fillCount` 一致。
- 性能：2000 张封面下旋转扫描的帧率不低于 55 FPS。S05 基线缺失，沿用 S31 自身帧率为对照；探针沿用 `window.__wallProbe` / `?probe=1`，`probe fps --scenario sweep` 命令行仍未实现，在证据里如实注明。
