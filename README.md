<img src="assets/icon.png" width="80" alt="">

# Competition Studio Desktop

**仅限非商业用途 · Noncommercial use only**
个人和机构均须遵守 [许可条款](LICENSE)。未经权利人事先书面许可，禁止用于商业经营、收费服务、付费客户项目或商业产品。修改版同样受限。

这是面向设计竞赛的 Windows 桌面客户端。你可以在同一个窗口查看项目进度、整理创作素材、预览 PDF、跟踪任务和处理待确认事项。界面支持中文和英文。

## 发布范围

- `src/` 包含 React 界面、项目工作区、展板和图像工具。
- `electron/` 负责窗口、进程通信及本地资源访问。
- `backend/` 提供 Python 适配层、归档、任务观察和图像质量检查。
- `tests/` 提供使用临时数据的离线单元测试。

**完整执行流程依赖单独部署的 Competition Studio Agent 和 Launcher。** 仓库不提供这两个运行时、比赛资料、账号、模型额度或第三方服务。没有兼容运行时也可以构建客户端、运行离线测试和预览空白界面。执行任务和读取外部项目状态等功能会受限。

## 本地开发

使用 Windows、Node.js 24、npm 和 Python 3.11 或更高版本。在仓库根目录运行 PowerShell 命令。

```powershell
python -m venv .venv
$env:COMPETITION_STUDIO_PYTHON = (Resolve-Path .venv\Scripts\python.exe).Path
& $env:COMPETITION_STUDIO_PYTHON -m pip install Pillow
npm ci
npm run build
& $env:COMPETITION_STUDIO_PYTHON -B -m unittest discover -s tests
```

只预览空白仪表盘和主题时，可在单独的 PowerShell 会话中使用开发模式。该模式仅支持空白数据和界面偏好，不调用任务后端。

```powershell
$env:COMPETITION_STUDIO_THEME_SMOKE = "1"
$env:COMPETITION_STUDIO_THEME_SMOKE_ROOT = (New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("competition-theme-smoke-" + [guid]::NewGuid()))).FullName
npm start
```

## 连接本地运行时

在未设置上述预览变量的终端中，按需配置以下绝对路径，再运行 `npm start`。修改源码后可用 `npm run dev` 重新构建并启动。

| 环境变量 | 用途 | 默认值 |
| --- | --- | --- |
| COMPETITION_STUDIO_PYTHON | 已安装 Pillow 的 Python 解释器 | python |
| COMPETITION_STUDIO_DATA | 客户端数据 | ~/.competition-studio |
| COMPETITION_STUDIO_AGENT | Agent 入口 | ~/.competition-studio/agent.py |
| COMPETITION_STUDIO_ENGINE | 包含 scripts/competition_launcher.py 的目录 | ~/.competition-studio/studio |
| COMPETITION_STUDIO_RUNS | 任务记录 | ~/.competition-studio/runs |
| COMPETITION_STUDIO_ARCHIVE | 项目归档 | ~/.competition-studio/archives |

仅连接可信运行时。常规模式可读取本机 Codex 模型配置和项目记录。运行数据、授权记录、API 密钥与项目素材应保存在仓库之外。使用外部模型可能传输输入内容并产生费用。
