# S43 切歌动画

实现契约（2026-12-22）。换焦点时，墙面旋转、新旧卡片的缩放/前移/纵向归位与环面视角对齐、焦点轮廓、暗化中心与 DOM 标签使用同一时间轴，520ms 内完成；用户在中途再次切歌时，从当前画面续接到新目标。

## 纯函数过渡（`web/src/wall/transition.ts`，新增）

```ts
export const FOCUS_TRANSITION_MS = 520;
export const FOCUS_ALIGNMENT_RAMP_MS = 90;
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
export function dominantFocusWeight(weights: FocusWeights): number;
export function focusAlignmentAt(
  weight: number,
  dominantWeight: number,
  strength?: number,
): number;
export function focusAlignmentRampAt(elapsedMs: number, durationMs?: number): number;
export function alignFocusPose(
  pose: WallPose,
  radius: number,
  viewAngle: number,
  weight: number,
  dominantWeight: number,
  strength: number,
): WallPose;
```

- 默认时长 `520ms`，低于 600ms 失败线。进度先夹在 `[0, 1]`，再用三次缓入缓出 `4p³`（前半）与 `1 - (-2p+2)³/2`（后半）；0 时为 0，0.5 时为 0.5，1 时为 1。
- `settleFocusWeights` 对每个已有权重按 `weight + (targetWeight - weight) * progress` 插值；目标为 1，其余为 0，目标原先不在集合时从 0 开始。低于 `0.0001` 的残留不写入结果。它不修改传入 Map。
- `focusAngleAt` 沿 `[-π, π]` 的最短角差插值；返回未归一化的连续角度，避免跨越 0/2π 时倒转整圈。`progress=0/1` 精确返回起止角。
- 权重为 0 时缩放 1、前移 0、纵向偏移 0，保持 S32 的墙面原位；权重为 1 时缩放 `FOCUS_SCALE`、前移 `FOCUS_ADVANCE`，并以 `focusHeightOffsetAt(pose.y, 1) = -pose.y` 归到视口中央。纵向归位使用 `1 - (1 - weight)^2`，让卡片在放大并前移的中段就收进视口，避免等权交叉时从上下边缘裁切。
- 权重达到当前最大权重的 `0.6` 倍后，`alignFocusPose` 开始沿环面把卡片额外对齐到当前视角；比例到 `0.95` 时完全对齐。于是从任意列、包括正对面跳转时，主焦点在交接前后都留在焦点位，普通非焦点卡仍只随墙旋转。静态画面把对齐强度设为 0；新过渡在 90ms 内从 0 拉到 1，已经对齐的过渡被打断时保持 1，画面不跳。
- 系统启用“减少动态效果”时，场景把时长降为 0，直接落到终态；纯函数默认仍按 520ms 计算，便于单测和探针。

## 卡片几何与附属层

- `cards.ts` 的 `setFocusWeights(weights, focusAngle, rotationY, alignment)` 按每个非零权重更新对应实例的卡体、封面与音符矩阵；过渡中同时应用环面视角对齐。亮度中心设为插值中的焦点角，`outlineVisible()` 返回任一焦点轮廓是否可见。
- 焦点轮廓使用最多 4 个池化网格，跟随当前非零权重最高的几张卡片；缩放、前移、纵向偏移与卡片相同，透明度取权重。频繁打断时仍显示最显著的至多 4 个过渡目标。
- `labels.ts` 接收同一份权重、焦点角与对齐强度，标签的矩阵、可见范围、遮挡优先级和暗化距离随卡片同步移动，不会提前跳到新焦点位。
- 动画从当前已显示的旋转角、权重和暗化角开始。中途切歌时先快照这些值，再建立新目标；不得跳回上一个过渡的起点。

## 场景与探针（`web/src/wall/scene.ts`）

- 有轨道的普通换焦点走 520ms 过渡；首次建墙、`setAngle` 重新选取最近卡片、无轨道视图与减少动态效果直接落终态。焦点元数据、信息条事件和播放同步仍在换焦点请求发生时立即更新，视觉几何随后连续运动。
- `Window.__wallProbe` 增加 `transitioning`、`transitionProgress`（缓动后 0–1）、`transitionMs`（最近一次实际结束耗时）与 `focusVisible`（当前权重最大的视觉焦点卡四角投影均在视口内；等权时先显示的原焦点仍算当前焦点）。静态时 `transitioning=false`、`transitionProgress=1`、`focusVisible` 仍按当前变换计算。
- 单帧循环在动画期间更新组旋转、对齐强度、实例权重、轮廓、暗化与标签，然后渲染；结束时把浮点残差精确收敛到目标，再记录实际耗时。
- 动画经过的中间视角不触发封面加载；到达目标视角后再按最终视野补载，避免跨墙旋转时同时解码和上传多批封面而拖长过渡。

## 验证契约

- 单元：`transition.test.ts` 覆盖默认时长、进度夹取、缓动端点/中点/对称/单调、最短角插值、权重交叉淡入淡出、不修改输入、环面对齐、主焦点常量与快速对齐爬升。
- 实机：`verify.mjs app --scenario focus-animation` 在真实 Chrome 的 2000 卡片墙上先做 180° 跨墙跳转，再连切 20 次并交替跨墙打断 5 次；验证主焦点四角逐帧都在视口内、每次收敛且最近耗时不超过 600ms，同时生成联系表 `artifacts/focus-animation.png`。跨墙动画和 20 次连切分别以页面内 rAF 采样，帧率失败线 55 FPS。
