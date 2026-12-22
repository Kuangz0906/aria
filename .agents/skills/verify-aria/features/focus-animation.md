# Focus animation

With `?fixture=2000`, changing focus rotates the wall once along the shortest direction and settles in 520 ms. The outgoing card returns during the first half, then the incoming card takes the single outline and moves into the centred focus pose during the second half. Two enlarged cards and multiple outlines never overlap. Another focus change during the motion continues from the visible state instead of restarting from the previous target.

## Sub-features

- `focus-transition-math` `web/src/wall/transition.ts` is pure. It exports the 520 ms duration, cubic easing, shortest-angle interpolation, sequential focus handoff, and the scale, advance and vertical-centring curves. Zero weight leaves a card in its S32 wall pose; full weight produces the centred focus pose.
- `focus-transition-layers` Card bodies, covers, notes, one outline, shader dimming and DOM labels all receive the same interpolated weights and focus angle. Outline colour is cool blue and follows only the highest-weight card.
- `focus-transition-continuity` `window.__wallProbe.setFocus(index)` and the keyboard path start from the currently rendered rotation, weights and brightness angle. Repeated calls during motion snapshot that visible state and continue toward the latest target. The focus metadata and `wall:focuschange` event still update immediately.
- `focus-transition-probe` `window.__wallProbe.transitioning`, `transitionProgress`, `transitionMs` and `focusVisible` expose convergence, eased progress, actual elapsed duration and whether a focus card at weight 0.5 or above projects all four corners inside the viewport.
- `focus-reduced-motion` When the operating system requests reduced motion, a focus change lands on the final pose synchronously with no 520 ms transition. The mounted scene also listens for live preference changes and converges an already-running click transition to its target immediately.

## How to get to it (user POV)

- Open `http://127.0.0.1:5173/?fixture=2000`, then press `→` or `←`. The outgoing enlarged card shrinks back into the wall while the incoming card grows, advances and moves vertically into the centre; the outline and dimming transfer with them.
- Press several direction keys before the first motion ends. The wall reverses or continues from where it is on screen, without snapping to an older start or end pose.
- Enable reduced motion in the operating system and change focus. The final card is centred immediately.

## Driving it with verify-aria

Preconditions:

- Run from the repository root with Node 22 or newer, installed `node_modules/`, and system Chrome or Edge. No account, login or vault data is needed.
- The scenario starts its own Vite and loopback service with a temporary data directory and stops only the process tree it created. Use free ports; when the defaults are occupied, set `MFR_WEB_PORT` and `MFR_SERVER_PORT` for both the command and its child process.

- **Twenty switches, visibility, duration and frame rate.** In PowerShell run `$env:MFR_WEB_PORT='5174'; $env:MFR_SERVER_PORT='8788'; node .agents/skills/verify-aria/scripts/verify.mjs app --scenario focus-animation`. Exit code `0` and one JSON line with `"ok": true`. The real Chrome run opens `?fixture=2000&probe=1`, switches focus 20 times, samples every animation frame, asserts every switch converges, `visibilityFailures: 0`, `maxDurationMs <= 600`, at least 55 FPS and `sheetFrames: 6`.
- **Interruption and reduced motion.** The same command then issues five overlapping focus changes 120 ms apart. The JSON reports at least three detected progress restarts, zero visibility failures, convergence under 600 ms and a visible final focus. It reloads with reduced motion emulated and checks that one switch is immediate (`transitioning: false`, `progress: 1`, `durationMs: 0`, `outlineVisible: true`, `focusVisible: true`).
- **Visual evidence.** A passing run writes `artifacts/focus-animation.png`, a six-cell contact sheet at eased progress 0%, the first sampled frames over 20/40/60/80%, and 100%. Inspect the outline, outgoing card, incoming card, dimming and labels for clipping or a jump. The page is 1280×800 and each 480×300 cell preserves that aspect ratio.
- **Unit proof.** Run `npx vitest run web/src/wall/transition.test.ts`. Six tests cover the duration, cubic endpoints and midpoint, clamping, monotonicity, shortest-angle interpolation, sequential non-overlapping focus handoff and pose curves.

## Gotchas

- `focusIndex`, title and artist update when the request is accepted, but only one card carries focus weight at a time. The outgoing card clears before the incoming card appears, so a mid-transition frame may contain only ordinary wall cards.
- `transitionProgress` is eased progress, not elapsed-time percentage. The early cubic segment changes slowly, so detect an interruption after enough motion has accumulated; the scenario waits 120 ms between calls for this reason.
- The 2000-card fixture intentionally contains a dead cover URL. Its `/api/cover` 400 responses are filtered as fixture noise; any other console error fails the scenario. Clicking a card has no vertex ripple; it only starts the single wall rotation.
- The contact sheet captures the WebGL canvas only, without DOM overlays. It is suitable for checking card motion and outlines; the normal focus-card scenario covers the DOM info strip.
- A run that connects to an older instance on 5173/8787 can report missing transition fields. Set isolated `MFR_WEB_PORT` and `MFR_SERVER_PORT` values when another instance must stay running.
