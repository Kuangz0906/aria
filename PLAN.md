# Aria 切片计划

| 项目 | 内容 |
| --- | --- |
| 依据 | `PRD.md` v0.2，状态"范围已确认" |
| 写于 | 2026-12-20 |
| 状态 | 待操作者确认。执行任何一个切片都需要操作者明确说"开始" |

## 0. 这份计划改变什么

目标。把 PRD 的 16 个功能和工程底座拆成 48 个可验证切片。每个切片只做一个改动，带单元、实机、性能三个验证框，各自在一个 git 隔离分支上完成，三框打勾后按顺序并入 `main`。

- 标 ★ 的 14 个切片是最薄纵切。做完它们就能用自己的账号听歌：打开，扫码绑定 QQ 音乐，勾选歌单，墙面铺满封面，点选出声。
- M0 技术验证排在所有界面代码之前，对应 PRD §9.5。QQ 音乐链路必须通过，网易云限时一次。
- M2、M3 的切片写在最后，会随 M0 和 M1 的实测结果修订。

这份计划曾是纯计划。2026-12-20 起操作者逐片说"开始"，M0 的 S01 至 S04 与 M1 的 S10 至 S13、S20 至 S23、S30 已按三框执行并并入 `main`；S05 进行中。其余切片仍未动工。

怎么用。

1. 操作者说"开始 Sxx"。互不依赖的切片可以同时开，各占一个工作树。
2. 执行者加载 `poteto-mode`，按切片末行标注的 playbook 开工，把切片的框抄进待办列表。
3. 每个框打勾时贴上证据，内容是命令和输出、截图或数字。三框全勾才算完成。
4. 标"评审门"的切片，合并前等操作者看过。标"扫码"的切片，实机框需要操作者用手机扫码。
5. 每个切片把自己的实机场景加进 S11 生成的项目验证 skill。

## 1. 落地顺序

1. M0：S01，然后 S02，然后 S03 与 S05。S04 与 S02、S03 并行。
2. 底座：S10，然后 S11 与 S12 并行，然后 S13。
3. 最薄纵切：S20 与 S30 并行，S31，S32。另一条线 S21，S22，S23。两线在 S33 汇合，然后 S40，S41。
4. M1 余下：S42、S34、S43、S45、S46、S51 并行。然后 S35、S24、S47、S50 并行。然后 S36、S44、S25 并行。最后 S52，S26，S27。
5. M2：S62，S60，S61，S63，S64，S65，S66。
6. M3：S70，S72，S71，S73，S74，S75。

## 2. 切片总表、依赖图与 git 隔离分支

### 2.1 切片总表

"级别"一栏里，MVP 是该功能最薄的可用切片，完整是补齐 PRD 要求的切片，增强对应 P2。"门"一栏里，评审表示合并前要操作者过目，扫码表示实机框要操作者扫码。

| 切片 | 名称 | 功能 | 级别 | 依赖 | 门 | 分支 |
| --- | --- | --- | --- | --- | --- | --- |
| S01 | 仓库与 M0 脚手架 | 工程 | 基础 | 无 | 评审 | `s01/repo` |
| S02 | QQ 音乐全链路脚本 | M0 | 基础 | S01 | 扫码 | `s02/qq-chain` |
| S03 | 浏览器可播性探针 | M0 | 基础 | S02 | 无 | `s03/playability` |
| S04 | 网易云全链路脚本，限时一次 | M0 | 基础 | S01 | 扫码 | `s04/netease-chain` |
| S05 | 渲染基线探针 | M0 | 基础 | S02 | 无 | `s05/render-baseline` |
| S10 | 应用骨架 ★ | 工程 | 基础 | S01、S02、S03 | 无 | `s10/app-shell` |
| S11 | 验证杠杆 ★ | 工程 | 基础 | S10 | 无 | `s11/verify-lever` |
| S12 | 适配器契约与假适配器 ★ | 工程 | 基础 | S10 | 无 | `s12/provider-contract` |
| S13 | 凭证保险箱 ★ | F3 | MVP | S12 | 评审 | `s13/vault` |
| S20 | QQ 音乐适配器 ★ | 工程 | 基础 | S12、S02 | 扫码 | `s20/qq-adapter` |
| S21 | 扫码登录界面 ★ | F3 | MVP | S20、S13、S11 | 评审、扫码 | `s21/qr-login` |
| S22 | 导入管线与曲库存储 ★ | F4 | MVP | S20、S13 | 无 | `s22/library-import` |
| S23 | 歌单勾选面板 ★ | F4 | MVP | S22、S21 | 评审 | `s23/playlist-panel` |
| S24 | 筛选、排序与动画重排 | F4 | 完整 | S23、S41、S43 | 评审 | `s24/filter-relayout` |
| S25 | 歌单增删与同步刷新 | F4 | 完整 | S24、S22 | 无 | `s25/playlist-sync` |
| S26 | 网易云适配器 | 工程 | 条件 | S12、S04 | 扫码 | `s26/netease-adapter` |
| S27 | 双账号同墙与跨平台连续播放 | F4、F5 | 完整 | S26、S21、S23、S33、S41 | 评审、扫码 | `s27/multi-provider` |
| S30 | 环形布局与占位卡 ★ | F1 | MVP | S05、S10、S11 | 评审 | `s30/wall-layout` |
| S31 | 封面贴图与加载队列 ★ | F1 | MVP | S30 | 无 | `s31/wall-covers` |
| S32 | 焦点卡与明暗衰减 ★ | F1 | MVP | S30 | 评审 | `s32/focus-card` |
| S33 | 真实曲库上墙、补位与空状态 ★ | F1 | MVP | S31、S32、S22、S21 | 评审 | `s33/wall-live-data` |
| S34 | 环顾视差 | F2 | MVP | S33 | 评审 | `s34/parallax` |
| S35 | 漫游 | F2 | 完整 | S34、S40 | 评审 | `s35/roam` |
| S36 | 多层纵深、悬停与自动漫游 | F2 | 完整 | S35、S42、S41 | 评审 | `s36/depth-hover` |
| S40 | 取流与点播 ★ | F5 | MVP | S33、S20、S13 | 无 | `s40/stream-play` |
| S41 | 播放条与队列 ★ | F6 | MVP | S40、S32 | 评审 | `s41/playbar-queue` |
| S42 | 队列面板与下一首播放 | F6 | 完整 | S41 | 评审 | `s42/queue-panel` |
| S43 | 切歌动画 | F1 | 完整 | S41、S32 | 评审 | `s43/focus-animation` |
| S44 | 随机选一首 | F7 | MVP | S43、S24 | 评审 | `s44/random-pick` |
| S45 | 播放失败处理 | F5 | 完整 | S41 | 无 | `s45/play-failure` |
| S46 | 播放模式、音质、预取与过期重取 | F5 | 完整 | S41、S40 | 无 | `s46/modes-quality` |
| S47 | 凭证失效、续期与解绑 | F3 | 完整 | S21、S45、S22 | 评审、扫码 | `s47/relogin` |
| S50 | 持久化与启动恢复 | F8 | MVP | S41、S23、S34 | 无 | `s50/persistence` |
| S51 | 封面磁盘缓存 | F8 | 完整 | S33、S31 | 无 | `s51/cover-cache` |
| S52 | 画质档位 | F12 | MVP | S36、S50 | 无 | `s52/quality-tiers` |
| S60 | 歌词 | F9 | MVP | S41、S20 | 评审 | `s60/lyrics` |
| S61 | 歌词完整版 | F9 | 完整 | S60 | 评审 | `s61/lyrics-full` |
| S62 | 设置弹窗 | F10 | MVP | S50、S52、S47、S51、S34 | 评审 | `s62/settings` |
| S63 | 快捷键 | F11 | MVP | S41、S44、S60、S62 | 无 | `s63/hotkeys` |
| S64 | 自动降级 | F12 | 完整 | S52、S11 | 无 | `s64/auto-degrade` |
| S65 | 2D 回退 | F12 | 完整 | S52、S64 | 评审 | `s65/fallback-2d` |
| S66 | 曲库内搜索 | F13 | MVP | S24 | 评审 | `s66/search` |
| S70 | 封面主色环境光 | F14 | 增强 | S36、S51 | 评审 | `s70/ambient-color` |
| S71 | 频谱律动 | F14 | 增强 | S70、S03 | 评审 | `s71/spectrum` |
| S72 | 景深、泛光与倒影 | F14 | 增强 | S52 | 评审 | `s72/postfx` |
| S73 | 喜欢写回 | F15 | 增强 | S62、S20 | 评审 | `s73/like-sync` |
| S74 | 桌面打包 | F16 | 增强 | M1 出口门、S50 | 评审 | `s74/desktop` |
| S75 | 迷你模式与系统媒体控制 | F16、F11 | 增强 | S74、S63 | 评审 | `s75/mini-media` |

### 2.2 依赖图

下图只画 M0 和 M1 的主干。完整的依赖见 2.1 的"依赖"一栏。

```
main
|-- S01 --+-- S02 -- S03
|         |      +-- S05
|         +-- S04
|
+-- S10 --+-- S11
          +-- S12 --+-- S13 --+
          |         +-- S20 --+-- S21 -- S22 -- S23 -- S25
          |                   +-- S26 -- S27
          +-- S30 -- S31 -- S32 -- S33 -- S40 -- S41 --+-- S42 -- S36
                    +-- S51       +-- S34 -- S35       +-- S43 -- S24 -- S44
                                                       +-- S45 -- S47
                                                       +-- S46
                                                       +-- S50 -- S52
```

可以并行的几组。

- M0：S02 与 S04 用的是不同平台的账号，可以并行。S03 与 S05 都接在 S02 后，可以并行。
- 底座：S11 与 S12 并行。
- 最薄纵切：S20 与 S30 并行，一条是服务端轨道，一条是墙体轨道，改的文件不相交。S31、S32 依次跟进，S21、S22、S23 依次跟进，两轨在 S33 汇合。
- M1 余下：S42、S34、S43、S45、S46、S51 互不依赖，可以六个并行。之后 S35、S24、S47、S50 可以并行。之后 S36、S44、S25 可以并行。
- M2 的 S60 只依赖 S41 和 S20，可以提前到 M1 余下阶段并行。

### 2.3 git 隔离分支

**仓库**。S01 已完成：`git init -b main`，首个提交 3f133a6 收录 PRD、PLAN、AGENTS、docs、`.agents/` 与遗留配置（遗留文件按保留处理）。

**分支约定**。每个切片一个分支，名字见 2.1。独立切片从 `main` 切出。依赖的切片还没合并时，叠在它的分支上，下层合并后再 `git rebase main`。

**工作树隔离**。每条分支一个工作树，每个执行者在自己的目录里干活。

```bash
git worktree add ../MusicFlxRid-wt/s30 -b s30/wall-layout main
cd ../MusicFlxRid-wt/s30
npm ci
```

**三条隔离规则**。

1. 数据目录随工作树。每个工作树有自己的 `data/`，登录态互不干扰。需要已有绑定时重新扫码，或用 S13 提供的 `npm run data:pull -- --from ../../MusicFlxRid` 从主检出复制。
2. 端口不冲突。主检出的本地服务用 8787。工作树在根目录的 `.env.local` 里写 `MFR_SERVER_PORT`，取 8800 加切片编号。这个文件不入库。
3. "只改"清单就是边界。切片只改清单里的文件。并行的小组里，任何两个切片的清单不相交。

**三条轨道的文件归属**。

| 轨道 | 切片 | 只改 |
| --- | --- | --- |
| 服务端 | S13、S20 至 S27 | `server/**`、`qq-bridge/**`、`web/src/ui/account/**`、`web/src/ui/playlist/**`、`web/src/state/accounts.ts`、`web/src/state/library.ts` |
| 墙体 | S30 至 S36 | `web/src/wall/**`、`web/src/ui/focusbar/**` |
| 播放 | S40 至 S47 | `web/src/playback/**`、`web/src/ui/playbar/**`、`web/src/ui/queue/**`、`web/src/api/**` |

三轨共用的文件只有四个：`shared/src/**`、`server/src/http/index.ts`、`package.json`、`web/src/state/settings.ts`。切片要改它们时，在提交说明里写明理由。两个并行切片都要改同一个共用文件，说明其中一个该等另一个先合并。

**合并**。三框打勾，评审门已过，然后 `git rebase main`，重跑单元框，`git merge --no-ff`，最后删除工作树和分支。删除时走 pstack 的 Worktree cleanup playbook，它带有安全门。合并提交的标题用 conventional commits 格式，正文列出三框的证据。

**没有远程**。工作区没有配置远程仓库。这份计划里的"PR"就是分支，"落地"就是本地合并。以后加了远程，一个切片对应一个 PR。

## 3. 模块与小任务

每个模块先拆成小任务，再由切片交付。括号里是交付它的切片。

| 模块 | 小任务 |
| --- | --- |
| 工程底座 | E-1 仓库与检查命令（S01）。E-2 前端与服务端骨架、回环监听（S10）。E-3 探针与项目验证 skill（S11）。E-4 数据模型与适配器契约（S12）。E-5 QQ 侧车与适配器（S20）。E-6 网易云适配器（S26） |
| F1 3D 专辑墙 | F1-1 环形布局数学（S30）。F1-2 实例化卡片（S30）。F1-3 占位、封面加载、300 毫秒淡入、视野优先（S31）。F1-4 焦点卡放大 1.8 倍、前移、描边、信息条（S32）。F1-5 明暗衰减 100% 到 40%（S32）。F1-6 歌名、歌手、真实曲库驱动（S33）。F1-7 装饰补位与空状态（S33）。F1-8 切歌动画不超过 600 毫秒（S43） |
| F2 鼠标视差与漫游 | F2-1 鼠标归一化到偏航 12° 与俯仰 5°（S34）。F2-2 指数平滑，时间常数 120 毫秒（S34）。F2-3 强度四档 0、0.5、1、1.6（S34 存值，S62 出界面）。F2-4 滚轮、触控板、拖拽与惯性（S35）。F2-5 点击与拖拽的 5 像素阈值（S35）。F2-6 三层纵深系数 1.3、1.0、0.4（S36）。F2-7 悬停倾斜 8° 与两个操作按钮（S36）。F2-8 8 秒自动漫游与打断（S36）。F2-9 减少动态效果与跟随式（S36） |
| F3 账号扫码绑定 | F3-1 凭证加密落盘（S13）。F3-2 二维码与六态轮询（S21）。F3-3 昵称、头像、会员状态、本机保存说明（S21）。F3-4 失效标记、置灰与恢复（S47）。F3-5 后台续期（S47）。F3-6 解绑与二次确认（S47） |
| F4 歌单导入与曲库 | F4-1 歌单列表与默认勾选"我喜欢"（S23）。F4-2 分页导入与进度（S22、S23）。F4-3 按平台加歌曲 ID 去重（S22）。F4-4 不可播放标记与隐藏（S22、S24）。F4-5 聚合排布与双平台区分（S27）。F4-6 两种排序（S24）。F4-7 筛选与动画重排（S24）。F4-8 歌单增删与独占移除（S25）。F4-9 手动刷新与启动增量刷新（S25） |
| F5 播放引擎 | F5-1 取流与地址短期缓存（S40）。F5-2 队列（S41）。F5-3 三种播放模式（S46）。F5-4 音质自动与降级提示（S46）。F5-5 失败跳过与连续 5 首暂停（S45）。F5-6 音频不落盘（S46）。F5-7 跨平台衔接（S27）。F5-8 结束前 5 秒预取与过期重取（S46） |
| F6 播放控制与队列 | F6-1 播放条（S41）。F6-2 进度拖动与悬停时间（S41）。F6-3 队列面板（S42）。F6-4 下一首播放（S42）。F6-5 三处状态同步（S42） |
| F7 随机选一首 | F7-1 随机规则（S44）。F7-2 流转入焦点并播放（S44） |
| F8 持久化与缓存 | F8-1 状态持久化（S50）。F8-2 1.5 秒启动恢复（S50）。F8-3 封面磁盘缓存与最近最少使用淘汰（S51） |
| F9 歌词 | F9-1 逐行滚动高亮与开关（S60）。F9-2 点击跳转、双语、字号（S61） |
| F10 设置 | F10-1 五组设置弹窗（S62） |
| F11 快捷键与媒体控制 | F11-1 八个快捷键（S63）。F11-2 系统媒体控制（S75） |
| F12 性能与降级 | F12-1 三档画质（S52）。F12-2 自动降级（S64）。F12-3 2D 回退（S65） |
| F13 曲库内搜索 | F13-1 按歌名、歌手即时过滤（S66） |
| F14 视觉增强 | F14-1 封面主色环境光（S70）。F14-2 频谱律动（S71）。F14-3 景深、泛光、倒影（S72） |
| F15 喜欢写回 | F15-1 红心同步到平台歌单（S73） |
| F16 桌面化 | F16-1 桌面打包、自启、托盘（S74）。F16-2 迷你模式（S75） |

## 4. 功能到切片，按 MVP 顺序

| 功能 | 优先级 | MVP，然后完整，然后增强 |
| --- | --- | --- |
| F1 3D 专辑墙 | P0 | S30，S31，S32，S33。然后 S43 |
| F2 鼠标视差与漫游 | P0 | S34。然后 S35，S36 |
| F3 账号扫码绑定 | P0 | S13，S21。然后 S47 |
| F4 歌单导入与曲库 | P0 | S22，S23。然后 S24，S25，S26，S27 |
| F5 播放引擎 | P0 | S40。然后 S46，S45，S27 |
| F6 播放控制与队列 | P0 | S41。然后 S42 |
| F7 随机选一首 | P0 | S44 |
| F8 持久化与缓存 | P0 | S50。然后 S51 |
| F9 歌词 | P1 | S60。然后 S61 |
| F10 设置 | P1 | S62 |
| F11 快捷键与媒体控制 | P1 | S63。然后 S75 |
| F12 性能与降级 | P1，画质档位为 P0 | S52。然后 S64，S65 |
| F13 曲库内搜索 | P1 | S66 |
| F14 视觉增强 | P2 | S70，S71，S72 |
| F15 喜欢写回 | P2 | S73 |
| F16 桌面化 | P2 | S74，S75 |

## 5. 切片详单

每片的格式相同。依赖一行给出前置切片、分支名和切出点。只改一行是隔离边界。唯一改动是这一片交付的那一个变化。三个验证框里，实机框写场景和通过条件，性能框写指标、探针、基线和失败线。失败线的数字出自 PRD，基线要在合并前先在 `main` 上量一次。

### M0 技术验证

PRD §9.5 要求在写任何界面代码之前，先用命令行脚本把两个平台各自跑通一条完整链路。这一组五个切片里，S03 和 S05 是在 PRD 清单之外加的两个探针。S03 回答"拿到的地址在浏览器里能不能播"，因为 M0 的完成标志写的是"可播放的音频地址"。S05 量出渲染基线，因为之后每个墙切片的性能框都要拿它作对照。

#### S01 仓库与 M0 脚手架

- [x] 依赖：无。分支 `s01/repo`。本切片创建 `main`。（实际执行：首个提交直接落在 `main`，未另开分支。）
- [x] 前置：操作者对 §9 的遗留文件逐项拍板。（按保留处理，未删任何遗留文件。）
- [x] 只改：`.gitignore`、`package.json`、`tsconfig*.json`、`eslint.config.*`、`vitest.config.*`、`tools/validate/`
- [x] 唯一改动：`git init -b main`，首个提交收录文档、pstack 与 M0 脚手架，`npm run check` 能跑通。
- [x] 可见结果：`git log` 有首个提交，`git status` 干净，`npm run check` 全绿。
- [x] 单元：`npm run check` 等于类型检查、lint、vitest 三步，含一个占位测试。（实际执行：check 是 Python 单测加仓库卫生测试，后扩为 Python+Node；类型检查与 lint 未配，随 S10 补。）
- [x] 实机：`git ls-files` 查不到 `node_modules/`、`.venv/`、`data/`、`.device-cache`。`git check-ignore` 对这四类路径都命中。
- [x] 性能：指标是仓库克隆加检出的耗时。探针是 `time git clone --local . <临时目录>`。基线在首个提交后量一次，记入提交说明。失败线是大于 5 秒，那说明误提交了依赖或缓存。
- 评审门：遗留文件的去留由操作者定。
- pstack：Opening a PR、technical-writing。
- 证据：首个提交 3f133a6；克隆基线 848 ms（`--no-hardlinks`，跨盘无法硬链接）；`npm run check` 全绿。

#### S02 QQ 音乐全链路脚本

- [x] 依赖：S01。分支 `s02/qq-chain`，自 `main`。实机框需要操作者扫码。
- [x] 只改：`tools/validate/qq-chain.ts`、`qq-bridge/src/**`、`docs/m0/qq-chain.md`（实际执行：脚本落在 `qq-bridge/src/m0_qq_chain.py`，单元测试在 `qq-bridge/tests/`。）
- [x] 唯一改动：一条命令跑完"扫码登录、歌单列表、指定歌单的歌曲、播放地址、封面与歌词"五步，每步输出脱敏后的 JSON 和耗时。
- [x] 可见结果：终端出二维码，手机确认后五步结果依次打印，最后给出一个音频地址。
- [x] 单元：脱敏函数对 cookie、token、QQ 号字段打码。分页解析用固定样本测。
- [x] 实机：操作者扫码。通过条件是五步全部成功并打印音频地址。这是 M0 的完成标志。
- [x] 性能：指标是发起登录到拿到播放地址的总耗时。探针是脚本自带计时。基线就是本次结果，记入 `docs/m0/qq-chain.md`。失败线是大于 180 秒，因为 G3 给"打开到出声"总共只有 3 分钟。
- [x] 约束：不下载，不保存音频。
- pstack：Prototype、show-me-your-work。
- 证据：提交 d71a547（脚本）、d2542bd（实机文档），合并 45341ef；`docs/m0/qq-chain.md` 五步全过，总耗时 57067 ms（含人工扫码 49 s）；31 个单元测试。

#### S03 浏览器可播性探针

- [x] 依赖：S02。分支 `s03/playability`，自 `main`。
- [x] 只改：`tools/validate/browser-play/**`、`docs/m0/playability.md`
- [x] 唯一改动：一个只在本机回环地址打开的测试页，用 S02 的地址测三件事。`<audio>` 直连播放，拖动进度，封面贴图的跨域加载。
- [x] 可见结果：页面列出三项各自的结果与错误码。`docs/m0/playability.md` 写明音频走直连还是经本地服务转发，封面为什么走代理。
- [x] 单元：结果解析函数。
- [x] 实机：三项各跑一次。通过条件是文档里每一项都贴了实测输出。成功算数，带错误码的失败也算数，不允许写"应该可以"。
- [x] 性能：指标是点击到出声。探针是页面内计时。基线是直连结果。失败线是直连大于 2 秒，此时 S40 改为经本地服务转发。
- pstack：Prototype、benchmark-checklist。
- 证据：提交 0023c7e，合并 b3662ea；`docs/m0/playability.md`：Chrome 158、Edge 159、内置浏览器三方一致，直连起播 42–345 ms，拖动 402–462 ms，https 可播，封面 crossOrigin 读不了像素、须走代理；文档另记一处未复现的首次内置浏览器异常。

#### S04 网易云全链路脚本，限时一次

- [x] 依赖：S01。分支 `s04/netease-chain`，自 `main`。实机框需要操作者扫码。
- [x] 只改：`tools/validate/netease-chain.ts`、`docs/m0/netease-chain.md`
- [x] 唯一改动：与 S02 相同的五步链路，改用 `@neteasecloudmusicapienhanced/api`。限半天，每步最多试 2 次，不通就停。
- [x] 可见结果：脚本跑通。或者 `docs/m0/netease-chain.md` 写明卡在哪一步、原始报错、结论是"可用"还是"不可用"。
- [x] 单元：不依赖网络的解析函数。
- [x] 实机：**暂缓**。操作者未扫码，300 秒超时，判定"未完成"；1b 至 5 一步都没发出，平台可用性未知。2026-12-20 操作者决定首版只做 QQ 音乐，不再重试。见 PRD §13.1 第 7 条。
- [x] 性能：指标是总耗时。探针是脚本计时。基线是 S02。失败线是大于 180 秒。（实测 302522 ms，全部是等人扫码，不构成对平台的测量。）
- [x] 产出：决定 S26、S27 是执行还是跳过，依据 PRD §1.5。（跳过，操作者决定。）
- pstack：Prototype、fix-root-causes。
- 证据：提交 4a8ae06（脚本与 28 个单元测试）、20cacf5（判定与操作者决定），合并 9f89e34；`docs/m0/netease-chain.md` 记录了那次尝试的调用与超时。

#### S05 渲染基线探针

- [ ] 依赖：S02。分支 `s05/render-baseline`，自 `main`。
- [ ] 只改：`tools/validate/wall-bench/**`、`docs/m0/render-baseline.md`
- [ ] 唯一改动：一个最小 Three.js 页面，渲染 2000 张实例化卡片。先纯色，后真实封面。相机走固定轨迹，记录帧时间分布。
- [ ] 可见结果：输出 1080p 下的 p50、p95 帧时间和贴图内存，写入 `docs/m0/render-baseline.md`。
- [ ] 单元：p50 与 p95 的计算用已知样本测。
- [ ] 实机：本机各跑 10 秒。通过条件是纯色与真实封面两组数据都有记录。
- [ ] 性能：指标是帧率。探针是页面自带。基线就是本次结果，之后所有墙切片的性能框都引用它。失败线是低于 55 FPS，此时 S30 要先做贴图分级或降行数。
- 同时决定：用 React Three Fiber 还是原生 Three。两种各量一次，取达标且代码少的那种。
- pstack：Prototype、arena、benchmark-checklist、explain-the-number。

### M1 核心可用

PRD §12 的完成标志是"新用户能在 3 分钟内完成绑定并听歌"。出口门见 §6.2。

#### 底座

#### S10 应用骨架 ★

- [x] 依赖：S01、S02、S03 已有结论。分支 `s10/app-shell`，自 `main`。
- [x] 只改：`web/**`、`server/src/index.ts`、`server/src/http/health.ts`、`vite.config.ts`、`package.json`（实际执行：另加 `server/src/http/health.test.ts`、`tsconfig.json`、`eslint.config.js`、`tools/validate/app-shell/verify.mjs`。前两个配置补 S01 未配的 typecheck 与 lint，verify.mjs 是实机验证脚本。）
- [x] 唯一改动：`npm run dev` 同时起前端和本地服务。服务只监听 `127.0.0.1`。页面能调通 `GET /api/health`。
- [x] 可见结果：浏览器里是深色空场景加顶栏，顶栏显示"本地服务已连接"。
- [x] 单元：health 处理器测试。
- [x] 实机：验证脚本打开页面并读到"已连接"。`netstat` 里只有 `127.0.0.1` 的监听，没有 `0.0.0.0`。`package.json` 里没有统计或遥测类依赖。
- [x] 性能：指标是冷启动到页面可交互。探针是 `probe app --scenario boot`。基线就是本切片。失败线是大于 3 秒。
- pstack：Feature、architect，由它定 `web/`、`server/`、`shared/` 三个目录的边界。
- 证据：提交 e7fe1e4，合并 4fecb3b；`npm run check` 全绿（typecheck + lint + vitest 1 + Python 49 + Node 28）；`node tools/validate/app-shell/verify.mjs` 输出 `ok:true`、`healthOk:true`、`forbiddenDeps:[]`，listeners 只有 `127.0.0.1:5173` 与 `127.0.0.1:8787`；boot 2.4–2.6 s（4 次稳定运行），页面可交互 234–329 ms，失败线 3 s。首次运行 8.8 s 是一次性开销，已不可复现。TypeScript 从 7.1.2 降到 6.0.3，因为 typescript-eslint 8.76 不支持 TS 7。

#### S11 验证杠杆 ★

- [x] 依赖：S10。分支 `s11/verify-lever`，自 `main`。
- [x] 只改：`web/src/lib/probe/**`、`tests/e2e/**`、`.agents/skills/verify-aria/**`（实际执行：另加 `web/src/main.tsx` 一行 import，让 `?probe=1` 能启动探针；`tests/e2e/build-time.mjs` 量构建耗时。）
- [x] 唯一改动：一套探针加一个项目验证 skill。探针量帧率、输入延迟、构建耗时和启动。skill 让一条命令就能驱动真实应用跑场景，并给出通过或失败。
- [x] 可见结果：boot 场景能被脚本跑通。带 `?probe=1` 的页面输出帧时间 JSON。
- [x] 单元：探针的统计函数。
- [x] 实机：skill 里的 boot 场景通过。
- [x] 性能：指标是探针自身的开销。探针是开着和关着各量一次帧率。基线是关探针。失败线是开探针后帧率下降超过 5%。
- 规则：生成的 skill 与 pstack 的 60 个 skill 并列，不属于 pstack。此后每个带界面的切片把自己的实机场景加进去。
- pstack：create-verification-skill、maintain-verification-skill。
- 证据：提交 618b7cb，合并 98cf777；`npm run check` 全绿（typecheck + lint + vitest 11 + Python 49 + Node 28）；`node .agents/skills/verify-aria/scripts/verify.mjs boot` 输出 ok:true、status 本地服务已连接、health 200、evidenceExists:true，清理后 doctor 退出 1 且 listeners 为空；`node tests/e2e/boot.mjs` ok:true，fps 144、inputLatency samples 5、boot 字段齐全；`node tests/e2e/probe-overhead.mjs` 3 轮下降 0.43/0/0%，中位数 0%，失败线 5%；`node tests/e2e/build-time.mjs` buildMs 3640–4045。

#### S12 适配器契约与假适配器 ★

- [x] 依赖：S10。分支 `s12/provider-contract`，自 `main`。
- [x] 只改：`shared/src/**`、`server/src/providers/types.ts`、`server/src/providers/fake.ts`、`server/src/providers/registry.ts`、`server/tests/contract/**`（实际执行：另加 `server/src/http/providers.ts` 路由与 `server/src/index.ts` 挂载，让 `GET /api/providers` 可用；另改 `tsconfig.json`、`vite.config.ts`、`eslint.config.js` 收录 `shared` 与 `server/tests`；`package.json` 加 `test:contract` 脚本。）
- [x] 唯一改动：把 PRD §8 的数据模型和 §9.2 的 `ProviderAdapter` 接口落成类型，补上错误分类，写一套契约测试。假适配器通过测试。
- [x] 可见结果：`GET /api/providers` 返回含 `fake`。契约测试全绿。
- [x] 单元：契约测试覆盖七个方法和四类错误。四类错误是未登录、不可播放、限流、网络。
- [x] 实机：`curl http://127.0.0.1:8787/api/providers` 返回含 `fake`。
- [x] 性能：指标是契约套件的耗时。探针是 `npm test -- contract`。基线就是本切片。失败线是大于 5 秒，之后每个适配器切片都会被它拖慢。
- pstack：architect、typescript-best-practices。
- 证据：提交 9972893，合并 8501d08；`npm run check` 退出 0（typecheck、lint、vitest 26 个、Python 49、Node 28）；`npm run test:contract` 2 文件 15 测试通过，耗时 383ms，失败线 5 秒；实机 `curl -i http://127.0.0.1:8787/api/providers` 返回 200 `{"providers":["fake"]}`，`/api/health` 正常，`netstat` 显示仅 `127.0.0.1:8787` 监听。与计划文字的偏差：`npm test -- contract` 在当前脚本结构下会被拼到 `test:node` 后面，改用 `npm run test:contract`；PRD §9.2 的 `createLoginQr` 没有返回 `pollLoginQr(key)` 所需的 key，类型里补了 `key` 字段；`getStreamUrl` 的返回 `quality` 收窄为 `ResolvedQuality`，`'auto'` 不会出现在结果里。

#### S13 凭证保险箱 ★

- [x] 依赖：S12。分支 `s13/vault`，自 `main`。
- [x] 只改：`server/src/auth/vault.ts`、`server/tests/vault.test.ts`、`scripts/data-pull.ts`
- [x] 唯一改动：凭证以密文落盘，重启后能解回。机制用一次性原型比较 Windows DPAPI 与 AES-256-GCM，选一种并写明理由。
- [x] 可见结果：`data/vault/` 下是二进制密文。重启服务后 `GET /api/accounts` 仍读得到账号。
- [x] 单元：加解密往返。密文里搜不到明文凭证的任何片段。文件损坏时报错，不崩溃。
- [x] 实机：用假适配器走一次登录。停服，检查密文，重启，`/api/accounts` 仍有该账号。日志全文搜不到凭证明文。
- [x] 性能：指标是启动时读保险箱的耗时。探针是启动日志里的计时。基线是 S12，那时没有保险箱。失败线是大于 50 毫秒，它挡在 F8 的 1.5 秒恢复前面。
- 附带：`npm run data:pull -- --from <另一份检出的路径>`，把那边的 `data/` 复制到当前工作树，让并行的工作树复用登录态。
- 评审门：合并前用 `interrogate` 审一次设计。
- pstack：architect、interrogate、prove-it-works。
- 证据：提交 810a97f，interrogate 修复 1016ca0，合并 9fd7ea1；`npm run check` 退出 0（typecheck、lint、vitest 5 文件 46 个、Python 49、Node 28）。机制选型：AES-256-GCM（临时目录一次性原型：771 字节载荷加解密 p50 0.013ms、p95 0.05ms；Windows DPAPI 进程内 0.3–11ms，但 Node 无原生绑定，经 PowerShell 子进程桥接每次 449–1522ms，远超 50ms 失败线，且只限 Windows），密钥为 `data/vault/vault.key` 的 32 字节随机数，`vault.bin` 为 `MFRV`+版本+12 字节 IV+16 字节 tag+密文，头 5 字节作 AAD；权衡是密钥与密文同目录，能防明文落盘与随手拷贝，挡不住能同时读两文件的同用户攻击者。实机：默认 `data/vault/` 假登录后 `vault.bin` 248 字节（`MFRV` 开头）、`vault.key` 32 字节，重启后 `GET /api/accounts` 仍有 `qq:10001` 且开发登录路由 404，日志无明文；篡改一字节后重启 health 仍 200、accounts 返回 500 `vaultUnavailable`、日志 `[vault] failed to load: corrupt`；`vault-check.mjs` 退出 0（`ok:true`，`ciphertextLeaksPlaintext:false`，`logLeaksPlaintext:false`）。性能：`vault-check` 首启 10.2ms、重启 5.8ms（分支内另测 8.7/7.2ms），失败线 50ms。interrogate：三路对抗子代理（配置全为 `inherit-parent`，实际是同一模型三次独立运行，不是跨厂商评审）发现并修复两个根因——`save` 写盘失败仍改内存导致账号重启后消失（改为写盘成功后再提交内存并补回归测试）；`data:pull` 合并覆盖在源只有 `vault.key` 或源为空时破坏目标（改为 staging 目录整目录替换）。越界文件（不在原“只改”清单）：新增 `server/src/http/accounts.ts`，改 `server/src/index.ts`、`package.json`、`tsconfig.json`、`eslint.config.js`、`.gitignore` 和项目验证 skill（`scripts/vault-check.mjs`、`features/vault.md` 等）。偏差：`POST /api/dev/fake-login` 仅在 `MFR_DEV_FAKE_LOGIN=1` 时注册，供本切片实机验证，S21 由真实扫码登录取代；`data/vault` 在 `.gitignore` 中由 `data/` 覆盖。

#### 平台与曲库

#### S20 QQ 音乐适配器 ★

- [x] 依赖：S12、S02。分支 `s20/qq-adapter`，自 `main`。实机框需要操作者扫码。
- [x] 只改：`server/src/providers/qq/**`、`qq-bridge/src/**`
- [x] 唯一改动：QQ 适配器实现契约。Node 经回环 HTTP 调 Python 侧车。侧车是独立进程，用来隔离 GPL。适配器内加请求节流。
- [x] 可见结果：`/api/providers` 里出现 `qq`。
- [x] 单元：契约测试对着录制的侧车应答跑。
- [x] 实机：真实平台模式下跑完整套契约测试。
- [x] 性能：指标是各接口的 p95 延迟。探针是契约套件的计时。基线是 S02 各步的耗时。失败线是比基线慢一倍以上，那说明侧车协议有问题。
- 证据（2026-12-21）：提交 `f8b3c0b`、`af43903`、`2f55934`，合并 `ba61229`、`d75de81`。越界文件：`server/src/providers/registry.ts`（注册 qq）、`package.json`（`test:qq-real`、`bench:qq`）、`qq-bridge/tests/test_qq_sidecar.py`、`qq-bridge/src/record_qq_fixtures.py`、`server/src/providers/qq/fixtures/**`、verify skill（`qq-check.mjs`、`features/qq-adapter.md`、`SKILL.md`、`features/README.md`）；与 `server/src/providers/qq/**` 同属适配器范围，如实记录。单元：`npm run check` 退出 0（vitest 82 通过 / 10 跳过，Python 82，Node 28）；录制夹具 2026-12-21 由真实侧车录制后脱敏，10 个契约用例全过。实机：操作者扫码 `npm run test:qq-real`，登录 waiting→scanned→confirmed，9/10 通过；唯一失败是曲目列表标 `playable: false` 的曲目仍取到流地址，根因是列表规则要求 `status == 0` 且有音频文件而取流只查了文件，抽 `is_playable` 共用后真实侧车探针返回 422 `unplayable`、可播曲目返回 200 lossless，用 M0 凭证复跑完整真实契约 10/10 通过（51.4s）；`curl /api/providers` 返回 `{"providers":["fake","qq"]}`；`qq-check.mjs` ok:true，侧车仅回环、无 token 返回 401。性能：`bench:qq` 适配器开销 p95 各接口 < 0.05ms；真实平台单次调用 profile 1013ms、playlists 563–649ms（基线 319ms）、tracks 562 首 6 页 3137ms（折合每页 523ms，基线 300ms/页）、stream 524–627ms（基线 243ms，原为 942–1055ms，加详情缓存省掉一次 QQ 往返后接近基线）、lyrics 277–293ms（基线 401ms）；stream 仍约基线的 2.3 倍，归因于当前 QQ 接口单次往返约 280ms（S02 基线折合 121ms/次），侧车协议已与 M0 同为两次调用。
- pstack：Feature、fix-root-causes。

#### S21 扫码登录界面 ★

- [x] 依赖：S20、S13、S11。分支 `s21/qr-login`，自 `main`。实机框需要操作者扫码。
- [x] 只改：`server/src/http/login.ts`、`web/src/ui/account/**`、`web/src/state/accounts.ts`
- [x] 唯一改动：从顶栏"账号"进入绑定弹窗。选平台，出示二维码，轮询六种状态。成功后显示平台图标、昵称、头像、会员状态，以及一行"登录凭证仅保存在你的本机"。每个平台只保留一个账号，再绑即替换。
- [x] 可见结果：扫码确认后弹窗自动关闭，顶栏出现头像和昵称。
- [x] 单元：登录状态机是纯函数，覆盖等待扫码、待确认、登录成功、已过期、失败、已取消六态和倒计时。
- [x] 实机：真机扫码后昵称出现。用假适配器触发过期，出现"刷新二维码"，点后能重扫。关闭弹窗后 `data/` 无新增。断网时出现"失败"和"重试"。
- [x] 性能：指标是选平台到二维码显示。探针是 `probe app --scenario qr-show`。基线是 S02 的出码耗时。失败线是大于 2 秒。另记"打开到登录成功"的耗时，累入 G3。
- 证据（2026-12-21）：提交 `daf8518`、`0a7390f`，合并 `ace0ddc`。原分支提交 `7b4b653` 已重写为 `daf8518`，以剔除含实时可扫二维码的旧 `qr-show.png`。越界文件（不在原"只改"清单）：新增 `server/src/http/login.ts`、`server/src/http/login.test.ts`、`web/src/state/accounts.test.ts`、`web/src/state/accounts.store.test.ts`、`web/src/ui/account/**`；改 `server/src/auth/vault.ts`（新增 `remove`）、`server/src/index.ts`、`server/src/providers/qq/{sidecar,adapter,index}.ts`、`tests/e2e/lib/run-dev.mjs` 与项目验证 skill（`verify.mjs` 的 `qr-show` 场景、`qr-states.mjs`、`qr-real.mjs`、`features/qr-login.md`、`features/README.md`、`SKILL.md`）。单元：`npm run check` 退出 0（vitest 130 通过 / 10 跳过，Python 82，Node 28）；登录状态机 33 个纯函数测试，store 生命周期 2 个，登录路由 11 个（含 fake 门控、保存失败保留旧账号、pending 上限）。实机：操作者扫码两次，修复前 `qr-real.mjs` ok:true（qrShowMs 1955，loginSuccessMs 50901），修复后复跑 ok:true（qrShowMs 845，loginSuccessMs 24577），昵称"半抹斜阳"、头像、会员徽章、平台图标出现，弹窗自动关闭，`GET /api/accounts` 有 `qq` 账号，`data/vault/vault.bin` 以 `MFRV` 开头，仓库 `data/` 未变，证据 `artifacts/qr-real-success.png`；`qr-states.mjs` 用路由桩驱动过期→刷新→已扫码→确认自动关闭→断网失败→重试→Escape 关闭→倒计时归零，全字段 true（含 `topbarPlatformIcon`、`topbarAccessibleName`、`focusInModal`、`focusRestored`），临时数据目录快照前后一致；`qr-show` 在真实服务路径上证明点击前与关闭后快照一致且无 `vault.bin`。性能：指标为选平台到二维码显示，失败线 2 秒；修复前 6/6 次失败（2016–3082ms），根因是侧车预热在监听后异步进行；改为监听前预热（8 秒封顶）后连续 6 次 761–846ms 全过，另一次 1064ms；"打开到登录成功"两次分别为 50901ms 与 24577ms（含人工扫码间隔），累入 G3。interrogate：三路对抗子代理（配置全为 `inherit-parent`，同模型三次独立运行，非跨厂商）去重后 10 个发现全部复现并修复——`POST /api/login/qr` 未门控 `fake` 适配器可顶掉真实账号；重绑先删后存导致保存失败丢旧账号（改为先存后删）；pending Map 无上限；Escape 无效、无焦点陷阱、成功窗口内再点入口会清掉自动关闭定时器；挂起的轮询永久卡死后续轮询（按 key 跟踪在途请求加 8 秒超时）；顶栏缺平台图标且可访问名只有"账号"；`qr-show` 预热竞态；`qr-show.png` 泄露实时二维码且失败运行也覆盖；`dataUnchanged` 证明无效。修复后全部复跑通过。偏差：顶栏入口选择器改为 `button.account-entry`，可访问名含昵称与会员状态；`qr-show` 证据图的二维码加"二维码已脱敏"不透明遮罩且仅在全部检查通过时写入；服务启动等侧车预热完成（约 2 秒）后才监听。
- pstack：Feature、no-comments。

#### S22 导入管线与曲库存储 ★

- [x] 依赖：S20、S13。分支 `s22/library-import`，自 `main`。
- [x] 只改：`server/src/library/**`、`server/src/http/library.ts`
- [x] 唯一改动：`POST /api/library/import` 分页拉取所选歌单并写入曲库。按"平台加歌曲 ID"去重，不同平台的同名歌曲都保留。标记不可播放。提供进度查询。
- [x] 可见结果：用 HTTP 调用导入一个歌单后，`GET /api/library` 返回歌曲。数量与歌单曲目数一致，或写明差值原因。
- [x] 单元：假适配器下的分页、部分失败、去重合并、不可播放标记、移除歌单只删独占歌曲。先写测试，再实现。
- [x] 实机：真实账号导入一个歌单。
- [x] 性能：指标是 1000 首的导入耗时。探针是导入日志里的计时。基线是 S02 单页耗时乘页数。失败线是大于 30 秒。
- 证据（2026-12-21）：提交 `c15311a`（曲库存储、导入器与路由）、`7676103`（开发模式假适配器兼作 `qq`）、`8cb12ee`（验证脚本与特性文档），合并 `dbe5557`。越界文件（不在原"只改"清单）：`shared/src/domain.ts`（新增 `LibraryTrack`）、`server/src/index.ts`（启动加载曲库、挂载路由、`MFR_DEV_FAKE_LOGIN=1` 时一个假适配器同时注册为 `fake` 与 `qq` 并跳过侧车预热）、项目验证 skill（`library-check.mjs`、`library-real.mts`、`features/library-import.md`、`features/README.md`、`SKILL.md`）。architect 选型：单文件 JSON `data/library/library.json`（版本 1，临时文件加 rename 原子写，写入串行化，写盘成功才提交内存，加载时校验结构，损坏文件不覆盖并返回 500 `libraryUnavailable`）胜过 SQLite（2000 首以内不需要事务与索引，Node 无内置稳定 SQLite 绑定，避免新增原生依赖）；曲目按 `track.id`（含平台前缀）去重，多歌单歌曲保留 `playlistIds` 与 `playlistOrders`，移除歌单只删无剩余归属的曲目。单元：`npm run check` 退出 0（vitest 183 通过 / 10 跳过，Python 82，Node 28）；新增 53 个测试（store 14、importer 17、HTTP 22），覆盖去重、跨平台同名保留、不可播放标记、独占移除、部分失败继续、单任务互斥、任务历史 20 条上限、凭证不入任务与日志、损坏文件不覆盖、1000 首桩导入。实机：`library-real.mts` 用 `data/m0/qq-credential.json` 临时保险箱导入真实账号歌单，最小歌单 21 首全部入库（`importedTracks` 21、`libraryTracks` 21、1068ms），最大歌单 821 首全部入库（821/821、8 首标为不可播放、5011ms），`data/` 未变；`library-check.mjs` 在 8799 端口用假适配器跑通列表、导入一个与两个歌单、进度、`GET /api/library`（3 首与 5 首）、删除歌单（删 3 首独占、留 2 首）、`library.json` 版本 1 与无凭证泄漏，退出 0。性能：指标 1000 首导入耗时，探针为导入日志计时；1000 首桩导入日志 12ms（<30 秒）；真实 821 首 5011ms，按 S20 实测每页约 523ms（562 首 6 页 3137ms）折合 9 页约 4.7 秒，实测约 1.07 倍基线，外推 1000 首约 6.1 秒，失败线 30 秒内。偏差：侧车 `/playlist/tracks` 内部按 100 首一页分页（上限 2000 首），导入管线按歌单逐个拉取并在每个歌单后落盘，Node 侧没有逐页调用，因为适配器接口只有整歌单方法；`GET /api/playlists` 与 `DELETE /api/library/playlists/:id` 在 S22 一并提供，供 S23 面板与 S25 移除使用；本切片无评审门，未跑 interrogate。
- pstack：Feature、tdd、architect。architect 定曲库存储的选型。2000 首以内建议 JSON 加原子写，SQLite 留作后备。

#### S23 歌单勾选面板 ★

- [x] 依赖：S22、S21。分支 `s23/playlist-panel`，自 `main`。
- [x] 只改：`web/src/ui/playlist/**`、`web/src/state/library.ts`
- [x] 唯一改动：右侧抽屉分"创建的歌单"和"收藏的歌单"列出封面、名称、歌曲数。默认勾选"我喜欢"。确认后导入并显示进度。
- [x] 可见结果：登录成功自动打开面板。勾选确认后进度条走完，抽屉显示总数。
- [x] 单元：默认勾选规则。"我喜欢"不存在时什么都不勾。
- [x] 实机：真机走一遍"登录、勾选、导入完成"。
- [x] 性能：指标是导入期间的页面帧率。探针是 `probe fps --scenario importing`。基线是 S10 的空页。失败线是低于 55 FPS。
- 证据（2026-12-21）：提交 `f60fd51`（抽屉、导入进度与默认勾选）、`6f4a146`（验证脚本与特性文档）、`d8f2b75`（复现缺陷修复）、`dfe2cc4`（顶栏重开入口），合并 `f1b5e2b`。越界文件（不在原"只改"清单）：`web/src/App.tsx`（挂载抽屉、订阅登录成功自动打开、挂顶栏歌单入口）、`server/src/providers/fake.ts`（假二维码改为可渲染的 1×1 PNG data URL）、项目验证 skill（`verify.mjs` 的 `playlist` 与 `importing` 场景、`playlist-real.mjs`、`features/playlist-panel.md`、`features/README.md`、`SKILL.md`、三张证据图）。Feature 选型：纯函数分类与默认勾选，zustand store 管抽屉与导入任务，500ms 轮询进度，409 带 jobId 时接管运行中的任务；抽屉 z-index 30 低于登录弹窗，弹窗成功停顿结束后露出抽屉。单元：`npm run check` 退出 0（vitest 210 通过 / 10 跳过，Python 82，Node 28）；新增 27 个测试（store 21、抽屉 3、入口 3），覆盖默认勾选、分类、进度取整、切换、409 接管、轮询重试、总数刷新重试、旧总数覆盖、错误消息、Escape 分层、加载失败禁用确认、重开入口。实机：`playlist-real.mjs` 手机 QQ 扫码登录，10 个歌单（创建 4、收藏 6），默认勾选 `qq:created:201:7682258327`（我喜欢），`确认导入` 后 2405ms 完成，进度 100%，`曲库共 562 首` 与 `library.json` 562 首一致，仓库 `data/` 未变，截图 `artifacts/playlist-real.png`。性能：`verify.mjs app --scenario importing` 用 30 个歌单桩与 9 次 500ms 轮询跑满 4.4 秒，末 300 帧测得 143.995 FPS（失败线 55），`曲库共 42 首`；`app --scenario playlist` 走真实假适配器服务，含关闭后重开断言（重开 2 行、总数保持 3 首）。评审门：三路 interrogate 子代理都因 429 额度耗尽失败，没有产出报告；主代理亲自运行它们留下的复现脚本，确认并修复四个缺陷（慢加载总数覆盖、单次轮询失败后永不更新、总数刷新失败显示旧值、加载失败后旧选择仍可确认导入），另修复登录弹窗在上时 Escape 连关抽屉；顶栏重开入口按操作者决定补入。操作者看过结果后同意合并，未获得正式对抗评审结论。
- pstack：Feature。

#### S24 筛选、排序与动画重排

- [x] 依赖：S23、S41、S43。分支 `s24/filter-relayout`，自 `main`。
- [x] 只改：`web/src/ui/topbar/**`、`web/src/state/library.ts`、`web/src/wall/layout.ts`
- [x] 唯一改动：顶栏筛选"全部、QQ 音乐、网易云、某个歌单"。排序分"按歌单分组"和"按歌名"。"隐藏不可播放歌曲"的开关默认开。切换时墙面在 800 毫秒内动画重排，播放队列同步更新。
- [x] 可见结果：切到某个歌单，墙上只剩该歌单的歌，队列随之变化。
- [x] 单元：筛选与排序的选择器是纯函数，断言"无残留卡片"。
- [x] 实机：每个筛选项各切一次。墙上卡片数与集合等于选择器结果，队列同步。不可播放的歌在默认设置下不出现。
- [x] 性能：指标是重排动画的时长和期间的帧率。探针是 `probe app --scenario refilter`。基线是无动画时的重排耗时。失败线是大于 800 毫秒，或期间低于 55 FPS。
- 证据（2026-12-22）：提交 `05a8e21`（复制歌单归属、纯选择器 `selectWallTracks`、store 同步派生与队列范围同步）、`eed19a7`（原生顶栏筛选/排序/隐藏控件）、`f944c5b`（按曲目 ID 的 720ms 三次缓出重排、保留/新增起点、交互与减少动态取消、重排期暂停封面/高清/hero 加载、`focusWeights` 与标签比例随动）、`b5cb4bb`（`wall-refilter.mjs` 实机证明）、`5cb7395`（接口契约与验证 skill 文档），本提交记录证据；分支 `s24/filter-relayout` 停在评审门，未合并 `main`。越界文件（不在原"只改"清单）：`web/src/App.tsx` 与 `web/src/app.css`（`setScope` 接线、动画 `setTracks`、顶栏控件挂载与样式）、`web/src/wall/data.ts` 与其单测（`playlistIds`/`playlistOrders` 复制与校验）、`web/src/wall/scene.ts`（`setTracks(tracks, {animate})` 默认即时、重排状态机、探针字段、hero/加载暂停与焦点权重修复）、`web/src/wall/cards.ts`（着色器卡片角跟随重排、标签比例）、`web/src/wall/labels.ts`（标签位姿/缩放与稳定 `data-track-id`）、`web/src/wall/texture.ts`、`web/src/wall/__fixtures__/tracks.ts` 与 `layout.test.ts`/`data.test.ts`/`load-queue.test.ts`/`pick.test.ts`、新增 `web/src/wall/reflow.ts` 与 `refilter.test.ts`/`reflow.test.ts`、`web/src/playback/controller.ts` 与 `queue.test.ts`/`controller.test.ts`（空闲时也重建并派发队列、当前曲目被筛掉时停止并采用新范围）、`docs/interfaces/**`、项目验证 skill（新增 `wall-refilter.mjs`、`features/wall-filter-relayout.md`、`artifacts/wall-refilter.png`，更新 `wall-live.mjs`/`verify.mjs`、特性与接口文档）。实现：复制 `playlistIds`/`playlistOrders` 后由纯函数 `selectWallTracks` 处理平台/歌单筛选、`zh-CN` 数字歌名排序、歌单分组与不可播放隐藏，store 三个 setter 同步重算；顶栏原生 `select`、`aria-pressed` 按钮组与默认勾选的 `checkbox`；`setTracks` 默认立即以保持既有调用语义，实时曲库传 `{ animate: true }`，重排从请求入口计时用 720ms 三次缓出按曲目 ID 从旧位姿插值，新卡在目标附近缩至 0.84 进入，焦点优先按 ID 保留否则落最近可用列，指针/滚轮/键盘/`setFocus`/`setAngle`/减少动态/再次重建均取消并精确落终态。评审自查修复两处：动画重建后未赋 `focusWeights = nextFocusWeights` 导致放大卡与轮廓丢失；重排期间基础/高清/hero 加载未暂停，均在 `wall-refilter.mjs` 复跑通过。单元：`npm run check` 退出 0（Vitest 422 通过 / 10 跳过，共 42 个文件通过 / 1 跳过，Python 82，Node 28，typecheck 与 lint 通过）；新增 `refilter.test.ts`（筛选、排序、隐藏、稳定、空结果与无残留卡）、`reflow.test.ts`（720ms 缓动、保留/新增起点、最短角插值、比例）、`LibraryControls.test.ts`、`library.test.ts`（同步派生与控件状态保留）与播放控制器队列范围用例。实机：`wall-refilter.mjs` 在隔离端口 `5294/8894` 用 2000 首双平台桩、两个歌单与周期性不可播放歌曲跑 11 个动作（全部筛选、两种排序、隐藏开关、末尾标题排序歌单），`ok: true`，`maxWallMs: 770`、`maxLastReflowMs: 735`、`reflowDurationMs: 720`、`minFps: 67.79`、`minProbeFps: 69.17`、`heroPaused: true`、`focusPresent: true`、`consoleErrors: []`，每个动作的完整 `trackIds` 顺序、卡片/补位计数、可见标签 ID、空闲队列长度、焦点轮廓全部吻合；截图 `artifacts/wall-refilter.png` 显示落定墙面与放大的描边焦点卡。回归（均已通过、控制台错误 0）：`wall-live.mjs`（5295/8895，曲库 3、墙体 2、补位 118，默认隐藏 1 首不可播放）、`wall-hd.mjs`（5297/8897，基础 102 / 高清 46 / 焦点前景 45，拖拽 69 帧 / 931ms = 74.15 FPS，hero 索引 2）、`verify.mjs app --scenario click-to-sound`（5298/8898，10 张卡，p95 230ms，不可播放路径保持）、`playbar`（空闲队列已填充故上下一首启用，seek p95 11ms）、`modes-quality`、`wall-roam.mjs`（5299/8899，持续拖拽 136.73 FPS）、`focus-animation`（20/20，最长 527ms，141.1 FPS，可见性失败 0）；`wall-live.mjs` 与 `verify.mjs` 的旧夹具相应改为开启"隐藏不可播放"以保留原有不可播放/播放条覆盖。性能：计划中的 `probe app --scenario refilter` 命令行仍未实现，由真实浏览器脚本 `wall-refilter.mjs` 经 `window.__wallProbe` 取同一组指标；基线为无动画时逐动作即时重建的 `buildMs` 约 59.6–138.5ms，动画动作从操作到完成墙钟均 ≤770ms（失败线 800ms），重排期最低实测帧率 67.79 / 探针口径 69.17 FPS（失败线 55）。评审门：尚未经操作者过目，分支未合并。
- 评审修复（2026-12-22）：提交 `7380d40` 加入场景内 256 项 LRU（`cover-cache.ts`），键为“曲目 ID + 封面 URL”，按活动 ±20 列恢复已解码 128px 封面；新图集在首帧重排前同步装入、透明度直接为 1、提交属性并立即上传，移除曲目不在新布局匹配、封面 URL 变化不命中，加载泵跳过已恢复槽位；旧焦点被筛掉时仅允许为新焦点补一张基础封面，批量基础/高清/hero 仍暂停。提交 `48bdf11` 扩展真实浏览器证明：夹具改为每首不同色与编号的 SVG 封面，逐次核对 `coversRestoredOnReflow > 0`、首尾 `coverLoaded - coversRestoredOnReflow <= 1`、占位恒等于卡数减已载数、`focusCoverAvailable`、`coverBulkStayedPaused` 与 hero 暂停；接口契约、特性说明与验证 skill 同步。独立复跑：`npm run check` 退出 0（Vitest 431 通过 / 10 跳过，43 个文件通过 / 1 跳过，Python 82，Node 28，typecheck 与 lint 通过）；`wall-refilter.mjs` 11 个动作全过，`maxWallMs: 764.6`、`maxLastReflowMs: 727`、`reflowDurationMs: 720`、`minFps: 116.73`、`minProbeFps: 118.63`、`heroPaused: true`、`coverContinuity: true`、`focusPresent: true`、`consoleErrors: []`，逐动作恢复 4–152 张已解码封面，网易云平台切换时新焦点从 48 张同步恢复到 49 张（仅焦点单张补齐）；新截图显示各卡不同封面，落定焦点卡不再出现全空占位。回归均通过且控制台 0 错误：`wall-live`（墙 2 / 补位 118）、`wall-hd`（小图 101 / 高清 45，拖拽 119.01 FPS，hero 与焦点一致）、`click-to-sound`（p95 223ms）、`playbar`（seek p95 12ms）、`modes-quality`、`wall-roam`（持续拖拽 137.6 FPS）、`focus-animation`（20/20，最长 527ms，141.4 FPS）。保留预览 `5173/8787` 未改动；分支仍停在操作者评审门，未合并。
- 评审门：新交互，合并前操作者过目。
- pstack：Feature。

#### S25 歌单增删与同步刷新

- [ ] 依赖：S24、S22。分支 `s25/playlist-sync`，自 `main`。
- [ ] 只改：`server/src/library/sync.ts`、`web/src/ui/playlist/**`
- [ ] 唯一改动：面板里增选或取消歌单即时生效。取消只移除仅属于该歌单的歌。提供手动"刷新曲库"和启动时后台增量刷新，两者都不中断当前播放。
- [ ] 可见结果：在平台 App 里改了歌单，点刷新后墙面更新，正在播的歌没停。
- [ ] 单元：增量比对分成新增、移除、保留三类。
- [ ] 实机：上一条"可见结果"原样跑一遍。
- [ ] 性能：指标是刷新耗时。探针是刷新日志里的计时。基线是 S22 的全量导入。失败线是比全量导入还慢，那样增量就没有意义。
- pstack：Feature、tdd。

#### S26 网易云适配器

- [x] 依赖：S12、S04。分支 `s26/netease-adapter`，自 `main`。实机框需要操作者扫码。
- [x] 跳过条件：S04 的结论是"不可用"。此时跳过本切片和 S27，依据 PRD §1.5。
- **跳过（2026-12-20，操作者决定）**：首版只做 QQ 音乐。S04 判"未完成"而非"不可用"，平台可用性未知；以后接入网易云时从本片复工，先补一次扫码尝试。
- [ ] 只改：`server/src/providers/netease/**`
- [ ] 唯一改动：网易云适配器实现契约，走 `@neteasecloudmusicapienhanced/api`。
- [ ] 可见结果：`/api/providers` 里出现 `netease`。
- [ ] 单元：契约测试对着录制的应答跑。
- [ ] 实机：真实平台模式下跑完整套契约测试。
- [ ] 性能：指标是各接口的 p95 延迟。探针是契约套件的计时。基线是 S04 各步的耗时。失败线是比 S20 慢一倍以上。
- pstack：Feature、fix-root-causes。

#### S27 双账号同墙与跨平台连续播放

- [ ] 依赖：S26、S21、S23、S33、S41。分支 `s27/multi-provider`，自 `main`。实机框需要操作者扫码。
- **跳过（2026-12-20，操作者决定）**：随 S26 一起跳过，依据 PRD §1.5 与 §13.1 第 7 条。
- [ ] 只改：`web/src/ui/account/**`、`web/src/playback/queue.ts`
- [ ] 唯一改动：两个平台各绑一个账号。歌曲混合排在同一面墙上；卡片不显示平台角标（PRD §13.1 第 8 条），两个平台的区分方式在开工前重新确认。队列里两平台的歌连续播放，切换无需任何手动操作。
- [ ] 可见结果：墙上混合排布两个平台的歌曲（区分方式待确认）。播完一首 QQ 音乐的歌，自动接一首网易云的。
- [ ] 单元：混合队列的排序。
- [ ] 实机：50 首两平台混合连续播放，全程无人工干预，不可播放的歌被跳过。这是 F5 的验收标准。
- [ ] 性能：指标是跨平台的切歌间隙。探针是播放日志。基线是 S46 的同平台间隙。失败线是大于 1 秒。
- 跨会话评审修订（2026-12-22，代码提交 `d17ac0c`，未合并 `main`）：播放同步不再用 `probe.focusIndex !== index` 预判是否调用 `setFocus`，同一曲目在磁吸尚未提交时重试可取消弹簧并夺回目标卡；磁吸中的普通方向键从当前旋转最近轨道起算，避免回到停靠前的旧列；未拖拽抬起改用释放坐标的顶层元素判断，覆盖触摸隐式捕获仍指向画布的情况，不再从播放条或其他覆盖层后方点卡。`wall-roam.mjs` 新增 `keyboardInterruptsSettle` 与 `capturedPointerReleaseIgnored` 并全场景通过（持续拖拽 144.47 FPS、控制台错误 0）；隔离副本的 `playbar` 在失败曲目拖墙后仍处于 `settling`、目标为索引 2 时点击同曲重试，恢复索引 4、重新放大并继续播放，两次请求均为 `qq:pb-4`，`consoleErrors=[]`；依赖恢复后最终 `npm run check` 通过（Vitest 376、Python 82、Node 28，typecheck 与 lint 通过）。预览进程、分支与未合并状态均保留。
- 评审门：合并前操作者过目。
- pstack：Feature。

#### 3D 墙

#### S30 环形布局与占位卡 ★

- [x] 依赖：S05、S10、S11。分支 `s30/wall-layout`，自 `main`。
- [x] 只改：`web/src/wall/layout.ts`、`web/src/wall/cards.ts`、`web/src/wall/scene.ts`、`web/src/wall/__fixtures__/`
- [x] 唯一改动：把 N 首歌按"行乘列"排成首尾相接的圆柱面网格。默认 5 行，列数等于歌曲数除以行数向上取整。用 InstancedMesh 渲染占位卡，数据来自 2000 首的固定样本。
- [x] 可见结果：带 `?fixture=2000` 打开，是一面环绕的卡片墙，转到任何角度都看不到边缘。调试滑块能转墙。
- [x] 单元：布局数学。列数、半径、相邻卡间距、环向闭合。
- [x] 实机：转满 360 度截图。无穿帮，不露墙面边缘或背景空洞。
- [x] 性能：指标是场景构建耗时和帧率。探针是 `probe build --tracks 2000` 与 `probe fps --scenario sweep`。基线是 S05。失败线是构建大于 500 毫秒，或低于 55 FPS。
- 证据（2026-12-21）：提交 `5ae7aa2`（布局数学与 7 个单测）、`26a7b35`（InstancedMesh 占位卡与场景）、`c4aa59f`（相机贴近墙面）、`45d0007`（验证脚本与特性文档）、`c6e445d`（收紧卡间距）、`6b31dd4`（暗角、歌名、颜色层次与水波）、`3a24f08`（剔除误跟踪的生成文件）、`8b3dfaa`（加深观感与更强水波），合并 `9810a3e`。越界文件（不在原"只改"清单）：`web/src/App.tsx`（`?fixture=2000` 挂载与卸载墙面）、`package.json` 与 `package-lock.json`（新增 `@types/three` 开发依赖）、`web/src/wall/layout.test.ts`（布局单测）、项目验证 skill（`wall-layout.mjs`、`features/wall-layout.md`、`features/README.md`、`SKILL.md`、四张角度截图）。architect 比较两种形状后选原生 Three.js 的单个 `InstancedMesh` 加少量附加实例层，而不是 React Three Fiber 的声明式逐卡组件：2000 张卡用一次实例绘制，构建与帧率都更稳；布局数学放在纯函数 `layout.ts`，渲染只读它产出的姿态数组。单元：`npm run check` 退出 0（vitest 217 通过 / 10 跳过，Python 82，Node 28）；新增 7 个布局单测，覆盖 2000 首 400 列、不足一圈的装饰补位、相邻卡弦长与弧长、环向闭合、法线朝内、行距与空曲库。实机：`wall-layout.mjs` 在真实 Chrome 里打开 `?fixture=2000&probe=1`，0/90/180/270 度各截一张并采样画布，`coverage` 均为 `0.955`，无边缘或背景空洞；滑块把墙转到 45 度，点击卡片后 `rippleTime` 为 `0.097`，控制台无错误。观感按操作者给的 `docs/reference-3d-wall.jpg` 调整：深色低饱和、细边框与右上角标记、歌名条、指数雾与径向暗角、轻微相机俯仰，水波幅度 12% 卡宽并在约 1.5 秒内衰减。性能：`buildMs` 87.8ms（失败线 500ms），`fps` 143.98（失败线 55）。偏差：S05 从未落地，原计划的 S05 基线不存在，这组数字是仓库第一份墙面性能基线，后续墙切片应以此对照；`probe build --tracks 2000` 与 `probe fps --scenario sweep` 的命令行探针尚未实现，S30 用 `window.__wallProbe` 与页面自带 `?probe=1` 探针取数；占位卡的歌名来自 10 行固定图集，接入真实曲库后需由 S31/S33 换成真实标题；本轮未跑 interrogate，三路评审此前因额度耗尽失败，操作者看过两轮截图后同意合并。
- pstack：Feature、architect、benchmark-checklist。architect 会跑 arena 来比较布局算法。

#### S31 封面贴图与加载队列 ★

- [x] 依赖：S30。分支 `s31/wall-covers`，自 `main`。
- [x] 只改：`web/src/wall/texture.ts`、`web/src/wall/load-queue.ts`、`server/src/http/cover.ts`
- [x] 唯一改动：卡片先显示占位，占位是平台主题色加音符图标加歌名。封面到位后 300 毫秒淡入，失败保持占位。按离视野中心的距离排队加载，优先加载视野内的卡片。贴图按尺寸分级。本地服务加一个无缓存的封面透传接口。
- [x] 可见结果：固定样本下封面陆续出现，加载期间鼠标操作不卡。
- [x] 单元：加载优先级队列是纯函数。
- [x] 实机：带 `?fixture=2000` 转墙。截图里能看到占位、封面、失败三种状态。
- [x] 性能：指标是加载期间的帧率和输入延迟。探针是 `probe fps --scenario loading` 与 `probe input`。基线是 S30 的纯占位。失败线是低于 55 FPS，或输入到上屏大于等于 50 毫秒。
- 证据（2026-12-21）：分支 `s31/wall-covers`，实现由 architect 定形状后交一个 worker 串行完成，主代理 review 并修缺陷。越界文件（不在原"只改"清单）：`web/src/wall/cards.ts`（封面实例层与 shader）、`web/src/wall/scene.ts`（加载泵、探针四字段、旋转滑块改细长玻璃条）、`web/src/wall/layout.ts` 与其单测（`WallTrack` 加 `coverUrl`）、`web/src/wall/__fixtures__/tracks.ts`（SVG 封面与坏链）、`server/src/index.ts`（装配 cover 路由）、项目验证 skill（`cover-loading.mjs`、`features/cover-loading.md`、`features/README.md`、`SKILL.md`、截图）。architect 定"图集 + 纯函数优先队列"，不选逐卡纹理：S30 已有 titleAtlas 的 uvOffset/uvScale 实例图集模式可复用，2000 张独立纹理会撑不住帧率；图集槽位与加载状态是同一份 invariant，故前后端接线交一个 worker 串行。单元：`npm run check` 退出 0（vitest 238 通过 / 10 跳过，Python 82，Node 28），新增 `load-queue.test.ts` 10 例与 `cover.test.ts` 7 例。实机：`cover-loading.mjs` 在真实 Chrome 打开 `?fixture=2000&probe=1`，转到 40° 与 95° 强制多批加载，读到 `coverLoaded` 774–827、`coverFailed` 49–52、`placeholderCount` 1173–1226，三态齐全；直测 `/api/cover` 缺 url、私网、非 http、`data:` 四类均 400，控制台无错误，截图 `artifacts/cover-loading.png`。性能：加载期帧率三次 72.2 / 83.6 / 86.6 FPS，稳态 71.6 / 97.3 / 144.0 FPS（失败线 55）；输入延迟 p50 与 p95 均 0ms（失败线 50ms）。基线 S30 纯占位首次 143.98 FPS。缺陷与修复：规格给的 `viewAngle = -rotation.y` 经验算是错的（旋转 θ 后视野中心是 α=θ），改为 `+rotation.y` 并把约定编码进纯函数 `viewAngleFromRotation` 加单测锁定；初次真机加载期只有 14 FPS，定位为 2048² 图集每加载一张就重传 GPU，改为 `assign` 标脏、渲染循环按 300ms 节流 `flush`，150ms 曾偶发 47.9 FPS，300ms 稳定在 72 以上。操作者要求把墙面左下角绿色旋转滑块改成细长半透明白玻璃条，并去掉卡片右上角的条状、底部歌名文字与垫底渐变，让封面干净显示，已在本次一并完成；`cards.ts` 删去 `titleAtlas` 标题层与 `detailTexture` 的右上角横条和底部渐变。操作者又要求在 `?fixture=2000` 墙面界面去掉最上面的 banner，`App.tsx` 在该视图不渲染 `.topbar`，普通视图与账号/歌单路径不受影响，两个真机场景各自验证通过；随后去掉卡片周围的白色描边，`cards.ts` 整个 detail 实例层删除，少一层绘制后加载期帧率 97.5；再把 `gap`/`rowGap` 归零、封面层从 0.98 倍铺满卡片，卡片连成无缝整面墙，四角度 coverage 均为 1，封面验证加载期 73.5 FPS。`wall-layout.mjs` 同步过滤 S31 坏链经代理产生的 400 噪声。偏差：S05 从未落地，本切片帧率以 S30 自身数字为基线；`probe fps --scenario loading` 与 `probe input` 命令行探针仍未实现，用 `window.__wallProbe` 与页面自带 `?probe=1` 取数；`cover-route` 的 SSRF 防护未覆盖整数/八进制 IP 字面量与 IPv6 `fc00::/7`，记为已知缺口；本轮未跑 interrogate（额度原因沿用此前状态），停在合并前评审门等操作者过目。
- pstack：Feature、architect、benchmark-checklist。architect 定形状（单 worker 串行），benchmark-checklist 用于加载期帧率取三次范围。

#### S32 焦点卡与明暗衰减 ★

- [x] 依赖：S30。分支 `s32/focus-card`，自 `main`。
- [x] 只改：`web/src/wall/focus.ts`、`web/src/wall/material.ts`、`web/src/ui/focusbar/**`
- [x] 唯一改动：焦点卡放大 1.8 倍，向观察者前移，带高亮描边。下方显示"歌名 - 歌手"和进度条。普通卡的亮度随它与焦点的距离从 100% 衰减到 40%。
- [x] 可见结果：调试键切换焦点索引，能看到放大的卡和两侧渐暗。
- [x] 单元：亮度衰减函数。
- [x] 实机：截图对照参考图里"居中放大的卡片"。
- [x] 性能：指标是帧率。探针是 `probe fps --scenario sweep`。基线是 S31。失败线是低于 55 FPS。
- 证据（2026-12-21）：分支 `s32/focus-card`，architect 定形状（焦点卡仍是实例中的一张、亮度用 shader uniform、描边用独立 mesh）后交一个 worker 串行完成，主代理 review 并修缺陷。越界文件（不在原"只改"清单）：`web/src/wall/cards.ts`（矩阵缩放/前移、亮度注入、焦点描边）、`web/src/wall/scene.ts`（焦点索引、方向键与滑块联动、探针字段、事件）、`web/src/App.tsx`（fixture 视图挂 FocusBar）、项目验证 skill（`focus-card.mjs`、`features/focus-card.md`、`features/README.md`、`SKILL.md`、截图）。单元：`npm run check` 退出 0（vitest 246 通过 / 10 跳过，Python 82，Node 28），新增 `focus.test.ts` 8 例。实机：`focus-card.mjs` 在真实 Chrome 打开 `?fixture=2000&probe=1`，读到焦点卡 `山海之间 - 第七日`、信息条文本一致、WebGL 描边可见、进度条 `role=progressbar` 且 `aria-label=播放进度`、中心与侧边亮度 59.5 / 40.9、方向键与滑块切焦点均生效、转到 45° 后焦点角误差小于 0.02 rad，控制台无错误，截图 `artifacts/focus-card.png` 可见居中放大卡、描边与两侧渐暗。性能：焦点卡 108.3 FPS（失败线 55），S31 基线加载期 72–97、稳态 144。三框回归：`wall-layout.mjs` buildMs 106.8、fps 115.2、四角度 coverage 均 1；`cover-loading.mjs` 加载期 59.2 FPS、稳态 144.0、`coverLoaded` 888 / `coverFailed` 56 / `placeholderCount` 1112、输入 p50 与 p95 均 0ms。评审发现并修复三处：滑块旋转原先只改 `uFocusAngle`，亮度跟着视野走而放大卡、描边、信息条留在旧焦点，改为滑块旋转时把最近卡设为焦点且墙不回弹，`uFocusAngle` 始终由焦点卡决定并删掉多余的 `setFocusAngle` API；脚本原先查的 `.focus-outline` 只是信息条上的装饰线，不是墙上描边，改名为 `.focusbar__accent`，脚本改读探针 `focusOutlined`（来自 WebGL mesh 的 visible）；修联动时初始焦点一度落到最下排，使亮度采样中心与侧边几乎相等，加 `|y|` 并列裁决恢复中间行。另删去解释性注释。偏差：S05 渲染基线仍缺，帧率以 S31 自身数字为基线；`probe fps --scenario sweep` 命令行探针未实现，用 `window.__wallProbe` 与页面自带 `?probe=1` 取数；信息条进度条是静态装饰，S40 才接播放引擎；本轮未跑 interrogate（额度原因沿用此前状态），停在合并前评审门等操作者过目。
- 评审门：合并前操作者过目。
- pstack：Feature、architect。

#### S33 真实曲库上墙、补位与空状态 ★

- [x] 依赖：S31、S32、S22、S21。分支 `s33/wall-live-data`，自 `main`。
- [x] 只改：`web/src/wall/data.ts`、`web/src/wall/fill.ts`、`web/src/state/library.ts`
- [x] 唯一改动：墙改由 `/api/library` 驱动。卡片是正方形封面，底部渐变遮罩上显示歌名与歌手，超长省略，右上角有平台角标。导入进行中，墙随已入库的部分增长。歌曲不满一圈时用暗化的装饰唱片补位。未绑定账号时显示暗色装饰墙和"绑定音乐账号"引导卡，点击进入 S21 的弹窗。
- [x] 可见结果：新用户首次打开看到引导卡。导入后墙上是自己的歌。
- [x] 单元：补位数量的计算。
- [x] 实机：无账号时点引导卡，进入绑定。导入一个歌单后，墙上歌曲数等于曲库数。
- [x] 性能：指标是 2000 首真实封面下的帧率。探针是 `probe fps --scenario sweep`。基线是 S05 的真实封面组。失败线是低于 55 FPS。
- 证据（2026-12-21）：分支 `s33/wall-live-data`，按依赖规则叠在尚未合并的 `s32/focus-card` 上（`d932293` 是下层），停在评审门等操作者过目；未合并，也未改动 `main`。实现由主代理按 S33 接口文档（`docs/interfaces/http-api.md`、`docs/interfaces/wall-live-data.md`，提交 `dbec96d`）分切片完成，评审时补修缺陷。越界文件（不在"只改"清单）：`web/src/App.tsx` 与 `web/src/app.css`（真实墙挂载、未绑定引导卡与样式）、`web/src/state/accounts.ts` 与两个 store 单测（`loaded` 标记、墙快照并发序）、`web/src/wall/scene.ts`（真实曲库重建、最小列数补位、探针扩展、封面加载窗口与并发）、`web/src/wall/labels.ts`（DOM 投影标签与遮挡）、`web/src/wall/cards.ts`、`web/src/wall/texture.ts`、`web/src/wall/load-queue.ts` 与其单测、`web/src/wall/layout.ts` 与其单测（`?fixture=2000` 的挂签）、`docs/interfaces/**`、项目验证 skill（`wall-live.mjs`、`wall-sweep.mjs`、`features/wall-live-data.md`、相关脚本与截图）。单元：`npm run check` 退出 0（vitest 269 通过 / 10 跳过，Python 82，Node 28），新增 `fill.test.ts` 3 例（补位与最小列数，含 8 组边界用例）、`data.test.ts` 9 例、`library.test.ts` 增补与 `load-queue.test.ts` 的加载窗口裁剪 1 例。实机：`wall-live.mjs` 在真实 Chrome 用临时数据目录与 `MFR_DEV_FAKE_LOGIN=1`，无账号时读到引导卡 `绑定音乐账号`、空墙 0 首 / 120 张补位 / 120 卡、无标签，点引导卡打开绑定弹窗，假登录关闭弹窗并自动弹出歌单抽屉，导入 `qq:pl-commute` 后曲库与墙均为 3 首、补位 117、总卡 120，投影标签标题/歌手、排版层级（`labelHierarchy: true`）、单行省略、底部渐变且无平台角标（`badgeAbsent: true`）均通过，截图 `artifacts/wall-live-guide.png` 与 `artifacts/wall-live.png`；`wall-sweep.mjs` 在 `?fixture=2000&probe=1` 旋转 360° 8 秒：`sweepFrames: 479`、`fps: 59.76`、`reportFps: 56.54`、`coverLoaded: 256`、`coverFailed: 75`、`placeholderCount: 1744`、`labelCount: 24`、`buildMs: 99.4`（失败线 55）；`wall-layout.mjs` `buildMs: 148.3`、`fps: 142.09`、`sliderAbsent: true`、`angleViaProbe: 45`、四角度 coverage 均 1；`cover-loading.mjs` `coverLoaded: 256`、`coverFailed: 37`、`placeholderCount: 1744`、加载期 `fps: 143.53`、稳态 `144.00`、输入 p50/p95 `5.4 / 6.58ms`（由真实 `ArrowRight` 按键产生）；`focus-card.mjs` 中心/侧边亮度 `117.05 / 48.97`、`progressWhiteGlass: true`、`fps: 134.17`；`verify.mjs boot`、`qr-show`（1548ms < 2000ms）、`playlist`（导入 3 首，`曲库共 3 首`）、`importing`（`fps: 96.44`、`曲库共 42 首`）全部通过。评审发现并修复的缺陷：第一，S33 把音符层放到封面后并停掉被驱逐卡片的淡入后，暴露出 S31 的图集驱逐缺陷——加载泵把整圈 2000 张都排进队列，256 槽 LRU 反过来驱逐最先加载的正面卡片，导致可见墙全是占位，焦点卡亮度对比失效（`focus-card.mjs` 中心 125.17 vs 侧边 121.39）；改为每批只请求视野 ±20 列（41 列 × 5 行 = 205 卡 < 256 槽），`atlas.assign` 返回被驱逐索引并由场景从 `loaded` 移除，随后可见卡片保持已加载封面，`focus-card.mjs` 与 `wall-sweep.png` 均恢复真实封面；第二，同一切片下把封面并发从 4 降到 2，因为 S33 的 `inFlight` 去重使真实并发生效且夹具 SVG 解码在并发 4 时加载期帧率掉到 33–36，并发 2 时加载期 110.49、全扫 75.51；第三，DOM 标签会盖在放大的焦点卡上，加入 SAT 四边形重叠检测隐藏被焦点卡遮挡的标签；第四，`loadWall` 旧响应会覆盖新墙快照，加序号守卫；第五，`verify.mjs` 的歌单进度条定位在焦点卡信息条出现后匹配到两个 `role="progressbar"`，改为 `.import-progress__bar` 并补齐 `importing` 场景的完整曲目桩。偏差：S05 真实封面基线从未落地，2000 首性能以 S30/S31 墙帧率与失败线 55 对照；`probe fps --scenario sweep` 命令行探针仍未实现，用 `window.__wallProbe` 与 `?probe=1` 取数；本轮未跑 arena 跨厂商评审（`~/.agents/pstack-models.md` 各角色均为 `inherit-parent`，arena 不能运行）也未跑 interrogate；操作者评审门反馈（2026-12-21）：要求去掉卡片右上角的 QQ 平台角标；已从 `web/src/wall/labels.ts` 与 `web/src/wall/scene.ts` 移除平台角标及样式（`netease` 的“云”角标一并移除），`wall-live.mjs` 改为断言 `badgeAbsent: true`，并同步 `docs/interfaces/wall-live-data.md`、`features/wall-live-data.md`、`SKILL.md` 与 `features/README.md`。这是对 `PRD.md` 第 146 行（卡片右上角平台角标）及 F1-6/F4-5 角标条款的偏离，后续需同步 PRD/PLAN 的角标条款；S27 原计划“靠平台角标区分两个平台”受影响，需在 S27 前重新确认区分方式。操作者随后反馈参照 Folia 优化歌名与歌手排版：改为歌名 18px/600（0.015em 字距）+ 歌手 11.5px/500（72% 不透明度、0.06em 字距）、6px 行间距、18px 左下内边距和更平滑的底部渐变遮罩，`wall-live.mjs` 增加 `labelHierarchy` 断言并刷新截图，同步接口与特性文档。操作者再要求去掉左下角的进度条（实为 S30 的墙面旋转滑块 `input.wall-slider`）：已从 `web/src/wall/scene.ts` 移除滑块及其样式，保留 `ArrowLeft`/`ArrowRight` 焦点旋转与 `window.__wallProbe.setAngle`；`wall-layout.mjs` 改为断言 `sliderAbsent: true` 与 `angleViaProbe: 45`，`focus-card.mjs` 字段改为 `angleFocusMoved`/`angleFocusAligned`，`cover-loading.mjs` 的输入延迟改由五次真实 `ArrowRight` 按键测量（p50/p95 为 5.4 / 6.58ms），并同步 S31/S32/S33 特性文档与验证 skill。这是对 S30/S31 滑块交互的偏离，如需真实视角拖动将留待后续输入切片。操作者再要求把底部信息条的进度条改成白色细条并带透明玻璃质感：`web/src/ui/focusbar/focusbar.css` 改为 2px 白色半透明渐变轨道（内高光与阴影，玻璃模糊沿用信息条面板已有的 `backdrop-filter: blur(10px)`，避免在动画画布上叠第二层 blur 拖低帧率）和半透明白到纯白渐变填充（柔光），`focus-card.mjs` 增加 `progressWhiteGlass` 断言并刷新相关截图。已合并进 `main`：S32 为 `c8715b7`，本切片为 `46eb80c`（2026-12-21 操作者评审通过后按顺序 rebase 合并）。
- 评审门：合并前操作者过目。
- pstack：Feature。

#### S34 环顾视差

- [ ] 依赖：S33。分支 `s34/parallax`，自 `main`。
- [ ] 只改：`web/src/wall/camera.ts`、`web/src/wall/input.ts`、`web/src/state/settings.ts`
- [ ] 唯一改动：鼠标在窗口内的位置归一化到 -1 到 1，映射为相机偏航 `x × 12°` 和俯仰 `y × 5°`。鼠标右移时视角右转。相机做指数平滑，时间常数 120 毫秒，与帧率无关。强度四档的系数 0、0.5、1、1.6 先存进设置，界面在 S62。
- [ ] 可见结果：鼠标从最左移到最右，墙面向左流转。停下后画面静止。
- [ ] 单元：用 30、60、144 三种帧率步长模拟，稳定时间一致，误差在 10% 以内。四档系数各测一次。
- [ ] 实机：探针回放一次鼠标横扫，无跳变、无穿帮。档位设为关闭时相机位移为 0，其他操作不受影响。鼠标停止后 500 毫秒内画面静止。
- [ ] 性能：指标是帧率和输入到上屏的延迟。探针是 `probe fps --scenario sweep` 与 `probe input`。基线是 S33。失败线是低于 55 FPS，或大于等于 50 毫秒。
- 评审门：手感由操作者试过才算。
- pstack：Feature、benchmark-checklist。

#### S35 漫游

- [ ] 依赖：S34、S40。分支 `s35/roam`，自 `main`。
- [ ] 只改：`web/src/wall/input.ts`、`web/src/wall/camera.ts`、`web/src/wall/pick.ts`
- [ ] 唯一改动：滚轮、触控板横向滑动、按住左键拖拽都能让墙面沿环向转动，带惯性。拖拽与点击以 5 像素的位移阈值区分。
- [ ] 可见结果：三种输入都能转墙。轻点仍然直接播放。
- [ ] 单元：惯性衰减与帧率无关。阈值判定。
- [ ] 实机：拖拽不会误触发播放。轻点会播放。
- [ ] 性能：指标是拖拽期间的帧率和输入延迟。探针是 `probe fps --scenario drag`。基线是 S34。失败线是低于 55 FPS，或大于等于 50 毫秒。
- 评审门：合并前操作者试拖拽。
- pstack：Feature。
- 实现说明（2026-12-22）：S35 仍不勾选；S43 分支的 `f8c616c` 仅按评审反馈补齐拖拽、滚轮、横向触控板、5px 阈值与惯性子集供一并试玩，完整漫游切片仍按原依赖另行验收。

#### S36 多层纵深、悬停与自动漫游

- [ ] 依赖：S35、S42、S41。分支 `s36/depth-hover`，自 `main`。
- [ ] 只改：`web/src/wall/layers.ts`、`web/src/wall/hover.ts`、`web/src/wall/autoroam.ts`、`web/src/wall/backdrop.ts`
- [ ] 唯一改动：焦点卡、墙面、背景光三层的位移系数是 1.3、1.0、0.4。悬停的卡片朝鼠标倾斜，不超过 8°，并抬升，同时浮现"播放"和"下一首播放"。正在播放且 8 秒无输入时，墙面缓慢匀速流转，任意输入立即停止。另提供"跟随式"，封面随鼠标同向移动。系统开启"减少动态效果"时，关闭视差和自动漫游。
- [ ] 可见结果：三层以不同速度移动。悬停出按钮。放着不动 8 秒后墙自己转，动一下鼠标就停。
- [ ] 单元：8 秒计时与打断用假时钟测。系数表。
- [ ] 实机：悬停截图。等待自动漫游，并被输入打断。系统开启减少动态效果后，画面静止。
- [ ] 性能：指标是帧率。探针是 `probe fps --scenario hover`。基线是 S35。失败线是低于 55 FPS。
- 评审门：合并前操作者过目。
- pstack：Feature、tdd。

#### 播放

#### S40 取流与点播 ★

- [x] 依赖：S33、S20、S13。分支 `s40/stream-play`，自 `main`。
- [x] 只改：`server/src/http/stream.ts`、`server/src/playback/url-cache.ts`、`web/src/playback/audio.ts`、`web/src/api/stream.ts`、`web/src/wall/pick.ts`
- [x] 唯一改动：点一张可播放的卡片，它立即成为焦点。`POST /api/tracks/:id/stream` 取地址，`<audio>` 播放。地址缓存到过期为止。音频路径按 S03 的结论走直连或转发。
- [x] 可见结果：点一张卡，2 秒内出声。
- [x] 单元：地址缓存与过期。不可播放的歌被拒。
- [x] 实机：点 10 张不同的卡，每次都出声。点置灰卡不出声，并有提示。
- [x] 性能：指标是点选到出声。探针是 `probe app --scenario click-to-sound`，取点击时间戳到 `playing` 事件。基线是 S03 的起播耗时。失败线是 p95 大于 2 秒。
- 证据（2026-12-21）：分支 `s40/stream-play`，自 `main`。提交 `1906d63`（契约文档 `docs/interfaces/stream-play.md`，并在 `http-api.md`、`wall-live-data.md` 补取流路由与 `playable` 字段约定）、`5e14bc8`（地址缓存与取流路由）、`f08670c`（契约中播放控制器类型对齐）、`d8ea42f`（缓存测试 lint 修正）、`19d14de`（墙上曲目映射 `playable`）、`e15bdc1`（取流客户端、音频控制器与状态守卫）、`0409a18`（点卡聚焦、置灰封面着色、点选接线与提示）、`fd772d9`（`click-to-sound` 验证场景、特性文档与两张截图）。越界文件（不在原“只改”清单）：`server/src/index.ts`（挂载 `POST /api/tracks/:id/stream`）、`web/src/wall/data.ts` 与 `web/src/wall/layout.ts`（`WallTrack.playable` 字段与校验）、`web/src/wall/cards.ts`（`aGrey` 实例属性与着色器降饱和压暗）、`web/src/wall/scene.ts`（点击命中调 `setFocusAt` 并回传 `onPick`）、`web/src/App.tsx` 与 `web/src/app.css`（播放控制器接线、不可播放拦截、`.wall-notice` 提示与样式）、`web/src/wall/__fixtures__/tracks.ts`（夹具补 `playable`）、`docs/interfaces/**`、单测 `server/src/http/stream.test.ts`、`server/src/playback/url-cache.test.ts`、`web/src/api/stream.test.ts`、`web/src/playback/audio.test.ts`、`web/src/wall/pick.test.ts` 与既有单测夹具补 `playable`、项目验证 skill（`verify.mjs` 的 `click-to-sound` 场景、`features/stream-play.md`、`features/README.md`、`SKILL.md`、`artifacts/click-to-sound.png` 与 `artifacts/click-to-sound-unplayable.png`）。实现：地址缓存按「曲目 id + 请求音质」作键、纯内存、命中要求 `now() < expiresAt`、默认 256 条 FIFO 淘汰、已过期结果不写入；`POST /api/tracks/:id/stream` 按契约顺序处理（400 校验、404 曲目/适配器、422 不可播放不碰保险箱、401 未绑定、500 曲库/保险箱不可用、200 写缓存、502 兜底），凭证只在服务端内存；前端用隐藏 `<audio data-mfr-audio>` 播放，取流 `url` 原样赋给 `audio.src`（按 S03 结论直连，封面才走 `/api/cover` 代理），`playing`/`ended`/`error` 驱动 `playback:state`，新点击用 token 覆盖在途取流；不可播放卡在着色器中降饱和到灰度并压暗，点击只聚焦、不发请求，并显示 `该歌曲不可播放`，2.5 秒后自动消失。单元：`npm run check` 退出 0（vitest 307 通过 / 10 跳过，Python 82，Node 28），新增 38 个测试：缓存 7（命中、音质分键、过期删除、过期不写入、FIFO 淘汰、清空与容量）、取流路由 14（200 形状、同曲同音质缓存命中不再调适配器、不可播放 422 不访问保险箱与适配器、未知曲目 404、非法请求 400、曲库/保险箱损坏 500、未绑定 401、无适配器 404、适配器错误映射 401/422/429/502 与未知错误 502、凭证不泄露）、取流客户端 4、音频控制 9（`playing` 转播放、失败文案、媒体错误、结束回 idle、竞态覆盖、`stop`/`dispose` 清理、状态守卫）、点选命中 3（曲目/补位/非法实例号）、墙数据 `playable` 解析 1。实机：`node .agents/skills/verify-aria/scripts/verify.mjs app --scenario click-to-sound` 在真实 Chrome 通过（`ok: true`，退出 0）：先用临时数据目录与 `MFR_DEV_FAKE_LOGIN=1` 假登录并导入 `qq:pl-commute`（`曲库共 3 首`），直测真实服务 `POST /api/tracks/qq%3Atr-1/stream` 返回 200 且键恰为 `url,expiresAt,quality`，同曲第二次返回相同 `url` 与 `expiresAt`（`realCacheHit: true`），`qq:tr-3` 返回 422 `unplayable`/`该歌曲不可播放`，`qq:tr-999` 返回 404 `trackNotFound`；随后以路由桩提供 12 首桩曲（11 可播、1 不可播，不可播卡封面为高饱和粉色 `#ff2d95`）与每首不同频率的 1.5 秒 WAV 音调，真实鼠标先点置灰卡：焦点立即变为该卡，`.wall-notice` 文本 `该歌曲不可播放` 且 `role=status`、`aria-live=polite`、可见并在 2556ms 后自动消失，期间 0 次取流请求、0 次 `playing`、0 次 `playback:state`、0 个音频元素，焦点卡画布色度 0；再点 10 张不同的可播卡：每次焦点立即更新、各发 1 次对应曲目取流请求、触发 `playing` 与 `playback:state` `playing`、音频 `currentTime > 0.02` 且未暂停，焦点卡画布色度 248 对比置灰 0，控制台无错误；截图 `artifacts/click-to-sound-unplayable.png` 与 `artifacts/click-to-sound.png`。性能：指标为点选到出声，取页面内画布 `pointerdown` 时间戳到媒体 `playing` 事件；10 次样本 423、305、151、153、164、121、112、198、129、141ms，p95 423ms（最近秩，10 个样本取最大值），低于 2 秒失败线；S03 基线约 WAV 154ms / FLAC 95ms，本场景声音由本地 data URL WAV 产生，前两次含 Chrome 音频输出首次预热。偏差：`probe app --scenario click-to-sound` 命令行探针在仓库中仍未实现，本切片在验证脚本内按同样定义在页面侧取时间戳并计算 p95；`?fixture=2000` 不挂播放控制器，点夹具卡只切换焦点不出声；不可播放卡的置灰与提示是叠加在 S33 墙面上的增补，已写入 `docs/interfaces/wall-live-data.md` 与 `features/stream-play.md`；本轮未跑 arena 跨厂商评审（`~/.agents/pstack-models.md` 各角色均为 `inherit-parent`，arena 不能运行）也未跑 interrogate（S40 无评审门，pstack 未要求）。已合并进 `main`：合并提交 `f57c9d8`（2026-12-21，S40 无评审门）。
- pstack：Feature、prove-it-works。听到声音才算，"没报错"不算。

#### S41 播放条与队列 ★

- [x] 依赖：S40、S32。分支 `s41/playbar-queue`，自 `main`。
- [x] 只改：`web/src/ui/playbar/**`、`web/src/playback/queue.ts`、`web/src/playback/controller.ts`
- [x] 唯一改动：底部悬浮播放条，含封面缩略图、歌名、歌手、可拖动的进度条与悬停时间、播放暂停、上一首、下一首、音量与静音。队列是当前范围内的全部可播放歌曲，从所点那首开始。一首结束自动下一首。
- [x] 可见结果：播放条上的信息与焦点卡一致。上一首和下一首可用。
- [x] 单元：队列导航，首尾循环。
- [x] 实机：拖动进度条，听到的位置跟着变。
- [x] 性能：指标是跳转完成时间。探针是 `probe app --scenario seek`，取拖动时间戳到 `seeked` 事件。基线是 S40 的起播耗时。失败线是大于 200 毫秒。
- 证据（2026-12-21）：分支 `s41/playbar-queue`，自 `main`（`2a5ac78`）。提交 `f338a89`（契约 `docs/interfaces/playbar-queue.md`）、`023314f`（纯队列模型）、`81008a6`（队列感知控制器）、`156f456`（播放条与焦点同步）。越界文件（不在"只改"清单）：`web/src/App.tsx` 与 `web/src/app.css`（播放控制器接线、`playback:state` 同步焦点、提示上移避让播放条）、`web/src/ui/focusbar/focusbar.css`（信息条上移）、`docs/interfaces/**`、项目验证 skill（`verify.mjs` 的 `playbar` 场景、`features/playbar-queue.md`、`features/README.md`、`SKILL.md`、`artifacts/playbar.png`）。实现：`queue.ts` 纯函数只保留 `playable` 曲目、按起点旋转、首尾循环；`controller.ts` 复用 S40 音频传输，状态快照含播放/暂停/音量/静音/队列位置，`ended` 自动下一首并循环；`PlayBar.tsx` 只读状态并调用方法，拖动进度条时先本地更新、抬手才提交一次 `seek`，方向键左右各跳 5 秒；播放条曲目与焦点卡、信息条一致，上一首/下一首与自动续播会转动墙面。单元：`npm run check` 退出 0（vitest 335 通过 / 10 跳过，Python 82，Node 28），新增 `queue.test.ts` 与 `controller.test.ts`。实机：`verify.mjs app --scenario playbar` 在真实 Chrome 用临时数据目录与 `MFR_DEV_FAKE_LOGIN=1`，桩 5 首曲目（1 首不可播放）与 12 秒 WAV，读到 idle 播放条 `未播放`、上下一首禁用、进度条与时长 `00:00`、♪ 占位，点首张可播放卡后标题/歌手/封面与焦点卡一致、进度条 `max 12000`、时长 `00:12`、音频在播；上一首/下一首走完 6 步（含末首回首、首首回末）每步换曲、转墙、各发一次取流请求且三处信息一致；暂停保位与恢复、悬停时间 25%/50% 命中、5 次拖动（拖动中不 seek 不跳变、抬手提交）、静音与音量 40%、自动续播含循环均通过；播放条在信息条下方无重叠、落在视口内；`?fixture=2000` 视图不渲染播放条；控制台无错误，截图 `artifacts/playbar.png`。性能：拖动到 `seeked` 的 p95 与 max 均为 12ms（失败线 200ms）。评审发现并修复：播放条进度条与拖动圆点原用绿色渐变发光，与操作者此前在 S31、S33 两次要求的"绿色太丑、改细长白色玻璃条"冲突，改回与信息条一致的白色玻璃，播放按钮与音量滑块保留主题色；验证脚本把 512KB 的 base64 音频 src 写进结果 JSON（输出 506KB），而该字段未参与断言，截断为前 48 字符后输出降到 6KB。偏差：`probe app --scenario seek` 未单独实现，跳转延迟由 `playbar` 场景内的页面侧探针（捕获期 `pointerup` 到 `<audio>` 的 `seeked`）测量；`?fixture=2000` 无播放控制器故不渲染播放条；进度条自 S40 起为本地桩音频，真实取流播放仍由 S40 覆盖；本轮未跑 interrogate（额度原因沿用此前状态），停在合并前评审门等操作者过目。
- 评审门：合并前操作者过目。
- pstack：Feature。

#### S42 队列面板与下一首播放

- [ ] 依赖：S41。分支 `s42/queue-panel`，自 `main`。
- [ ] 只改：`web/src/ui/queue/**`、`web/src/playback/queue.ts`
- [ ] 唯一改动：右侧队列面板列出当前队列，正在播放的高亮，点任意一首即切换。卡片和队列项都能"下一首播放"。播放条加队列按钮。播放条、焦点卡、队列面板三处的歌曲信息与进度一致。
- [ ] 可见结果：点播放条的队列按钮打开面板。点其中一首，立即切过去。
- [ ] 单元："下一首播放"的插入规则。
- [ ] 实机：脚本同时读三处的歌名与时间，断言一致。
- [ ] 性能：指标是进度刷新时的帧率。探针是 `probe fps --scenario playing`。基线是 S41。失败线是低于 55 FPS。
- 评审门：合并前操作者过目。
- pstack：Feature。

#### S43 切歌动画

- [x] 依赖：S41、S32。分支 `s43/focus-animation`，自 `main`。
- [x] 只改：`web/src/wall/transition.ts`
- [x] 唯一改动：换焦点时，新焦点卡从原位平滑移动到焦点位，原焦点卡回到墙内。总时长不超过 600 毫秒，期间焦点卡始终完整可见。
- [x] 可见结果：点下一首时卡片平滑换位，没有闪跳。
- [x] 单元：插值曲线与时长。
- [x] 实机：连切 20 次，逐帧截图抽查，无遮挡、无穿帮。
- [x] 性能：指标是动画时长和期间的帧率。探针是 `probe app --scenario switch`。基线是无动画。失败线是大于 600 毫秒，或期间低于 55 FPS。
- 证据（2026-12-22）：分支 `s43/focus-animation`，提交 `13a4d23`（权重与角度过渡、卡片/封面/音符/轮廓/暗化/标签共用时间轴、连续打断与减少动态效果）、`6622dd4`（隔离端口、实机场景、特性文档与六帧联系表），本提交记录评估；停在合并前评审门，未合并 `main`。越界文件（不在原"只改"清单）：`cards.ts`、`labels.ts`、`material.ts`、`scene.ts`、`vite.config.ts`、`tests/e2e/lib/run-dev.mjs`、接口契约与项目验证 skill。实现用 520ms 三次缓入缓出和每卡 0–1 权重：墙转与暗化中心走最短角插值，新旧权重交叉，缩放/前移随权重，纵向用 `1-(1-w)^2` 归位；最多四枚冷蓝轮廓按权重降序跟随，标签用同一几何和遮挡检测。连续换焦点先快照当前旋转、权重与亮度角，再从画面现状继续；`prefers-reduced-motion` 直接落终态。`focusVisible` 检查权重最大的当前视觉焦点，等权时保留先显示的旧焦点。几何验证先暴露了线性纵向归位在 50% 进度时把下一行卡片裁出上缘（20 次中 121 个失败帧），二次归位曲线经 2000 卡逐行扫描后把最坏投影从 1.2357 降到 0.8825，实机失败归零。单元：`npm run check` 退出 0（vitest 349 通过 / 10 跳过，Python 82，Node 28），新增 `transition.test.ts` 6 例。实机：用空闲端口 5174/8788 与 `verify.mjs app --scenario focus-animation` 打开 `?fixture=2000&probe=1`，真实 Chrome 连切 20 次全部收敛，最长 527ms，1493 个动画帧采样得 141.9 FPS，`visibilityFailures: 0`，六格联系表 `artifacts/focus-animation.png` 显示 0/20/40/60/80/100% 附近的新旧卡、轮廓与暗化连续，无闪跳或裁切；随后以 120ms 间隔打断 5 次，检测到 5 次进度续接，最终 523ms 收敛且可见性失败为 0；减少动态效果重载后单次切换 `transitioning: false`、`progress: 1`、`durationMs: 0`、最终轮廓与卡片均可见。回归：`focus-card.mjs` 通过（140.2 FPS，中心/侧边亮度 117.05/48.97）；`playbar` 场景通过（跳不可播、首尾回绕、自动下一首与拖拽均通过，seek p95/max 13ms）。播放条脚本原用相邻卡标签定位点击，焦点卡按 S43 纵向居中后会正确遮住该标签，故改为点击中央可见焦点卡并相应重排队列断言，仍覆盖原路径。偏差：计划里的 `probe app --scenario switch` 命令行未实现，沿用现有 `?probe=1` 探针与项目验证场景；本轮未做跨厂商 interrogate。
- 操作者评审后修订（2026-12-22，代码提交 `f8c616c`，未合并 `main`）：点击动画改为顺序交接，前半段旧焦点退回、后半段新焦点归位，任一时刻最多一张放大卡和一枚轮廓，删除波纹；墙面支持拖拽、横向触控板与竖向滚轮并带惯性，5px 内仍是点击，松手停稳后只沿最短方向走一次 520ms 归位过渡；播放进度只在 `trackId` 切换时同步墙面，暂停/跳转/时间更新不再抢回焦点。最终 `npm run check` 通过（vitest 357 通过 / 10 跳过，Python 82，Node 28）；`wall-roam.mjs` 逐帧证实点卡 `transitionRuns=1`、旋转无反向、停稳 180ms 后角度/焦点/事件数不变，持续拖拽 135.21 FPS；`focus-animation` 20 次切换最长 532ms、`visibilityFailures=0`、119.7 FPS；`playbar` 播放中拖墙后焦点保持漫游结果、音频继续前进 2381ms。
- 操作者评审后修订（2026-12-22，鼠标滑动动画优化，代码提交 `3b08f09`，未合并 `main`）：把原先“松手后 180ms 指数衰减，停稳再走 520ms 过渡”的两段式交接改为单一连续磁吸过程。拖动仍直接跟手，标签投影合并到 rAF；释放速度改为最近 90ms 采样最小二乘拟合并夹在 ±16 列/秒；以 `current + velocity / omega` 预测目标列，用 `omega=7.5` 的临界阻尼弹簧解析积分同时完成滑行减速、最短方向对齐、目标卡放大与描边，焦点权重在 280ms 内 smoothstep 升到 1，到位后直接 `setFocusAt(target, false, false)` 提交并只派发一次 `wall:focuschange`，不启动第二段 520ms 过渡。点击卡片、方向键与探针换焦点仍保留原 520ms 单次过渡；滚轮每次直接旋转并按剩余弹簧速度混合后重新发射；磁吸途中再次按住会冻结墙面、取消弹簧与预览，再由拖动或点击接管；减少动态效果仍直接落位。新增探针 `roamPhase/roamTargetIndex/roamFocusWeight/roamVelocity`。验证：`wall-roam.mjs` 通过，磁吸期间 `transitioning=false`、`springFocusRamp=true`、`noTransitionDuringSpring=true`、`stableAfterSettle=true`，按住打断 `frozenWhileHeld=true` 且继续拖动后只提交 1 次，横纵滚轮均 `magneticSettling=true`，持续拖拽 `223` 帧 / `1688ms` = `132.14` FPS（失败线 55）；`focus-animation` 20/20 切换最长 `548ms`、`visibilityFailures=0`、`125.4` FPS，点卡仍 `transitionRuns=1`；`npm run check` 退出 0（Vitest 362 通过 / 10 跳过，Python 82，Node 28）。本轮为保留操作者正在使用的预览进程，以 `MFR_REUSE_DEV=1` 复用 5174/8788 开发树跑 `wall-roam.mjs` 与 `focus-animation`；需要独立假登录数据的旧场景本轮未重启，相关播放与点击路径未改动，沿用前轮证据。
- 操作者评审后修订（2026-12-22，输入与生命周期加固，代码提交 `b3a3423`，未合并 `main`）：保持既有临界阻尼磁吸算法与 520ms 单次点击过渡不变，补齐容易让手感“抢回去”或拖成半完成状态的边界。新增纯函数 `shouldFocusPlaybackTrack` 与方向键归属判断：新曲目及同曲显式重试的新 `loading` 会重新聚焦，同一曲目的进度、暂停/恢复、试听跳转和音量快照不抢回墙面焦点；输入框、滑块、可编辑控件、组合键与打开的对话框保留方向键语义。场景动态监听 `prefers-reduced-motion`，运行中切到减少动态会立即落位；窗口失焦结束拖拽并安全归位；指针移动/抬起/取消只接受活动 `pointerId`，`pointerup` 应用最后一段坐标增量；无轨道墙松手不把填充卡当焦点；磁吸预览权重随弹簧同步更新焦点几何。验证：`npm run check` 退出 0（Vitest 376 通过 / 10 跳过，Python 82，Node 28，typecheck 与 lint 通过）；复用 5174/8788 的 `wall-roam.mjs` 通过，释放速度 10.818 列/秒、预测目标 22、持续拖拽 `242` 帧 / `1674ms` = `144.6` FPS，窗口失焦、外来指针、末段坐标、键盘隔离、动态减少动态、空墙与滚轮断言全部通过，控制台错误 0；`focus-animation` 20/20 收敛、最长 `528ms`、`visibilityFailures=0`、1492 帧 `142.1` FPS，连续打断 5 次且最终 `526ms`，减少动态 `durationMs=0`；在独立临时副本 5175/8789 完整复跑 `playbar`，键盘隔离六项全过，播放中漫游焦点 3→2→2、角度 0→25→0、释放 `settling` 到 `idle` 且音频继续前进 2292ms，同曲 `qq:pb-4` 失败后漫游 4→2 再重试恢复 4 并继续播放，seek p95/max 14ms，自动下一首 2/2，控制台错误 0。预览进程、分支与未合并状态均保留。
- 操作者评审后修订（2026-12-22，待点击手势归属，代码提交 `5638964`，未合并 `main`）：修复主指针已经按下、尚未跨过 5px 拖拽阈值时，其他输入接管墙面后原手势仍可能在松手时再次点卡的竞态。`pointerup` 仅在抬起目标仍是画布时执行拾取，抬起落在播放条、弹窗或其他覆盖层会按取消处理，不隔层射线命中；被墙面接受的普通方向键或有效滚轮会先取消该待点击手势，之后松手不覆盖键盘/滚轮选择，也不额外派发 `wall:focuschange`。`wall-roam.mjs` 新增 `pendingClickCanceledByKey`、`overlayReleaseIgnored`、`pendingClickCanceledByWheel` 三组实机断言，遮罩用例先通过可见卡片投影点确认确实覆盖可命中卡。验证：复用 5174/8788 复跑通过，释放速度 11.064 列/秒、预测目标 22，持续拖拽 `237` 帧 / `1639ms` = `144.6` FPS；三组新断言与原有生命周期、输入隔离、动态减少动态、空墙断言全部通过，`consoleErrors=[]`；`npm run check` 退出 0（Vitest 376 通过 / 10 跳过，Python 82，Node 28，typecheck 与 lint 通过）。预览进程、分支与未合并状态均保留。
- 操作者评审后修订（2026-12-22，点击才放大，代码提交 `3c16d83`，未合并 `main`）：操作者要求“当鼠标点击某个专辑才放大”。删除漫游弹簧中的焦点权重与 280ms 权重斜坡，拖动、滚轮吸附、惯性滑行及减少动态落位始终以空权重渲染，保持普通卡片大小与无轮廓；磁吸到位后由 `parkRoamFocus` 精确对齐、更新焦点元数据并派发一次 `wall:focuschange`，不启动放大过渡。显式点击/轻点、方向键、探针 `setFocus()` 与播放同步换曲仍保留 520ms 单次放大归位过渡。探针移除 `roamFocusWeight`，保留 `roamPhase`、`roamTargetIndex`、`roamVelocity`。验证：`wall-roam.mjs` 通过，释放速度 9.0268 列/秒、预测目标 22、`focusParkedAfterRelease=true`、`focusEventsAfterRelease=1`、`noFocusDuringSettle=true`、`noTransitionDuringSpring=true`，持续拖拽 227 帧 / 1570ms = 144.6 FPS；3px 轻点移动期间不放大、松手只放大目标卡（target 51），真实点击目标 41 仍 `transitionRuns=1`、单方向、停稳后稳定；横向/纵向滚轮吸附后均 `focusParked=true`；减少动态拖拽 `parkedImmediately=true`；`focus-animation` 20/20 收敛、最长 527ms、`visibilityFailures=0`、1484 帧 141.2 FPS，连续打断 5 次最终 526ms，减少动态 `durationMs=0`，`consoleErrors=[]`；`npm run check` 退出 0（Vitest 374 通过 / 10 跳过，Python 82，Node 28，typecheck 与 lint 通过）。预览进程、分支与未合并状态均保留。
- 操作者评审后修订（2026-12-22，停靠卡即时放大，代码提交 `87953a9`，未合并 `main`）：修复拖动/滚轮停靠后点击同列卡会先空等约 260ms 才放大的问题。新增纯函数 `growFocusWeight`：无旧焦点且已对齐的点击走 `growInPlace`，用完整 520ms 从 0 平滑放大，首个动画帧即显示轮廓；需要转墙或已有旧焦点时仍保持顺序交接（前半旧卡退回、后半新卡归位），其他点击、拖动、滚轮和减少动态行为不变。验证：`wall-roam.mjs` 通过，停靠卡轻点 `outlineDelayMs` 从 264ms 降到 7ms（`fastOutline=true`、`outlineProgress≈0.000003`），释放速度 9.5578 列/秒、持续拖拽 264 帧 / 1827ms = 144.54 FPS，点击目标 41 仍 `transitionRuns=1`、单方向、稳定；`focus-animation` 20/20 收敛、最长 528ms、`visibilityFailures=0`、1496 帧 141.9 FPS，连续打断 5 次最终 524ms，减少动态 `durationMs=0`，`consoleErrors=[]`；`npm run check` 退出 0（Vitest 376 通过 / 10 跳过，Python 82，Node 28，typecheck 与 lint 通过）。预览进程、分支与未合并状态均保留。
- 跨会话协同修订（2026-12-22，外部焦点取消待点击手势，代码提交 `9331e7b`，未合并 `main`）：主指针已按下但尚未跨过 5px 拖拽阈值时，如果播放同步或其他外部调用经 `setFocusAt` 改变焦点，旧手势仍可能在随后松手时从新墙位重新点卡并覆盖外部选择。现在 `setFocusAt` 在入口取消未拖动的待点击手势，覆盖播放同步、探针 `setFocus` 与 `setAngle`；已经进入拖拽的手势不受此规则影响。`wall-roam.mjs` 新增 `pendingClickCanceledByFocus`：修复前同一场景产生 2 次焦点事件并抢回旧列，修复后目标从 31 切到 47 仅 1 次事件、过渡完成、松手不改变焦点与角度；复用 5174/8788 全场景通过，持续拖拽 144.55 FPS、`consoleErrors=[]`；`npm run check` 退出 0（Vitest 376 通过 / 10 跳过，Python 82，Node 28，typecheck 与 lint 通过）。预览进程、分支与未合并状态均保留。
- 操作者评审后修订（2026-12-22，高清封面与滑动修复，未合并 `main`）：操作者反馈“画质太低了，我要高清的专辑画质，而且专辑墙也卡住了”。根因有两处：旧曲库保存的是 QQ `T002R300x300` 地址，而墙面原先只有 128px 单图集，放大后必然发糊；同时当时 `5173/8787` 预览运行的是缺少拖拽/滚轮实现的 `s46` 检出，所以操作者实际看到的墙会“卡住”，并非 `s43` 鼠标漫游代码失效。修复后 `GET /api/cover` 会按 `size` 把 QQ 地址中的 `T002R<宽>x<高>M` 改写为 `s → 300×300`、`l → 800×800`，非 QQ 地址原样透传，旧曲库无需重新导入；QQ 侧车新导入曲目也直接保存 800px。墙面改为 128px 基础图集（16×16，±20 列）始终随视野加载，加 256px 前景图集（13×5=65 槽，覆盖 ±6 列、5 行且关闭 mipmap）与当前焦点卡专属 800px hero 贴图；hero 在焦点稳定约 100ms 且权重超过 0.02 后启用，可复用已解码的大图，保留不可播放灰化/压暗并位于轮廓之下。拖动或磁吸期间暂停新增大图批次，停稳静默 100ms 后恢复；图片异步解码、图集 300ms 节流上传，焦点变化、重建或销毁会取消过期 hero 请求。验证：`wall-hd.mjs` 用 100 首旧 300px QQ 地址跑通，代理收到 small 102 / large 46 次，初始驻留 45 张前景高清图、`detailCoverFailed=0`；拖拽 30° 为 119 帧 / 1021ms = 116.56 FPS，滚轮回 0°，点击焦点 2 后 `heroCoverIndex=2`，`consoleErrors=[]`；`wall-sweep.mjs` 2000 卡 360° 扫描 450 帧 / 8000ms = 55.82 FPS（失败线 55）；`wall-roam.mjs` 拖拽 133.61 FPS 且全场景通过；`cover-loading.mjs` 加载期 141.19 FPS、稳态 143.99 FPS、输入延迟 p50 5.90ms / p95 6.54ms；`focus-animation` 20/20 收敛、136.4 FPS；`playbar` 键盘隔离、播放中漫游、失败后漫游再重试全过；`click-to-sound` 点击 10 张不同可播卡，p95 196ms；`modes-quality` 通过，各场景 `consoleErrors=[]`；`npm run check` 退出 0（Vitest 396 通过 / 10 跳过，Python 82，Node 28，typecheck 与 lint 通过）。新增 `docs/interfaces/wall-hd.md`、`features/wall-hd.md` 与 `wall-hd.mjs`，接口与验证文档同步。预览已改为从本工作树在 `5173/8787` 启动并复用 `s46` 数据目录：真实曲库 562 首 / 565 卡，已加载 62 张前景高清图、失败 0，焦点 hero 已启用；既有 `5173` Tabbit 标签页已刷新并保留。分支 `s43/wall-hd` 未合并 `main`。
- 操作者评审后修订（2026-12-22，隐藏单条进度条，未合并 `main`）：操作者要求“音乐进度条可以隐藏起来，当鼠标滑过后浮现进度条；另外进度条只做一条就可以”。删除 `FocusBar` 的播放状态订阅、百分比状态与 `.focusbar__progress` / `.focusbar__progress-fill`，焦点信息条只保留焦点描边和“歌名 - 歌手”。底部播放条把当前时间、唯一一条可拖动进度条与总时长放在 `.playbar__timeline`，默认 `opacity: 0`、`pointer-events: none`、下移 3px；鼠标移入 `.playbar`、进度条获得 `:focus-visible` 或处于拖动 `playbar--timeline-active` 时，以 180ms 过渡到 `opacity: 1`、`pointer-events: auto`、归位；移开且没有键盘焦点时收起。未使用 `:focus-within`，因为点击播放等按钮后残留焦点会让进度条粘住不消失。验证：`focus-card.mjs` 通过，`focusbarProgressAbsent: true`、`progressControlCount: 0`、140.7 FPS；`verify.mjs app --scenario playbar` 通过，初始/首次播放均为 `opacity: 0 / pointer-events: none`，移入播放条为 `1/auto`，移开回到 `0/none`，键盘聚焦进度条为 `1/auto`，每次拖动均保持时间轴激活；`progressControls` 为 `playbar: 1 / focusbar: 0 / total: 1`，5 次拖动 seek p95/max 均为 11ms，排队切歌、自动续播、播放中漫游、失败后重试和键盘隔离断言全部通过，`consoleErrors=[]`。真实 `5173` 曲库页（562 首 / 565 卡）刷新后复核隐藏、悬停、移开三态与计数一致。`npm run check` 退出 0（Vitest 396 通过 / 10 跳过，Python 82，Node 28，typecheck 与 lint 通过）。同步更新接口、验证 skill、特性文档、PRD 与两张实机截图；现有 `5173` 预览和原标签页保留。
- 操作者评审后修订（2026-12-22，底部整组默认隐藏，未合并 `main`）：操作者要求“最下面的都隐藏，只保留主题的专辑墙”。新增 `web/src/ui/bottomdock/BottomDock.tsx`、`bottomdock.css` 与 3 条阈值单测，把真实曲库页的 `FocusBar` 与 `PlayBar` 包成同一组；默认整层 `opacity: 0`、`pointer-events: none`、下移 18px，隐藏时播放条同样不接收指针，初始和点专辑起播后都只看到专辑墙。鼠标进入视口底边 12px 时整组以 200ms 淡入，离底部 188px 内保持显示，回到墙面超过 188px 后整组收起；触摸底边 `pointerdown` 也可呼出，窗口失焦或鼠标离开文档会收起。呼出后时间轴仍独立跟随播放条悬停 / `:focus-visible` / 拖动，不会随整组一起提前出现。键盘焦点由根节点 `focusin` / `focusout` 在下一帧核对 `:focus-visible` 并切换 `.bottom-dock--focus-visible`，拖动期间暂停按指针位置收起；没有使用 `.bottom-dock:has(...)`，因为对照测量发现该选择器即使夹具页未渲染底栏也会把墙从约 97 FPS 拉到约 59 FPS，改为普通类后恢复到约 144 FPS。最初 36px 呼出带会抢走底部专辑卡点击，`click-to-sound` 暴露出第 6 张卡焦点未变化且延迟 2048ms；收紧到 12px 后 10 张不同可播卡全部立即聚焦并出声，p95/max 208ms。验证：`playbar` 通过，`bottomDock` 初始 / 首次播放 `opacity=0 / pointer=none / timeline=0`，底边呼出 `opacity=1 / pointer=auto / timeline=0`，移回墙面再次 `0/none`，真实 Tab 键聚焦进度条时整组与时间轴临时显示，5 次拖动 seek p95/max 9ms，切歌、自动续播、播放中漫游、失败重试与键盘隔离全过；`focus-card.mjs` 通过，138.91 FPS；`modes-quality` 通过，续取、预取、循环 / 随机与音质降级全过；所有场景 `consoleErrors=[]`。真实 `5173` 曲库页（562 首 / 565 卡）用 Tabbit 刷新截图复核：默认只显示专辑墙，底边呼出整组且时间轴仍隐藏，移回墙面再次完全隐藏，原标签页保留。`npm run check` 退出 0（Vitest 399 通过 / 10 跳过，Python 82，Node 28，typecheck 与 lint 通过）。同步更新 PRD、接口契约、验证 skill 与特性文档。
- 操作者评审后修订（2026-12-22，高清前景层二次修订与鼠标批处理，未合并 `main`）：操作者要求“专辑封面的清晰度给我改成高清，还有鼠标移动的操作再次优化”。上一轮虽然取 800px 源图，但前景贴图仍被缩成 256px 图集；本轮改为 `THREE.DataArrayTexture` 分层纹理，65 层、每层 512×512，覆盖 ±6 列 × 5 行，着色器用 `sampler2DArray` 按卡的 `detailLayer` 取样并翻转 V 坐标；800px 图片用高质量缩放写入可复用离屏画布。像素缓冲与 GPU 存储延迟到第一张有效封面到达才分配，空墙、全占位和坏封面夹具不占约 68MB；高清上传节流 32ms，并以 `addLayerUpdate(slot)` 只增量上传变化层。焦点 hero 直接使用独立 800px 贴图，焦点稳定 24ms 且权重超过 0.02 即可请求，不再等前景层；最近 12 张已解码前景图进 LRU 并保护当前焦点，同索引在途请求复用解码结果，hero 独立取图成功也回写前景层，失败索引不逐帧重试。鼠标输入改为读取 `PointerEvent.getCoalescedEvents()`，全部高频采样按各自时间戳记入上限 120 的窗口并用于 90ms 最小二乘释放速度；位移累加到 `pendingDragRadians` 后在下一 rAF 一次性提交旋转与标签投影，手势期间固定 `radiansPerPixel`（松手末段位移同样沿用该值），空焦点权重共用不可变 Map 并跳过无变化的焦点矩阵上传；`RELEASE_STALE_MS=64ms` 让拖完按住不动再松手不再误甩。验证：`wall-hd.mjs` 在隔离端口通过，代理 small 102 / large 47 次，初始 45 张前景高清驻留、`detailCoverFailed=0`，拖拽 98 帧 / 834ms = 117.58 FPS，滚轮回 0°，点击焦点 2 后 `heroCoverIndex=2`，`consoleErrors=[]`；`wall-roam.mjs` 全场景通过，释放初速 12.3734 列/秒、预测目标 22、`settlingPeakVelocity=11.9641`、`settlingMs=792`、持续拖拽 201 帧 / 1479ms = 135.90 FPS，`coalescedBatching` 5 个采样 / 1 个提交帧 / `deferredUntilFrame=true`，`consoleErrors=[]`；惰性分配后 `wall-sweep.mjs` 2000 卡 360° 扫描 482 帧 / 8000ms = 59.94 FPS（失败线 55），`cover-loading.mjs` 加载期 143.05 FPS、稳态 144.00 FPS、输入延迟 p50 1.60ms / p95 5.72ms，`focus-card.mjs` 138.90 FPS，均无控制台错误。真实 `5173` 曲库页刷新后为 562 首 / 565 卡，基础层已加载 197 张、512px 高清层 65/65 驻留、失败 0，当前焦点与 hero 同为 22，截图清晰且无控制台错误。`npm run check` 退出 0（Vitest 400 通过 / 10 跳过，Python 82，Node 28，typecheck 与 lint 通过）。同步更新 `docs/interfaces/wall-hd.md`、`docs/interfaces/README.md`、`docs/interfaces/wall-roam.md`、验证 skill 与 `wall-roam.mjs`；`package.json` 的临时 `--bypass-lock` 已恢复。现有 `5173` 预览与 Tabbit 标签页保留，分支 `s43/wall-hd` 未合并 `main`。
- 评审门：合并前操作者过目。
- pstack：Feature。

#### S44 随机选一首

- [ ] 依赖：S43、S24。分支 `s44/random-pick`，自 `main`。
- [ ] 只改：`web/src/ui/focusbar/**`、`web/src/playback/random.ts`
- [ ] 唯一改动：焦点卡下方放"随机选一首"。从当前筛选范围内的可播放歌曲里随机取 1 首，不与当前歌曲重复，除非只有 1 首。墙面流转使它进入焦点位，随即开始播放。
- [ ] 可见结果：每点一次，墙转到另一张卡并开始播放。
- [ ] 单元：随机源可注入。规则覆盖排除不可播放、排除当前、范围等于筛选结果。
- [ ] 实机：连点 10 次，每次都聚焦并播放。用固定种子的随机源验证结果不重复。
- [ ] 性能：指标是点击到动画开始。探针是 `probe app --scenario random`。基线是 S43。失败线是大于等于 50 毫秒。
- 评审门：合并前操作者过目。
- pstack：Feature、tdd。

#### S45 播放失败处理

- [ ] 依赖：S41。分支 `s45/play-failure`，自 `main`。
- [ ] 只改：`web/src/playback/failure.ts`、`web/src/ui/notice.ts`
- [ ] 唯一改动：取流失败或歌曲不可播放时，自动跳到下一首并弹出提示。连续失败 5 首则暂停，提示检查账号或网络。
- [ ] 可见结果：遇到失效的歌，看到提示并自动跳过。连坏 5 首后停下。
- [ ] 单元：失败计数策略是纯函数的状态机。先写测试，再实现。
- [ ] 实机：假适配器注入连续失败，第 6 首不出声并看到提示。注入单首失败，自动跳到下一首。
- [ ] 性能：指标是出错到提示出现的时间。探针是 `probe app --scenario fail-notice`。基线为空，此前没有这条路径。失败线是大于 300 毫秒。
- pstack：Feature、tdd。

#### S46 播放模式、音质、预取与过期重取

- [x] 依赖：S41、S40。分支 `s46/modes-quality`，自 `main`。
- [x] 只改：`web/src/playback/mode.ts`、`web/src/playback/url-cache.ts`、`server/src/http/stream.ts`、`web/src/ui/playbar/**`
- [x] 唯一改动：播放模式分列表循环、单曲循环、随机，默认列表循环，播放条加模式按钮。音质默认"自动"，取账号权益内的最高音质。手动指定的音质不可用时自动降级，只提示一次。当前曲目结束前 5 秒预取下一首的地址。地址过期自动重取。不缓存完整音频文件。
- [x] 可见结果：播放条多一个模式按钮。歌与歌之间没有因为取地址而出现的空档。
- [x] 单元：模式切换。用假时钟测预取触发点和过期重取。
- [x] 实机：开发开关让服务端返回已过期的地址，播放不中断。音质设为超出权益，出现一次降级提示。
- [x] 性能：指标是曲目间隙。探针是播放日志，取 `ended` 到下一首 `playing`。基线是 S41。失败线是大于 1 秒。
- 证据（2026-12-22）：分支 `s46/modes-quality`，自 `main`（`57d6ebd`），未合并。提交 `2647666`（模式、地址缓存、音质降级、预取与续取，以及播放条按钮/选择器）、`6bea0df`（`modes-quality` 浏览器场景与截图），本提交记录契约和证据。越界文件（不在原"只改"清单）：`web/src/playback/controller.ts`（单状态所有者持有模式、质量、缓存、预取计划与刷新定时器）、`web/src/api/stream.ts`（显式音质请求体）、`web/src/App.tsx`（降级提示去重）、对应单元与 `server/src/http/stream.test.ts`、`docs/interfaces/**`、项目验证 skill（`verify.mjs`、`features/playback-modes-quality.md`、`artifacts/modes-quality.png`）。实现：`mode.ts` 用纯函数规定 `list → one → shuffle → list`，单曲循环只在自然结束时重播，手动下一首仍前进，随机从非当前候选中抽取；`url-cache.ts` 只保存地址、过期时间和获取时间，默认 128 条且仅在内存，按 `min(5 秒, ttl/5)` 提前失效；控制器统一共享在途取流、末 5 秒按已确定的自动下一首预取、到期前换源保留位置与播放/暂停状态，刷新失败时在原地址尚未到期前短重试，媒体 `error` 先强制重取；`server/src/http/stream.ts` 只对显式音质的 `unplayable` 逐档降级并按请求音质缓存结果；播放条新增模式按钮与 `auto/standard/high/lossless/hires` 选择器；`App.tsx` 对同一降级文案去重。单元：`npm run check` 退出 0（Vitest 357 通过 / 10 跳过，Python 82，Node 28，typecheck 与 lint 通过），新增 `mode.test.ts`、`url-cache.test.ts`，`controller.test.ts` 覆盖模式、假时钟预取/续取、媒体错误与一次降级，`server/src/http/stream.test.ts` 覆盖降级链与缓存。实机：`node .agents/skills/verify-aria/scripts/verify.mjs app --scenario modes-quality` 通过，短地址续取 2 次且 `srcChanged=true`、`stayedPlaying=true`、`advanced=true`；末 5 秒预取下一首 1 次，`ended → playing` 为 166ms（失败线 1000ms），结束后请求数仍为 1；单曲循环重播同曲且不重复取流；随机模式 `qq:mq-2 → qq:mq-1` 并同步焦点；选择无损但桩返回高品时只出现 1 次降级提示，位置保留，下一首仍请求无损且不重复提示；控制台错误 0，截图 `artifacts/modes-quality.png`。回归：`playbar` 通过，缓存命中步骤为 0 次取流，拖动到 `seeked` 的 p95/max 为 13ms；`click-to-sound` 通过，10 张不同卡均出声，p95/max 为 535ms。偏差：计划中的 `probe app --scenario random`/`fail-notice` 未单独实现，改用浏览器场景内媒体与取流日志；实机到期与降级用 Playwright 路由桩模拟平台返回，服务端真实降级链由单测覆盖；未缓存完整音频，进程退出即丢弃地址缓存。停在合并前评审门，未合并 `main`。
- pstack：Feature、tdd。

#### S47 凭证失效、续期与解绑

- [ ] 依赖：S21、S45、S22。分支 `s47/relogin`，自 `main`。实机框需要操作者扫码。
- [ ] 只改：`server/src/auth/renew.ts`、`server/src/auth/accounts.ts`、`server/src/http/accounts.ts`、`web/src/ui/account/**`
- [ ] 唯一改动：接口返回未登录或已过期时，账号标记"需要重新登录"，暂停播放并提示，该平台的歌曲置灰，曲库与设置保留。重新扫码后恢复。平台支持时在后台自动续期。解绑要二次确认，确认框写明会移除该平台的歌曲与缓存，确认后删除凭证及相关数据。
- [ ] 可见结果：凭证失效后顶部出现提示，歌变灰。重新扫码后一切恢复。
- [ ] 单元：账号状态的迁移。
- [ ] 实机：开发开关使凭证失效，提示出现，歌曲置灰。重新扫码后恢复，曲库没变。解绑一个平台，`data/` 下它的凭证与歌曲被删，另一个平台不受影响。
- [ ] 性能：指标是失效到提示出现的时间。探针是 `probe app --scenario relogin-notice`。基线为空。失败线是大于 300 毫秒。
- 评审门：解绑不可逆，合并前操作者确认。
- pstack：Feature。

#### 系统

#### S50 持久化与启动恢复

- [ ] 依赖：S41、S23、S34。分支 `s50/persistence`，自 `main`。
- [ ] 只改：`server/src/state/**`、`server/src/http/state.ts`、`web/src/state/persist.ts`
- [ ] 唯一改动：曲库元数据、已选歌单、筛选条件、设置、上次的队列与播放位置由本地服务统一持久化，启动时一次请求取回。启动后不自动播放。
- [ ] 可见结果：关掉再打开，回到上次的墙、焦点和进度，处于暂停。
- [ ] 单元：快照往返。损坏的状态文件回退到默认值。
- [ ] 实机：播到 1 分钟时关闭标签页。重开后焦点、墙面角度、进度一致，且没有自动播放。
- [ ] 性能：指标是启动到画面恢复。探针是 `probe app --scenario restore`，取 `navigationStart` 到墙渲染完成。基线是 S33 的冷加载。失败线是大于 1.5 秒。
- pstack：architect、Feature、principle-make-operations-idempotent。architect 定哪些状态存服务端，哪些留在浏览器。

#### S51 封面磁盘缓存

- [ ] 依赖：S33、S31。分支 `s51/cover-cache`，自 `main`。
- [ ] 只改：`server/src/cache/**`、`server/src/http/cover.ts`
- [ ] 唯一改动：封面经本地服务代理并落盘，按最近最少使用淘汰，默认上限 500MB。墙改走代理。
- [ ] 可见结果：第二次打开时，封面立刻出现。
- [ ] 单元：淘汰顺序与超限触发。
- [ ] 实机：断网后重启，曲库与封面仍在。上限设为 50MB 并导入足量封面，缓存目录不超过 50MB。
- [ ] 性能：指标是缓存命中的延迟。探针是 `curl -w` 的计时。基线是 S31 的透传。失败线是命中比透传还慢。
- pstack：Feature、tdd。

#### S52 画质档位

- [ ] 依赖：S36、S50。分支 `s52/quality-tiers`，自 `main`。
- [ ] 只改：`web/src/wall/quality.ts`、`web/src/state/settings.ts`
- [ ] 唯一改动：高、中、低三档设置。低档行数降为 3，关闭除视差外的动效。中档与高档在本期表现相同。倒影、景深、泛光的开关预留给 S72。
- [ ] 可见结果：切到低档，墙变成 3 行，切歌不再有动画。
- [ ] 单元：档位到参数的映射。
- [ ] 实机：三档各切一次，参数与映射表一致。
- [ ] 性能：指标是三档各自的帧率。探针是 `probe fps --scenario sweep --tier low`。基线是 S36 的标准档。失败线是低档不比高档快，或高档低于 55 FPS。
- pstack：Feature、benchmark-checklist。

### M2 体验完善

这一组的切片会随 M0 和 M1 的实测结果修订。开工前先核对依赖。

#### S60 歌词

- [ ] 依赖：S41、S20。分支 `s60/lyrics`，自 `main`。
- [ ] 只改：`server/src/http/lyrics.ts`、`web/src/ui/lyrics/**`
- [ ] 唯一改动：`GET /api/tracks/:id/lyrics`。歌词层逐行滚动高亮，当前行居中。播放条加歌词开关，`L` 键先在本切片内接上，完整的快捷键在 S63。无歌词或纯音乐显示"暂无歌词"。
- [ ] 可见结果：播放有歌词的歌，当前行高亮并居中。
- [ ] 单元：按播放时间找当前行。
- [ ] 实机：有歌词的歌逐行高亮。纯音乐显示"暂无歌词"。
- [ ] 性能：指标是歌词滚动时的帧率。探针是 `probe fps --scenario lyrics`。基线是 S41。失败线是低于 55 FPS。
- 评审门：合并前操作者过目。
- pstack：Feature。

#### S61 歌词完整版

- [ ] 依赖：S60。分支 `s61/lyrics-full`，自 `main`。
- [ ] 只改：`web/src/ui/lyrics/**`
- [ ] 唯一改动：点任意一行，跳到对应时间。平台提供时，原文与翻译双语显示。字号可调。
- [ ] 可见结果：点一行歌词，播放位置跟着跳。
- [ ] 单元：行到时间的映射。
- [ ] 实机：点一行后，音频在 200 毫秒内跳转。
- [ ] 性能：指标是跳转完成时间。探针是 `probe app --scenario lyrics-seek`。基线是 S41。失败线是大于 200 毫秒。
- 评审门：合并前操作者过目。
- pstack：Feature。

#### S62 设置弹窗

- [ ] 依赖：S50、S52、S47、S51、S34。分支 `s62/settings`，自 `main`。
- [ ] 只改：`web/src/ui/settings/**`、`web/src/state/settings.ts`
- [ ] 唯一改动：顶栏的"设置"打开居中弹窗，分视觉、播放、账号、存储、关于五组。接到已有设置项。视觉组有视差强度与模式、画质档位、自动漫游开关。播放组有音质、默认播放模式、隐藏不可播放歌曲、启动时刷新曲库。账号组有已绑定账号、重新登录、解绑。存储组有缓存占用、缓存上限、清理封面缓存。关于组有版本与免责声明。
- [ ] 可见结果：每个开关改了立刻生效，重开应用后仍在。
- [ ] 单元：设置的读写与默认值。
- [ ] 实机：逐项改一遍，对应行为变化，重启后保留。免责声明可见。
- [ ] 性能：指标是打开弹窗到可交互的时间。探针是 `probe app --scenario settings-open`。基线为空。失败线是大于 300 毫秒。
- 评审门：合并前操作者过目。
- pstack：Feature。

#### S63 快捷键

- [ ] 依赖：S41、S44、S60、S62。分支 `s63/hotkeys`，自 `main`。
- [ ] 只改：`web/src/ui/hotkeys.ts`
- [ ] 唯一改动：空格是播放暂停。左右箭头是上一首和下一首。上下箭头是音量减和增。`L` 是歌词开关。`R` 是随机选一首。`F` 是全屏。`Esc` 关闭当前面板。焦点在输入框内时，快捷键不生效。
- [ ] 可见结果：不碰鼠标能完成播放、切歌、开关歌词。
- [ ] 单元：按键到动作的映射表。输入框聚焦时被忽略。
- [ ] 实机：逐键按一遍。焦点在搜索框内时，按空格不触发播放。
- [ ] 性能：指标是按键到动作的时间。探针是 `probe app --scenario hotkey`。基线为空。失败线是大于 50 毫秒。
- pstack：Feature、tdd。

#### S64 自动降级

- [ ] 依赖：S52、S11。分支 `s64/auto-degrade`，自 `main`。
- [ ] 只改：`web/src/wall/quality.ts`、`web/src/lib/probe/**`
- [ ] 唯一改动：连续 3 秒平均帧率低于 45 时，自动降一档并提示。用户手动改回后不再自动降，直到下次启动。
- [ ] 可见结果：人为压低帧率后，出现"已切换到低画质"的提示。
- [ ] 单元：用假的帧率序列测降档判定。
- [ ] 实机：探针注入限帧，3 秒后看到降档提示。手动改回后不再自动降。
- [ ] 性能：指标是从掉帧到降档的延迟。探针是注入帧率序列。基线为空。失败线是大于 4 秒。
- pstack：Feature、tdd、benchmark-checklist。

#### S65 2D 回退

- [ ] 依赖：S52、S64。分支 `s65/fallback-2d`，自 `main`。
- [ ] 只改：`web/src/wall/fallback2d.tsx`、`web/src/app/**`
- [ ] 唯一改动：WebGL2 不可用或帧率极低时，切到 2D 网格视图，保留全部播放功能。
- [ ] 可见结果：在禁用了 WebGL 的浏览器里打开，看到 2D 网格，能点歌播放。
- [ ] 单元：回退条件的判定。
- [ ] 实机：以禁用 WebGL 的方式启动浏览器，跑一遍点播、上一首、下一首、队列。
- [ ] 性能：指标是 2D 视图的滚动帧率。探针是 `probe fps --scenario scroll --view 2d`。基线为空。失败线是低于 55 FPS。
- 评审门：合并前操作者过目。
- pstack：Feature。

#### S66 曲库内搜索

- [ ] 依赖：S24。分支 `s66/search`，自 `main`。
- [ ] 只改：`web/src/ui/topbar/**`、`web/src/state/library.ts`
- [ ] 唯一改动：顶栏搜索框按歌名、歌手在本地曲库中即时过滤，结果实时重排墙面。清空搜索框，恢复原视图。
- [ ] 可见结果：输入歌手名，墙上只剩他的歌。
- [ ] 单元：匹配函数，含大小写与部分匹配。
- [ ] 实机：输入与清空各走一遍，卡片集合正确。
- [ ] 性能：指标是 2000 首下按键到重排开始的时间。探针是 `probe app --scenario search`。基线是 S24 的重排。失败线是大于等于 50 毫秒。
- 评审门：合并前操作者过目。
- pstack：Feature。

### M3 增强

#### S70 封面主色环境光

- [ ] 依赖：S36、S51。分支 `s70/ambient-color`，自 `main`。
- [ ] 只改：`web/src/wall/backdrop.ts`、`web/src/lib/dominant-color.ts`
- [ ] 唯一改动：从当前封面提取主色，作为背景光晕与播放条的着色。
- [ ] 可见结果：切到一张红色封面的歌，背景光晕与播放条泛红。
- [ ] 单元：主色提取用已知颜色的样本图测。
- [ ] 实机：连播三张主色不同的封面，截图比对。
- [ ] 性能：指标是提取耗时和帧率。探针是 `probe app --scenario recolor`。基线是 S36。失败线是提取大于 100 毫秒，或低于 55 FPS。
- 评审门：合并前操作者过目。
- pstack：Feature。

#### S71 频谱律动

- [ ] 依赖：S70、S03。分支 `s71/spectrum`，自 `main`。
- [ ] 只改：`web/src/playback/analyser.ts`、`web/src/wall/focus.ts`
- [ ] 唯一改动：按音频频谱让焦点卡轻微呼吸，背景光带起伏。S03 若判定直连音频接不上 Web Audio 的分析器，先加本地服务转发。
- [ ] 可见结果：播放时焦点卡随节奏轻微起伏。
- [ ] 单元：频谱到缩放量的映射。
- [ ] 实机：播放鼓点清晰的歌，截图序列里可见起伏。暂停时静止。
- [ ] 性能：指标是帧率。探针是 `probe fps --scenario spectrum`。基线是 S70。失败线是低于 55 FPS。
- 评审门：合并前操作者过目。
- pstack：Feature。

#### S72 景深、泛光与倒影

- [ ] 依赖：S52。分支 `s72/postfx`，自 `main`。
- [ ] 只改：`web/src/wall/postfx.ts`、`web/src/wall/quality.ts`、`web/src/ui/settings/**`
- [ ] 唯一改动：高档把倒影、景深、泛光全开。中档关闭景深与泛光。低档关闭倒影。设置里加倒影开关。各效果的参数上限按 S05 的基线定。
- [ ] 可见结果：三档之间肉眼可辨。
- [ ] 单元：档位到效果开关的映射。
- [ ] 实机：三档截图对照。
- [ ] 性能：指标是三档各自的帧率。探针是 `probe fps --scenario sweep --tier high`。基线是 S52。失败线是高档低于 55 FPS。出现时收缩效果参数，不放弃 55 FPS。
- 评审门：合并前操作者过目。
- pstack：Feature、benchmark-checklist。

#### S73 喜欢写回

- [ ] 依赖：S62、S20。分支 `s73/like-sync`，自 `main`。
- [ ] 只改：`server/src/http/like.ts`、`web/src/ui/like.tsx`、`web/src/ui/settings/**`
- [ ] 唯一改动：卡片与播放条上的"喜欢"按钮，状态与平台歌单同步。默认关闭，需用户在设置里开启。
- [ ] 可见结果：开启后点红心，平台 App 里的"我喜欢"多出这首歌。
- [ ] 单元：开关关闭时，接口直接拒绝。
- [ ] 实机：关闭时按钮不可用。开启后点红心，平台歌单同步。
- [ ] 性能：指标是点击到平台确认的时间。探针是接口计时。基线是 S20 的写类接口耗时。失败线是大于 2 秒。
- 评审门：这个功能向平台写入数据。开关默认关闭。开启与合并都要操作者确认。
- pstack：interrogate、Feature。interrogate 先审写入路径的误伤面。

#### S74 桌面打包

- [ ] 依赖：M1 出口门通过、S50。分支 `s74/desktop`，自 `main`。
- [ ] 只改：`desktop/**`、`package.json`
- [ ] 唯一改动：打包为桌面应用，内嵌本地服务与 Python 侧车，无需单独启动本地服务。支持开机自启与托盘。Tauri 与 Electron 先用原型比安装包体积和启动时间，再定用哪个。
- [ ] 可见结果：双击图标打开应用，不用手动起服务。
- [ ] 单元：打包配置的校验。
- [ ] 实机：在干净的 Windows 账户上，安装、启动、扫码、播放各走一遍。
- [ ] 性能：指标是安装包体积和冷启动时间。探针是安装包大小，以及启动到画面的时间。基线是浏览器版的 S50。失败线是启动到画面大于 3 秒。
- 评审门：合并前操作者确认打包方案。
- pstack：figure-it-out、Prototype。figure-it-out 用于没有更窄 playbook 可用的大活。Prototype 用来选打包工具。

#### S75 迷你模式与系统媒体控制

- [ ] 依赖：S74、S63。分支 `s75/mini-media`，自 `main`。
- [ ] 只改：`desktop/**`、`web/src/ui/mini/**`
- [ ] 唯一改动：迷你模式只保留封面与控制按钮的小窗。系统媒体控制支持键盘媒体键、任务栏缩略图控件、锁屏控件。
- [ ] 可见结果：切到迷你模式是一个小窗。按键盘媒体键能暂停与切歌。
- [ ] 单元：媒体命令到播放动作的映射。
- [ ] 实机：迷你模式下播放与切歌。锁屏界面上的控件可用。
- [ ] 性能：指标是按键到动作的时间。探针是 `probe app --scenario media-key`。基线是 S63。失败线是大于 100 毫秒。
- 评审门：合并前操作者过目。
- pstack：Feature。

## 6. 验收对照与出口门

### 6.1 PRD 验收标准落在哪

操作者按这张表逐条核对证据。每一条都指向某个切片的验证框。

| PRD 条目 | 证据所在 |
| --- | --- |
| F1 2000 首场景构建不超过 500 毫秒，封面加载不阻塞交互 | S30 与 S31 的性能框 |
| F1 环向任意角度无穿帮 | S30 的实机框 |
| F1 切歌动画连贯，焦点卡始终完整可见 | S43 |
| F2 鼠标左右横扫连续，无跳变 | S34 的实机框 |
| F2 60 FPS 下无抖动、无卡顿 | S34 与 S35 的性能框 |
| F2 "关闭"档位下画面完全静止 | S34 的实机框 |
| F3 两个平台都能扫码登录，并显示昵称、头像、会员状态 | S21 的实机框管 QQ 音乐。S26 加 S27 管网易云 |
| F3 过期、取消、断网都有提示且可恢复 | S21 的实机框 |
| F3 本机存储中的凭证为密文 | S13 的实机框 |
| F4 1000 首导入不超过 30 秒 | S22 的性能框 |
| F4 筛选或移除歌单后，数量与顺序正确 | S24 与 S25 的实机框 |
| F4 不可播放的歌曲不进播放，也不进随机 | S22 的单元框。S40 与 S44 的实机框 |
| F5 50 首两平台混合连续播放，无需人工干预 | S27 的实机框 |
| F5 播放地址过期后自动重取 | S46 的实机框 |
| F6 拖动进度条后 200 毫秒内完成跳转 | S41 的性能框 |
| F6 三处界面的信息与进度始终一致 | S42 的实机框 |
| F7 连点 10 次，结果无明显重复且正确聚焦播放 | S44 的实机框 |
| F8 重开后 1.5 秒内恢复上次画面 | S50 的性能框 |
| F8 断网状态下仍能看到曲库与封面 | S51 的实机框 |
| 非功能：帧率不低于 55，输入响应小于 50 毫秒 | S11 的探针，以及各墙切片的性能框 |
| 非功能：点选到出声不超过 2 秒 | S40 的性能框 |
| 非功能：只监听回环地址，日志脱敏 | S10 与 S13 的实机框 |
| 非功能：单个平台故障不影响另一平台 | S47 的实机框 |
| 目标 G1 与 G3 | 6.2 的出口门 |

### 6.2 M1 出口门

M1 在 S52 合并后验收。原条件是 S27 合并后；2026-12-20 操作者决定首版只做 QQ 音乐，S26、S27 跳过，涉及网易云的项一并跳过。

- [ ] G3。新用户从打开应用到听到第一首歌，不超过 3 分钟，含扫码。探针是 `probe app --scenario first-run`，用一份没绑定过的 `data/` 来跑。
- [ ] F5。50 首连续播放，全程无人工干预。原为两平台混合（S27 实机框）；网易云暂缓后改为 QQ 音乐曲库，证据取自 S45 与 S46 的实机框。
- [ ] `npm run check` 在 `main` 上全绿。
- [ ] 6.1 里属于 P0 的每一行都有证据，并且操作者过目。
- [ ] 启动 1.5 秒、帧率 55、点选出声 2 秒、只监听回环、日志脱敏五项都有实测数字。
- [ ] 出口门通过后，用 `reflect` 回看 M0 与 M1 的实测结果，修订 M2 和 M3 的切片。

### 6.3 计划的修订点

- M0 结束后。S03、S04、S05 的结论决定 S26、S27、S40、S71 的写法。
- M1 出口门后。按实测数字修订 M2 与 M3。

## 7. pstack 在执行时怎么用

**开工**。每个切片都从 `poteto-mode` 开始。它把任务匹配到 playbook，执行者把 playbook 的步骤和切片的框一起抄进待办列表。原型类切片 S02 至 S05 走 Prototype。功能类切片走 Feature。桌面打包走 figure-it-out。

**每个切片都会用到的 skill**。

| 时机 | skill | 作用 |
| --- | --- | --- |
| 写代码前，设计跨边界时 | architect | 定接口、存储、布局的形状。它内部会跑 arena |
| 有便宜的本地测试路径时 | tdd | 先写失败的测试，再写实现 |
| 改 TypeScript 时 | typescript-best-practices | 类型写法 |
| 报任何数字之前 | benchmark-checklist、explain-the-number | 核对测量方法，说明数字受什么限制 |
| 宣称完成之前 | prove-it-works | 对着真实产物验证，不接受"能编译" |
| 合并评审之前 | no-comments | 清掉复述代码的注释 |
| 写文档与提交说明时 | technical-writing | 结构与措辞 |
| 设计有争议时 | interrogate | 对抗式审查。S13 与 S73 必做 |
| 要留决策痕迹时 | show-me-your-work | 决策日志，M0 使用 |
| 里程碑结束时 | reflect | 把学到的写回 skill |

**验证杠杆**。S11 用 create-verification-skill 生成项目的验证 skill。之后每个界面切片按 maintain-verification-skill 的做法，把新场景补进去。

**子代理**。ZCode 里 `poteto-agent` 没有注册。按 `poteto-mode` 的 Harness 一节，派通用的子代理。提示词的第一行写 `Read <绝对路径>/worker.md before anything else.`，其中路径是 `D:\MusicFlxRid\.agents\skills\poteto-mode\worker.md`。提示词里再给出 `poteto-mode/SKILL.md` 的绝对路径。所有角色都跑在父会话的模型上。arena 的跨厂商评审不会运行，结果里照实说明。

**这份计划自己用到的原则**。sequence-verifiable-units 让每片成为一个可检查的状态，上一片绿了才开下一片，基线先于处理。separate-before-serializing-shared-state 让每片有自己的分支、工作树、数据目录和文件边界。build-the-lever 把探针和契约测试各写一次，之后每片复用。

## 8. 尚未证明的事

以下各项在对应切片跑完之前都只是假设。计划按"成立"来写。不成立时按右栏调整。

| 未证明的事 | 由谁证明 | 不成立时 |
| --- | --- | --- |
| QQ 音乐的扫码登录今天可用。L-1124/QQMusicApi 0.9.0 是非官方库 | S02 | M0 不通过。按 PRD §11 更换接入方案或暂停项目，这是操作者的决定 |
| 浏览器能直连平台 CDN 播放、拖动、加载封面贴图 | S03 | S40 的音频改经本地服务转发。封面本来就走代理 |
| 网易云的社区包仍能扫码和取流 | S04（2026-12-20 未验证：无人扫码，平台可用性未知；操作者决定首版只做 QQ 音乐） | 已按右栏执行：S26 与 S27 跳过。以后接入时从 S26 复工 |
| 2000 张真实封面下能稳住 55 FPS | S05、S30、S33 | 先做贴图分级或降行数，或下调默认画质档位 |
| 凭证加密用 DPAPI 还是 AES-256-GCM | S13 的一次性原型 | 两种都不可行时，退到只限制文件访问权限，并在界面明示 |
| Node 加 Python 侧车是本地服务的合理形态 | S20 | 改为单语言，前提是 S02 或 S04 给出别的可用库 |
| 直连的音频能接上 Web Audio 做频谱分析 | S71 开工前的小探针 | 音频改经本地服务转发 |
| 桌面打包用 Tauri 还是 Electron | S74 的原型 | 不涉及，两种都会试 |
| 侧车作为独立进程经 HTTP 调用，足以隔离 GPL | 不是本计划能证明的事 | 对外分发前，由操作者确认许可证义务 |

PRD §13.2 的三个待确认问题不阻塞计划，按 PRD 给的建议值执行。曲库按 2000 首设计。喜欢写回放在 S73，默认关闭。产品名待定，不影响任何切片。

## 9. 遗留文件的去留

以下文件来自一次没有被要求的动工，目前原样留在工作区。S01 开工前由操作者逐项决定。决定之前不动它们。

| 文件 | 现状 | 建议 |
| --- | --- | --- |
| `.gitignore` | 296 字节，内容正确 | 保留。S01 补 `qq-bridge/.device-cache*`、`playwright-report/`、`test-results/` |
| `package.json` 与 `package-lock.json` | 依赖与 PRD §9.3 的建议一致，含 react、three、zustand、hono、@hono/node-server、@neteasecloudmusicapienhanced/api、qrcode、vite、tsx | 保留，作为 S01 与 S10 的起点。S10 需补 vitest、eslint、playwright |
| `node_modules/` | 194 MB，由 lock 文件决定 | 保留，不入库 |
| `qq-bridge/` | 65 MB。`pyproject.toml` 声明一个 FastAPI 侧车，封装 `qqmusic-api-python`，与 PRD §9.4 的推荐路线一致 | 保留给 S02 与 S20。`.venv/` 与 `.device-cache.cache.json` 不入库，后者是库自动生成的空文件 |

