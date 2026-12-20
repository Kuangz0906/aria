# App shell

The app shell is the page at `http://127.0.0.1:5173/`: a fixed topbar with the `MusicFlxRid` brand and a status indicator that reports whether the page has reached the local service, plus an opt-in probe overlay on pages opened with `?probe=1`.

## Sub-features

- `shell-brand` renders the `MusicFlxRid` heading at the left of the topbar.
- `shell-status-connecting` shows `正在连接本地服务` while the first `/api/health` request is in flight.
- `shell-status-connected` shows `本地服务已连接` in green once `/api/health` succeeds.
- `shell-status-disconnected` shows `本地服务未连接` in red and retries `/api/health` every 500 ms while the service is unreachable.
- `shell-probe-overlay` on `?probe=1` exposes `window.__probe` and appends `#probe-output`, a bottom-right, pointer-transparent monospace readout of `JSON.stringify(report)` refreshed every 500 ms.

## How to get to it (user POV)

- Open `http://127.0.0.1:5173/` in Chrome or Edge while dev is running.
- Open `http://127.0.0.1:5173/?probe=1` to enable the probe overlay.

## Driving it with verify-musicflxrid

Preconditions:

- Nothing is listening on `127.0.0.1:5173` or `127.0.0.1:8787`; `node .agents/skills/verify-musicflxrid/scripts/doctor.mjs` exits `1`.
- Run every command from the repo root `D:\MusicFlxRid`.

- **Brand and connected status.** Run `node .agents/skills/verify-musicflxrid/scripts/verify.mjs boot`. Exit code `0`; stdout JSON has `"ok": true` and `"status": "本地服务已连接"`; `artifacts/boot.png` shows the `MusicFlxRid` topbar with the green status dot and text.
- **Status handle.** Inside that run the page element is `#server-status` with role `status`; the screenshot is taken only after its trimmed text equals `本地服务已连接`.
- **Probe overlay.** Run `node tests/e2e/boot.mjs`. Exit code `0`; stdout JSON has `"ok": true`, `frames.count >= 30`, `frames.fps > 0`, and positive `boot.moduleLoadMs`, `boot.domContentLoadedMs`, `boot.loadEventMs`. The page measured is `http://127.0.0.1:5173/?probe=1`, where `#probe-output` shows the same report as JSON text.
- **Disconnected then recovered.** Start only the web half with `npm run dev:web` in one terminal and open `http://127.0.0.1:5173/` in Chrome. `#server-status` reads `本地服务未连接`. Start the service in a second terminal with `npm run dev:server`; within about a second the same element reads `本地服务已连接`. Stop both terminals you started.
- **Proof.** Keep the stdout line from `verify.mjs boot` and check that `artifacts/boot.png` exists after the command exits.

## Gotchas

- Status text is Chinese. Compare the exact string `本地服务已连接`, not the CSS class or a translated substring.
- The status dot has a 160 ms color transition. `artifacts/boot.png` is captured after the connected text is observed, so text and color are settled.
- `window.__probe` and `#probe-output` exist only with the query `?probe=1`. Without it both are absent and reading `window.__probe.report()` throws.
- The overlay uses `pointer-events: none` and sits above page content; it never intercepts input.
- With `npm run dev:web` alone the page never reaches connected, because `/api` proxies to the missing service on 8787.
- Vite is not configured with `strictPort`, so a second `npm run dev` can bind 5174 while the service fails on 8787. Drive only the instance you started and confirm the port with `doctor.mjs`.
