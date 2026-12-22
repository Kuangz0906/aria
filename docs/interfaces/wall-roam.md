# 专辑墙漫游（S43 评审追加）

实现契约（2026-12-22）。在 `s43/focus-animation` 评审反馈“鼠标能滑动专辑墙、点击特效要简单并只旋转一次归位”下补齐 S35 的拖拽、滚轮与惯性漫游，同时保持 S43 的 520ms 单次归位过渡。

## 纯函数（`web/src/wall/roam.ts`，新增）

```ts
export const DRAG_THRESHOLD_PX = 5;
export const ROAM_COLUMNS_PER_VIEWPORT = 6;
export const ROAM_DECAY_SECONDS = 0.18;
export const ROAM_STOP_COLUMNS_PER_SECOND = 0.08;
export const ROAM_MAX_COLUMNS_PER_SECOND = 12;

export function dragExceededThreshold(dx: number, dy: number): boolean;
export function roamRadiansPerPixel(angularStep: number, viewportWidth: number): number;
export function dragRotationDelta(dx: number, radiansPerPixel: number): number;
export function wheelAxisPixels(deltaX: number, deltaY: number, deltaMode: number): number;
export function releaseColumnVelocity(
  samples: readonly { x: number; at: number }[],
  viewportWidth: number,
  now: number,
): number;
export function wheelColumnVelocity(
  previous: number,
  deltaPixels: number,
  elapsedMs: number,
  viewportWidth: number,
): number;
export function decayRoamVelocity(velocity: number, dtSeconds: number): {
  deltaColumns: number;
  velocity: number;
};
```

- 指针位移用 `hypot(dx, dy) >= 5` 判定拖拽；`< 5px` 仍是点击。判定为拖拽后不调用 `onPick`。
- 灵敏度按列宽换算：整屏宽度拖拽对应 6 列，即 `radiansPerPixel = angularStep * 6 / viewportWidth`。向左拖 `dx < 0` 时旋转为正（前进），右拖为负。2000 卡夹具的 `angularStep` 为 0.9°，120 卡真实墙为 15°，两者都保持“大约一张卡宽拖过一列”的手感。
- 滚轮优先取绝对值更大的轴：横向 `deltaX` 优先，普通竖向 `deltaY` 兜底（Shift+滚轮被浏览器转成横向增量时同样生效）。`deltaMode` 1（行）按 16px、2（页）按 800px 换算。`ctrlKey` 滚轮是缩放，不拦截。
- 指针释放速度取最近 90ms 的采样首尾位移除以时长，反向映射为墙的前进方向并夹在 ±12 列/秒；停顿超过 90ms 再松手速度为 0。
- 惯性使用指数衰减闭式积分：`v(t) = v0 * exp(-t / 0.18)`，`Δ = v0 * 0.18 * (1 - exp(-dt / 0.18))`，低于 0.08 列/秒停止。把同一时长拆成不同 `dt` 累加得到相同旋转量。

## 输入与焦点交接（`web/src/wall/scene.ts`）

- `pointerdown`（主指针、左键）只记录起点、时间与采样，不立即拾取。`pointermove` 未跨过 5px 时不改变场景；跨过阈值后 `setPointerCapture`、光标切到 `grabbing`、调用 `beginRoam()` 清空焦点权重与轮廓，再从起点累计位移旋转墙面。`pointerup` 在未拖拽时走 `pickCardAt`（命中轨道则 `setFocusAt(index)` 并调用 `onPick`）；拖拽后的 `pointerup` 会先补上最后一段指针位移再计算释放速度，不拾取、不播放，避免末次移动只出现在抬起坐标时丢掉跟手距离。`pointermove/up/cancel` 只接受当前活动 `pointerId`，第二根手指或另一支笔的抬起/取消不会结束主拖拽，也不会按它的位置误点卡片。`pointercancel`、鼠标键中途丢失或窗口 `blur` 都只归位不滑行。监听挂在 `window` 上，保证拖出画布或窗口失焦后也能结束手势。
- `wheel` 监听在 `.wall-host canvas` 上并使用 `{ passive: false }`；有效滚轮先 `preventDefault`。若焦点卡正在显示则先清空焦点并取消进行中的 520ms 过渡，再按增量旋转并把增量混合进当前惯性速度（`0.5 * previous + 0.5 * instant`，夹在 ±12 列/秒）。滚轮输入连续到达时每帧同时积分已有惯性；事件停止后按指数衰减至停止。
- 拖动或滚轮旋转期间没有主导焦点卡，`focusOutlined=false`、`focusVisible=false`，亮度中心 `uFocusAngle` 始终等于当前墙面旋转角，标签每帧重投影。旧的放大卡和轮廓立即退回墙内，任一时刻不会出现移动中的放大卡或第二枚轮廓。
- 惯性在 rAF 中用 `deltaMs`（夹在 0–100ms）积分；低于停止阈值后若手势已结束，`settleRoam()` 执行：把 `group.rotation.y` 归一化到 `[-π, π]`，选择 `nearestFocusIndex(rotation)`（只看真实轨道，先比角距再比 `|y|`，因此 5 行时优先中间行），调用 `setFocusAt(nearest, true, true)`。该调用从空权重出发，沿最短角差把墙转正到该列并用 S43 的后半段把卡放大归位；每次完整手势只派发一次 `wall:focuschange`。
- `setFocusAt` 支持“同一索引但尚未归位”也启动过渡：仅当 `next === previous`、该卡权重已达 1 且旋转已精确对齐时才直接落终态。`setFocusAt`、`setAngle`、`rebuildTracks`、键盘方向键和销毁都会先 `stopRoamMotion()`；拖拽进行中方向键被忽略。`pointerdown` 会立即停止正在进行的惯性。
- `window` 的方向键快捷键只处理未修饰、未阻止、非输入法组合的裸 `ArrowLeft/ArrowRight`。`input/textarea/select`、可编辑区域、`role=slider/spinbutton/textbox/combobox/listbox` 元素或任一已打开的 `role=dialog` 会保留自己的左右键语义；播放进度、音量与账号/歌单弹窗不会顺带转动墙面。
- 减少动态效果（`prefers-reduced-motion: reduce`）：拖拽和滚轮仍按增量直接旋转，但释放/滚轮后不保留速度，立即 `settleRoam()`；`setFocusAt` 在无动画模式下瞬间对齐并显示焦点卡。挂载后系统偏好再切到减少动态时，运行中的焦点过渡会在下一帧直接收敛，无手势的惯性立即停止并归位；切回正常动态后后续过渡恢复动画。滚轮速度被置 0 后由 rAF 的静默判定（`now - wheelLastAt >= 120ms`）完成归位，避免细小触控板增量抖动时反复进出焦点。
- `.wall-host canvas` 增加 `cursor: grab` 与 `touch-action: none`，拖拽时内联改为 `grabbing`，结束后恢复。`dispose()` 移除 `wheel` 与 `window` 上的指针监听并取消手势捕获。

## 播放同步（`web/src/App.tsx`）

- `onPlaybackState` 保存 `syncedPlaybackTrackRef`：非 `failed` 事件的 `trackId` 与上次不同，或收到新的 `loading` 请求（包括同曲失败后的重试）时调用 `probe.setFocus(index)`；`trackId === null` 清空记录。`timeupdate`、暂停/恢复、试听跳转、音量/静音与队列位置变化不再把用户刚滑动到的焦点拉回正在播放的卡。上一首/下一首、自动下一首、首次起播与重试仍会让墙转到对应曲目。
- 点击卡片的路径仍是 `pointerup → setFocusAt → onPick → controller.play`；因为焦点在抬起时已切到目标曲目，随后的 `loading/playing` 快照的 `focusIndex` 检查会跳过重复转动。

## 验证契约

- 单元：`web/src/wall/roam.test.ts` 覆盖 5px 阈值（4.9/5/3-4-5）、六列灵敏度与左右拖方向、滚轮横纵优先与行/页归一化、滚轮速度混合、90ms 释放速度与暂停归零、±12 列/秒夹取、30×10ms 与单次 300ms 衰减的帧率无关一致性、单调衰减与总位移闭式值。`transition.test.ts` 维持顺序权重交接断言。
- 实机：新增 `wall-roam.mjs` 在真实 Chrome 的 2000 卡夹具上验证：600px 快速左拖（拖拽中焦点清空、0 次焦点事件、松手后继续前进、结束后 1 次事件且焦点可见）、32 步持续拖拽帧率（失败线 55 FPS）、拖拽中窗口失焦只归位且不滑行、第二指针抬起不会结束主拖拽或误点、停顿后只在 `pointerup` 报告的末段位移也会落到正确列、3px 轻点保持原焦点与 1 次事件、800px 横向与纵向滚轮都转动并带惯性、过渡运行中动态切到减少动态会立即收敛、重启后减少动态模式下可直接拖拽但无惯性且焦点立即落位。真实点击另一张可见卡后逐帧检查 `transitionRuns=1`、`continuousDirection=true`、`stableAfterSettle=true`，即 520ms 内只沿同一方向归位一次，停稳后再等 180ms 不再旋转或派发事件。输出 `artifacts/wall-roam-drag.png`（拖拽中：无放大卡、无轮廓）与 `artifacts/wall-roam.png`（归位后：一张放大卡、一枚轮廓）。
- 回归：`focus-animation`、`focus-card`、`wall-layout`、`wall-live`、`cover-loading`、`wall-sweep`、`click-to-sound`、`playbar` 全部通过。`playbar` 的 `keyboardIsolation` 验证音量滑块、进度滑块和打开的账号弹窗各自消费左右键，墙面焦点不被误切；`roamWhilePlaying` 验证播放中拖墙后焦点保持且时间线继续前进。
- 全量：`npm run check` 退出 0（vitest 361 通过 / 10 跳过，Python 82，Node 28）。
