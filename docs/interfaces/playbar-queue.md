# S41 播放条与队列

实现契约（2026-12-21，S46 于 2026-12-22 扩展播放模式、音质、预取与地址续取，同日晚间将底部界面改为整组默认隐藏）。真实曲库页默认只显示专辑墙；焦点信息条与播放条作为底部整组，鼠标移到屏幕底边时淡入。队列是当前范围内的全部可播放歌曲，从所点那首开始首尾循环；一首结束自动下一首；播放条提供封面缩略图、歌名、歌手、可拖动进度条与悬停时间、播放/暂停、上一首/下一首、音量与静音；播放条显示的曲目与焦点卡一致，焦点卡随播放曲目切换移动。

分层：`queue.ts` 是纯函数队列模型；S41 时 `controller.ts` 复用 S40 的 `audio.ts` 作为底层传输。S46 起控制器直接拥有取流、令牌、媒体元素、地址缓存、刷新定时器与播放模式规划，`audio.ts` 保留为 S40 的独立点播控制器；具体新增契约见 `playback-modes-quality.md`。`web/src/ui/playbar/**` 只读控制器状态并调用其方法。

## 队列（`web/src/playback/queue.ts`，新增）

```ts
import type { WallTrack } from '../wall/layout.ts';

export interface PlaybackQueue {
  readonly tracks: readonly WallTrack[];
  readonly index: number;
}

export const EMPTY_QUEUE: PlaybackQueue;

export function createQueue(scope: readonly WallTrack[], startTrackId: string | null): PlaybackQueue;
export function queueCurrent(queue: PlaybackQueue): WallTrack | null;
export function queueMove(queue: PlaybackQueue, delta: number): PlaybackQueue;
```

规则：

- `createQueue` 只保留 `playable === true` 的曲目，保持 `scope` 原顺序。
- 过滤后为空 → 返回 `EMPTY_QUEUE`（`tracks: []`、`index: -1`）。
- `startTrackId` 命中某首可播放曲目时，把队列旋转为以该曲为首（该曲之前的曲目依次排到末尾），`index` 为 `0`。
- `startTrackId` 为 `null` 或未命中（含不可播放或不在 `scope` 内）→ 不旋转，`index` 为 `0`（从第一首可播放曲目开始）。
- `queueCurrent` 返回 `tracks[index]`，`index` 越界或队列为空时返回 `null`。
- `queueMove(queue, delta)` 返回新队列，`index = ((index + delta) % length + length) % length`。`delta` 为 `1`（下一首）或 `-1`（上一首）时首尾循环：末首的下一首是第一首，首首的上一首是末首；单曲队列移动后仍是同一首。空队列或 `delta` 为 `0` 时返回队列本身（或等价副本）。

## 播放控制器（`web/src/playback/controller.ts`，新增）

```ts
import type { StreamResult } from '../api/stream.ts';
import type { WallTrack } from '../wall/layout.ts';

export const PLAYBACK_STATE_EVENT = 'playback:state';

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'failed';

export interface PlaybackState {
  status: PlaybackStatus;
  trackId: string | null;
  message: string | null;
  positionMs: number;
  durationMs: number;
  volume: number;
  muted: boolean;
  queueIndex: number;
  queueLength: number;
}

export interface PlayerAudioElement {
  src: string;
  currentTime: number;
  preload: string;
  hidden: boolean | string;
  paused: boolean;
  duration: number;
  volume: number;
  muted: boolean;
  dataset: Record<string, string | undefined>;
  play(): Promise<void>;
  pause(): void;
  removeAttribute(name: string): void;
  load(): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  remove(): void;
}

export interface PlaybackController {
  setScope(scope: readonly WallTrack[]): void;
  play(trackId: string): Promise<boolean>;
  next(): Promise<boolean>;
  previous(): Promise<boolean>;
  toggle(): Promise<void>;
  seek(ms: number): void;
  setVolume(volume: number): void;
  toggleMute(): void;
  stop(): void;
  state(): PlaybackState;
  dispose(): void;
}

export function isPlaybackState(value: unknown): value is PlaybackState;

export function createPlaybackController(options?: {
  fetchStream?: (trackId: string) => Promise<StreamResult>;
  createAudio?: () => PlayerAudioElement;
  dispatch?: (state: PlaybackState) => void;
}): PlaybackController;
```

默认行为：

- 默认 `createAudio` 创建隐藏的 `<audio data-mfr-audio>`（`preload = 'auto'`）并挂到 `document.body`，在首次需要播放时创建；`dispose` 时暂停、清空 `src` 并移除。单测可注入假元素。
- 默认 `dispatch` 在 `window` 派发 `CustomEvent<PlaybackState>('playback:state', { detail })`；每次状态变化都派发完整快照（`state()` 返回副本）。
- 控制器刚创建时状态为 `idle`、`trackId: null`、`message: null`、`positionMs: 0`、`durationMs: 0`、`volume: 1`、`muted: false`、`queueIndex: -1`、`queueLength: 0`；真实曲库页随后调用 `setScope(visibleTracks)`，把当前范围内可播放曲目写入空闲队列并派发带非零 `queueLength` 的快照。
- `setScope(scope)` 保存当前范围（浅拷贝）并立即重建可播放队列。空闲时进入 `idle`、`queueIndex: -1`、`queueLength` 等于新队列长度并派发，使队列与筛选结果同步；播放中若当前曲目仍在新范围的可播放曲目里，把队列重建为以当前曲目为首（`index: 0`，播放不中断）；当前曲目不在新范围时停止播放、清空取流缓存并采用新的空闲可播放队列。
- `play(trackId)`：用保存的范围 `createQueue(scope, trackId)`；队列为空或 `trackId` 不在队列中（不可播放或不在范围）返回 `false` 且不改变状态。否则开始播放 `queueCurrent(queue)`：
  1. 状态置 `loading`、`trackId` 为目标曲、`message: null`、`positionMs: 0`、`durationMs: 0`、`queueIndex: 0`、`queueLength: queue.tracks.length`，派发。
  2. 经底层 `audio.ts` 控制器取流并播放（沿用 S40 令牌、`src`、`play()` 与失败文案）。
  3. 底层派发 `playing` → 状态 `playing`；派发 `failed` → 状态 `failed` 并带底层文案；底层 `idle` 在控制器主动 `stop` 之外的场景忽略。
- `next()` / `previous()`：队列为空返回 `false`；空闲时加载新队列首曲；已有当前曲目时用 `queueMove(queue, 1 | -1)` 移动（首尾循环），按上面的方式加载当前曲目并播放；返回加载结果。暂停中按下一首/上一首会开始播放新曲目。
- 自动下一首：媒体 `ended` 事件触发；队列非空时 `next()`（末首结束后回到首首），队列为空时置 `idle`。不实现失败跳过与连续失败暂停（S45）。
- `toggle()`：
  - `playing` → `audio.pause()`，状态置 `paused`，位置与曲目保持，派发。
  - `paused` → `audio.play()`；媒体 `playing` 事件置 `playing` 并派发；`play()` 拒绝时置 `failed`（`message: '播放失败'`）。
  - `loading` → 忽略（等待取流/起播结果）。
  - `idle` → 队列非空时重新加载当前曲目，否则忽略。
  - `failed` → `trackId` 非空时重新加载该曲目，否则忽略。
- `seek(ms)`：没有当前曲目、音频元素不存在或 `durationMs <= 0` 时忽略；把 `ms` 夹在 `[0, durationMs]`，设置 `positionMs` 为新值、`audio.currentTime = ms / 1000` 并派发；媒体 `seeked` 事件到达时以 `audio.currentTime` 校准 `positionMs` 并派发。
- 进度来源：媒体 `timeupdate`、`durationchange`、`loadedmetadata` 事件更新 `positionMs`（`Math.round(audio.currentTime * 1000)`）与 `durationMs`（`audio.duration` 有限且非负时 `Math.round(audio.duration * 1000)`，否则 `0`）；位置或时长变化时派发。
- `setVolume(volume)`：夹在 `[0, 1]`，写入 `audio.volume`（若元素已创建）并更新状态、派发；不改变 `muted`。
- `toggleMute()`：`muted` 取反，写入 `audio.muted`（若元素已创建）并派发。
- `stop()`：底层停止并清空 `src`，状态回到 `idle` 快照（`status: 'idle'`、`trackId: null`、`message: null`、`positionMs: 0`、`durationMs: 0`、`queueIndex: -1`、`queueLength: 0`，音量与静音保持），队列清空，派发。
- `dispose()`：解绑元素与底层监听、底层销毁音频元素，状态回到 `idle` 快照（音量与静音保持）；之后调用方法无效。
- 底层连接：控制器把自身监听注入底层 `dispatch`（不触发底层默认的 `window` 派发），并把自己创建的音频元素通过 `createAudio` 交给底层；控制器在同一元素上监听 `timeupdate`、`durationchange`、`loadedmetadata`、`seeked`、`playing`、`ended`、`error` 等媒体事件。同一曲目失败后重试沿用 S40 底层行为。
- `isPlaybackState` 校验对象形状：`status` 为五种取值之一，`trackId`/`message` 为 `string | null`，`positionMs`/`durationMs` 为有限非负数，`volume` 为 `[0, 1]` 内有限数，`muted` 为布尔，`queueIndex`/`queueLength` 为整数且 `queueLength >= 0`。

## 底部整组（`web/src/ui/bottomdock/BottomDock.tsx`、`bottomdock.css`，新增）

- 真实曲库页把 `FocusBar` 与 `PlayBar` 作为同一组渲染在 `div.bottom-dock` 内；`?fixture=2000` 不渲染这层，仍单独显示 `FocusBar` 供焦点卡场景验证。
- `shouldRevealBottomDock(distanceFromBottom, currentlyVisible)` 是纯函数：隐藏状态只有 `distanceFromBottom <= 12` 才显示；已显示状态保持到 `distanceFromBottom <= 188`，超过 188 后收起。12px 与 188px 之间形成迟滞，避免边界抖动。
- `BottomDock` 监听 `window.pointermove`（忽略触摸）与 `pointerdown`（只处理触摸），以指针到视口底边的距离切换 `data-visible="true"|"false"`；窗口失焦或鼠标离开文档时收起。
- `.bottom-dock` 固定覆盖视口，`z-index: 20`，默认 `opacity: 0`、`pointer-events: none`、`transform: translateY(18px)`，以 200ms 透明度 / 220ms 位移过渡；默认状态下整层不拦截专辑墙点击。`.bottom-dock .playbar` 在组隐藏时同样 `pointer-events: none`。
- `.bottom-dock--visible` 或 `.bottom-dock--focus-visible` 时整组变为 `opacity: 1`、归位，并只把组内 `.playbar` 恢复为 `pointer-events: auto`；`.focusbar` 自身始终不接收指针。组件通过根节点 `focusin` / `focusout` 在下一帧检查当前 `:focus-visible` 并维护 `.bottom-dock--focus-visible`，因此键盘焦点进入底部控件时即使 `data-visible` 仍为 `false` 也会显示整组，而鼠标点击留下的普通焦点不会在移开后粘住整组。`BottomDock` 还在窗口 `pointermove` 中检测 `.playbar--timeline-active`，拖动进度条期间不按指针位置收起；释放后的下一帧再按 12px / 188px 阈值判定。
- 不在这层使用 `:has()` 选择器。实测即使夹具页不渲染 `.bottom-dock`，`.bottom-dock:has(:focus-visible)` 仍会把专辑墙帧率从约 97 FPS 拉到约 59 FPS；键盘焦点与拖动状态由组件事件维护，样式只匹配普通类名。
- 呼出底部整组只显示焦点信息条与播放条主体；播放条内 `.playbar__timeline` 仍按自己的悬停 / 键盘焦点 / 拖动规则显示，鼠标停在视口底边但未进入 `.playbar` 时时间轴保持隐藏。
- `prefers-reduced-motion: reduce` 时关闭整组过渡。

## 播放条（`web/src/ui/playbar/PlayBar.tsx`、`playbar.css`，新增）

- 仅普通视图且墙上至少有一首曲目时渲染（`?fixture=2000` 不渲染）。Props：`controller: PlaybackController | null` 与 `tracks: readonly WallTrack[]`；组件订阅 `PLAYBACK_STATE_EVENT`（用 `isPlaybackState` 校验）并读取 `controller.state()` 初始化。
- 当前曲目通过 `state.trackId` 在 `tracks` 中查找；`idle` 或找不到时标题显示 `未播放`、歌手为空、封面为占位符。
- 结构（后缀 `**` 为验证稳定选择器）：
  - 根：`footer.playbar`，`role="region"`、`aria-label="播放条"`。
  - 封面：`.playbar__cover` 为 `<img>`（`src = coverSourceUrl(track.coverUrl, 'small')`，空串或加载失败时显示 `.playbar__cover--empty` 占位 `♪`）。
  - 信息：`.playbar__title` 显示歌名，`.playbar__artist` 显示歌手。
  - 控制按钮：`button[aria-label="上一首"]`、播放切换 `button[aria-label="播放"]` / `button[aria-label="暂停"]`（`playing` 或 `loading` 时显示 `暂停`，其余显示 `播放`）、`button[aria-label="下一首"]`。上一首/下一首在 `queueLength === 0` 时 `disabled`。
  - 时间轴：`.playbar__timeline` 同时包含当前时间、进度条和总时长，默认 `opacity: 0`、`pointer-events: none`、`transform: translateY(3px)`；鼠标移入 `.playbar`、键盘焦点落在 `.playbar__progress` 上或正在拖动时，变为 `opacity: 1`、`pointer-events: auto`、`transform: translateY(0)`，以 180ms 过渡浮现；移出播放条且进度条没有键盘焦点时收起。全页只在播放条保留这一条播放进度，`.focusbar` 不再渲染进度条。
  - 进度：`.playbar__progress` 为 `role="slider"`、`aria-label="播放进度"`、`tabIndex=0`、`aria-valuemin=0`、`aria-valuemax=durationMs`、`aria-valuenow=displayMs`；内部 `.playbar__progress-fill`（宽度百分比）与 `.playbar__thumb`（位置百分比）。
  - 时间：`.playbar__time--current` 显示 `formatTime(displayMs)`，`.playbar__time--duration` 显示 `formatTime(durationMs)`；格式为 `mm:ss`（两位分钟与秒，分钟超过 59 时继续累加，如 `75:03`）。
  - 悬停/拖动时间：`.playbar__hover-time` 元素常驻 DOM，文本在悬停或拖动时为目标时间 `mm:ss`，否则为空；带 `data-visible="true"` 时可见。
  - 音量：`button[aria-label="静音"]` / `button[aria-label="取消静音"]`（`state.muted` 为真时显示取消静音），`input[type="range"].playbar__volume`（`aria-label="音量"`、`min=0`、`max=100`、`step=1`、值为 `Math.round(state.volume * 100)`）。
- 交互：
  - 点击播放切换调用 `controller.toggle()`，上一首 `controller.previous()`，下一首 `controller.next()`，静音 `controller.toggleMute()`；音量滑块变化调用 `controller.setVolume(value / 100)`。
  - 进度条指针按下：`setPointerCapture`，进入拖动，播放条加 `playbar--timeline-active` 以在指针移出播放条时仍显示时间轴；指针移动按 `(clientX - rect.left) / rect.width` 计算比例并夹在 `[0, 1]`，`displayMs = ratio * durationMs`，同时显示 `.playbar__hover-time` 文本；拖动期间不调用 `seek`。指针抬起时若在拖动中，调用 `controller.seek(displayMs)` 并结束拖动；`pointercancel` 只结束拖动不提交。`durationMs <= 0` 时忽略拖动。
  - 指针移到进度条上未拖动时同样按位置更新 `.playbar__hover-time` 文本并显示；移出且未拖动时清空文本并隐藏。
  - 进度条键盘：`ArrowLeft` / `ArrowRight` 以 5 秒步长调用 `controller.seek`。
  - 拖动期间显示的当前时间与填充宽度用本地 `displayMs`，不被外部状态覆盖；结束后回到 `state.positionMs`。
- 布局：`.playbar` 固定底部居中（`bottom: 18px`，`z-index: 20`，宽 `min(940px, calc(100vw - 32px))`，玻璃拟态与现有面板一致）。默认随 `BottomDock` 隐藏且 `pointer-events: none`；整组可见时才可交互。`.focusbar` 上移到 `bottom: 118px`，`.wall-notice` 上移到 `bottom: 190px`，三者与顶栏互不遮挡。

## 接线（`web/src/App.tsx`、`web/src/ui/focusbar/FocusBar.tsx`，修改）

- `App.tsx` 改用 `./playback/controller.ts` 的 `createPlaybackController` 与 `isPlaybackState`；创建、销毁仍放在墙面挂载 effect 内（兼容 StrictMode），并用状态把控制器传给 `PlayBar`。
- `visibleTracks` 变化时调用 `controller.setScope(visibleTracks)`；点选可播放卡仍调用 `controller.play(pick.track.id)`，不可播放卡仍只提示。
- 监听 `PLAYBACK_STATE_EVENT`：
  - `status === 'failed'` 且 `message` 非空 → 显示 `.wall-notice`；其余状态（含 `paused`）清掉提示。
  - `trackId` 非空且 `status !== 'failed'` 时，只有该 `trackId` 与上一次同步的曲目不同才继续：若 `visibleTracks` 中存在该曲目且 `window.__wallProbe.focusIndex` 不等于其索引，调用 `probe.setFocus(index)`。因此上一首/下一首、自动下一首和首次起播会让墙随之转动，而同一曲目的 `timeupdate`、暂停、seek、音量或队列位置快照不会把用户拖拽/滚轮漫游后的焦点抢回正在播放的卡；点击切换时墙已在点选时聚焦，`loading/playing` 快照因索引相同跳过重复转动。
- `FocusBar` 保留焦点歌名/歌手显示，不再订阅 `playback:state`，也不再渲染进度条；播放进度只在底部播放条呈现。
- 渲染：普通视图且 `visibleTracks.length > 0` 时用 `<BottomDock>` 同时包住 `<FocusBar accent={coverAccent} />` 与 `<PlayBar controller={controller} tracks={visibleTracks} accent={coverAccent} />`；`?fixture=2000` 只渲染 `<FocusBar>`，不渲染底部整组或播放条。

## 验证契约

- 单元：`web/src/playback/queue.test.ts` 覆盖只保留可播放曲目、从所点曲目旋转、未命中/`null` 回退首首、`queueCurrent`、下一首/上一首、首尾循环、单曲队列与空队列；`web/src/playback/controller.test.ts` 覆盖 `play` 建队与起播、`next`/`previous` 循环并切换、暂停/继续、`ended` 自动下一首与末首回卷、`seek` 夹取与 `seeked` 校准、`timeupdate`/`durationchange` 进度、音量夹取与静音、`stop`/`dispose`、`isPlaybackState` 校验。S40 的 `audio.test.ts` 保持通过。
- 实机：`verify.mjs app --scenario playbar` 在真实 Chrome 中走临时数据目录与 `MFR_DEV_FAKE_LOGIN=1`，假登录后以路由桩提供 5 首曲目（4 首可播放带彩色 data URL 封面 + 1 首不可播放）与每首不同频率的 12 秒 WAV 音调，真实鼠标点当前可见的第一张可播卡（索引 0）开始播放，依次验证：初始和首次播放时 `.bottom-dock` 为 `data-visible=false`、`opacity=0`、播放条 `pointer-events=none`，标题/歌手仍与焦点卡及隐藏的 `.focusbar__title` 同步、封面缩略图已加载；鼠标移到视口底边 6px 后整组为 `opacity=1`、播放条 `pointer-events=auto`，此时时间轴仍为 `0/none`；鼠标移回墙面后整组再次 `0/none`；真实 Tab 键导航进入各底部控件并聚焦进度条时整组与时间轴临时显示；全页 `progressControlCount=1`，`.playbar__progress` 为 1，`.focusbar__progress` 为 0；上一首/下一首切换曲目且焦点卡与播放条同步，首首上一首回卷到末首、末首下一首回到首首；暂停后 `<audio>.paused` 为真且按钮变为 `播放`，继续后恢复；悬停进度条显示对应 `mm:ss` 时间；拖动进度条后 `seeked` 事件在 200ms 内到达，`currentTime` 落到目标位置附近并继续前进，播放条当前时间与填充宽度更新；静音切换 `audio.muted` 与按钮标签，音量滑块设为 40 后 `audio.volume` 约为 0.4；把进度拖到曲尾等待自动下一首（末首时回卷到首首）且焦点卡同步；最后在音频播放中拖动墙面并在归位后等待 900ms，确认焦点停在漫游结果、不被后续 `timeupdate` 拉回播放曲目，期间音频继续前进；控制台无错误；写出 `artifacts/playbar.png`。
- 性能：指标为拖动提交到 `seeked` 事件（页面内捕获 `pointerup` 时间戳到 `<audio>` 的 `seeked` 事件），失败线 200ms；做多次拖动取 p95 与最大值。计划中的 `probe app --scenario seek` 命令行探针仍未实现，由验证脚本在页面内计时并在证据中注明；基线为 S40 的点选到出声 p95（423ms）。拖动期间不实时 seek，只在抬起时提交一次。
