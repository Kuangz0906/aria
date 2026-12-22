# Wall filter and relayout

The live wall can be filtered to all music, one platform, or one imported playlist, sorted by playlist grouping or by song title, and toggled between hiding and showing unplayable songs. Every change updates the wall and playback queue together, with the wall cards moving to their new positions in a 720 ms eased reflow.

## Sub-features

- `filter-controls` The live-wall topbar exposes `select[aria-label="筛选曲库"]` with `全部`, `QQ 音乐`, `网易云`, and imported playlist options grouped by platform. `[role="group"][aria-label="排序方式"]` contains `按歌单` and `按歌名` pressed-state buttons, and `input[type="checkbox"][aria-label="隐藏不可播放歌曲"]` starts checked.
- `filter-sort-selector` Filtering, playlist grouping, `zh-CN` numeric title sorting, stable tie ordering, and unplayable hiding are deterministic and leave no unselected cards on the wall.
- `queue-scope` The playback queue contains only playable tracks in the active wall selection, including while idle. If the currently playing track leaves the selection, playback stops and the controller adopts the new playable queue.
- `animated-relayout` Changing any control rebuilds the wall and moves retained cards from their previous poses by track ID; added cards enter nearby at reduced scale and all cards settle within the 800 ms action-to-complete limit. The focused track is retained by ID when possible.
- `cover-continuity` Decoded 128 px covers stay in a 256-entry LRU keyed by track ID and cover URL. Matching covers in the active window are copied into the fresh atlas with opacity 1 and uploaded before the first reflow frame, so retained cards do not blank while they move. A filtered-out focus may request one small cover for the new focus; bulk base, detail and hero loading remain paused during the reflow.
- `reduced-motion-and-cancel` A direct `setTracks` call is immediate by default, while the live app requests animation. Reduced-motion preference or wall input during a reflow lands it immediately on the final layout.
- `reflow-probe` `window.__wallProbe` reports the exact `trackIds` order, `reflowing`, `reflowProgress`, `lastReflowMs`, `reflowDurationMs`, `reflowFrames`, `coversRestoredOnReflow`, `focusCoverAvailable`, the retained focused card and its outline, and the existing card, fill, label, cover and playback handles.

## How to get to it (user POV)

- Open the normal live wall with an imported library. Use the topbar filter to choose `全部`, `QQ 音乐`, `网易云`, or a specific playlist; only matching tracks remain and the wall reflows around the retained focus.
- Switch between `按歌单` and `按歌名` to reorder the same selection, or clear `隐藏不可播放` to show grey unplayable cards on the wall while they remain excluded from playback.
- Reveal the bottom dock after any change to confirm its queue length and focused track follow the active selection.

## Driving it with verify-aria

Preconditions:

- Run from the repository root with Node 22 or newer, installed `node_modules/`, and system Chrome or Edge. The script uses isolated ports `5294` and `8894`, starts its own dev tree, and uses a temporary data directory, so it does not touch `5173/8787`.

- **Unit proof.** Run `npx vitest run web/src/wall/cover-cache.test.ts web/src/wall/refilter.test.ts web/src/wall/reflow.test.ts web/src/state/library.test.ts web/src/ui/topbar/LibraryControls.test.ts web/src/playback/controller.test.ts`. The tests lock cache keys, LRU eviction and active-window restore planning in addition to the pure selector, no-residual-card behavior, 720 ms easing, retained/entry starts, synchronous store derivation, native control behavior, and idle/filtered-out queue scope.
- **Full filter, sort and relayout proof.** Run `node .agents/skills/verify-aria/scripts/wall-refilter.mjs`. Exit code `0` prints one JSON line with `"ok": true`. The script stubs 2,000 QQ/Netease tracks with unique colored covers, two playlists and periodically unplayable songs; checks all five filter options, both sorts, hide/show unplayable, and a final title-sorted playlist selection; and independently recomputes every expected `trackIds` order and playable queue length. Latest run: 11 actions passed, `maxWallMs: 765`, `maxLastReflowMs: 727`, `reflowDurationMs: 720`, `minFps: 116.73`, `minProbeFps: 118.63`, `heroPaused: true`, `coverContinuity: true`, `focusPresent: true`, `consoleErrors: []`; every action had `exactTrackIds`, `exactLayout`, `visibleIdsValid`, `queueSynced`, `focusCoverAvailable` and `coverBulkStayedPaused` set to `true`. Screenshot: `artifacts/wall-refilter.png`.
- **Route-stub checks in the scenario.** Each action waits for one full reflow, then asserts the complete wall ID list, total card/fill counts, visible label `data-track-id` membership, idle playback state with the expected queue length, a present focus outline, duration bounds `720–760 ms`, action wall time at most `800 ms`, and both measured and probe-derived FPS at least `55`. Cover snapshots require a positive synchronous restore count at the start, consistent `placeholderCount === cardCount - coverLoaded`, at most one base-cover arrival during the whole reflow, and an available focus cover by the end.

## Gotchas

- Wait for `reflowing === false` and `reflowProgress === 1` after each action. Dispatching another control sooner intentionally cancels the current reflow and replaces it with the new selection.
- `lastReflowMs` includes rebuild/setup time from the `setTracks` request entry; `wallMs` also includes React scheduling before rebuild and the observation frame after completion. Assert the 800 ms failure line on both.
- The selection can include unplayable cards when the checkbox is off, but `queueLength` must still count only `playable === true` tracks.
- A currently playing track filtered out of scope causes playback to stop instead of leaving a stale queue index. Test active-scope continuity and filtered-out behavior with the playback-controller unit tests.
- Cached base covers are already present at the first reflow frame; the new focus may receive one small cover if the old focus was filtered out. Bulk base covers, foreground HD covers and the 800 px hero pause until `reflowing` clears.
- The screenshot is captured after the final playlist/title selection, after waiting for at least six covers and the atlas fade, so the enlarged outlined focus card and settled wall show distinct artwork rather than uniform fixture tiles.
