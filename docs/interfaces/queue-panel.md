# S42 队列面板与下一首播放

实现契约（2026-12-22）。本切片在 S41 播放队列之上增加可见队列、任意队列项跳播、卡片与队列项的“下一首播放”，并把队列快照从播放控制器的唯一状态源投影到右侧面板。

## 队列插入规则（`web/src/playback/queue.ts`）

```ts
export function queuePlayNext(queue: PlaybackQueue, track: WallTrack): PlaybackQueue;
```

- 目标是当前曲目时返回原队列；不可播放的曲目返回原队列。
- 空队列以目标曲目建立单曲队列，`index: 0`（控制器在尚未播放时仍拒绝该操作，纯函数只表达队列形状）。
- 非空队列的 `index` 越界，或找不到当前曲目时返回原队列。
- 目标已在队列中时先移除原位置，保证队列内不出现重复曲目；目标不在队列中时直接采用传入曲目。
- 目标是当前曲目之外的任意曲目时，把它插到当前曲目之后。当前曲目在末尾时插在数组末尾，因此 `queueMove(queue, 1)` 仍以目标曲目为下一首，后续再按首尾循环。
- 若目标原在当前曲目之前，移除目标会使当前曲目索引前移；返回值中的 `index` 必须重新指向当前曲目。其余曲目的相对顺序不变。
- 目标已经位于当前曲目之后的第一位且没有重复项时返回原队列对象，不制造虚假的队列变更。
- 函数不修改输入队列或其数组。

## 控制器队列接口（`web/src/playback/controller.ts`）

```ts
export const PLAYBACK_QUEUE_EVENT = 'playback:queue';

export interface PlaybackQueueSnapshot {
  readonly tracks: readonly WallTrack[];
  readonly index: number;
  readonly revision: number;
}

interface PlaybackController {
  queue(): PlaybackQueueSnapshot;
  playQueueItem(trackId: string): Promise<boolean>;
  playNext(trackId: string): boolean;
}
```

- `queue()` 返回当前队列的防御性副本。`revision` 是控制器内单调递增的队列变更号；曲目、顺序或当前索引变化时递增。
- 每次队列变化在 `window` 派发 `CustomEvent<PlaybackQueueSnapshot>('playback:queue')`，并另由 `isPlaybackQueueSnapshot` 校验索引范围与完整 `WallTrack` 字段。进度刷新只派发 `playback:state`，不派发队列事件。
- `playQueueItem(trackId)` 在当前队列中按曲目 ID 查找，保留队列顺序与索引，从该项立即加载播放。未知曲目返回 `false`；点击当前曲目返回 `true` 且不重载、不重置进度。
- `playNext(trackId)` 仅在有当前播放曲目时生效；目标可以是当前队列中的曲目，或当前范围中可播放的新曲目。它调用 `queuePlayNext` 调整队列，不中断当前音频。成功调整、目标已是当前曲目或已位于下一首时返回 `true` 且不派发重复事件；空闲、无队列、不可播放或范围外的新曲目返回 `false`。
- `play`、`next`、`previous`、自动续播、`setScope` 重建队列、`stop` 与 `dispose` 继续遵守 S41；凡改变队列快照的路径都同步派发队列事件与完整播放状态。

## 队列面板与播放条（`web/src/ui/queue/**`、`web/src/ui/playbar/**`）

- 队列面板是 `aside.queue-panel`，`role="dialog"`、`aria-label="播放队列"`。右侧固定展开，避开底部播放条；`Escape` 与关闭按钮关闭，返回焦点到播放条的队列按钮。
- 顶部“正在播放”区显示封面、歌名、歌手、当前时间、总时长与白色玻璃进度条。它和播放条、焦点卡都订阅同一份 `PlaybackState`；三处共用 `formatTime`，焦点卡进度条用 `aria-valuetext="mm:ss / mm:ss"` 暴露与播放条相同的精确时间。
- 面板只在打开时挂载：顶部正在播放区单独订阅 `playback:state`，列表只订阅 `playback:queue` 并以快照 `index` 标出当前项，因此每秒进度刷新不会重渲染列表。当前项带 `aria-current="true"` 与高亮样式；点击行主体调用 `playQueueItem`，面板保持打开并随队列事件切换高亮。
- 每个队列行有独立的“下一首播放”按钮，调用 `playNext`；当前曲目的按钮禁用。队列事件发生后，列表立即按新顺序重排。
- 播放条控制区新增 `button[aria-label="播放队列"]`（打开时 `aria-label="关闭播放队列"`），带 `aria-expanded` 与 `aria-controls`；按钮只控制面板开合，队列数据仍完全来自控制器。

## 卡片入口（`web/src/wall/scene.ts`、`web/src/App.tsx`）

- 在任意卡片上右键，墙面在该卡片位置显示一个仅含“下一首播放”的玻璃菜单并聚焦菜单项；点击菜单项调用控制器 `playNext` 并关闭。点击别处或按 `Escape` 也关闭；菜单打开时按 `Escape` 只关闭菜单，不连带关闭下方队列面板。
- 菜单不改变播放、不重启音频；尚未播放或目标不可播放时菜单项仍可点击，由 `App` 给出与点击卡片一致的提示。
- 该入口只增加 `contextmenu` 命中与一次性菜单，不实现 S36 的持续悬停倾斜、自动漫游或悬停双按钮。

## 验证契约

- 单元：`queue.test.ts` 覆盖新曲插入、已有曲目移动且去重、已位于下一首时不产生变更、当前索引修正、当前曲目不变、末尾插入、不可播放与空队列；`controller.test.ts` 覆盖队列快照/事件、无音频中断的已满足 `playNext`、任意队列项跳播、当前项不重播、空闲拒绝、越界索引与不完整快照拒绝。
- 实机：`verify.mjs app --scenario queue-panel` 复用临时曲库与本地 WAV，真实打开面板、点击队列项与队列项“下一首播放”、右键卡片“下一首播放”，同页读取三处歌名、精确 `mm:ss` 时间与进度；验证不可播放卡片给出提示且不改顺序、菜单打开时 `Escape` 只关闭菜单，列出当前项高亮与顺序变化；记录控制台错误并输出 `artifacts/queue-panel.png`。
- 性能：播放中打开队列面板，在页面内用 `requestAnimationFrame` 连续采样 2 秒；失败线为低于 55 FPS。计划中的 `probe fps --scenario playing` 命令行探针仍未实现，沿用 S41 的页面内测法并在证据中注明。
