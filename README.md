# Aria

Aria 是一个在本地运行的个人音乐播放器：把歌单变成一整面可以拖动、可以探索的 3D 专辑墙。它不内置任何音源，绑定自己的 QQ 音乐账号后，即可导入歌单、浏览高清封面并播放音乐。

> 项目原开发目录名为 `MusicFlxRid`，现已统一使用 **Aria** 作为产品名。

## 实际效果

以下截图均由项目页面实拍，使用演示账号、演示曲目与演示封面，不包含个人数据。截图取自高清专辑墙开发分支 `s43/wall-hd`。

| 3D 专辑墙 | 点击专辑聚焦 |
| --- | --- |
| ![3D 专辑墙](docs/screenshots/aria-wall.png) | ![点击专辑聚焦](docs/screenshots/aria-focus.png) |
| 按住鼠标拖动或滚动滚轮浏览弧形专辑墙 | 点击专辑后旋转归位并放大，悬停不会误触 |

![底部播放条](docs/screenshots/aria-playbar.png)

播放控制默认隐藏在底部，鼠标移动到屏幕下缘才浮现；进度条只有一条，并在鼠标经过时显示。

## 已实现能力

- **沉浸式 3D 专辑墙**：弧形墙面铺满封面，支持鼠标拖动、滚轮漫游、惯性停靠与异步高清封面加载。
- **点击聚焦**：只有点击专辑才会放大；聚焦时会旋转一次并归位，避免悬停或拖动时画面跳动。
- **按需出现的播放控制**：底部播放条与单条进度条默认收起，贴近屏幕底部时浮现，减少对专辑墙的遮挡。
- **QQ 音乐接入**：本地扫码绑定、歌单选择与导入、曲库同步、播放取流、队列和播放模式。
- **本地优先**：前端、服务与 QQ 音乐桥接均运行在本机，凭证加密保存；仓库不附带音源、账号或缓存数据。

完整产品范围和后续切片见 [PRD.md](PRD.md) 与 [PLAN.md](PLAN.md)。

## 快速开始

### 环境要求

- Node.js `>= 22`
- Python `>= 3.10, < 3.14`
- [uv](https://docs.astral.sh/uv/)

### 安装与启动

```powershell
git clone https://github.com/Kuangz0906/aria.git
cd aria
npm ci
uv sync --project qq-bridge
npm run dev
```

打开 <http://127.0.0.1:5173/>。`npm run dev` 会同时启动 Vite 前端和本地 Hono 服务。

如需直接查看 README 截图对应的页面版本：

```powershell
git switch s43/wall-hd
npm ci
npm run dev
```

### 无需账号的演示模式

打开 <http://127.0.0.1:5173/?fixture=2000>，可使用 2000 首本地占位曲目体验专辑墙交互，不会访问音乐平台。

## 使用方式

1. 打开应用后，在右上角绑定 QQ 音乐账号。
2. 在歌单面板选择要导入的歌单，等待曲库同步完成。
3. 按住专辑墙并拖动，或滚动滚轮浏览；点击任意专辑即可聚焦或播放。
4. 需要播放控制时，把鼠标移到屏幕底部；进度条会在鼠标经过控制区时显示。

当前首版仅接入 QQ 音乐，网易云音乐暂缓。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 启动前端与本地服务 |
| `npm run check` | 依次执行类型检查、Lint、Vitest、Python 与 Node 测试 |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm run lint` | ESLint 检查 |
| `npm run test:unit` | 运行前端、服务端单元测试 |
| `npm run test:contract` | 运行平台适配器契约测试 |
| `npm run test:py` | 运行 QQ 音乐 Python 桥接测试 |
| `npm run test:node` | 运行 Node 验证测试 |

## 项目结构

```text
aria/
├─ web/          React + Vite 前端，3D 专辑墙与播放界面
├─ server/       Hono 本地服务、曲库、凭证保险箱与平台适配器
├─ qq-bridge/    Python FastAPI 子进程，封装 QQ 音乐接口
├─ shared/       前后端共享的领域类型
├─ docs/         接口文档、截图与参考资料
├─ tests/        端到端与浏览器验证
├─ tools/        开发验证工具
├─ PRD.md        产品需求文档
└─ PLAN.md       开发切片与依赖计划
```

## 数据与安全

- `data/` 已被 Git 忽略，用于保存加密凭证、曲库、封面缓存和本地状态。
- `.env`、`.env.*`、账号凭证和运行缓存不会进入版本库。
- 本地服务默认只监听回环地址，供当前电脑上的 Aria 页面使用。
- Aria 不提供、不托管也不分发任何音频文件；能播放的内容取决于用户自己绑定的音乐平台账号。

## 延伸阅读

- [产品需求文档](PRD.md)
- [开发计划](PLAN.md)
- [接口与架构文档](docs/interfaces/)
