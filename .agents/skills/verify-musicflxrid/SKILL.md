---
name: verify-musicflxrid
description: Drive the MusicFlxRid desktop web app (React page on http://127.0.0.1:5173 backed by the local Hono service on http://127.0.0.1:8787) in real Chrome or Edge, prove user-visible behavior of the app shell, health endpoint, dev boot and performance probe, and keep screenshot and JSON evidence. Use when changing MusicFlxRid UI, the loopback service, Vite dev setup or web/src/lib/probe, when adding a scenario after a UI slice, or when asked to verify the app end to end.
---

# verify-musicflxrid

MusicFlxRid is a Windows-first personal music player. Today's surface is one page served by Vite plus a loopback Hono service, both started by `npm run dev`. This skill launches that stack, drives it in a real browser, and prints pass or fail JSON. Run every command from the repo root `D:\MusicFlxRid`. The feature map in `features/README.md` lists what can be proven and how.

## Launch

- Scripted launch, drive and teardown in one command: `node .agents/skills/verify-musicflxrid/scripts/verify.mjs boot`
- Manual launch: `npm run dev`. It runs Vite on `http://127.0.0.1:5173` (proxies `/api` to the service) and Hono on `http://127.0.0.1:8787` through `concurrently -k`.
- Ready means all three hold: `http://127.0.0.1:5173/` serves the page, `#server-status` reads `本地服务已连接`, and `curl -s http://127.0.0.1:8787/api/health` returns `{"status":"ok","service":"musicflxrid"}`.
- No login, seed data or `data/` contents are needed. Vault and library features added by later slices may change this; record the precondition in that feature file.
- Teardown: stop only the process tree you started. On Windows that is `taskkill /pid <pid> /T /F` with the pid of your `npm run dev` process. `scripts/verify.mjs`, `tests/e2e/boot.mjs` and `tests/e2e/probe-overhead.mjs` do this for the child they spawn.

## Doctor

`node .agents/skills/verify-musicflxrid/scripts/doctor.mjs`

Read-only. It reads `netstat -ano`, requires a TCP LISTENING row for 5173 and 8787 bound to `127.0.0.1`, and GETs `http://127.0.0.1:8787/api/health`. It prints one JSON line `{ ok, listeners, health, reasons }` and exits `0` only when every check passes. Exit `1` with empty `listeners` is the expected answer before a launch. A non-empty `reasons` array names each failed check. Run it before driving an instance you did not start.

## Drive

The harness is Node 22 plus Playwright from `devDependencies`, driving installed Google Chrome (`channel: 'chrome'`) and falling back to Microsoft Edge (`channel: 'msedge'`). Stable handles:

- `#server-status`, role `status`: connection text `正在连接本地服务`, `本地服务已连接`, or `本地服务未连接`.
- `#probe-output`: JSON readout on pages opened with `?probe=1`; the same data is at `window.__probe.report()`.
- `GET /api/health`: direct on 8787 or through the Vite proxy on 5173.
- `button.account-entry`: topbar account entry (accessible name `账号` or `账号：<nickname>，<会员|普通>`); `.account-page` (role `dialog`, label `账号与登录`), `button.account-login-qq`, `button[aria-label="关闭账号界面"]`, `.account-steps`. The bind modal sits above the account page: `.bind-modal`, `button.bind-platform`, `img[data-qr="visible"]`, `[data-countdown]`, `button[aria-label="关闭"]`.
- `.playlist-drawer` (role `dialog`, label `歌单导入`), `button.playlist-entry` (label `歌单导入`, topbar reopen entry), `button[aria-label="关闭歌单面板"]`, `[data-playlist-section="created"|"collected"]`, `input[type="checkbox"][data-playlist-id]`, `button.confirm-import`, `.import-progress__bar` (role `progressbar`, label `导入进度`; do not match bare `[role="progressbar"]` once the wall has tracks because `.focusbar__progress` is the second one), `[data-total]`, `[role="alert"]`.
- `?fixture=2000` renders the cylindrical wall; `.wall-host canvas` is the WebGL surface, `ArrowLeft`/`ArrowRight` move focus and turn the wall (there is no rotation slider), and `window.__wallProbe` reports `buildMs`, `cardCount`, `trackCount`, `fillCount`, `labelCount`, `angle`, `rippleTime`, `coverLoaded`, `coverFailed`, `placeholderCount`, `coverQueue`, `focusIndex`, `focusTitle`, `focusArtist`, `focusAngle`, `focusOutlined`, `setAngle`, `setFocus` and `setTracks`. `.wall-card-label` is the projected DOM label (`.wall-card-label__title`, `.wall-card-label__artist`); `button.wall-guide` (`aria-label="绑定音乐账号"`) is the unbound wall guide card.

Recipes:

- Boot proof: `node .agents/skills/verify-musicflxrid/scripts/verify.mjs boot`
- QR show latency: `node .agents/skills/verify-musicflxrid/scripts/verify.mjs app --scenario qr-show`
- QR six states (stubbed routes): `node .agents/skills/verify-musicflxrid/scripts/qr-states.mjs`
- QR real scan (operator): `node .agents/skills/verify-musicflxrid/scripts/qr-real.mjs`
- Probe boot report: `node tests/e2e/boot.mjs`
- Probe overhead: `node tests/e2e/probe-overhead.mjs`
- Build time: `node tests/e2e/build-time.mjs`
- Vault check: `node .agents/skills/verify-musicflxrid/scripts/vault-check.mjs` (port 8797, temp data dir, fake login, restart, encrypted file inspection)
- QQ check: `node .agents/skills/verify-musicflxrid/scripts/qq-check.mjs` (ephemeral sidecar port, token/loopback proof, providers list on port 8798)
- QQ real contract (operator scan): `npm run test:qq-real`; QQ latency bench: `npm run bench:qq`
- Library check (port 8799, temp data dir, dev fake login): `node .agents/skills/verify-musicflxrid/scripts/library-check.mjs`
- Library real import (port 8796, M0 credential, temp vault): `npx tsx .agents/skills/verify-musicflxrid/scripts/library-real.mts`
- Playlist panel with the fake adapter: `node .agents/skills/verify-musicflxrid/scripts/verify.mjs app --scenario playlist`
- Playlist import frame rate (stubbed routes): `node .agents/skills/verify-musicflxrid/scripts/verify.mjs app --scenario importing`
- Playlist real login-pick-import (operator scan): `node .agents/skills/verify-musicflxrid/scripts/playlist-real.mjs`
- Wall layout build, frame rate and 360 degrees: `node .agents/skills/verify-musicflxrid/scripts/wall-layout.mjs`
- Standalone account page: `node .agents/skills/verify-musicflxrid/scripts/account-page.mjs`
- Cover loading, three states, frame rate, input latency and route guard: `node .agents/skills/verify-musicflxrid/scripts/cover-loading.mjs`
- Focus card, outline, dimming and info strip: `node .agents/skills/verify-musicflxrid/scripts/focus-card.mjs`
- Live wall, unbound guide, bind, import and card labels: `node .agents/skills/verify-musicflxrid/scripts/wall-live.mjs`
- 2000-cover 360-degree sweep frame rate: `node .agents/skills/verify-musicflxrid/scripts/wall-sweep.mjs`
- Shared helper: `tests/e2e/lib/run-dev.mjs` exports `startDev()`, `waitForHttp(url, { deadline, child })`, `killTree(child)`, `WEB_URL`, `HEALTH_URL`.
- Manual drive: run `npm run dev` in one terminal, `doctor.mjs` in another, then a Playwright script that launches Chrome or Edge, opens `http://127.0.0.1:5173/`, and waits for `#server-status` to read `本地服务已连接`.

Ports 5173 and 8787 are fixed, so two instances cannot run side by side. Stop your instance before launching another.

## Evidence

- Artifact directory: `.agents/skills/verify-musicflxrid/artifacts/`. `verify.mjs boot` writes `artifacts/boot.png`, a viewport screenshot taken after `#server-status` reads `本地服务已连接`, showing the brand-free topbar and the green status.
- Every script prints one JSON line on stdout. Keep that line and the exit code as proof.
- Proof standards: drive the real user path in a real browser. Read the rendered `#server-status` text and the real `GET /api/health` response; do not call internal setters or test-only endpoints and do not mock the service. A boot proof carries both the screenshot and the JSON line. Performance numbers carry the sample window: 3 seconds of rAF frames, probe overhead judged on the median of 3 alternating rounds.
- Record the command and the feature ID from `features/` with each artifact. A failed run reports `ok: false` with an `error` or `reasons` field and exit code `1`.
- Evidence survives cleanup. The scripts never delete `artifacts/`.

## Cleanup

- Each script stops the dev tree it spawned in its `finally` block (`taskkill /pid <pid> /T /F` on Windows, process-group SIGTERM elsewhere) after closing the browser, then exits.
- Manual instance: press Ctrl+C in its terminal, or run `taskkill /pid <pid> /T /F` with the pid you started. Never kill by image name such as `node.exe`, `npm` or `chrome.exe`.
- After cleanup, `node .agents/skills/verify-musicflxrid/scripts/doctor.mjs` exits `1` with empty `listeners`, and `artifacts/boot.png` still exists.
- If the doctor reports a listener you did not start, find the owning pid with `netstat -ano | grep -E ":(5173|8787) "` and stop that pid only.

## Helpers

- `node .agents/skills/verify-musicflxrid/scripts/verify.mjs boot` launches dev, proves the boot scenario, writes `artifacts/boot.png`, stops dev. Prints `{ ok, scenario, status, interactiveMs, health, evidence, evidenceExists }`, exits `0` or `1`. Any other scenario argument prints `{ ok: false, scenario, error }` and exits `1`.
- `node .agents/skills/verify-musicflxrid/scripts/doctor.mjs` is read-only. Prints `{ ok, listeners: { web, server }, health: { statusCode, body, error }, reasons }`, exits `0` or `1`.
- `node tests/e2e/boot.mjs` launches dev, opens `?probe=1`, waits for connected plus 3 s, reads `window.__probe.report()`. Prints `{ ok, interactiveMs, frames, inputLatency, boot }`, exits `0` or `1`.
- `node tests/e2e/probe-overhead.mjs` launches dev and one browser, runs 3 alternating probe-off and probe-on rounds of 3 s each. Prints `{ ok, rounds, medianDropPct }`, exits `0` or `1`.
- `node tests/e2e/build-time.mjs` runs `npx vite build` from the repo root and prints `{ ok, buildMs, exitCode, timedOut }`, exits `0` or `1`. `buildMs` is wall time from spawn to exit.
- `node .agents/skills/verify-musicflxrid/scripts/vault-check.mjs` starts the service on `127.0.0.1:8797` with a temp `MFR_DATA_DIR` and `MFR_DEV_FAKE_LOGIN=1`, runs fake login, checks the encrypted vault files and captured logs for plaintext, restarts without the dev route, and prints `{ ok, port, firstLoadMs, secondLoadMs, accountId, accountsAfterRestart, vaultFiles, ciphertextLeaksPlaintext, logLeaksPlaintext, devRouteDisabledAfterRestart }`, exits `0` or `1`. On failure it prints `{ ok: false, error }`.
- `node .agents/skills/verify-musicflxrid/scripts/qq-check.mjs` spawns the Python sidecar on an ephemeral `127.0.0.1` port, checks 401 without the token and 200 with it, checks loopback-only listening, then starts the service on `127.0.0.1:8798` with a temp `MFR_DATA_DIR` and reads `/api/providers`. Prints `{ ok, sidecar: { port, unauthStatus, healthStatus, healthBody, loopbackOnly }, server: { port, providersStatus, providers, accountsStatus } }`, exits `0` or `1`.
- `node .agents/skills/verify-musicflxrid/scripts/verify.mjs app --scenario qr-show` launches dev with a temp `MFR_DATA_DIR`, opens the account modal, picks QQ Music, and measures click to QR image load against the 2 second failure line. It also compares the temp data dir before the click and after closing the modal, and writes a redacted `artifacts/qr-show.png` (QR covered by a `二维码已脱敏` mask) only when every check passes. Prints `{ ok, scenario: "qr-show", qrShowMs, limitMs, credentialNoteVisible, countdownVisible, neteaseDisabled, modalClosed, dataUnchangedAfterCancel, vaultBinAbsent, evidence, evidenceExists }`, exits `0` or `1`.
- `node .agents/skills/verify-musicflxrid/scripts/qr-states.mjs` stubs `/api/login/qr` routes to drive expired, refresh, scanned, auto-close, network failure, retry, Escape close and countdown expiry against a temp `MFR_DATA_DIR`. Prints `{ ok, expiredShown, refreshRescan, scannedOverlayShown, successAutoClosed, topbarNickname, topbarPlatformIcon, topbarAccessibleName, focusInModal, networkFailedShown, retryShown, escapeClosed, focusRestored, countdownExpired, dataUnchanged, evidence }`, writes `artifacts/qr-states-success.png`, exits `0` or `1`.
- `node .agents/skills/verify-musicflxrid/scripts/qr-real.mjs` opens the real bind modal, writes the QR PNG to a temp directory, opens it with the OS viewer and waits up to 180 seconds for the operator to scan and confirm. Prints `{ ok, qrShowMs, loginSuccessMs, nicknameShown, avatarShown, vipShown, modalClosed, accountPersisted, vaultBinary, repoDataUnchanged, evidence }`, writes `artifacts/qr-real-success.png`, deletes the temp data directory, exits `0` or `1`.
- `node .agents/skills/verify-musicflxrid/scripts/library-check.mjs` starts the service on `127.0.0.1:8799` with a temp `MFR_DATA_DIR` and `MFR_DEV_FAKE_LOGIN=1`, runs fake login, lists playlists, imports one then both fake playlists, polls the job, checks `GET /api/library`, removes a playlist, inspects `library/library.json` and the server log for credential leaks and timing lines, and prints `{ ok, port, playlists, commuteJob, bothJob, libraryAfterCommute, libraryAfterBoth, removedTracks, libraryFile, logHasTiming, logLeaksCredential, libraryLeaksCredential, portReleased }`, exits `0` or `1`.
- `npx tsx .agents/skills/verify-musicflxrid/scripts/library-real.mts` starts the service on `127.0.0.1:8796` with a temp `MFR_DATA_DIR`, seeds the temp vault from `data/m0/qq-credential.json`, imports the smallest real playlist (or the largest with `MFR_LIBRARY_REAL_PICK=largest`), and prints `{ ok, port, playlist, job, importedTracks, libraryTracks, playlistTrackCount, unplayableTracks, duplicatesDeduped, elapsedMs, limitMs, vaultPersisted, repoDataUnchanged }`, exits `0` or `1`.
- `node .agents/skills/verify-musicflxrid/scripts/verify.mjs app --scenario playlist` launches dev with a temp `MFR_DATA_DIR` and `MFR_DEV_FAKE_LOGIN=1`, runs the fake QR login so the bind modal closes and the playlist drawer auto-opens, checks the created and collected sections and default checks, imports `qq:pl-commute`, waits for the progress bar and total, reads `library/library.json`, closes the drawer and writes `artifacts/playlist-import.png`. Prints `{ ok, scenario: "playlist", createdRows, collectedEmpty, defaultChecked, confirmDisabledInitially, importedTracks, progressValue, totalText, libraryFileTracks, drawerClosed, evidence, evidenceExists }`, exits `0` or `1`.
- `node .agents/skills/verify-musicflxrid/scripts/verify.mjs app --scenario importing` stubs `/api/playlists`, `/api/library` and the import job (9 polls of 500 ms) with 30 playlists, clicks `确认导入`, measures rAF frame stats over the last 300 frames ending at job completion, and writes `artifacts/importing.png`. Prints `{ ok, scenario: "importing", fps, limitFps: 55, frames, importElapsedMs, playlistCount, defaultChecked, progressValue, totalText, evidence }`, exits `0` or `1`.
- `node .agents/skills/verify-musicflxrid/scripts/playlist-real.mjs` opens the real bind modal, saves the QR PNG to a temp directory and opens it with the OS viewer, waits up to 180 seconds for the operator scan, checks the drawer auto-opened with real playlists, imports the default-checked playlist (or the first one when none is checked), waits up to 180 seconds for `[data-total]`, reads the temp `library/library.json`, writes `artifacts/playlist-real.png`, and prints `{ ok, totalPlaylists, created, collected, defaultChecked, selectedCount, progressValue, totalText, libraryTracks, importMs, repoDataUnchanged, evidence }`, exits `0` or `1`.
- `node .agents/skills/verify-musicflxrid/scripts/wall-layout.mjs` opens `?fixture=2000&probe=1` with its own dev and temp data dir, reads `window.__wallProbe.buildMs` and `cardCount`, waits 3 s for the shared frame report, sets angles 0/90/180/270 degrees, samples the WebGL canvas for background-free coverage at each angle, writes `artifacts/wall-<angle>.png`, checks the rotation slider is absent and `setAngle` drives the wall, and clicks the wall for the ripple check and prints `{ ok, buildMs, buildLimitMs, cardCount, fps, fpsLimit, coverage, angleViaProbe, sliderAbsent, rippleTime, consoleErrors, evidence, evidenceExists }`, exits `0` or `1`.
- `node .agents/skills/verify-musicflxrid/scripts/account-page.mjs` starts dev with `MFR_DEV_FAKE_LOGIN=1` and a temp data dir, checks no `MusicFlxRid` text remains, opens the account page from the topbar, checks the four instruction steps, opens the bind modal, checks Escape leaves the page open and closing it restores focus to the entry, then completes a fake login and checks the page auto-closes and the playlist drawer appears. Writes `artifacts/account-page.png` and prints `{ ok, brandAbsent, pageShown, steps, bindOpened, escapeKeptPage, pageClosed, focusRestored, successAutoClosed, drawerOpened, consoleErrors, evidence, evidenceExists }`, exits `0` or `1`.
- `node .agents/skills/verify-musicflxrid/scripts/cover-loading.mjs` opens `?fixture=2000&probe=1` with its own dev and temp data dir, rotates through 40° and 95° to force cover batches, reads `coverLoaded`/`coverFailed`/`placeholderCount`/`coverQueue` from `window.__wallProbe`, sends five `ArrowRight` key presses and reads the shared frame report for fps and input latency, then fetches `/api/cover` directly to prove the 400 guards (missing URL, loopback, non-http, `data:`). Writes `artifacts/cover-loading.png` and prints `{ ok, cardCount, coverLoaded, coverFailed, placeholderCount, coverQueue, fps, fpsLimit, inputP50Ms, inputP95Ms, inputLimitMs, coverApi, consoleErrors, evidence, evidenceExists }`, exits `0` or `1`. The failed fixture URL is a dead loopback port; console noise naming it is filtered.
- `node .agents/skills/verify-musicflxrid/scripts/wall-live.mjs` starts dev with a temp `MFR_DATA_DIR` and `MFR_DEV_FAKE_LOGIN=1`, checks the unbound guide card and 120 decorative fill cards, opens the bind modal from the guide, completes fake QR login, imports `qq:pl-commute`, checks the wall reaches 3 track cards plus 117 fill cards, verifies projected label title/artist without a badge, typography hierarchy, ellipsis and gradient, writes `artifacts/wall-live-guide.png` and `artifacts/wall-live.png`, and prints `{ ok, guideVisible, guideLabel, guideOpensBind, initialTrackCount, initialFillCount, initialCardCount, initialLabelCount, modalClosedAfterLogin, guideHiddenAfterBind, drawerAutoOpened, totalText, libraryTracks, wallTrackCount, wallFillCount, wallCardCount, labelsVisible, labelTitle, labelArtist, badgeAbsent, labelEllipsis, labelGradient, labelHierarchy, titleMatchesLibrary, consoleErrors, evidence }`, exits `0` or `1`.
- `node .agents/skills/verify-musicflxrid/scripts/wall-sweep.mjs` opens `?fixture=2000&probe=1` with its own dev and temp data dir, waits for the initial ±20-column cover window to settle, sweeps 360° over 8000 ms with one `setAngle` per frame, reads the frame report and labels, waits for the final window to drain, writes `artifacts/wall-sweep.png`, and prints `{ ok, cardCount, trackCount, fillCount, coverLoaded, coverFailed, placeholderCount, labelCount, labelsVisible, sweepMs, sweepFrames, fps, reportFps, fpsLimit, buildMs, consoleErrors, evidence }`, exits `0` or `1`.
- `tests/e2e/lib/run-dev.mjs` is the shared module those scripts import. It is not run directly.
