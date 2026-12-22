# Wall filter and relayout

The live wall can be filtered to all music, one platform, or one imported playlist, sorted by playlist grouping or by song title, and toggled between hiding and showing unplayable songs. Every change updates the wall and playback queue together, with the wall cards moving to their new positions in a 720 ms eased reflow.

## Sub-features

- `filter-controls` The live-wall topbar exposes `select[aria-label="筛选曲库"]` with `全部`, `QQ 音乐`, `网易云`, and imported playlist options grouped by platform. `[role="group"][aria-label="排序方式"]` contains `按歌单` and `按歌名` pressed-state buttons, and `input[type="checkbox"][aria-label="隐藏不可播放歌曲"]` starts checked.
- `filter-sort-selector` Filtering, playlist grouping, `zh-CN` numeric title sorting, stable tie ordering, and unplayable hiding are deterministic and leave no unselected cards on the wall.
- `queue-scope` The playback queue contains only playable tracks in the active wall selection, including while idle. If the currently playing track leaves the selection, playback stops and the controller adopts the new playable queue.
- `animated-relayout` Changing any control rebuilds the wall and moves retained cards from their previous poses by track ID; added cards enter nearby at reduced scale and all cards settle within the 800 ms action-to-complete limit. The focused track is retained by ID when possible.
- `reduced-motion-and-cancel` A direct `setTracks` call is immediate by default, while the live app requests animation. Reduced-motion preference or wall input during a reflow lands it immediately on the final layout.
- `reflow-probe` `window.__wallProbe` reports the exact `trackIds` order, `reflowing`, `reflowProgress`, `lastReflowMs`, `reflowDurationMs`, `reflowFrames`, the retained focused card and its outline, and the existing card, fill, label, cover and playback handles.

## How to get to it (user POV)

- Open the normal live wall with an imported library. Use the topbar filter to choose `全部`, `QQ 音乐`, `网易云`, or a specific playlist; only matching tracks remain and the wall reflows around the retained focus.
- Switch between `按歌单` and `按歌名` to reorder the same selection, or clear `隐藏不可播放` to show grey unplayable cards on the wall while they remain excluded from playback.
- Reveal the bottom dock after any change to confirm its queue length and focused track follow the active selection.

## Driving it with verify-aria

Preconditions:

- Run from the repository root with Node 22 or newer, installed `node_modules/`, and system Chrome or Edge. The script uses isolated ports `5294` and `8894`, starts its own dev tree, and uses a temporary data directory, so it does not touch `5173/8787`.

- **Unit proof.** Run `npx vitest run web/src/wall/refilter.test.ts web/src/wall/reflow.test.ts web/src/state/library.test.ts web/src/ui/topbar/LibraryControls.test.ts web/src/playback/controller.test.ts`. The 72 tests lock the pure selector and no-residual-card behavior, 720 ms easing and retained/entry starts, synchronous store derivation, native control behavior, and idle/filtered-out queue scope.
- **Full filter, sort and relayout proof.** Run `node .agents/skills/verify-aria/scripts/wall-refilter.mjs`. Exit code `0` prints one JSON line with `"ok": true`. The script stubs 2,000 QQ/Netease tracks, two playlists and periodically unplayable songs; checks all five filter options, both sorts, hide/show unplayable, and a final title-sorted playlist selection; and independently recomputes every expected `trackIds` order and playable queue length. Latest run: 11 actions passed, `maxWallMs: 770`, `maxLastReflowMs: 735`, `reflowDurationMs: 720`, `minFps: 67.79`, `minProbeFps: 69.17`, `heroPaused: true`, `focusPresent: true`, `consoleErrors: []`; every action had `exactTrackIds`, `exactLayout`, `visibleIdsValid` and `queueSynced` set to `true`. Screenshot: `artifacts/wall-refilter.png`.
- **Route-stub checks in the scenario.** Each action waits for one full reflow, then asserts the complete wall ID list, total card/fill counts, visible label `data-track-id` membership, idle playback state with the expected queue length, a present focus outline, duration bounds `720–760 ms`, action wall time at most `800 ms`, and both measured and probe-derived FPS at least `55`.

## Gotchas

- Wait for `reflowing === false` and `reflowProgress === 1` after each action. Dispatching another control sooner intentionally cancels the current reflow and replaces it with the new selection.
- `lastReflowMs` includes rebuild/setup time from the `setTracks` request entry; `wallMs` also includes React scheduling before rebuild and the observation frame after completion. Assert the 800 ms failure line on both.
- The selection can include unplayable cards when the checkbox is off, but `queueLength` must still count only `playable === true` tracks.
- A currently playing track filtered out of scope causes playback to stop instead of leaving a stale queue index. Test active-scope continuity and filtered-out behavior with the playback-controller unit tests.
- Base covers, foreground HD covers and the 800 px hero pause during reflow and resume afterward; do not judge cover availability until a short quiet window after `reflowing` clears.
- The screenshot is captured after the final playlist/title selection, after waiting for at least six covers and the atlas fade, so the enlarged outlined focus card and settled wall are both visible.
