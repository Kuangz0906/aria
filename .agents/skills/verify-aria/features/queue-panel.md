# Queue panel and play next

The live wall has a right-side playback queue. Opening the queue from the playbar shows the current track, its time and progress, and every playable track in queue order with the current row highlighted. Clicking a row switches immediately; each row and any card can move a track directly behind the current one.

## Sub-features

- `queue-insert` `queuePlayNext(queue, track)` inserts a new playable track after the current track, moves an existing track out of its old position before inserting it, removes duplicates, corrects `index` when a track before the current one moves, makes the target next even when the current track was the last entry, and returns the same queue when the target is already next.
- `queue-snapshot` The playback controller owns the queue. `queue()` returns `{ tracks, index, revision }`; `PLAYBACK_QUEUE_EVENT = 'playback:queue'` carries a fresh, fully validated snapshot only when the queue changes. `playNext(trackId)` succeeds without a revision bump when the target is already current or next and reorders without interrupting audio; `playQueueItem(trackId)` loads a row in place; clicking the current row does not reload it.
- `queue-panel-ui` `aside.queue-panel` (`role="dialog"`, `aria-label="播放队列"`) is mounted only while open. Its now-playing section alone subscribes to `playback:state`; the list subscribes only to `playback:queue`, highlights `index`, and therefore is not re-rendered by progress ticks. `button[aria-label="播放：<title>"]` switches in place; `button[aria-label="下一首播放：<title>"]` reorders and is disabled on the current row.
- `queue-open` The playbar has `button[aria-label="播放队列"]` / `button[aria-label="关闭播放队列"]` with `aria-expanded`. Escape and the panel close button close it and return focus to that playbar button.
- `card-play-next` Right-clicking a wall card opens and focuses `.wall-card-menu` at the pointer with one “下一首播放” action. The action closes the menu and reorders without restarting audio; unplayable cards stay clickable and show `该歌曲不可播放`, and an idle controller shows `请先播放一首歌曲`. While the menu is open, Escape closes only the menu and leaves an underlying queue panel open.
- `sync-and-fps` The playbar, focus strip, wall probe and queue panel read the same controller state, so title and progress agree. All three format time through one helper; the focus progressbar exposes the exact playbar range in `aria-valuetext`. With playback running and the panel open, page-side rAF sampling over 2 seconds must stay at or above 55 FPS.

## How to get to it (user POV)

- Play a card, then click the queue icon in the playbar. The right panel opens while the playbar and focus strip remain visible.
- Click any row in the panel: playback switches to it, the row highlight changes and the wall focus follows.
- Click the trailing arrow on a row, or right-click a card and choose “下一首播放”: the track moves directly behind the current one. Press `下一首` to start it.
- Press Escape or the panel close button. The panel disappears and focus returns to the playbar's queue button.

## Driving it with verify-aria

Preconditions:

- Run from the repository root with Node 22 or newer, local Playwright dependencies, system Chrome or Edge, and ports 5173/8787 free.
- `node .agents/skills/verify-aria/scripts/verify.mjs app --scenario queue-panel` starts its own dev with a temporary data directory and `MFR_DEV_FAKE_LOGIN=1`, performs the fake QR login, and stubs `/api/library`, `/api/tracks/*/stream`, data-URL SVG covers and 12-second WAV tones. No real account or vault is used.

- **Open, switch and arrange.** Run `node .agents/skills/verify-aria/scripts/verify.mjs app --scenario queue-panel`. Exit code `0` and `"ok": true` prove: the first playable card starts `播放条测试 2`; the queue button opens the panel with order `播放条测试 2 / 4 / 5 / 1`; clicking `播放条测试 5` sends exactly one stream request for `qq:pb-4`, keeps the panel open and changes the active row, playbar, focus strip and wall probe together. Right-clicking card index 3 and choosing the menu action changes the order to `2 / 5 / 4 / 1`; the playbar Next button starts `播放条测试 4`. The row action for `播放条测试 2` then changes order to `5 / 4 / 2 / 1`; Next starts that track. Each compared state reads title, exact current/duration time and progress in one page evaluation; the focus progressbar's `aria-valuetext` must match the playbar range exactly.
- **Errors and overlay order.** The same run right-clicks the focused unplayable card, confirms its action stays enabled, shows `该歌曲不可播放`, leaves queue order unchanged and keeps the panel open. With the panel still open it opens another card menu and proves the first Escape closes only the menu.
- **Layout, focus and frame rate.** The same JSON reports the panel does not intersect the playbar or focus strip, the second Escape closes it with `aria-expanded="false"` and focus restored, there are no console errors, and page-side rAF sampling records frames over 2000 ms against `fpsLimit: 55`. The screenshot is `artifacts/queue-panel.png`.
- **Unit proof.** Run `npm run test:unit`. `web/src/playback/queue.test.ts` covers new-track insertion, existing-track moves with dedupe, already-next no-op, index correction, last-position insertion and invalid input; `web/src/playback/controller.test.ts` covers queue events/revisions, non-interrupting reorder, satisfied play-next without a revision bump, in-place row playback, no current-row reload, idle rejection, stale-scope queue reorder and full snapshot validation.
- **Teardown.** The script removes its temporary data directory and stops only the dev tree it launched.

## Gotchas

- “下一首播放” does not start a track. It changes queue order only; start it with the playbar Next button or natural track completion.
- The initial queue is rotated from the clicked card and omits unplayable cards: from card index 1 the visible order is `2 / 4 / 5 / 1`, with index 2 absent.
- The card entrance is a right-click context menu, not the hover dual-button treatment reserved for S36. A normal left click still focuses and plays.
- `probe fps --scenario playing` is not a command in this repository. The scenario measures the real page with `requestAnimationFrame`; do not report a CLI probe as run.
