# Playlist panel

After a confirmed login the right-side playlist drawer opens by itself. It lists the account's playlists in two sections, 创建的歌单 and 收藏的歌单, with cover, name and track count. Playlists whose name contains 我喜欢 or 红心 are checked by default; when none matches nothing is checked. Confirming imports the checked playlists through the library import job, shows a progress bar while the job runs, and ends with the total song count in the library.

## Sub-features

- `playlist-auto-open` when the login phase becomes `success`, the drawer opens automatically; it sits below the bind modal so the modal finishes its success pause and closes, revealing the drawer with playlists loaded.
- `playlist-sections` the drawer lists `创建的歌单` (`[data-playlist-section="created"]`) and `收藏的歌单` (`[data-playlist-section="collected"]`); each row has a cover, name and `N 首`; an empty section shows `暂无歌单`. Playlists with `remoteId` starting with `collected:` go to 收藏的歌单, everything else to 创建的歌单.
- `playlist-default-check` playlists whose name contains `我喜欢` or `红心` are checked on load; when none matches nothing is checked and `确认导入` is disabled.
- `playlist-toggle` checking or unchecking rows updates the selection; `确认导入` is enabled only when at least one playlist is checked and no import is running.
- `playlist-import-progress` confirming calls `POST /api/library/import` and polls `GET /api/library/import/:jobId` every 500 ms; while running the button reads `导入中…` and a progress bar (`role="progressbar"`) shows `导入进度 N%` with `aria-valuenow` from `donePlaylists / totalPlaylists`.
- `playlist-import-total` when the job finishes the drawer refreshes `GET /api/library` and shows `曲库共 N 首` in `[data-total]`.
- `playlist-errors` a playlist load failure shows `歌单加载失败，请稍后重试` with a `重试` button and disables `确认导入`; a confirm 401 shows `请先绑定账号后再导入`; a network failure shows `网络异常，请检查网络后重试`; a failed job shows `导入失败，请稍后重试`; a job with partial errors shows `部分歌单导入失败`; a total that stays unavailable after the job shows `曲库总数刷新失败，请稍后重试`. Messages use `role="alert"`. A failed job poll retries twice on a 500 ms interval before reporting; a failed total refresh retries twice as well.
- `playlist-close` the close button `关闭歌单面板` or `Escape` closes the drawer; `Escape` leaves it open while the bind modal is above it. A running import continues on the server and reopening shows the current job state. A slow playlist reload that started before the import finished cannot overwrite the fresh total.
- `playlist-reopen` after a bound account exists, the topbar `歌单` button (`button.playlist-entry`, accessible name `歌单导入`) opens the drawer again; it is hidden while the drawer is open or before any account is bound.
- `playlist-fps` the frame rate while the drawer renders 30 playlists and the progress bar advances over a 4.5 second import stays at or above 55 FPS.

## How to get to it (user POV)

- Bind a QQ account from the topbar `账号` entry, scan the QR code and confirm on the phone; the bind modal closes and the playlist drawer appears.
- Press the close button or `Escape` to dismiss the drawer, then press the topbar `歌单` button to open it again.
- In the drawer, check or uncheck playlists and press `确认导入`; watch the progress bar reach 100% and the total appear.

## Driving it with verify-musicflxrid

Preconditions:

- Run every command from the repo root `D:\MusicFlxRid`; Node 22 or newer, `node_modules/` installed, system Chrome or Edge available, and nothing listening on `127.0.0.1:5173` or `127.0.0.1:8787`.
- `verify.mjs app --scenario playlist` and `verify.mjs app --scenario importing` use a temp `MFR_DATA_DIR` and `MFR_DEV_FAKE_LOGIN=1`, so the fake adapter serves `qq` with a real PNG QR image and the real login-to-drawer path runs without the QQ sidecar.
- `playlist-real.mjs` uses a temp `MFR_DATA_DIR` without the dev flag, needs the operator, mobile QQ and network access to QQ Music; it opens the QR PNG from the temp directory.

- **Functional flow with the fake adapter.** Run `node .agents/skills/verify-musicflxrid/scripts/verify.mjs app --scenario playlist`. Exit code `0`; one JSON line with `"ok": true`, `scenario: "playlist"`, `createdRows: 2`, `collectedEmpty: true`, `defaultChecked: 0`, `confirmDisabledInitially: true`, `importedTracks: 3`, `progressValue: "100"`, `totalText: "曲库共 3 首"`, `libraryFileTracks: 3`, `drawerClosed: true`, `reopenedRows: 2`, `reopenedTotal: "曲库共 3 首"`, `evidence: "artifacts/playlist-import.png"`, `evidenceExists: true`. The screenshot shows the drawer after the import with the total and progress bar. The import progress bar is targeted as `.import-progress__bar` because the wall's `.focusbar__progress` also carries `role="progressbar"` once tracks exist.
- **Import frame rate.** Run `node .agents/skills/verify-musicflxrid/scripts/verify.mjs app --scenario importing`. Exit code `0`; one JSON line with `"ok": true`, `scenario: "importing"`, `fps >= 55`, `limitFps: 55`, `frames` (count, meanMs, p50Ms, p95Ms, p99Ms, fps), `importElapsedMs >= 4000`, `playlistCount: 30`, `defaultChecked: ["qq:pl-created-0"]` (the stub playlist named `我喜欢的音乐`), `progressValue: "100"`, `totalText: "曲库共 42 首"`, `evidence: "artifacts/importing.png"`. The script stubs `/api/playlists`, `/api/library` and the import job endpoints so the progress bar advances once per 500 ms over 9 playlists; the measured window is the last 300 rAF frames ending when the job finishes.
- **Real login, pick and import (operator scan).** Run `node .agents/skills/verify-musicflxrid/scripts/playlist-real.mjs`. The terminal prints `请用手机 QQ 扫描二维码: <temp path>` and opens that PNG; scan it in mobile QQ and confirm. The drawer opens with the real playlists; if a `我喜欢`/`红心` playlist exists it is checked, otherwise the script checks the first playlist. The script clicks `确认导入` and waits for `[data-total]` up to 180 seconds. Exit code `0`; one JSON line with `"ok": true`, `totalPlaylists > 0`, `created`, `collected`, `defaultChecked`, `selectedCount >= 1`, `progressValue: "100"`, `totalText: "曲库共 N 首"`, `libraryTracks` equal to N, `importMs`, `repoDataUnchanged: true`, `evidence: "artifacts/playlist-real.png"`.
- **Unit proof.** Run `npm run test:unit`. `web/src/state/library.test.ts` covers `defaultSelectedIds` (我喜欢, 红心, none, both), `classifyPlaylist`, `importProgressPercent`, and store flows for toggle, confirm polling, 409 takeover, poll retry, total-refresh retry, stale-total overwrite and error messages. `web/src/ui/playlist/PlaylistDrawer.test.ts` covers Escape layering with the bind modal and disabled confirm on a load error. `web/src/ui/playlist/PlaylistEntry.test.ts` covers the topbar entry's visibility and click-to-open.
- **Measured real run (2026-12-21).** `playlist-real.mjs` printed `{"ok":true,"totalPlaylists":10,"created":4,"collected":6,"defaultChecked":["qq:created:201:7682258327"],"selectedCount":1,"progressValue":"100","totalText":"曲库共 562 首","libraryTracks":562,"importMs":2405,"repoDataUnchanged":true}`. The screenshot shows the drawer with 4 created and 6 collected rows, `我喜欢` checked, `导入进度 100%` and `曲库共 562 首`.
- **Teardown.** Each script stops only the dev tree it started and removes its temp data directory; `node .agents/skills/verify-musicflxrid/scripts/doctor.mjs` then exits `1` with empty `listeners`.

## Gotchas

- The importing scenario stubs the library endpoints; it proves the drawer's frame rate and progress rendering, not the server import. Use the `playlist` scenario for the real server path and `library-check.mjs` for the server-side import proof.
- At 144 Hz the probe keeps 300 frames, about 2.1 seconds, so the reported FPS window is the last 300 rAF frames ending at import completion; the stubbed import runs 9 polls of 500 ms (about 4.5 seconds) so the whole window sits inside the import.
- Fake-adapter playlists are both named without 我喜欢 or 红心, so `defaultChecked` is 0 in the `playlist` scenario; the `importing` scenario and the real scan cover the default-check rule.
- `playlist-real.mjs` uses the real sidecar: the first playlist listing pays a sidecar round trip, and importing a large checked playlist can take seconds; the script waits up to 180 seconds for the total.
- The drawer's selection resets to the default rule each time it loads playlists; the imported library keeps the server-side state, and reopening during an active import shows the running job.
- If `data/` already contains an account, the dev fake flow still starts from a fresh temp data directory in the scripted scenarios; the real script never touches repo `data/`.
