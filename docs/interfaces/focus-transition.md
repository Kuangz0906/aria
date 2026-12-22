# S43 切歌动画

实现契约（2026-12-22，经评审简化）。换焦点时只沿最短方向旋转墙面一次，520ms 内归位；前半段旧焦点退回墙内，后半段新焦点归位，任一时刻最多一张放大卡和一枚轮廓。点击卡片不再触发墙面波纹。

## 纯函数过渡（`web/src/wall/transition.ts`，新增）

```ts
export const FOCUS_TRANSITION_MS = 520;
export type FocusWeights = ReadonlyMap<number, number>;

export function focusTransitionProgress(elapsedMs: number, durationMs?: number): number;
export function focusAngleAt(from: number, to: number, progress: number): number;
export function settleFocusWeights(
  from: FocusWeights,
  targetIndex: number | null,
  progress: number,
): Map<number, number>;
export function focusScaleAt(weight: number): number;
export function focusAdvanceAt(weight: number): number;
export function focusHeightOffsetAt(rowY: number, weight: number): number;
```

- 默认时长 `520ms`，低于 600ms 失败线。进度先夹在 `[0, 1]`，再用三次缓入缓出 `4p³`（前半）与 `1 - (-2p+2)³/2`（后半）；0 时为 0，0.5 时为 0.5，1 时为 1。
- `settleFocusWeights` 先让已有权重在前半段平滑退回 0，再从后半段让目标从 0 平滑升到 1；新旧权重不交叉，所以不会出现两张同时放大的卡。低于 `0.0001` 的残留不写入结果，传入 Map 不变。
- `focusAngleAt` 沿 `[-π, π]` 的最短角差插值；返回未归一化的连续角度，避免跨越 0/2π 时倒转整圈。`progress=0/1` 精确返回起止角。
- 权重为 0 时缩放 1、前移 0、纵向偏移 0，保持 S32 的墙面原位；权重为 1 时缩放 `FOCUS_SCALE`、前移 `FOCUS_ADVANCE`，并以 `focusHeightOffsetAt(pose.y, 1) = -pose.y` 归到视口中央。纵向归位使用 `1 - (1 - weight)^2`，让卡片在放大并前移的中段就收进视口，避免等权交叉时从上下边缘裁切。
- 系统启用“减少动态效果”时，场景把时长降为 0，直接落到终态；纯函数默认仍按 520ms 计算，便于单测和探针。

## 卡片几何与附属层

- `cards.ts` 的 `setFocusWeights(weights, focusAngle)` 按每个非零权重更新对应实例的卡体、封面与音符矩阵；同时把亮度中心设为插值中的焦点角。`outlineVisible()` 返回任一焦点轮廓是否可见。
- 焦点轮廓只使用一个网格，始终跟随当前权重最大的卡片；缩放、前移、纵向偏移与卡片相同，透明度取权重。旋转中途点击另一张卡时也从当前状态续接，但不会新增第二个轮廓。
- `labels.ts` 接收同一份权重与焦点角，标签的矩阵、遮挡优先级和暗化距离随卡片同步移动，不会提前跳到新焦点位。
- 动画从当前已显示的旋转角、权重和暗化角开始。中途切歌时先快照这些值，再建立新目标；不得跳回上一个过渡的起点。

## 场景与探针（`web/src/wall/scene.ts`）

- 有轨道的普通换焦点走 520ms 过渡；首次建墙、`setAngle` 重新选取最近卡片、无轨道视图与减少动态效果直接落终态。焦点元数据、信息条事件和播放同步仍在换焦点请求发生时立即更新，视觉几何随后连续运动。
- `Window.__wallProbe` 增加 `transitioning`、`transitionProgress`（缓动后 0–1）、`transitionMs`（最近一次实际结束耗时）与 `focusVisible`（当前焦点权重达到 0.5 时检查四角投影均在视口内；低于 0.5 时卡片正在进出墙面，不算焦点卡）。静态时 `transitioning=false`、`transitionProgress=1`、`focusVisible` 仍按当前变换计算。
- 单帧循环在动画期间更新组旋转、实例权重、轮廓、暗化与标签，然后渲染；结束时把浮点残差精确收敛到目标，再记录实际耗时。

## 验证契约

- 单元：`transition.test.ts` 覆盖默认时长、进度夹取、缓动端点/中点/对称/单调、最短角插值、权重交叉淡入淡出与不修改输入。
- 实机：新增 `verify.mjs app --scenario focus-animation`，在真实 Chrome 的 2000 卡片墙上连切 20 次，验证每次都能进入过渡并收敛、最近耗时不超过 600ms、动画期间目标卡四角始终在视口内；逐帧截取一组中间帧与最终帧并生成联系表 `artifacts/focus-animation.png`。使用页面内 rAF 对全部过渡采样，帧率失败线 55 FPS。
