# S43 切歌动画

实现契约（2026-12-22，经评审简化）。换焦点时只沿最短方向旋转墙面一次，520ms 内归位；前半段旧焦点退回墙内，后半段新焦点归位，任一时刻最多一张放大卡和一枚轮廓。点击卡片不再触发墙面波纹。没有旧焦点且墙面已经对齐时（拖动或滚轮停靠后点击同列卡），目标卡用整个 520ms 从 0 平滑放大到 1，不再空等前半段。

## 纯函数过渡（`web/src/wall/transition.ts`，新增）

```ts
export const FOCUS_TRANSITION_MS = 520;
export type FocusWeights = ReadonlyMap<number, number>;

export function focusTransitionProgress(elapsedMs: number, durationMs?: number): number;
export function growFocusWeight(elapsedMs: number, durationMs?: number): number;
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
- `growFocusWeight` 用于无旧焦点、无需转墙的停靠卡点击：按线性时间取 smoothstep，0ms 为 0、260ms 为 0.5、520ms 为 1；轮廓在首个动画帧即可见，不再让出前半段。需要转墙或存在旧焦点时仍走 `settleFocusWeights` 的顺序交接。
- `focusAngleAt` 沿 `[-π, π]` 的最短角差插值；返回未归一化的连续角度，避免跨越 0/2π 时倒转整圈。`progress=0/1` 精确返回起止角。
- 权重为 0 时缩放 1、前移 0、纵向偏移 0，保持 S32 的墙面原位；权重为 1 时缩放 `FOCUS_SCALE`、前移 `FOCUS_ADVANCE`，并以 `focusHeightOffsetAt(pose.y, 1) = -pose.y` 归到视口中央。纵向归位使用 `1 - (1 - weight)^2`，让卡片在放大并前移的中段就收进视口，避免等权交叉时从上下边缘裁切。
- 系统启用“减少动态效果”时，场景不建立 520ms 过渡而直接落到终态；运行中切到减少动态会把已有过渡立即收敛，纯函数默认仍按 520ms 计算，便于单测和探针。

## 卡片几何与附属层

- `cards.ts` 的 `setFocusWeights(weights, focusAngle)` 按每个非零权重更新对应实例的卡体、封面与音符矩阵；同时把亮度中心设为插值中的焦点角。`outlineVisible()` 返回唯一的焦点轮廓是否可见。
- 焦点轮廓只使用一个网格，始终跟随当前权重最大的卡片；缩放、前移、纵向偏移与卡片相同，透明度取权重。旋转中途点击另一张卡时也从当前状态续接，但不会新增第二个轮廓。
- `labels.ts` 接收同一份权重与焦点角，标签的矩阵、遮挡优先级和暗化距离随卡片同步移动，不会提前跳到新焦点位。
- 动画从当前已显示的旋转角、权重和暗化角开始。中途切歌时先快照这些值，再建立新目标；不得跳回上一个过渡的起点。

## 场景与探针（`web/src/wall/scene.ts`）

- 有轨道的普通换焦点走 520ms 过渡；首次建墙、`setAngle` 重新选取最近卡片、无轨道视图与减少动态效果直接落终态。焦点元数据与 `wall:focuschange` 信息条事件在换焦点请求发生时立即更新，视觉几何随后连续运动；播放同步在 `playback:state` 的 `trackId` 切换到新曲目时调用 `setFocus`，同一曲目显式重试产生的新 `loading` 也会重新聚焦；同一曲目的时间进度、暂停/恢复、跳转或音量快照不再抢回焦点，`failed` 快照不改变墙面焦点。
- 手动漫游（拖拽或滚轮）开始时取消正在进行的焦点过渡并清空放大权重与轮廓，亮度中心跟随墙面当前旋转。松手和滚轮后的滑行、减速与精确归位由同一个临界阻尼磁吸弹簧完成；弹簧期间始终以空权重渲染，不放大也不描边任何卡，停稳后只停靠焦点元数据并派发一次 `wall:focuschange`，不再启动第二次 520ms 过渡。停靠后首次点击同列卡时走 `growInPlace` 直长路径；需要旋转到其他列时仍走顺序交接。只有显式点击、方向键、探针 `setFocus()` 和播放同步换曲才启动本文件的 520ms 单次放大归位过渡。完整的弹簧、预测列、停靠与探针契约以 `wall-roam.md` 为准。键盘、探针、播放切歌和 `setAngle` 会先取消磁吸并复用本文件的 520ms 单次过渡。
- 方向键只有普通、无组合修饰且没有交给表单控件或打开的对话框时才切换焦点；输入框、可编辑区、滑块和其他可编辑控件保留自己的方向键行为。系统动态减少动态偏好的变化由 `MediaQueryList` 监听，运行中的点击过渡立即落终态，已有磁吸立即停止并落到最近列、保持普通大小。
- `Window.__wallProbe` 增加 `transitioning`、`transitionProgress`（缓动后 0–1）、`transitionMs`（最近一次实际结束耗时）与 `focusVisible`（当前焦点权重达到 0.5 时检查四角投影均在视口内；低于 0.5 时卡片正在进出墙面，不算焦点卡；无主导卡时仍为 `true`，不代表存在放大卡）。静态时 `transitioning=false`、`transitionProgress=1`、`focusVisible` 仍按当前变换计算。
- 单帧循环在动画期间更新组旋转、实例权重、轮廓、暗化与标签，然后渲染；结束时把浮点残差精确收敛到目标，再记录实际耗时。

## 验证契约

- 单元：`transition.test.ts` 覆盖默认时长、进度夹取、缓动端点/中点/对称/单调、停靠卡直长权重（0/260/520ms 与单调性）、最短角插值、顺序权重交接（前半旧卡退回、中点为空、后半新卡归位）与不修改输入。
- 实机：`verify.mjs app --scenario focus-animation` 在真实 Chrome 的 2000 卡片墙上连切 20 次，20/20 全部收敛，最长 528ms（失败线 600ms），`visibilityFailures=0`，1496 帧采样 141.9 FPS；连续打断 5 次且 5 次进度重启，最终 524ms；减少动态效果 `durationMs=0`。逐帧截取一组中间帧与最终帧并刷新联系表 `artifacts/focus-animation.png`。
- 单次归位：`wall-roam.mjs` 逐帧采样一次真实点卡，要求 `transitioning` 只出现一段、旋转方向不反转、停稳后再等待 180ms 角度和焦点事件均不再变化；同一探针也验证运行中切到减少动态会立即完成已有过渡，以及普通方向键与控件、对话框之间的输入归属；`transition.test.ts` 锁定前半退回、后半到位且新旧权重不交叉。
