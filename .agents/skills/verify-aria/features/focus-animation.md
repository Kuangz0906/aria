# Focus animation

With `?fixture=2000`, changing focus rotates the wall once along the shortest direction and settles in 520 ms. The outgoing card shrinks while returning to its wall slot. The incoming card reaches the focus position at nearly ordinary size, takes the single outline, then pops into the enlarged pose with an ease-out curve that starts well before the animation tail. Two enlarged cards never overlap, and a handoff frame still has a visible, outlined focus card.

## Sub-features

- `focus-transition-math` `web/src/wall/transition.ts` is pure. It exports the 520 ms duration, symmetric cubic travel, an early handoff at 0.4 followed by cubic ease-out growth without overshoot, shortest-angle interpolation, non-zero sequential handoff weights, independent ring alignment, and the scale, advance and vertical-centring curves.
- `focus-transition-layers` Card bodies, covers, notes, one outline, shader dimming and DOM labels all receive the same interpolated weights, per-card alignment and focus angle. Outline colour is cool blue and follows only the highest-weight card.
- `focus-transition-continuity` `window.__wallProbe.setFocus(index)` and the keyboard path start from the currently rendered rotation, weights, alignment and brightness angle. Repeated calls during motion snapshot that visible state and continue toward the latest target. Focus metadata and `wall:focuschange` update immediately.
- `focus-transition-probe` `window.__wallProbe.transitioning`, `transitionProgress`, `transitionMs` and `focusVisible` expose convergence, eased progress, actual elapsed duration and whether the dominant visual focus card projects all four corners inside the viewport. There is no low-weight exemption: a missing or clipped focus card fails.
- `focus-reduced-motion` When the operating system requests reduced motion, a focus change lands on the final pose synchronously with no 520 ms transition.

## How to get to it (user POV)

- Open `http://127.0.0.1:5173/?fixture=2000`, then press `←` or `→`. The outgoing enlarged card shrinks and returns into the wall while the incoming card moves to the focus position, gains the outline and grows. Dimming and labels move with the same cards.
- Press several direction keys before the first motion ends. The wall reverses or continues from where it is on screen, without snapping to an older start or end pose.
- Enable reduced motion in the operating system and change focus. The final card is centred immediately.

## Driving it with verify-aria

Preconditions:

- Run from the repository root with Node 22 or newer, installed `node_modules/`, and system Chrome or Edge. No account, login or vault data is needed.
- The scenario starts its own Vite and loopback service with a temporary data directory and stops only the process tree it created. Use free ports; when the defaults are occupied, set `MFR_WEB_PORT` and `MFR_SERVER_PORT` for both the command and its child process.

- **Opposite jump, twenty switches, visibility, duration and frame rate.** In PowerShell run `$env:MFR_WEB_PORT='5174'; $env:MFR_SERVER_PORT='8788'; node .agents/skills/verify-aria/scripts/verify.mjs app --scenario focus-animation`. Exit code `0` and one JSON line with `"ok": true`. The real Chrome run opens `?fixture=2000&probe=1`, jumps 180° across the wall, then switches focus 20 times. It samples every animation frame and asserts `visibilityFailures: 0`, `outlineFailures: 0`, `maxDurationMs <= 600`, at least 55 FPS and `sheetFrames: 6`.
- **Interruption and reduced motion.** The same command then issues five overlapping focus changes 120 ms apart. The JSON reports at least three detected progress restarts, zero visibility or outline failures, convergence under 600 ms and a visible final focus. It reloads with reduced motion emulated and checks that one switch is immediate (`transitioning: false`, `progress: 1`, `durationMs: 0`, `outlineVisible: true`, `focusVisible: true`).
- **Visual evidence.** A passing run writes `artifacts/focus-animation.png`, a six-cell contact sheet at eased progress 0%, the first sampled frames over 20/40/60/80%, and 100%. Inspect the outgoing return, incoming arrival, single outline and labels for clipping or a jump. The page is 1280×800 and each 480×300 cell preserves that aspect ratio.
- **Unit proof.** Run `npx vitest run web/src/wall/transition.test.ts`. Ten tests cover duration, travel easing, the early responsive pop and monotonic weight cap, shortest-angle interpolation, non-zero handoff weights, independent arrival/return alignment, interruption continuity, pose curves and ring alignment.

## Gotchas

- `focusIndex`, title and artist update when the request is accepted, but the visual focus remains the highest-weight card. The incoming card reaches the focus position at nearly ordinary size and completes ring alignment at eased progress 0.3 before it carries the outline at 0.4, so an early mid-transition frame can look smaller than either endpoint without being a gap.
- `transitionProgress` is eased progress, not elapsed-time percentage. The early cubic segment changes slowly, so detect an interruption after enough motion has accumulated; the scenario waits 120 ms between calls.
- The 2000-card fixture intentionally contains a dead cover URL. Its `/api/cover` 400 responses are filtered as fixture noise; any other console error fails the scenario. Clicking a card has no vertex ripple; it only starts the single wall rotation.
- The contact sheet captures the WebGL canvas only, without DOM overlays. The normal focus-card scenario covers the DOM info strip; labels are kept on the same aligned poses.
