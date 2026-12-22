# S45 播放失败处理

实现契约（2026-12-22）。一次取流或媒体播放失败后，队列中还有别的可播放歌曲就自动跳下一首并提示；连续 5 首失败后在当前曲目停下，不尝试第 6 首，并提示检查账号或网络。提示出现后独立计时，不因下一首进入 `loading` 而提前消失。

## 纯失败状态机（`web/src/playback/failure.ts`，新增）

```ts
export const CONSECUTIVE_FAILURE_LIMIT = 5;

export interface FailureState {
  readonly consecutiveFailures: number;
}

export type FailureDecision =
  | { state: FailureState; action: 'skip'; reason: 'track' }
  | { state: FailureState; action: 'stop'; reason: 'limit' }
  | { state: FailureState; action: 'stop'; reason: 'no-next' };

export const INITIAL_FAILURE_STATE: FailureState;
export function resetFailures(): FailureState;
export function recordFailure(state: FailureState, hasNext: boolean): FailureDecision;
export function recordSuccess(): FailureState;
```

- `recordFailure` 每次把 `consecutiveFailures` 加一。未达到阈值且 `hasNext=true` 时返回 `skip`；计数达到 5 时优先返回 `stop / limit`；不足 5 但 `hasNext=false`（队列只有一个可播放项）时返回 `stop / no-next`，避免把同一首循环重试 5 次。
- `recordSuccess` 把连续计数归零。`resetFailures` 用于用户主动重试、切换上一首/下一首、重新点歌或停止，避免熔断后无法再发起一次新尝试。
- 状态机只决定计数和动作，不持有声音元素、定时器或队列。

## 控制器接线（`web/src/playback/controller.ts`，修改）

- 新增注入项 `notify?: (notice: PlaybackNotice) => void`，`PlaybackNotice = { kind: 'skip' | 'limit' | 'failure'; message: string }`。默认不派发；`App` 把 `ui/notice.ts` 的 `show` 传进来。控制器不直接依赖 DOM 或 UI。
- 每次 `load` 仍开启一个播放尝试。底层取流失败、媒体 `error` 或 `audio.play()` 拒绝都会进入同一个失败处理入口；同一个尝试只处理一次，用户已切到别的尝试后的迟到失败直接丢弃。
- 队列有别的可播放歌曲且未达到 5 首时，立即提示 `《歌名》无法播放，已跳到下一首`，随后在微任务中把队列移到下一首并加载。这样当前失败状态先落定，再进入下一首的 `loading`，且用户若抢先点别的歌，旧微任务会因尝试号过期而取消。
- 第 5 次连续失败时停止：
  - 保留当前失败曲目为 `state.trackId`，状态为 `failed`，`message` 为 `连续 5 首无法播放，请检查账号或网络`，停止底层传输；
  - 不移动到第 6 首，也不为第 6 首发起取流或创建音频；
  - 通过 `notify({ kind: 'limit', message: '连续 5 首无法播放，已暂停，请检查账号或网络' })` 提示。
- 队列只有一个可播放项时，失败后立即停止并提示底层失败文案，不自动循环重试。
- 成功进入播放时连续计数归零。显式 `play`、`next`、`previous`、从 `idle`/`failed` 调用的 `toggle` 以及 `stop` 会先重置计数；自动下一首与失败自动跳过保留当前计数。
- 墙上标为 `playable=false` 的卡片也由控制器处理：若它之后还有可播放歌曲，直接提示并自动从按墙顺序找到的下一首可播放歌曲开始；没有可播放歌曲时保持 `failed` 并提示 `该歌曲不可播放`。`App.tsx` 不再单独判断不可播放卡。
- `isPlaybackState` 与 `PlaybackState` 的字段保持不变；连续失败属于控制器内部状态，提示走独立回调，不污染播放条状态。

## 提示生命周期（`web/src/ui/notice.ts`，新增）

- `NOTICE_MS = 2500`。`useNotice()` 返回 `{ message, show }`：`show(message)` 设置文本并重新开始计时，2.5 秒后清空；重复提示会重置计时，组件卸载时清理定时器。
- `App.tsx` 删除本地提示定时器与不可播放分支，改用 `useNotice()`；创建播放控制器时传入 `notify: (notice) => show(notice.message)`。`playback:state` 只负责播放条/焦点同步，不再因为 `loading` 或 `playing` 清掉提示。
- 渲染节点保持 `.wall-notice`、`role="status"`、`aria-live="polite"` 与 `.wall-notice--visible`，样式不变。

## 验证契约

- 单元：先写 `web/src/playback/failure.test.ts`，覆盖前四次失败依次 `skip` 且计数递增、第五次 `stop/limit`、成功后归零、无下一首时首次失败即 `stop/no-next`、显式重置。`controller.test.ts` 覆盖流失败、加载期媒体 `error`（重复事件只推进一次）、播放中媒体失败和恢复播放拒绝自动跳下一首、连续 5 次失败后第 6 首零请求/零音频、成功后计数重置、本地不可播放卡跳过、单曲队列失败不循环、用户主动操作重置计数、旧尝试的迟到失败不影响新曲目。
- 实机：`verify.mjs app --scenario fail-notice` 在真实 Chrome 用临时曲库、路由桩 6 首歌曲和 12 秒 WAV 音调驱动：
  - 单首失败：第 1 首取流返回 502，页面自动切到第 2 首并播放，提示可见，失败曲目之后没有再次请求；
  - 连续失败：从新页面点第 1 首，前 5 首依次返回 502，断言请求恰为 1–5 各一次、第 6 首零请求、`<audio>` 无声音且保持暂停、提示包含“检查账号或网络”；
  - 提示从页面捕获到失败状态的时间到 `.wall-notice--visible` 且文本匹配不超过 300ms；
  - 写出 `artifacts/fail-notice.png`，控制台除测试桩预期噪声外无错误。
- 回归：`click-to-sound` 改为不可播放卡自动跳到下一首并播放；`playbar` 的正常播放、导航、拖动与自动下一首保持通过。
