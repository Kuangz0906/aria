# Look-around parallax

With `?fixture=2000`, moving the pointer across the wall shifts the camera yaw and pitch. The view turns right when the pointer moves right, and the wall appears to flow left. The motion is smoothed and settles when the pointer stops. The intensity is stored in settings; four levels exist, and the UI to change them lands in S62.

## Sub-features

- `parallax-math` `web/src/wall/camera.ts` is pure. `parallaxAngles` maps a normalised `(-1..1, -1..1)` offset to yaw `x × 12°` and pitch `y × 5°`, scaled by intensity. `exponentialSmooth` uses `alpha = 1 - exp(-dt/tau)` with a 120 ms time constant, so settling time does not depend on frame rate. `INTENSITY_LEVELS` is `[0, 0.5, 1, 1.6]`.
- `parallax-input` `web/src/wall/input.ts` normalises pointer coordinates into `(-1..1, -1..1)` with y positive upward, clamps out-of-bounds values and collapses negative zero. `attachPointerParallax` binds pointermove/pointerleave and returns a detach function; leaving the canvas eases the view back to centre.
- `parallax-settings` `web/src/state/settings.ts` is a zustand store holding the intensity level. `isParallaxIntensity` validates the four levels. The App reads the value, passes it to `mountWall` at mount and syncs later changes through `probe.setParallaxIntensity` without rebuilding the wall.
- `parallax-camera` `scene.ts` keeps a base quaternion captured after each wall rebuild and multiplies a smoothed parallax quaternion onto it every frame. The camera owns parallax; `cards.group.rotation.y` stays owned by the focus system. At intensity zero the angles are set to exactly zero, not eased toward it.

## How to get to it (user POV)

- Open `http://127.0.0.1:5173/?fixture=2000`. Move the pointer left and right: the view turns with it and the wall flows the other way. Stop moving and the view settles within about 500 ms.
- Set intensity to 0 through `window.__wallProbe.setParallaxIntensity(0)` until S62 ships the settings dialog: the camera stops moving entirely.

## Driving it with verify-aria

Preconditions:

- Run every command from the repo root `D:\MusicFlxRid`; Node 22 or newer, `node_modules/` installed, system Chrome or Edge available, and nothing listening on `127.0.0.1:5173` or `127.0.0.1:8787`.
- The script starts its own dev with a temp `MFR_DATA_DIR`, needs no login or vault data, and stops only the tree it started.
- The frame-rate window starts after `coverQueue` reaches zero and a 300 ms drain delay. Cover atlas uploads are excluded because the number measures steady-state pointer motion, not initial loading.

- **Sweep, off-level, settle and frame rate.** Run `node .agents/skills/verify-aria/scripts/parallax.mjs`. Exit code `0`; one JSON line with `ok: true` and fields for yaw at both pointer edges, pitch at the top edge, yaw and pitch at the off level, the largest single-frame yaw step, the residual motion after settling, the frame rate against 55, and `artifacts/parallax.png`. The script stabilises at the left edge, sweeps to the right over 1200 ms through `probe.setPointer`, reads the probe angles, forces the off level and checks both angles are exactly zero, then checks that motion after 500 ms is below 0.0005 rad.
- **Unit proof.** Run `npm run test:unit`. `camera.test.ts` proves the four intensity levels, the right-turn sign, and equal settling time at 30, 60 and 144 fps within 10%. `input.test.ts` proves normalisation and clamping. `settings.test.ts` proves level validation and store writes.

## Gotchas

- The 12° and 5° values are level-1 limits. Probe readings at the edges sit a little inside them because the 120 ms filter has not fully converged when sampled.
- `parallaxYaw` and `parallaxPitch` on the probe are the smoothed camera angles, in radians, not the wall rotation. The wall angle is `probe.angle`, owned by the focus system and unchanged by parallax.
- The 55 FPS line is a headless-Chrome reading on the 2000-card fixture during a sweep. The same wall at rest measures much higher, so compare against sweep runs only.
- The fixture covers are numbered SVG colour blocks; the large green card in the screenshot is fixture data, not a theme colour.
- The off level is a hard zero, so switching intensity to 0 snaps the camera to its base orientation. This is deliberate: the PRD requires zero displacement when parallax is off.
