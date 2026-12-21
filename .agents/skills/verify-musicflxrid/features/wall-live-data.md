# Wall live data

The wall is driven by the local library at `GET /api/library`: real tracks become square cover cards with their title and artist on a bottom gradient, and every track is one card on the wall. When the library has fewer tracks than the minimum ring, dark decorative cards fill the remaining places; with no bound account the wall shows only those decorative cards behind a `绑定音乐账号` guide card that opens the bind modal. The platform badge was removed from the top-right corner at operator request on 2026-12-21.

## Sub-features

- `wall-data` `web/src/wall/data.ts` fetches `/api/library` and maps tracks to wall items with title, artist, platform and cover URL. It is called on app start and during playlist import so the wall fills as tracks land; late responses from an older request are ignored by the sequence guard in `web/src/state/library.ts`.
- `wall-minimum-fill` `web/src/wall/fill.ts` is pure: `minimumWallColumns(trackCount)` keeps at least 24 columns and returns `max(24, ceil(tracks / 5))`; `decorativeFillCount` subtracts the track count from that ring. Unit tests cover zero, small, exact, mid-row and large libraries.
- `wall-live-rebuild` `web/src/wall/scene.ts` rebuilds the ring when tracks change, preserves the rotation angle and clamps the focus index, resets the camera against the new radius, and keeps live growth inside the import loop.
- `wall-card-labels` `web/src/wall/labels.ts` overlays DOM labels on the 3D card quads with a projected homography: title and artist ellipsize on one line and the bottom gradient sits under them; no platform badge is rendered. Labels fade with focus distance, skip cards behind the camera or outside the viewport, and are hidden when their quad overlaps the focused card so they do not paint over it.
- `wall-unbound-guide` `web/src/App.tsx` and `web/src/app.css` show the dark fill wall and a `button.wall-guide` (`aria-label="绑定音乐账号"`) when accounts are loaded and empty. Clicking it opens the S21 bind modal; after a successful bind the guide unmounts and the playlist drawer auto-opens.
- `wall-probe` `window.__wallProbe` reports `trackCount`, `fillCount`, `labelCount`, `focusIndex`/`focusTitle`/`focusArtist`/`focusAngle`/`focusOutlined`, `coverLoaded`/`coverFailed`/`placeholderCount`/`coverQueue`, `buildMs`, `setAngle`, `setFocus` and `setTracks`.
- `wall-fixture-sweep` `?fixture=2000&probe=1` drives the 2000-track wall through a full 360° sweep to measure frame rate, with the cover loading window keeping the visible covers resident.

## How to get to it (user POV)

- Start the app with an empty data directory: the wall shows dark decorative cards and the `绑定音乐账号` guide card in the centre.
- Click the guide card (or the topbar account entry), pick QQ 音乐, and finish the fake or real QR login: the guide disappears, the drawer opens, and the bound account replaces the old one.
- Pick a playlist and confirm the import: the library total updates, the wall grows to one card per imported track, and each card shows its cover, title, artist and bottom gradient without a platform badge.
- Open `http://127.0.0.1:5173/?fixture=2000` to see the 2000-card wall with SVG covers and a debug rotation slider; drag the slider or the probe angle through 360°.

## Driving it with verify-musicflxrid

Preconditions:

- Run every command from the repo root `D:\MusicFlxRid`; Node 22 or newer, `node_modules/` installed, system Chrome or Edge available, and nothing listening on `127.0.0.1:5173` or `127.0.0.1:8787`.
- Each script starts its own dev with a temp `MFR_DATA_DIR`, needs no vault or seed data, uses `MFR_DEV_FAKE_LOGIN=1` for the live-flow script, and stops only the tree it started. Do not run two scripts at once: ports 5173 and 8787 are fixed.

- **Unbound guide, bind, import and live wall.** Run `node .agents/skills/verify-musicflxrid/scripts/wall-live.mjs`. Exit code `0`; one JSON line with `"ok": true`, `guideVisible: true`, `guideLabel: "绑定音乐账号"`, `guideOpensBind: true`, `initialTrackCount: 0`, `initialFillCount: 120`, `initialCardCount: 120`, `initialLabelCount: 0`, `modalClosedAfterLogin: true`, `guideHiddenAfterBind: true`, `drawerAutoOpened: true`, `totalText: "曲库共 3 首"`, `libraryTracks: 3`, `wallTrackCount: 3`, `wallFillCount: 117`, `wallCardCount: 120`, `labelsVisible: 2`, a label title matching the library, `badgeAbsent: true`, `labelEllipsis: true`, `labelGradient: true`, `consoleErrors: []`, and the screenshots `artifacts/wall-live-guide.png` and `artifacts/wall-live.png`. The script checks the unbound guide, opens the bind modal from it, completes the fake QR login, imports `qq:pl-commute`, reads `/api/library`, verifies the wall has one card per track plus 117 decorative fills, and checks the projected label styles on a real visible card.
- **2000-cover sweep frame rate.** Run `node .agents/skills/verify-musicflxrid/scripts/wall-sweep.mjs`. Exit code `0`; one JSON line with `"ok": true`, `cardCount: 2000`, `trackCount: 2000`, `fillCount: 0`, `coverLoaded > 0`, `labelCount > 0`, `labelsVisible > 0`, `fps >= 55`, and `artifacts/wall-sweep.png`. The script opens `?fixture=2000&probe=1`, waits for the initial visible loading window to drain, then rotates the wall through a full 360° over 8000 ms with `probe.setAngle` every frame, reads the last-300-frame report and screenshots the wall back at 0°. Latest run: `sweepFrames: 638`, `fps: 79.57`, `reportFps: 67.61`, `coverLoaded: 256`, `coverFailed: 97`, `placeholderCount: 1744`, `labelCount: 24`, `buildMs: 116.1`.
- **Fixture layout and coverage regression.** Run `node .agents/skills/verify-musicflxrid/scripts/wall-layout.mjs`. Exit code `0`; `buildMs < 500`, `fps >= 55`, `coverage` is `1` at 0/90/180/270, the slider changes the angle to 45 and a click sets `rippleTime`. Latest run: `buildMs: 101.2`, `fps: 143.98`, `rippleTime: 0.1127`.
- **Cover states and loading frame rate.** Run `node .agents/skills/verify-musicflxrid/scripts/cover-loading.mjs`. Exit code `0`; `coverLoaded > 0`, `coverFailed > 0`, `placeholderCount > 0`, `coverQueue: 0`, `fps >= 55`, `settledFps >= 55`, input p50/p95 `< 50`, the four `/api/cover` guards `400`, and no console errors. Latest run: `coverLoaded: 256`, `coverFailed: 37`, `placeholderCount: 1744`, `fps: 118.04`, `settledFps: 144.00`, input p50/p95 `0ms`.
- **Focus card and dimming regression.** Run `node .agents/skills/verify-musicflxrid/scripts/focus-card.mjs`. Exit code `0`; `focusIndex: 2`, title/artist match the info strip, `outlineVisible: true`, `dimmingHolds: true` (centre luminance `117.05` vs flank `48.97`), slider alignment within 0.02 rad, `fps: 138.47`, `consoleErrors: []`.
- **Unit proof.** Run `npm run test:unit`. `web/src/wall/fill.test.ts` proves minimum columns and decorative fill count; `web/src/wall/data.test.ts` proves the library mapping; `web/src/wall/load-queue.test.ts` proves distance ordering and the loading-window cutoff; `web/src/state/library.test.ts` proves the wall store, import growth and stale-response handling.
- **Teardown.** The scripts remove their temp data directories and stop dev; `doctor.mjs` then exits `1` with empty listeners.

## Gotchas

- The live-flow script relies on `MFR_DEV_FAKE_LOGIN=1` so the fake adapter answers the QQ QR login; without it the bind modal stays on the real QR path and the script cannot complete offline.
- The guide card is mounted only when accounts are loaded and empty; an existing `data/vault` in the repo or a reused temp dir changes the first screen. Always use a fresh temp `MFR_DATA_DIR`.
- The 2000-track sweep is the performance proof for "real covers at 2000 tracks". The visible wall is kept covered by loading only cards within ±20 columns of the view; `placeholderCount` still counts all cards outside that window (and failed covers), so it stays large even when every visible card shows a cover. `coverLoaded` is the number of resident atlas tiles (capped at 256), not a cumulative counter.
- Atlas eviction releases a tile and the loader forgets that card; when its column returns to the ±20-column window it is fetched again. A brief placeholder can appear during a fast sweep before the fade-in finishes. Failed covers are never retried and stay as placeholders.
- The fixture's broken covers are dead loopback URLs whose `/api/cover` request returns 400 or 502; console noise naming `broken-cover`, `fake.invalid` or `/api/cover` failures is filtered. Any other console error fails the scripts.
- `wall-live.mjs` checks the first visible DOM label in wall order after setting angle 0; label text order can vary with occlusion against the focused card but the title must always match `/api/library`.
- Two `[role="progressbar"]` elements exist once the wall has tracks and a playlist drawer is open (`.focusbar__progress` and `.import-progress__bar`). Target `.import-progress__bar` for import progress and `.focusbar__progress` for the focus strip.
- The focus-card label overlay is DOM, not WebGL; labels project onto card quads, fade with focus distance and are hidden when a quad overlaps the focused card, so screenshots should be read with that in mind.
- There is no S05 baseline; the baseline for the sweep is S30/S31's measured wall rates. The `probe fps --scenario sweep` CLI from the plan is still not implemented; scripts read `window.__probe.report()` and `window.__wallProbe`.
