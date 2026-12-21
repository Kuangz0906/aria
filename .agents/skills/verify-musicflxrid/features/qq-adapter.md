# QQ adapter

The local service registers a `qq` provider adapter that implements the same provider contract as the fake adapter. The adapter never talks to QQ Music directly: it spawns an independent Python sidecar that binds only `127.0.0.1`, wraps `qqmusic-api-python` behind a token-checked JSON protocol, and is spawned lazily on the first QQ request. Recorded sidecar responses drive the contract tests offline, and an env-gated real run drives the same contract against the live platform after an operator scans a QR code.

## Sub-features

- `qq-providers-list` `GET /api/providers` returns `{"providers":["fake","qq"]}` and registering `qq` spawns no sidecar process.
- `qq-sidecar-loopback` the sidecar listens only on `127.0.0.1` on an ephemeral port, rejects requests without `X-MFR-Token` with 401, and answers `GET /health` with 200 `{"status":"ok"}` when the token matches.
- `qq-recorded-contract` `npm run test:unit` runs the shared provider contract suite against the `qq` adapter backed by `server/src/providers/qq/fixtures/recorded.json`, covering all seven methods and the four failure kinds.
- `qq-request-throttle` adapter requests are serialized and spaced by at least 250 ms by default (`minIntervalMs`), so the sidecar is not hit in bursts.
- `qq-error-mapping` sidecar 401/422/429/502 error bodies map to `ProviderError` kinds `notLoggedIn`, `unplayable` (with a `qq:` domain track id), `rateLimited` and `network`; malformed sidecar bodies also become `network`.
- `qq-real-contract` `npm run test:qq-real` spawns the real sidecar, shows the operator a QR code to scan, then runs the shared contract suite against the live platform with the confirmed credential.
- `qq-bench` `npm run bench:qq` measures p50/p95 per interface over the recorded transport and compares p95 against the S02 baselines (playlists 319 ms, tracks 900 ms, stream 243 ms, lyrics 401 ms; failure line is 2x baseline).

## How to get to it (user POV)

- Start the local service with `npm run dev` or `npm run dev:server` and open `http://127.0.0.1:8787/api/providers` (or through the Vite proxy at `http://127.0.0.1:5173/api/providers`) to see the registered provider ids.
- Run `npm run test:unit` for the recorded contract and adapter behavior.
- Run `npm run test:qq-real` when you are ready to scan the QQ Music QR code with the mobile app.
- Run `npm run bench:qq` for the adapter latency report.
- Run `node .agents/skills/verify-musicflxrid/scripts/qq-check.mjs` for the scripted sidecar token/loopback and provider-list proof.

## Driving it with verify-musicflxrid

Preconditions:

- Run every command from the repo root `D:\MusicFlxRid`; Node 22 or newer, `node_modules/` installed, and `uv` available for the Python sidecar.
- Port `127.0.0.1:8798` is free and no stale sidecar listener remains. The script uses a temp `MFR_DATA_DIR` and never touches repo `data/`.
- `qq-check.mjs` needs no login. `test:qq-real` needs the operator, the mobile QQ app, and network access to QQ Music.

- **Scripted sidecar and provider proof.** Run `node .agents/skills/verify-musicflxrid/scripts/qq-check.mjs`. Exit code `0`; one JSON line with `"ok": true`, `sidecar.unauthStatus: 401`, `sidecar.healthStatus: 200`, `sidecar.healthBody: {"status":"ok"}`, `sidecar.loopbackOnly: true`, `server.providersStatus: 200`, `server.providers` equal to `["fake","qq"]`, and `server.accountsStatus: 200`.
- **Provider list on the dev service.** Start `npm run dev:server` and run `curl -s http://127.0.0.1:8787/api/providers`. Expect 200 `{"providers":["fake","qq"]}`; `GET /api/accounts` still answers 200 and no Python sidecar process is started until a QQ method is called.
- **Recorded contract.** Run `npm run test:unit`. The `qq` contract tests pass offline against the recorded fixture; `npm run test:contract` still covers the fake adapter only.
- **Real-platform contract (operator scan).** Run `npm run test:qq-real`. A QR PNG is written to `data/qq-contract-qr.png` and opened with the default viewer; scan it in mobile QQ and confirm. The terminal prints status transitions (`waiting`, `scanned`, `confirmed`) and then the full contract suite runs against the live platform. Exit code `0` when every contract test passes. Credentials and QR contents are never printed.
- **Latency bench.** Run `npm run bench:qq`. Exit code `0`; JSON has `"ok": true`, `withinBaseline: true`, per-method `p50Ms`/`p95Ms`, and `baselinesMs`.
- **Proof and teardown.** Keep the JSON lines. After `qq-check.mjs`, `netstat -ano | grep ":8798 "` prints nothing; after `test:qq-real`, no Python sidecar process remains and `data/qq-contract-qr.png` may be deleted.

## Gotchas

- `qq-check.mjs` uses port 8798 and an ephemeral sidecar port; `doctor.mjs` only checks 5173/8787 and will not catch a stale listener on 8798. Check the port and kill only the pid you started.
- The sidecar is spawned lazily by the adapter, so `/api/providers` returning `qq` does not prove the sidecar can start. Use `qq-check.mjs` or a real QQ call for that.
- The first sidecar start pays `uv run` startup cost; allow up to 30 seconds. `uv` must be on `PATH` for the Node process.
- `test:qq-real` is skipped by default (`MFR_QQ_REAL=1` is set by `real-run.ts`). Do not run the real contract test through plain `npx vitest` expecting it to execute.
- The recorded fixture uses far-future `expiresAt` placeholders and scrubbed names/ids/URLs/lyrics; never record or commit real credentials, playlist/song names, lyrics or signed URLs.
- The real contract's explicit-quality test expects the first playable track to offer 320 kbps (`high`). A library whose first playable track is 128-only can fail that assertion; use a track/playlist that has high quality or note the limitation.
- `bench:qq` measures adapter and protocol overhead over the recorded transport, not live QQ Music network latency; S02's timings already include platform round trips.
- If a real sidecar process is left behind after an interrupted run, find it with `netstat -ano | grep LISTENING` on its ephemeral port and stop that pid only.
