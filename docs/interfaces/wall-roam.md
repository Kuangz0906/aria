# 专辑墙漫游（S43 评审追加）

实现契约（2026-12-22，点击才放大修订）。在 `s43/focus-animation` 评审反馈“鼠标能滑动专辑墙、点击特效要简单并只旋转一次归位”下补齐 S35 的拖拽、滚轮与惯性漫游，同时保持 S43 的 520ms 单次点击归位过渡。

本轮把上一版“松手先用 180ms 指数衰减滑行，停稳后再启动 520ms 焦点过渡”的两段式交接，改为单一连续的磁吸过程：拖动直接跟手；松手或滚轮结束后，由一个预测目标列的临界阻尼弹簧完成滑行、减速和精确归位，停稳时只停靠焦点（更新元数据并派发一次事件）而不放大卡片。只有显式点击、方向键等焦点动作才触发 520ms 单次放大描边归位过渡。实现思路参考 Flickity / Swiper 一类轮播库的惯性加吸附模型。

## 纯函数（`web/src/wall/roam.ts`）

```ts
export const DRAG_THRESHOLD_PX = 5;
export const ROAM_COLUMNS_PER_VIEWPORT = 6;
export const ROAM_STOP_COLUMNS_PER_SECOND = 0.08;
export const ROAM_MAX_COLUMNS_PER_SECOND = 16;
export const ROAM_SPRING_OMEGA = 7.5;
export const ROAM_SPRING_STOP_COLUMNS = 0.004;
export const ROAM_SPRING_STOP_COLUMNS_PER_SECOND = 0.05;
export const RELEASE_STALE_MS = 64;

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
export function predictedRoamColumns(
  positionColumns: number,
  velocity: number,
  omega?: number,
): number;
export function stepRoamSpring(
  offsetColumns: number,
  velocity: number,
  dtSeconds: number,
  omega?: number,
): { deltaColumns: number; velocity: number; settled: boolean };
```

- 指针位移用 `hypot(dx, dy) >= 5` 判定拖拽；`< 5px` 仍是点击。判定为拖拽后不调用 `onPick`。
- 灵敏度按列宽换算：整屏宽度拖拽对应 6 列，即 `radiansPerPixel = angularStep * 6 / viewportWidth`。向左拖 `dx < 0` 时旋转为正（前进），右拖为负。2000 卡夹具的 `angularStep` 为 0.9°，120 卡真实墙为 15°，两者都保持“大约一张卡宽拖过一列”的手感。
- 滚轮优先取绝对值更大的轴：横向 `deltaX` 优先，普通竖向 `deltaY` 兜底（Shift+滚轮被浏览器转成横向增量时同样生效）。`deltaMode` 1（行）按 16px、2（页）按 800px 换算。`ctrlKey` 滚轮是缩放，不拦截。
- 释放速度不再取窗口首尾两点，而是对最近 90ms 的指针采样 `(t, x)` 做最小二乘线性回归，再反号并换算为列/秒，夹在 ±16 列/秒；低于 0.08 列/秒归零。这样不均匀的鼠标回报间隔或末段短暂停顿不会被首尾偶发间距放大成冲刺速度。最近一次实际移动距松手超过 `RELEASE_STALE_MS = 64ms` 时视为“拖完按住停稳”，速度直接归零；暂停超过 90ms 同样为零，不会再从较早的快速段误启动惯性。
- 滚轮速度按 `0.5 * previous + 0.5 * instant` 混合，`instant` 用与上一滚轮事件的间隔（4–100ms，首次按 32ms）计算，并夹在 ±16 列/秒。连续滚轮事件到达时，`previous` 取当前弹簧的剩余速度；新事件打断旧弹簧，带着混合后的速度重新发射。
- 磁吸目标用临界阻尼响应的一阶估计预测：`predicted = current + velocity / omega`，再在真实轨道列中选离预测角最近的列（先比角距再比 `|y|`，5 行时优先中间行）。目标旋转角取当前位置到该列的最短角差，使松手后的滑行方向与用户甩动方向一致。
- 弹簧以目标列为零点，`offsetColumns = (rotation - targetRotation) / angularStep`、`velocity` 为列/秒。临界阻尼解析解为 `x(t) = (x0 + (v0 + ωx0)t) e^(-ωt)`、`v(t) = (v0 - ω(v0 + ωx0)t) e^(-ωt)`，`ω = 7.5`。每帧按真实 `dt` 一步积分，结果与把同一时长拆成不同帧率累加一致；临界阻尼最多只会有一次极小过冲，不会来回振荡。`|offset| <= 0.004` 列且 `|velocity| <= 0.05` 列/秒时吸附到精确目标。
- 弹簧只负责漫游运动与停靠：`stepRoamSpring` 推进列偏移与速度，不包含任何焦点权重或放大计算。

## 输入与焦点交接（`web/src/wall/scene.ts`）

- `pointerdown`（主指针、左键）记录起点、时间与采样，不立即拾取。若此时正在磁吸归位，会先冻结当前位置、取消弹簧、清空放大卡与轮廓，再由新手势决定是继续拖动还是点击；不会让旧惯性抢走控制。`pointermove` 未跨过 5px 时不改变场景；跨过阈值后 `setPointerCapture`、光标切到 `grabbing`、调用 `beginRoam()` 清空焦点权重与轮廓，并以固定灵敏度 `radiansPerPixel` 累计位移（手势期间不因窗口尺寸变化跳速）。每次移动先读取 `getCoalescedEvents()`（过滤同一 `pointerId`，必要时补上父事件），把所有高频采样按各自 `timeStamp` 记入长度上限 120 的采样窗口；输入采样和速度测量即时更新，但位移只累加到 `pendingDragRadians`，由下一次 rAF 一次性提交到 `group.rotation.y`、探针角度和 DOM 标签投影，同一帧内多个输入事件不会重复旋转或重投影。`pointermove/up/cancel` 只接受活动主指针的 `pointerId`，另一根手指或另一支笔抬起不会结束当前拖拽，也不能按它的位置触发点卡。`pointerup` 先补记最后一段位移并刷新待提交旋转，再用全部近期采样拟合释放速度并启动磁吸弹簧；未拖拽时只有抬起目标仍是画布才走 `pickCardAt`（命中轨道则 `setFocusAt(index)` 并调用 `onPick`）。若同一指针按下后不足 5px 却把抬起交给播放条、弹窗或其他覆盖层，手势按取消处理，不会隔层射线拾取。拖拽后的 `pointerup` 不拾取、不播放。`pointercancel` 或鼠标键中途丢失以 0 速度启动同一弹簧归位；窗口失焦会结束活动手势并把漫游安全停靠到最近列，不把后台任务留成半完成状态。`pointermove/up/cancel` 监听挂在 `window` 上，保证拖出画布或窗口仍能结束手势。
- 未拖拽的 `pointerup` 用释放坐标下的顶层元素判断是否仍在画布，而不读取可能被触摸隐式捕获重定向到画布的 `event.target`。因此手指从覆盖层边缘移到播放条、对话框或其他覆盖层后抬起，同样按取消处理。
- `wheel` 监听在 `.wall-host canvas` 上并使用 `{ passive: false }`；有效滚轮先 `preventDefault`。若焦点卡正在显示则先清空焦点并取消进行中的 520ms 过渡，再按增量直接旋转；动画模式下立即以混合速度启动磁吸弹簧，后续滚轮事件继续到来时会打断当前弹簧并重新发射。滚轮归位途中不再额外维持旧的 120ms 静默等待或指数衰减阶段。若主指针已经按下但还没跨过拖拽阈值，有效滚轮会取消这个待点击手势；滚轮完成后再松手不会按新墙位重新点卡或多派发一次焦点事件。
- 拖动或滚轮旋转期间，`focusOutlined=false`、`focusVisible=true`（无主导卡），亮度中心 `uFocusAngle` 始终等于当前墙面旋转角；标签在 rAF 中每帧重投影一次。旧的放大卡和轮廓立即退回墙内，任一时刻不会出现移动中的旧焦点卡或第二枚轮廓。
- 进入磁吸后，rAF 每帧用解析弹簧步更新 `group.rotation.y`，并持续以空权重和当前旋转角调用 `applyFocusGeometry`：所有卡片保持普通大小、无轮廓，亮度中心跟随当前旋转角，滑行途中不会自动放大任何卡。
- 探针字段用于验证磁吸和输入批处理：`roamPhase` 为 `idle | drag | settling`，磁吸期间 `roamTargetIndex` 指向预测目标，`roamVelocity` 给出弹簧剩余列/秒，`roamReleaseVelocity` 保留本次释放时的初始夹持速度；当前手势的 `dragInputSamples` 统计实际处理的指针采样（含合并事件），`dragBatchFrames` 统计有位移提交的 rAF 次数。弹簧期间 `transitioning` 始终为 `false`、`transitionProgress` 为 `1`，因为它们仅描述显式的 520ms 过渡；`focusIndex`、`focusTitle` 与 `wall:focuschange` 在停靠时更新/派发一次。
- 磁吸结束（弹簧到位）时，把旋转归一化到 `[-π, π]` 并精确对齐目标列，再由 `parkRoamFocus(targetIndex)` 结束弹簧、清空焦点几何与轮廓、更新探针并派发一次 `wall:focuschange`。停靠后卡片保持普通大小、无轮廓，不会再次启动 520ms 过渡，也不会反向回转。停靠后首次点击同列卡已对齐且无旧权重，`setFocusAt` 标记 `growInPlace`，目标卡在下一帧就用 `growFocusWeight` 从 0 放大，不再空等顺序交接的前半段。
- 点击卡片、方向键与探针 `setFocus()` 仍走原来的 S43 单次 520ms 过渡：`setFocusAt` 支持“同一索引但尚未归位”也启动过渡，仅当 `next === previous`、该卡权重已达 1 且旋转已精确对齐时才直接落终态。无旧焦点且已对齐时走整段直长，存在旧焦点或需要转墙时仍按顺序交接。`setFocusAt`、`setAngle`、`rebuildTracks`、键盘方向键和销毁都会先 `stopRoamMotion()` 清空弹簧与探针磁吸字段；拖拽进行中方向键被忽略。在磁吸途中点击某张卡或按方向键，会从当前画面位置开始正常的 520ms 单次过渡。方向键只有未组合修饰键、未由控件先处理且没有打开的 `dialog`/`alertdialog` 时才归墙面所有；输入框、可编辑区、滑块、步进器、文本框、下拉框和列表框保留自己的方向键语义。被墙面接受的普通方向键如果遇到已经按下但未拖动的主指针，会取消该待点击手势，避免键盘换卡后再松手覆盖选择或二次派发焦点事件。
- 磁吸尚未提交时，普通方向键先取当前墙面旋转最近的轨道作为起点，再应用方向步长；它不会从停靠前的旧 `focusIndex` 起算而把墙转回旧列。
- 任何经由 `setFocusAt` 的焦点切换在入口都会先取消已按下但未拖动的主指针手势。因此播放同步、探针 `setFocus` 或 `setAngle` 改变墙面后，旧松手动作不能重新拾取卡片、覆盖目标或额外派发一次 `wall:focuschange`；已经跨过拖拽阈值的手势不在此规则内。
- 减少动态效果（`prefers-reduced-motion: reduce`）：拖拽和滚轮仍按增量直接旋转，但松手/每次滚轮后不使用弹簧，立即选择最近列、精确对齐并停靠焦点（更新元数据、派发一次 `wall:focuschange`），不放大卡片。场景监听系统偏好变化；点击过渡中途切到减少动态会立即落到放大终态，磁吸中途则停止弹簧并落到当前最近列、保持普通大小。无动画模式下的显式点击仍通过 `setFocusAt` 瞬间对齐并显示放大的焦点卡。
- 无轨道视图仍允许拖拽或滚轮旋转装饰墙，但松手后不会把填充卡当作焦点目标启动磁吸；立即停靠并保持空权重、无轮廓。
- `.wall-host canvas` 保持 `cursor: grab` 与 `touch-action: none`，拖拽时内联改为 `grabbing`，结束后恢复。`dispose()` 移除 `wheel` 与 `window` 上的指针监听并取消手势捕获。

## 播放同步（`web/src/App.tsx`）

- `onPlaybackState` 保存 `syncedPlaybackTrackRef`：对非 `failed` 且 `trackId` 非空的快照，当 `trackId` 与上次同步值不同或 `status === 'loading'` 时调用 `probe.setFocus(index)` 并记录该曲目。新曲目首次加载/播放会聚焦；同一曲目显式重试产生的新 `loading` 也会重新聚焦。`timeupdate`、暂停/恢复、试听跳转、音量/静音与队列位置变化不会把用户刚滑动到的焦点拉回正在播放的卡。`trackId === null` 清空记录，`failed` 不改变墙面焦点。上一首/下一首、自动下一首和首次起播仍会让墙转到新曲目。
- 点击卡片的路径仍是 `pointerup → setFocusAt → onPick → controller.play`。随后的 `loading/playing` 快照仍调用 `probe.setFocus(index)`；`setFocusAt` 对已精确放大对齐的同索引直接落终态，对进行中的同索引过渡直接返回，因此不会重复转动。相反，同一曲目重试产生的新 `loading` 即使在磁吸尚未提交时也会取消弹簧并夺回目标卡。漫游期间的播放进度更新不会打断磁吸弹簧。
- 播放同步调用 `probe.setFocus(index)` 时，如果主指针只是在某张卡上按住而尚未拖动，`setFocusAt` 会先取消这个待点击手势；墙面完成到播放目标的过渡后，随后松手不会用旧坐标重新点卡或改写播放同步选择。

## 验证契约

- 单元：`web/src/wall/roam.test.ts` 共 12 项，覆盖 5px 阈值与六列灵敏度、滚轮横纵/行页归一化、滚轮速度混合与上限、90ms 最小二乘释放速度（含不均匀采样不尖峰）、暂停/零位移及停住超过 64ms 归零、预测列、60/120/240Hz 解析弹簧一致性、收敛无持续振荡与精确落点、零/非法/极大 `dt` 防护。`transition.test.ts` 覆盖顺序权重交接与停靠卡直长权重。
- 实机（2026-12-22，合并采样与 rAF 批处理修订）：`wall-roam.mjs` 在真实 Chrome 的 2000 卡夹具上全场景通过。600px 快速左拖释放初速 12.3734 列/秒、预测目标 22、`settlingPeakVelocity=11.9641`、`settlingMs=792`，磁吸期间 `roamPhase=settling`、`transitioning=false`、`focusOutlined=false`，停稳后 `focusEventsAfterRelease=1`、`roamPhase=idle`；32 步持续拖拽 `201` 帧 / `1479ms` = `135.90` FPS（失败线 55 FPS）；`coalescedBatching` 由一次 `pointermove` 携带 4 个 coalesced samples 与父事件共 5 个采样，验证 `capturedSamples=5`、`committedFrames=1`、`deferredUntilFrame=true`、`angleApplied=true`、`focusParked=true`、`focusEvents=1`；3px 轻点期间不放大，松手后只放大目标卡（`parkedIndex=72`、`targetIndex=71`、`focusIndexMatchesTarget=true`、`focusOutlined=true`、`outlineDelayMs=7`、`fastOutline=true`）；真实点击另一张可见卡（`targetIndex=61`）仍满足 `transitionRuns=1`、单一方向、`stableAfterSettle=true`；磁吸途中按住、横纵 800px 滚轮、待点击手势取消、键盘归属、外来指针、末段坐标、减少动态与空墙断言全部通过；800px 横向与纵向滚轮最终角度分别为 18→22→23 与 23→27→29，均 `focusParked=true`、`magneticSettling=true`。输出 `artifacts/wall-roam-drag.png`（拖拽中：无放大卡、无轮廓）、`artifacts/wall-roam.png`（滚轮停稳后：全部卡片保持普通大小、无轮廓）与 `artifacts/wall-roam-click.png`（点击后：目标卡放大并描边），`consoleErrors=[]`。
- 跨会话复审补测：磁吸预测到索引 57 时按右方向键，从停靠索引 43 切到 58，墙停在 10° 而非倒回旧列；用真实触摸隐式捕获让 `pointerup.target` 仍为画布但释放坐标落到覆盖层，焦点与事件均不变化。`wall-roam.mjs` 全场景通过，持续拖拽 144.47 FPS、`consoleErrors=[]`；隔离副本的 `playbar` 在 `qq:pb-4` 失败后拖墙、弹簧仍指向索引 2 时点击同曲重试，恢复索引 4 并继续播放且重新放大，两次请求均为 `qq:pb-4`。
- 外部焦点竞态补测（2026-12-22，代码提交 `9331e7b`）：主指针在可见卡上按下但未移动时调用 `probe.setFocus`，目标从 31 切到 47；修复前松手产生 2 次焦点事件并回到 31，修复后仅 1 次事件、过渡完成、松手不改变焦点与角度（`releaseAddedNoEvent=true`、`releaseKeptFocus=true`）。`wall-roam.mjs` 全场景通过，持续拖拽 144.55 FPS、`consoleErrors=[]`；`npm run check` 退出 0（Vitest 376 通过 / 10 跳过，Python 82，Node 28）。
- 回归：本轮复跑 `focus-animation`（20/20 次切换全部收敛，最长 528ms，`visibilityFailures=0`，1496 帧采样 141.9 FPS，连续打断 5 次且 5 次进度重启，最终 524ms，减少动态效果 `durationMs=0`）；`wall-roam.mjs` 全部生命周期与输入归属断言通过；两者控制台错误均为 0。`playbar` 在独立临时副本的 5175/8789 端口完整复跑：播放条音量、进度条与账号对话框的键盘隔离六项全为 true；播放中漫游焦点 3→2→2、角度 0→25→0、释放后 `settling` 到 `idle` 且 `roamTargetIndex=null`，音频继续前进 2292ms；同一曲目 `qq:pb-4` 失败后漫游 4→2，再由新 `loading` 重试恢复到 4 并继续播放（两次请求均为 `qq:pb-4`）；seek p95/max 均为 14ms，自动下一首 2/2，`consoleErrors=[]`。为保留操作者正在使用的 5174/8788 预览进程，`click-to-sound` 未重启，沿用上一轮证据。
- 全量：`npm run check` 退出 0（Vitest 376 通过 / 10 跳过，Python 82，Node 28）。
- 在有预览进程占用 Vite 命令锁时，可用 `MFR_REUSE_DEV=1 MFR_WEB_PORT=5174 MFR_SERVER_PORT=8788` 让 `wall-roam.mjs` 与 `focus-animation` 复用该开发树；不设置时仍各自启动并清理自己的开发树。
