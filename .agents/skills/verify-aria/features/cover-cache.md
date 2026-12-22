# Cover disk cache

The local service keeps successfully fetched cover images on disk under `MFR_DATA_DIR/cache/covers` and serves later requests from that cache without contacting the origin. The default cap is 500 MiB and the least recently used entries are evicted to stay within it. Responses to `GET /api/cover` still carry `Cache-Control: no-store` and now also report `X-Aria-Cover-Cache: hit|miss|bypass`. The wall does not change: browser covers still load through the same `/api/cover?url=&size=s|l` endpoint.

## Sub-features

- `cover-cache-address` `server/src/cache/cover-cache.ts` keys each entry by the SHA-256 of the normalized URL and the effective size (`s` when omitted), so query spelling and size variants do not collide. Each entry stores the image bytes in `<hash>.bin` and `version`, `contentType`, `bytes` in `<hash>.json`.
- `cover-cache-store` `openCoverCache` creates the cache directory, scans it on startup and removes truncated pairs, corrupt metadata, orphan files and leftover `.tmp-*` files. Reads, mtime refreshes and writes run through one queue; writes go through temporary files and atomic renames.
- `cover-cache-lru` `stats()` counts every stored `.bin` and `.json` byte against `maxBytes`. `put` evicts the least recently used entries before writing, returns `false` when a single cover cannot fit, and a hit refreshes the entry's recency and file mtime. After a restart the order is rebuilt from file mtime.
- `cover-cache-route` `GET /api/cover` checks the URL, size and SSRF guard first, then serves a disk hit with `hit`; on a miss it fetches the origin once, stores the response and returns `miss`, or returns `bypass` when the cache is off, the entry is too large or the write failed. Failed upstream responses and 400/502 error bodies are never cached and keep their original shape.
- `cover-cache-config` `server/src/index.ts` resolves `MFR_COVER_CACHE_MAX_BYTES` (default `524288000`; `0` disables caching without creating or deleting files) and logs `[cover-cache] loaded in <N> ms (<entries> entries, <bytes>/<limit> MiB)` at startup. A cache failure falls back to the online route. `MFR_DEV_COVER_ALLOW_LOOPBACK=1` permits loopback origins only outside production.
- `cover-cache-offline` Cached library and cached covers survive a service restart after the cover origin is closed; `/api/library` and a cached cover still return 200, while an uncached cover returns 502.

## How to get to it (user POV)

- Open the wall (live library or `?fixture=2000` with remote cover URLs). Each first-time remote cover loads through `/api/cover`, is written to `data/cache/covers`, and later rotations or reloads read it from disk without a request to the origin.
- Keep loading more than the configured cap worth of covers (500 MiB by default). The oldest shown covers are dropped; opening one of them again fetches and caches it as a fresh miss.
- Restart the service with the same `MFR_DATA_DIR`, even with the origin unreachable. Library data and recently cached covers still open, and `X-Aria-Cover-Cache` reads `hit`.

## Driving it with verify-aria

Preconditions:

- Run every command from the repo root; Node 22 or newer and `node_modules/` installed. No internet access, browser, login or seed data is needed.
- Ports `127.0.0.1:8801` (cache service) and `127.0.0.1:8803` (baseline service) must be free. The script does not touch the fixed dev ports 5173/8787.
- The script starts its own loopback cover origin on an ephemeral port, two temporary `MFR_DATA_DIR` directories (each seeded with a valid `library/library.json`) and two real service processes, then stops and removes everything it started.

- **End-to-end cache, eviction, timing and restart proof.** Run `node .agents/skills/verify-aria/scripts/cover-cache.mjs`. It prints one JSON line starting with `"ok": true` and exits `0`, and writes the same result to `artifacts/cover-cache.json` with `artifactExists: true`. The run warms 56 distinct 1 MiB covers through `/api/cover?size=l` and expects 56 `miss` responses, 56 upstream requests and no errors. Under the 50 MiB cap the cache directory keeps 49 paired entries (`49` `.bin` + `49` `.json`) totaling 51,382,968 bytes with no temporary files; the oldest cover's file is gone, all 8 recent covers are retained, and requesting the oldest again returns `miss` with exactly one upstream request. It then alternates 24 samples per side between the `MFR_COVER_CACHE_MAX_BYTES=0` baseline and the warmed disk cache: latest run measured baseline median `17.071 ms` (range `13.53–47.215`) vs cache-hit median `11.409 ms` (range `9.503–36.202`), speedup `1.496x`, `24` vs `0` upstream requests and `0` vs `0` errors. Finally it closes the origin, restarts the service on the same data directory and proves the startup log reports `49` entries, `GET /api/library` returns 200 with one playlist and one track, the newest cached cover returns 200 with `hit`, `image/jpeg`, `no-store` and matching bytes, and an uncached URL returns 502.
- **Unit proof.** Run `npm run test:unit`. `server/src/cache/cover-cache.test.ts` covers disk read/write, URL and size separation, restart recovery, LRU eviction and mtime order, replacement, oversized entries, corrupt/orphan/temp cleanup and concurrent writes; `server/src/http/cover.test.ts` covers first miss, second hit without another upstream request, upstream failure not cached, cache read/write failure fallback, oversize bypass, size isolation, URL/default-size normalization, error shapes and the loopback guard.
- **Teardown.** The script kills only the two service trees it spawned, closes its own cover origin and removes its temporary data directories. Ports 8801 and 8803 are free again and no `mfr-cover-cache-*` temp directory remains.

## Gotchas

- The loopback origin is allowed only when `MFR_DEV_COVER_ALLOW_LOOPBACK=1` and `NODE_ENV` is not `production`; the script sets `NODE_ENV=test`. Without that flag the route still returns 400 for loopback and private hosts.
- The baseline service is the same `server/src/index.ts` started with `MFR_COVER_CACHE_MAX_BYTES=0` and its own data directory. Its responses are `bypass`; disk-hit samples must be `hit`, and any origin request during a cache-hit sample fails the run.
- Timings cover the full HTTP response including reading the body. The first request to each server is an unrecorded warm-up so connection setup does not skew sample one; samples alternate baseline-first and cache-first order.
- The cap counts both image bytes and metadata bytes, so 56 one-megabyte covers settle at 49 entries under the 50 MiB limit rather than 50.
- The restart proof closes the cover origin before restarting the service. The uncached-cover check expects 502, which proves the 200 `hit` came from disk rather than a still-running origin.
- The script sets `MFR_DEV_FAKE_LOGIN=1` to skip the QQ sidecar warm-up. That only affects providers and login, not cover handling.
- Covers generated by the `?fixture=2000` wall are `data:` URLs and bypass `/api/cover`; see [Cover loading](./cover-loading.md). The disk cache is exercised with the real route and loopback HTTP origin in this recipe.
