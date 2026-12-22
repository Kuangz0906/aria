# S24 筛选、排序与动画重排

实现契约（2026-12-22）。本切片在顶栏提供曲库筛选、排序与“隐藏不可播放歌曲”开关；筛选结果由纯选择器从原始曲库同步派生，墙面按曲目 ID 连续重排，播放队列跟随当前范围。

## 曲库数据与纯选择器

### `WallTrack`（`web/src/wall/layout.ts`）

`WallTrack` 在既有展示字段外保留每首歌的歌单归属，`web/src/wall/data.ts` 映射时复制数组和对象，避免墙面或选择器修改服务端快照：

```ts
interface WallTrack {
  id: string;
  title: string;
  artist: string;
  platform: 'qq' | 'netease';
  coverUrl: string;
  playable: boolean;
  playlistIds: readonly string[];
  playlistOrders: Readonly<Record<string, number>>;
}
```

`parseWallLibrary` 逐项严格校验 `playlistIds` 为字符串数组、`playlistOrders` 为有限数字组成的对象；缺字段或类型错误的单项跳过，不影响其余曲目。

### `selectWallTracks`

```ts
type WallFilter =
  | { kind: 'all' }
  | { kind: 'platform'; platform: WallTrack['platform'] }
  | { kind: 'playlist'; playlistId: string };
type WallSort = 'playlist' | 'title';

function selectWallTracks(
  tracks: readonly WallTrack[],
  options: {
    filter: WallFilter;
    sort: WallSort;
    hideUnplayable: boolean;
    playlistIds: readonly string[];
  },
): WallTrack[];
```

- 始终返回新数组；未命中筛选条件或 `hideUnplayable=true` 且 `playable=false` 的曲目不会残留在结果中。
- 歌单数量取 `playlistIds` 去重后的顺序作为分组顺序。
- 按歌单排序：选中具体歌单时按该歌单的 `playlistOrders[playlistId]` 排；其他筛选先按曲目所属的首个已选歌单分组，再按该歌单内顺序排。缺失顺序落到末尾，最后按原始曲库顺序稳定排序。
- 按歌名排序使用 `localeCompare('zh-CN', { numeric: true, sensitivity: 'base' })`，同名的先后关系保持原始曲库输入顺序。
- 选择器不修改输入对象或歌单归属字段。

## 派生状态与顶栏控件

- `useLibraryStore` 同时保存原始 `libraryTracks` 与 `filter`、`sort`、`hideUnplayable`；三个 setter 在同一个同步状态更新里重算 `wallTracks`。默认值为 `{ kind: 'all' }`、`'playlist'`、`true`。
- 曲库加载、导入中的静默刷新、`refreshTotal` 与歌单列表刷新都复用同一派生函数，并保留用户当前筛选、排序与隐藏设置。
- `LibraryControls` 渲染在非 fixture 顶栏左侧：
  - `select[aria-label="筛选曲库"]`：`全部`、`QQ 音乐`、`网易云`，以及按平台分组的已加载歌单选项。
  - `[role="group"][aria-label="排序方式"]`：`按歌单`、`按歌名` 两个带 `aria-pressed` 的按钮。
  - `input[type="checkbox"][aria-label="隐藏不可播放歌曲"]`：默认选中。
- 控件只调用 store 的同步 setter，不在组件内筛选或复制墙数据。

## 播放队列范围

- `App` 在 `visibleTracks` 变化时调用 `controller.setScope(visibleTracks)`。队列由当前墙体范围内可播放的曲目重建；`hideUnplayable=true` 时不可播放但要保留在展示墙上的歌曲（关闭隐藏时）不进入播放队列。
- 空闲时 `setScope` 仍重建队列并派发 `playback:state`，`queueLength` 立即与选择器结果中可播放的数量一致。
- 当前曲目仍在范围内时，控制器按曲目 ID 保留当前队列位置并维持播放状态。
- 当前曲目被筛掉时，停止并清空旧音频与取流缓存状态，转为 `idle`，采用新范围；此时点上一首/下一首或播放会从新队列起点开始。

## 默认即时与动画重排

### 纯重排函数（`web/src/wall/reflow.ts`）

```ts
const WALL_REFLOW_MS = 720;

function reflowProgress(elapsedMs: number, durationMs?: number): number;
function entryReflowStart(target: WallPose): ReflowPoseStart;
function buildReflowStarts(
  previousPoses: readonly WallPose[],
  nextPoses: readonly WallPose[],
  previousScales?: ArrayLike<number>,
): ReflowStarts;
function interpolateReflowPose(
  start: WallPose,
  target: WallPose,
  progress: number,
  out: WallPose,
): void;
function reflowScaleAt(startScale: number, progress: number): number;
```

- 默认时长 `720ms`，进度夹在 `[0, 1]` 后使用三次缓出 `1 - (1 - p)³`，端点精确为 0 和 1。
- 保留曲目按 `track.id` 从旧布局当前位置与比例出发；新进入曲目的起点在目标卡附近并缩至 `0.84`，再放大到 1。
- 位置和旋转沿最短角差连续插值，并写入可复用的渲染姿势对象，避免每帧新建 2000 组对象。

### 墙面接口与调度（`web/src/wall/scene.ts`）

- `setTracks(tracks, { animate?: boolean })`：`animate` 默认 `false`，保持既有立即重建语义；实时曲库的 `App` 在筛选、排序、隐藏状态变化时传 `{ animate: true }`。
- 重排从触发请求的 `setTracks` 入口计时，构建、卡片/标签更新与动画合计不超过 800ms。重排期间暂停批量基础封面、高清前景层和 800px hero 请求，完成后重新调度；减少动态效果偏好下直接落终态。
- 优先按曲目 ID 保留当前焦点；原焦点曲目被移除时停在既有视角最近的可用列。焦点权重、亮度角、轮廓、hero、DOM 标签与着色器中的卡片角随重排逐帧更新。
- 指针按下/拖动、滚轮、键盘、`setFocus`、`setAngle`、运行中切到减少动态或再次重建都会取消当前重排并精确收敛到终态，之后的新交互以终态为起点。

### 封面连续性缓存（`web/src/wall/cover-cache.ts`）

- 已解码的 128px 基础封面按“曲目 ID + 封面 URL”存入场景内 256 项 LRU；容量覆盖活动视野 ±20 列的最多 205 张真实卡，并随新加载推进淘汰最久未用项。
- 重建前只检查新布局中仍处于活动窗口且键精确匹配的姿势：移除的曲目不在新布局中，封面 URL 变化会产生不同键，二者都不会复用旧图。
- 命中缓存的封面在新图集创建后、首帧重排渲染前同步 `assign`，把透明度直接设为 1，并立即提交实例属性和图集上传；`loaded` 同步标记后，加载泵会跳过这些槽位，不重复取图。
- 原焦点曲目被筛掉而新焦点尚无缓存时，重排期间只允许为当前焦点补一张 128px 基础封面并立即显示；其余基础封面、高清前景层和 hero 仍保持暂停。命中缓存时不会产生这次请求。

### 探针扩展（`window.__wallProbe`）

| 字段 | 含义 |
| --- | --- |
| `trackIds` | 当前墙上真实曲目的完整 ID 顺序，与选择器结果一致 |
| `reflowing` | 是否正在播放重排动画 |
| `reflowProgress` | 当前缓动进度；静态或结束时为 1 |
| `lastReflowMs` | 最近一次重排从请求入口到结束的毫秒数（含构建） |
| `reflowDurationMs` | 动画目标时长，正常为 720ms |
| `reflowFrames` | 最近一次重排实际推进的动画帧数 |
| `coversRestoredOnReflow` | 最近一次重建在首帧前从解码缓存同步装回新图集的基础封面数 |
| `focusCoverAvailable` | 当前焦点是否已有基础封面；缓存命中或重排中的单张焦点补齐成功时为 `true` |
| `setTracks(tracks, options?)` | 更新墙面；默认立即生效，`{ animate: true }` 启用重排 |

## 验证契约

- 单元：`web/src/wall/refilter.test.ts` 覆盖筛选、歌单/平台组合、两种排序、隐藏开关、稳定性、空结果与“无残留卡片”；`web/src/wall/reflow.test.ts` 覆盖 720ms 缓动、保留/新增起点、最短角插值与比例变化；`cover-cache.test.ts` 覆盖无歧义缓存键、LRU 淘汰、活动窗口/距离排序及封面变更不命中；`library.test.ts` 覆盖同步派生与控件状态保留；`controller.test.ts` 覆盖空闲与当前曲目被筛掉时的队列同步。
- 实机：`node .agents/skills/verify-aria/scripts/wall-refilter.mjs` 在隔离端口用 2000 首双平台夹具（每首封面颜色和编号不同）切换全部筛选、两种排序与隐藏开关，逐项核对完整 `trackIds`、卡片/补位数量、可见标签 ID、空闲队列长度、重排时长、帧率、hero 暂停，以及重排首尾的缓存恢复数、占位数和焦点封面可用性；重排期间基础封面只允许出现当前焦点至多一张补齐。
- 性能：失败线为操作到完成超过 800ms，或重排期间低于 55 FPS；脚本同时记录实际墙钟耗时、探针耗时、重排帧数与 FPS。
