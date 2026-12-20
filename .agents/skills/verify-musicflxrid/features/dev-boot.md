# Dev boot

One `npm run dev` starts both halves of the app, the Vite page on `http://127.0.0.1:5173` and the Hono service on `http://127.0.0.1:8787`; the boot scenario proves both come up, the page reaches the connected state, and the performance probe reports frame, input and boot timings without slowing the page down.

## Sub-features

- `boot-launch` `npm run dev` runs the web and service processes together with `concurrently -k`, so stopping the tree stops both.
- `boot-ready` readiness requires HTTP answers on both ports and `#server-status` text `本地服务已连接`.
- `boot-probe-report` a page opened with `?probe=1` exposes `window.__probe.report()` with `frames`, `inputLatency`, `boot` and `collectedAt`.
- `boot-overhead` enabling the probe keeps the median fps drop at or below 5% across 3 alternating probe-off and probe-on rounds.
- `boot-build-time` `npx vite build` completes and its wall time is reported by `tests/e2e/build-time.mjs`.

## How to get to it (user POV)

- Run `npm run dev` from the repo root and open `http://127.0.0.1:5173/` in a browser.
- Run `node .agents/skills/verify-musicflxrid/scripts/verify.mjs boot`, which launches dev, proves the boot state and stops dev for you.

## Driving it with verify-musicflxrid

Preconditions:

- Repo root `D:\MusicFlxRid`, `node_modules/` installed, Node 22 or newer, system Chrome or Edge installed.
- Nothing is listening on `127.0.0.1:5173` or `127.0.0.1:8787`; `doctor.mjs` exits `1` with empty `listeners`.

- **Scripted boot.** Run `node .agents/skills/verify-musicflxrid/scripts/verify.mjs boot`. Exit code `0`; one JSON line `{"ok":true,"scenario":"boot","status":"本地服务已连接","interactiveMs":...,"health":{"statusCode":200,"body":{"status":"ok","service":"musicflxrid"}},"evidence":"artifacts/boot.png","evidenceExists":true}`.
- **Probe report.** Run `node tests/e2e/boot.mjs`. Exit code `0`; JSON has `"ok": true`, `frames.count >= 30`, `frames.fps > 0`, `inputLatency.samples > 0`, positive `boot.moduleLoadMs`, `boot.domContentLoadedMs`, `boot.loadEventMs`, and `interactiveMs` measured in the page when the status first read connected. The script moves the mouse five times before sampling so the input latency collector has samples. An example run reports `frames.count: 300`, `frames.fps: 144.0`, `boot: { moduleLoadMs: 298.5, domContentLoadedMs: 379.4, loadEventMs: 404.6 }`.
- **Probe overhead.** Run `node tests/e2e/probe-overhead.mjs`. Exit code `0`; JSON has `"ok": true`, `rounds` with 3 entries of `{ baselineFps, probeFps, dropPct }`, and `medianDropPct <= 5`. An example run reports rounds `[-0.01, 0, -0.24]` and `medianDropPct: -0.01`.
- **Build time.** Run `node tests/e2e/build-time.mjs`. Exit code `0`; JSON has `"ok": true`, positive `buildMs`, `exitCode: 0`, and `timedOut: false`.
- **Manual readiness.** Run `npm run dev`, then in a second terminal run `node .agents/skills/verify-musicflxrid/scripts/doctor.mjs`. Exit code `0` and `"ok": true`. Open `http://127.0.0.1:5173/` and read `本地服务已连接` in `#server-status`.
- **Teardown check.** After any scripted run exits, run `node .agents/skills/verify-musicflxrid/scripts/doctor.mjs` and `ls .agents/skills/verify-musicflxrid/artifacts`. The doctor exits `1` with empty `listeners`, and `boot.png` is still present.

## Gotchas

- Measure one page at a time. The scripts close each page before opening the next so rAF frames belong to a single active page.
- The probe keeps the last 300 frame durations and 200 input samples. A 3 s window at 60 fps is about 180 frames, so it fits; longer waits silently drop the oldest frames.
- This machine's headless Chrome renders at a 144 Hz vsync cadence, so fps readings sit near 144. Compare probe-off and probe-on numbers from the same machine, never against a hard-coded 60.
- Probe overhead is the median of 3 alternating rounds, not a single run. One round above 5% can be noise.
- The baseline sampler computes fps as `1000 / mean(frame durations)` over the same 3 s window, matching the probe's formula. Do not compare an average of instantaneous fps against it.
- `inputLatency.samples` is `0` when the page received no pointer or key input. `tests/e2e/boot.mjs` moves the mouse five times so its report has samples; a bare `?probe=1` page without input reports `0`.
- `interactiveMs` is measured inside the page when `#server-status` first reads connected. `boot.moduleLoadMs` is relative to the page time origin too, not to process start.
- A failed script still stops the dev tree it started. If `doctor.mjs` still reports a listener afterwards, find the pid with `netstat -ano | grep -E ":(5173|8787) "` and stop only that pid.
