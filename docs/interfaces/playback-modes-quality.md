# S46 播放模式、音质、预取与地址续取

实现契约（2026-12-22）。本切片在 S41 播放控制器之上补齐三种播放模式、手动音质与自动降级、结束前 5 秒地址预取、地址过期或媒体错误后的自动续取。客户端只缓存播放地址，不缓存音频文件。

## 播放模式（`web/src/playback/mode.ts`）

```ts
export const PLAYBACK_MODES = ['list', 'one', 'shuffle'] as const;
export type PlaybackMode = (typeof PLAYBACK_MODES)[number];
export type PlaybackAdvance = 'ended' | 'manual';

export function cyclePlaybackMode(mode: PlaybackMode): PlaybackMode;
export function nextPlaybackIndex(
  index: number,
  length: number,
  mode: PlaybackMode,
  advance: PlaybackAdvance,
  random?: () => number,
): number;
export function previousPlaybackIndex(index: number, length: number): number;
```

规则：

- 默认 `list`。播放条按钮按 `list → one → shuffle → list` 循环。
- `list` 的自动结束与手动下一首都前进一格并首尾回绕。
- `one` 只在自然结束时返回当前项；手动下一首仍前进到下一项。
- `shuffle` 在曲目多于一首时从“除当前项外的候选项”中抽取，连续自动播放不重复当前曲；只有一首时返回 0。随机源可注入。
- 上一首始终按队列顺序回退一格并首尾回绕。

## 客户端地址缓存（`web/src/playback/url-cache.ts`）

```ts
export interface CachedPlaybackStream {
  readonly stream: StreamInfo;
  readonly fetchedAt: number;
}

export function createPlaybackUrlCache(options?: {
  now?: () => number;
  maxEntries?: number;
}): PlaybackUrlCache;
```

- 键为 `trackId + requestedQuality`，默认最多 128 条，只保存在内存。
- 条目记录 `fetchedAt` 与平台返回的 `expiresAt`。刷新提前量取 `min(5000ms, ttl / 5)`，最短 25ms；到达刷新点后缓存项不再命中，促使调用方重新取流。
- 缓存只保存 `{ url, expiresAt, quality }`，不读取、不下载、不落盘完整音频。

## 播放控制器（`web/src/playback/controller.ts`）

`PlaybackController` 在 S41 方法之外新增：

```ts
setMode(mode: PlaybackMode): void;
cycleMode(): PlaybackMode;
mode(): PlaybackMode;
setQuality(quality: Quality): void;
quality(): Quality;
```

`PlaybackState` 形状不变。降级提示复用 `message`：只在新音质首次实际降级时设置一次，换到后续曲目不再重复设置。

行为：

- `play(trackId)`、`next()`、`previous()`、手动切换音质和自动续播都通过同一个 `getStream(trackId, quality)` 路径：先查内存地址缓存，再发 `POST /api/tracks/:id/stream`。同一曲目与音质的并发请求共享一个在途 Promise。
- 取流成功后记录当前地址、获取时间并安排刷新定时器。到期前换入新地址时保留 `currentTime`；播放中继续 `play()`，暂停中保持暂停。刷新请求暂时失败时，在原地址尚未到期前每 250ms 内重试，不立即打断正在播放的音频。
- 媒体 `error` 在播放或暂停状态触发强制重取；成功后从原位置恢复。只有重取最终失败或起播被拒时才进入 `failed`。
- 播放进度进入最后 5 秒后，只预取下一首的地址。下一首由当前模式的自动结束规则预先决定；随机模式在载入当前曲目或切换模式时确定并缓存该计划，所以预取的地址与真正 `ended` 时选择的曲目一致。
- `setQuality(quality)` 保存手动音质并立即重新加载当前曲目；曲目位置保留，暂停状态保持。`auto` 不产生降级提示；手动音质高于实际返回音质时，首次提示“当前音质不可用，已自动降级为……”。
- `stop()` 与 `dispose()` 清空地址缓存、在途请求标记和刷新定时器；`dispose()` 移除媒体监听和 `<audio>`。播放模式与手动音质在停止后保留。

## 请求与服务端降级

`web/src/api/stream.ts` 的 `requestStream(trackId, quality = 'auto', signal?)` 在显式音质时发送 `{"quality":"<quality>"}`，`auto` 维持 `{}`。

`server/src/http/stream.ts` 对显式音质使用降级链：

```text
hires → lossless → high → standard
lossless       → high → standard
high                    → standard
standard                → standard
auto                    → auto
```

只有平台以 `unplayable` 拒绝当前音质时才尝试下一档；网络、限流、未登录和未知错误不降级。成功结果按“用户请求的音质”写入服务端短期缓存，所以重复请求不会反复探测不可用档位。响应仍为 `{ url, expiresAt, quality }`，其中 `quality` 是实际采用的音质。

## 播放条（`web/src/ui/playbar/**`）

- `button.playbar__mode` 的 `data-mode` 为 `list | one | shuffle`，`aria-label` 与 `title` 为 `播放模式：列表循环 | 单曲循环 | 随机播放`。
- `select.playbar__quality`（`aria-label="音质"`）提供 `auto / standard / high / lossless / hires`，显示为 `自动 / 标准 / 高品 / 无损 / 臻品`。
- `App.tsx` 对 `playback:state.message` 去重后再显示 `.wall-notice`，因此控制器在 loading 与 playing 连续携带同一条降级文案时只出现一次提示。
- 播放条宽度上限为 940px；在 1280×900 视口下，`.focusbar` 底边 778px，`.playbar` 顶边 790px，不重叠。

## 验证

- 单元：`mode.test.ts`、`url-cache.test.ts`、`controller.test.ts` 覆盖模式循环、单曲自然重播与手动前进、随机不重复当前项、5 秒预取与缓存复用、假时钟续取、媒体错误重取、位置保留、手动音质与一次降级；`server/src/http/stream.test.ts` 覆盖逐级降级与按请求音质缓存。
- 实机：`node .agents/skills/verify-aria/scripts/verify.mjs app --scenario modes-quality` 在真实 Chrome 中登录假账号，以路由桩提供 4 首 8 秒 WAV 和取流响应。2026-12-22 结果：首曲短地址自动续取 2 次且播放不暂停、进度继续；末 5 秒只预取一次下一首，`ended → playing` 为 166ms（失败线 1000ms）；单曲循环重播原曲且不重复取流；随机模式切到另一首并同步焦点；选择“无损”返回高品时只出现一次降级提示，下一首仍请求无损但不重复提示；控制台错误为 0，截图 `artifacts/modes-quality.png`。
- 回归：`playbar` 通过，缓存命中步骤允许 0 次取流，拖动到 `seeked` 的 p95/max 为 13ms；`click-to-sound` 通过，10 张不同卡均出声，p95/max 为 535ms；`npm run check` 通过，Vitest 357 通过 / 10 跳过，Python 82，Node 28。
- 偏差：计划中的 `probe app --scenario random` / `fail-notice` 命令未单独实现，本切片用 `modes-quality` 浏览器场景记录取流与媒体时间戳。实机终止到期测试通过 Playwright 路由桩返回短 `expiresAt`，服务端降级链由服务端单测覆盖。
