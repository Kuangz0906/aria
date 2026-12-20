# Health endpoint

The local service answers `GET /api/health` with a JSON body stating that it is ok, the web page reaches the same route through the Vite `/api` proxy, and a browser user observes the result as the connected status in the app shell.

## Sub-features

- `health-direct` `GET http://127.0.0.1:8787/api/health` returns HTTP 200 with body `{"status":"ok","service":"musicflxrid"}`.
- `health-proxy` `GET http://127.0.0.1:5173/api/health` returns the same body through the Vite proxy.
- `health-loopback` the service listens on `127.0.0.1:8787` only, and Vite listens on `127.0.0.1:5173` only.
- `health-driven-ui` the app shell polls `/api/health` on load and shows `本地服务已连接` when it succeeds.

## How to get to it (user POV)

- Request `http://127.0.0.1:8787/api/health` from any HTTP client, such as a browser tab or `curl`.
- Request `http://127.0.0.1:5173/api/health` through the dev server proxy.
- Use the app shell at `http://127.0.0.1:5173/`, which calls `/api/health` itself and shows the result in `#server-status`.

## Driving it with verify-musicflxrid

Preconditions:

- Run every command from the repo root `D:\MusicFlxRid`.
- Either no instance is running (for the launch command below) or one you started is already running (for the doctor and curl commands).

- **Doctor check on a running instance.** Run `node .agents/skills/verify-musicflxrid/scripts/doctor.mjs`. Exit code `0`; stdout JSON has `"ok": true`, `listeners.web` equals `["127.0.0.1:5173"]`, `listeners.server` equals `["127.0.0.1:8787"]`, and `health.statusCode` is `200` with `health.body` equal to `{"status":"ok","service":"musicflxrid"}`. With nothing running the same command exits `1`, `"ok": false`, `health.body` is `null`, and `reasons` names the missing listeners.
- **Direct request.** With dev running, run `curl -s -i http://127.0.0.1:8787/api/health`. The status line is `HTTP/1.1 200 OK`, the `Content-Type` header is `application/json`, and the body is `{"status":"ok","service":"musicflxrid"}`.
- **Proxy request.** Run `curl -s http://127.0.0.1:5173/api/health`. The body is the same `{"status":"ok","service":"musicflxrid"}`.
- **App-observed.** Run `node .agents/skills/verify-musicflxrid/scripts/verify.mjs boot`. It launches dev, reads `GET /api/health` through the page, and prints `"health": {"statusCode": 200, "body": {"status": "ok", "service": "musicflxrid"}}` with `"status": "本地服务已连接"`. Exit code `0`.
- **Proof.** Keep the doctor JSON line or the `verify.mjs boot` JSON line, and confirm the same run left no listener behind by rerunning `doctor.mjs` after it exits.

## Gotchas

- `doctor.mjs` is read-only and never starts the service. Exit `1` before launch is expected, not a failure of the app.
- The doctor accepts only listeners bound to `127.0.0.1`. A listener on `0.0.0.0:8787` fails the check even though `curl http://127.0.0.1:8787/api/health` would succeed.
- The direct response sends `Content-Type: application/json` without a charset, and the proxy sends lowercase `content-type: application/json`. Compare case-insensitively.
- The Vite proxy forwards only `/api`. `http://127.0.0.1:5173/health` returns the page shell, not the health body.
- A stale service from an earlier run keeps answering curl. Run the doctor before trusting any response, and stop only pids you started.
