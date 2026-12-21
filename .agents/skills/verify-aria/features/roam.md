# Wall roam

With `?fixture=2000`, the wall itself moves under the pointer. The ring has ten rows, fills the viewport, and scrolls vertically. Moving the pointer right shifts the wall right and moving it left shifts it left. The wheel scrolls vertically and horizontal wheel or drag turns the ring with inertia. A press that moves more than five pixels drags; a press that never crosses five pixels is a tap and picks a card.

## Sub-features

- `roam-math` `web/src/wall/roam.ts` is pure. `followOffset` maps a normalised pointer to wall translation with coefficients 1.2 and 0.7 times intensity. `stepInertia` integrates velocity in seconds and decays it by `exp(-dt/tau)` with a 600 ms time constant, so the one-second travel differs by less than 1% between 60 and 144 fps. `clampScroll` bounds the offset at plus or minus the limit. `scrollLimitFor` derives the limit from the visible world height `2 × distance × tan(fov/2)`.
- `roam-input` `web/src/wall/input.ts` adds `dragThresholdExceeded` with a five-pixel euclidean threshold and `attachRoamInput`, which binds pointerdown/move/up/cancel and a non-passive wheel, uses pointer capture, calls `onDrag` only after the threshold, calls `onTap` only when the threshold was never crossed, forwards wheel deltas, and returns a detach function. Normalisation and pointer parallax are unchanged.
- `roam-scene` `scene.ts` owns the wall transform. `focusRotation` comes from focus and `setAngle`, `roamRotation`, scroll and follow come from roam input. The group rotation is their sum; the group position is `(followX, followY + scrollOffset, 0)`. Pointer follow is smoothed at 120 ms and hard-zeroes at intensity zero. Drag and wheel velocities are clamped to plus or minus six. Rebuilds preserve the total rotation, clear roam state, recompute the scroll limit and clamp the current offset. Labels and cover pumping read the derived rotation and translation.
- `roam-pick` The pick raycast happens on pointerup through the tap handler, so a drag changes the ring without focusing or playing, and a tap still focuses and plays through the existing `onPick`.
- `roam-view` The injected stylesheet drops the fixed radial vignette and sets `touch-action: none` on the canvas. The probe exposes `rows`, `wallOffsetX`, `wallOffsetY`, `scrollOffset`, `scrollLimit`, `roamRotation` and `dragging`.

## How to get to it (user POV)

- Open `http://127.0.0.1:5173/?fixture=2000`. Move the pointer across the wall: the wall translates with it, not just the camera. Stop moving and the translation settles.
- Roll the wheel down or up: the wall slides vertically and stops at the top or bottom of the ten-row ring.
- Drag with the left button for more than five pixels: the ring turns and keeps gliding after release. A short drag does not select a card.
- Click without moving: the card under the pointer becomes the focus and plays through the existing click path.

## Driving it with verify-aria

Preconditions:

- Run every command from the repo root `D:\MusicFlxRid`; Node 22 or newer, `node_modules/` installed, system Chrome or Edge available, and nothing listening on `127.0.0.1:5173` or `127.0.0.1:8787`.
- The script starts its own dev with a temp `MFR_DATA_DIR`, needs no login or vault data, and stops only the tree it started.
- The frame-rate window starts after `coverQueue` reaches zero. Cover atlas uploads are excluded because the number measures steady-state dragging, not initial loading.

- **Roam proof.** Run `node .agents/skills/verify-aria/scripts/roam.mjs`. Exit code `0`; one JSON line with `ok: true` and measured fields for `rows`, `cardCount`, `offsetRight`, `offsetLeft`, `scrollBefore`, `scrollAfter`, `scrollLimit`, `rotationBefore`, `rotationAfter`, `focusBeforeDrag`, `focusAfterDrag`, `focusAfterTap`, `fps`, `fpsLimit`, `consoleErrors` and `artifacts/roam.png`. The script drives the real pointer: `probe.setPointer` proves the follow sign, a real wheel event proves bounded scroll, a 120 px real drag proves rotation without focus change, a real click proves tap focus, and an in-page rAF counter measures frame rate over two seconds of dragging.
- **Unit proof.** Run `npm run test:unit`. `roam.test.ts` proves signs, intensity scaling, frame-rate-independent inertia within 1%, clamping and the scroll limit. `input.test.ts` proves the five-pixel threshold on both axes and tap-versus-drag dispatch.

## Gotchas

- `wallOffsetX` and `wallOffsetY` are the wall group's translation in world units, not camera angles. `parallaxYaw` and `parallaxPitch` still report the S34 camera angles and are unaffected by roam.
- The ten rows are set by the scene, not by `computeWallLayout`, whose default stays five. A smaller live library still gets at least 24 columns, now with 240 cards instead of 120.
- `scrollLimit` is positive and offsets are bounded symmetrically at plus and minus that value. Wheel down yields a negative offset because the wall slides up as the view moves down.
- The 55 FPS line is a headless-Chrome reading on the 2000-card fixture while dragging. The same wall at rest measures higher; compare against drag runs only.
- A drag latches once the pointer crosses five pixels, so returning inside the threshold during the same gesture still counts as a drag and never fires a tap.
