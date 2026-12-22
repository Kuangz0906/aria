# S43 切歌动画

实现契约（2026-12-22，经联合评审优化）。换焦点时只沿最短方向旋转墙面一次，520ms 内归位。前半段旧焦点缩小并沿环面回到墙位，新焦点更早以接近原尺寸滑入焦点位；交接后立即用缓出曲线把新焦点弹出到放大态。任一时刻只保留一枚轮廓，避免两张放大卡叠在一起。点击卡片不再触发墙面波纹。

## 纯函数过渡（`web/src/wall/transition.ts`）

```ts
export const FOCUS_TRANSITION_MS = 520;
export const FOCUS_ALIGNMENT_RAMP_MS = 90;
export const FOCUS_HANDOFF_WEIGHT = 0.08;
export const FOCUS_HANDOFF_AT = 0.4;
export const FOCUS_ARRIVAL_AT = 0.3;
export type FocusWeights = ReadonlyMap<number, number>;
export type FocusAlignments = ReadonlyMap<number, number>;

export function focusTransitionProgress(elapsedMs: number, durationMs?: number): number;
export function focusAngleAt(from: number, to: number, progress: number): number;
export function settleFocusWeights(
  from: FocusWeights,
  targetIndex: number | null,
  progress: number,
): Map<number, number>;
export function focusAlignmentRampAt(elapsedMs: number, durationMs?: number): number;
export function settleFocusAlignments(
  from: FocusWeights,
  fromAlignments: FocusAlignments,
  targetIndex: number | null,
  progress: number,
  ramp: number,
): Map<number, number>;
export function alignFocusPose(
  pose: WallPose,
  radius: number,
  viewAngle: number,
  alignment: number,
): WallPose;
export function focusScaleAt(weight: number): number;
export function focusAdvanceAt(weight: number): number;
export function focusHeightOffsetAt(rowY: number, weight: number): number;
```

- 默认时长 `520ms`，低于 600ms 失败线。进度先夹在 `[0, 1]`，再用三次缓入缓出 `4p³`（前半）与 `1 - (-2p+2)³/2`（后半）；0 时为 0，0.5 时为 0.5，1 时为 1。
- `focusAngleAt` 沿 `[-π, π]` 的最短角差插值；返回未归一化的连续角度，避免跨越 0/2π 时倒转整圈。`progress=0/1` 精确返回起止角。
- `settleFocusWeights` 在进度 `FOCUS_HANDOFF_AT=0.4` 前让旧权重平滑降到 0，同时只让新卡升到 `FOCUS_HANDOFF_WEIGHT=0.08`。交接后新卡以缓出三次曲线 `1-(1-u)³`（`u=(progress-0.4)/0.6`）从 0.08 弹到 1，不超调；进度 0.5 时权重约为 0.468，缩放已到 1.37 倍，避免放大全部堆在动画尾部。真正显著放大的始终只有一张，同时任一帧都有非零焦点权重。低于 `0.0001` 的残留不写入结果，传入 Map 不变。
- `settleFocusAlignments` 独立控制位置：新卡在进度 `FOCUS_ARRIVAL_AT=0.3` 前到达焦点视角，`FOCUS_ALIGNMENT_RAMP_MS=90` 内把旧卡稳定在当前视角；旧卡在交接前的最后 8% 进度沿环面返回墙位，因此交接时新卡已居中并准备弹出。中断时从上一帧的权重和对齐强度续接，不跳回起点。
- 权重为 0 时缩放 1、前移 0；权重为 1 时缩放 `FOCUS_SCALE`、前移 `FOCUS_ADVANCE`。纵向偏移取 `max(weight, alignment)`，让新卡到达焦点位时已完成上下归位，避免它在接管轮廓的瞬间被视口上、下缘裁切。系统启用“减少动态效果”时直接落终态；页面挂载后系统偏好改为减少动态时，正在运行的过渡也在下一帧直接收敛。

## 卡片几何与附属层

- `cards.ts` 的 `setFocusWeights(weights, focusAngle, rotationY, alignments)` 用同一份权重和逐卡对齐强度更新卡体、封面、音符和单个轮廓。`outlineVisible()` 返回该轮廓是否可见。
- 轮廓只保留一个网格，始终跟随当前权重最大的卡片。新旧权重只在极小的交接权重下同时存在，显著放大的旧卡先回到墙位，新卡接管时已位于焦点位，因此不会出现两张 1.8 倍卡互相遮挡，也不需要四枚轮廓。
- `labels.ts` 接收同一份权重、对齐强度和焦点角；投影标签、遮挡优先级和暗化距离随卡片同步移动，不提前跳到新焦点位。
- 动画从当前已显示的旋转角、权重、对齐强度和暗化角开始。中途切歌时先快照这些值，再建立新目标。

## 场景与探针（`web/src/wall/scene.ts`）

- 有轨道的普通换焦点走 520ms 过渡；首次建墙、`setAngle` 重新选取最近卡片、无轨道视图与减少动态效果直接落终态。焦点元数据与 `wall:focuschange` 信息条事件在换焦点请求发生时立即更新，视觉几何随后连续运动。播放同步只在新的 `loading` 请求（包括同曲失败后的重试）时调用 `setFocus`；同一曲目的时间进度、暂停/恢复、跳转或音量快照不再抢回焦点。
- 手动漫游（拖拽或滚轮）开始时取消正在进行的焦点过渡并清空放大权重、对齐与轮廓，亮度中心跟随墙面当前旋转。惯性停止、窗口失焦或手势取消后先归一化旋转角，再调用 `setFocusAt(nearest, true, true)`：从空权重沿最短方向对齐最近卡，再沿用本切片的新卡入位与放大交接。即使最近卡就是原 `focusIndex`，只要权重未到 1 或角度未对齐也走同一 520ms 过渡。键盘、探针、播放切歌和 `setAngle` 会先取消漫游惯性；方向键在输入控件、滑块或已打开弹窗中保留控件自身语义。
- `Window.__wallProbe` 的 `focusVisible` 严格检查当前权重最大的视觉焦点卡四角投影均在视口内，不再把缺失权重或低于 0.5 的时段当成可见。静态与过渡均使用同一判定。
- 单帧循环在动画期间更新组旋转、逐卡权重与对齐、轮廓、暗化与标签，然后渲染；结束时把浮点残差精确收敛到目标，再记录实际耗时。动画经过的中间视角不触发封面加载，到达目标视角后再补载。

## 验证契约

- 单元：`transition.test.ts` 覆盖时长、进度夹取、缓动端点/中点/单调、最短角插值、非零交接权重、交接后的快速无超调弹出、旧卡回墙与新卡入位、打断续接及环面对齐。
- 实机：`verify.mjs app --scenario focus-animation` 在真实 Chrome 的 2000 卡片墙上先做一次 180° 对面跳转，再连切 20 次；逐帧断言 `focusVisible` 与单轮廓均无失败、每次收敛且不超过 600ms、帧率不低于 55 FPS。随后验证五次连续打断和减少动态效果，并写出六帧联系表 `artifacts/focus-animation.png`。
- 单次归位：`wall-roam.mjs` 在真实拖拽、滚轮、点击和弱动态路径上验证唯一的焦点事件与 520ms 收敛；点击另一张卡后还要求 `transitionRuns=1`、方向连续且停稳后不再变化。
