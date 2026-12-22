# Aria verification map

This directory is the maintained source for verifying the user-facing behavior of Aria. Read the index before driving the app, then use the matching feature file as the recipe. Each UI slice adds its own scenarios here.

## Baseline preconditions

- Repo root is `D:\Aria`; Node is 22 or newer; `node_modules/` is installed. The scripts use the local `playwright` package and system Chrome, falling back to Edge.
- Nothing is listening on `127.0.0.1:5173` or `127.0.0.1:8787`. Before launch, `node .agents/skills/verify-aria/scripts/doctor.mjs` exits `1` with `ok: false` and empty `listeners`.
- The scripts launch `npm run dev` themselves and stop that process tree before exiting. Drive only the instance your run started.
- `data/` may stay empty; the app shell, health endpoint and probe need no seed data, login or vault.
- Ports 5173 and 8787 are fixed and the Vite proxy targets 8787. Two instances cannot run side by side. The vault check uses port 8797 and a temp data dir, so port 8797 must be free as well.

## Driving conventions

- Start every recipe from the baseline state unless its preconditions say otherwise.
- Run every command literally from the repo root. Keep quoted paths and arguments unchanged.
- Prefer the stable handles: `#server-status` (role `status`), `#probe-output`, `window.__probe.report()` on `?probe=1`, and `GET /api/health`.
- Start with `verify.mjs boot` for the app shell and health proof; use `tests/e2e/boot.mjs` and `tests/e2e/probe-overhead.mjs` for probe numbers.
- Launch and stop dev through the scripts, or through `npm run dev` plus `taskkill /pid <pid> /T /F` on the pid you started. Never kill by image name.
- Keep proof artifacts under `.agents/skills/verify-aria/artifacts/`. Do not delete them during cleanup.

## Proof and skip reporting

- Capture the action and the resulting state, not only the final screen. The boot proof carries the rendered status text, the screenshot `artifacts/boot.png`, and the `/api/health` JSON.
- Report measured numbers with their window: frame stats cover up to the last 300 rAF frames over a 3 s wait; probe overhead is the median drop over 3 alternating 3 s rounds.
- Record the feature ID and the entry point used with every artifact.
- Report an unreachable path with the attempted command and the unmet precondition, for example the `reasons` array from `doctor.mjs`.
- Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with verify-aria` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [App shell](./app-shell.md) covers the brand-free topbar, connection status states, and the `?probe=1` overlay.
- [Account page](./account-page.md) covers the standalone account and instructions surface, the bind entry, Escape and focus behavior, and automatic close after login.
- [Health endpoint](./health-endpoint.md) covers `GET /api/health` direct on 8787, through the Vite proxy, and its unavailable state.
- [Dev boot](./dev-boot.md) covers one-command dev launch, readiness, the scripted boot proof, probe reports and probe overhead.
- [Vault](./vault.md) covers the encrypted credential vault in `data/vault/`, accounts across restart, the env-gated dev fake login, the corrupt-vault 500 and plaintext-free startup logs.
- [QQ adapter](./qq-adapter.md) covers the `qq` provider registration, the loopback token-checked Python sidecar, the recorded contract suite, request throttling, error mapping, the operator-scan real contract and the latency bench.
- [QR login](./qr-login.md) covers the topbar account entry, the bind modal, QR show latency, the six login states with expired refresh and network retry, auto-close on success, the vault write and the operator-scan real login.
- [Library import](./library-import.md) covers playlist listing, the background import job and progress, dedupe and per-playlist orders, unplayable flags, exclusive playlist removal, the atomic JSON store and the real-account import.
- [Playlist panel](./playlist-panel.md) covers the auto-opened drawer, created and collected sections, default checks, confirm and progress, the library total, error messages, close behavior, frame rate during import and the real login-pick-import run.
- [Wall layout](./wall-layout.md) covers the 2000-card closed cylindrical wall, placeholder colours and note glyph, arrow-key focus rotation, scene build time, frame rate and 360-degree screenshots.
- [Cover loading](./cover-loading.md) covers the distance-priority load queue, the 300 ms fade, failed and placeholder states, the no-cache passthrough route and its SSRF guard, and frame rate and input latency during loading.
- [Wall HD covers](./wall-hd.md) covers QQ 300→800 URL upgrade, the 128 px base plus 256 px foreground atlases, the dedicated 800 px focus-card layer, paused HD loading during motion and responsive drag/wheel behavior.
- [Focus card](./focus-card.md) covers the enlarged centred card with its highlight outline, the brightness falloff with angular distance, the title/artist info strip without a progress bar, its fixture-visible and live-dock-hidden states, arrow-key focus switching and sweep frame rate.
- [Focus animation](./focus-animation.md) covers the 520 ms shared card/outline/label transition, continuous interruption, focus-card visibility, reduced motion, the 20-switch frame-rate and duration run and its six-frame contact sheet.
- [Wall roam](./wall-roam.md) covers the 5 px click/drag threshold, pointer drag, horizontal/vertical wheel input, a single critical-damped magnetic settle that parks without enlarging any card, click-only enlargement, pointer, keyboard and external-focus ownership, live reduced motion and playback focus stability while roaming.
- [Wall live data](./wall-live-data.md) covers the live `/api/library` wall, minimum decorative fill, the unbound `绑定音乐账号` guide card, projected title/artist labels, live growth during import, and the 2000-cover sweep frame rate.
- [Wall filter and relayout](./wall-filter-relayout.md) covers the topbar filter/sort/hide controls, deterministic selection and queue scope, 720 ms ID-based wall reflow, retained focus, reduced motion and the 2000-track browser proof.
- [Stream playback](./stream-play.md) covers `POST /api/tracks/:id/stream` URL caching until expiry, click-to-focus-and-play on playable cards, the hidden audio element and playback state events, greyed unplayable cards with the `该歌曲不可播放` notice, and click-to-sound latency.
- [Playbar and queue](./playbar-queue.md) covers the bottom focus/playbar group hidden behind a 12px edge reveal with 188px hysteresis, the revealed playbar (cover, title/artist, progress drag with hover time, play/pause, previous/next, mute, volume), the rotated wrapping playable queue, auto-next on track end, focus sync with the wall and focus strip, seek commit latency and the fixture hidden state.
- [Playback modes and quality](./playback-modes-quality.md) covers list/single/shuffle behavior, manual quality with one-time downgrade notice, in-memory URL caching, five-second prefetch, and expiry/media-error refresh while preserving playback position.
