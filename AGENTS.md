# D:\MusicFlxRid 工作区说明

## 项目目标

工作目标和规范以 `PRD.md` 为准。它是 v0.2，文档内标注"范围已确认"。一句话定位是自带 3D 沉浸式界面、不自带任何音源的个人音乐播放器。任务拆分在 `PLAN.md`，共 48 个切片，每片一个 git 隔离分支。首版只接 QQ 音乐（2026-12-20 操作者决定，网易云暂缓）。

阶段门。PRD 和计划都是规划文档。做规划时不写业务代码，不安装依赖，不初始化 git，不对平台接口发请求。进入实现需要用户明确说"开始"或"开始 Sxx"。用户回答了规划文档里的待确认问题，不等于同意开工。

## pstack

本工作区使用 pstack。它是 60 个 skill 的原样拷贝，安装在 `.agents/skills/`，来源是 `D:\pstack`（v0.15.51）。

- 不要就地修改这些 skill。需要更新时从 `D:\pstack\skills` 重新拷贝。
- `.agents/README.md` 和 `.agents/docs/` 是 pstack 自己的文档，不是本项目的。
- 非简单任务默认走 `poteto-mode`，先读 `.agents/skills/poteto-mode/SKILL.md`。
- 绝大多数 skill 带 `disable-model-invocation: true`。只在用户点名或 `poteto-mode` 路由到它时才运行。
- 模型配置在 `~/.agents/pstack-models.md`。当前所有角色都是 `inherit-parent`，因为 ZCode 的 Agent 工具不能为单个子代理指定模型。这种配置下 `arena` 的跨厂商评审不会运行，在结果里照实说明。
- pstack 的 Autonomy 一节说外部操作不必询问。在本工作区它不改变默认规则，对外发布或难以撤销的操作先向用户确认。

## 构建与测试

- `npm run check`：全部检查，依次是 typecheck、lint、vitest、Python 单测、Node 单测。
  - `npm run typecheck`：`tsc -p tsconfig.json --noEmit`。TypeScript 用 6.0.3，因为 typescript-eslint 8 不支持 TS 7。
  - `npm run lint`：`eslint .`
  - `npm run test:unit`：`vitest run`
  - `npm run test:contract`：`vitest run server/tests/contract`，适配器契约套件（失败线 5 秒）
  - `npm run test:py`：`uv run --project qq-bridge python -m unittest discover -s qq-bridge/tests`
  - `npm run test:node`：`node --test tools/validate/netease-chain.test.ts`
- 开发与实机验证：
  - `npm run dev`：同时起前端（Vite，`127.0.0.1:5173`）和本地服务（Hono，`127.0.0.1:8787`）。`/api` 由 Vite 代理到本地服务。
  - `node tools/validate/app-shell/verify.mjs`：起 dev、用真实浏览器读顶栏状态、查回环监听与遥测依赖。
  - `.agents/skills/verify-musicflxrid/`：项目验证 skill。`node .agents/skills/verify-musicflxrid/scripts/verify.mjs boot` 跑 boot 场景并写截图证据；`scripts/doctor.mjs` 查端口与 health；`scripts/vault-check.mjs` 在临时数据目录和 8797 端口上验证假登录、密文、重启与日志无明文；`scripts/qq-check.mjs` 在 8798 端口起服务并拉起真实 QQ 侧车，验证 token 401、仅回环、`/api/providers` 含 `qq`、`/api/accounts` 200；`scripts/verify.mjs app --scenario qr-show` 测选平台到出码耗时（失败线 2 秒）并核对关闭后临时数据目录无新增；`scripts/qr-states.mjs` 用路由桩驱动六态、过期刷新、断网重试、Escape 与焦点；`scripts/qr-real.mjs` 需要操作者手机 QQ 扫码，跑真实登录并写证据图。
  - 扫码登录：`POST /api/login/qr` 与 `GET /api/login/qr/:key` 在 `server/src/http/login.ts`；`fake` 适配器仅在 `MFR_DEV_FAKE_LOGIN=1` 时允许走登录路由；确认后先存新账号再删同平台旧账号；本地服务启动时先预热 QQ 侧车再监听（8 秒封顶）。
  - 曲库与导入：`server/src/library/store.ts`（`data/library/library.json` 版本 1，原子写，损坏不覆盖）、`importer.ts`（单任务导入、进度、部分失败、计时日志）、`server/src/http/library.ts`（`GET /api/library`、`POST /api/library/import`、`GET /api/library/import/:jobId`、`DELETE /api/library/playlists/:playlistId`、`GET /api/playlists`）。`MFR_DEV_FAKE_LOGIN=1` 时一个假适配器同时注册为 `fake` 与 `qq`，跳过侧车预热，供离线验证；验证脚本 `library-check.mjs`（8799）与 `library-real.mts`（8796，需 `data/m0/qq-credential.json`）。
  - `?probe=1` 输出帧时间 JSON；`node tests/e2e/boot.mjs`、`node tests/e2e/probe-overhead.mjs`、`node tests/e2e/build-time.mjs`。
  - QQ 适配器：`server/src/providers/qq/**` 通过回环 HTTP 调 `qq-bridge/src/mfr_qq_sidecar.py`（FastAPI，`X-MFR-Token` 鉴权，懒启动，默认 250ms 节流）。`npm run bench:qq` 对录制应答跑 p95；`npm run test:qq-real` 需要操作者手机 QQ 扫码，跑真实平台契约（凭证只在内存）。录制夹具在 `server/src/providers/qq/fixtures/recorded.json`，由 `uv run --project qq-bridge python qq-bridge/src/record_qq_fixtures.py` 重新生成。
  - 数据目录默认 `data/`，可用 `MFR_DATA_DIR` 覆盖；凭证保险箱在 `data/vault/`（`vault.key` + `vault.bin`），已被 `.gitignore` 忽略。`MFR_DEV_FAKE_LOGIN=1` 才注册 `POST /api/dev/fake-login`。
  - `npm run data:pull -- --from <另一份检出的路径>`：把那边 `data/` 经 staging 整目录替换到当前工作树。
- M0 验证脚本：
  - `npm run m0:qq`：QQ 音乐五步链路（`--render-only` 可离线重出文档）。
  - `npm run m0:netease`：网易云五步链路（`--render-only --decision "<文字>"` 可离线把操作者决定写回文档）。
  - `npm run m0:play`：浏览器可播性探针服务。
