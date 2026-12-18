# AnimStudio Agent 接手指南

这是通用角色制作工作台。Git 只保存工作台程序、通用制作脚本、测试和说明。角色规划、原画、动画、技能、Spine 参数、项目专属经验与导出放在工作台目录之外的项目文件夹。先看[项目管理](docs/projects.md)和[工作流手册](docs/agent-workflow.md)。

## 接手顺序

1. 在工作台代码根目录运行 `npm --silent run agent -- status` 并执行 `npm --silent run agent -- project current` 核对项目名称和绝对路径。服务在线时沿用[当前工作台](http://127.0.0.1:4317/)。未启动时先 `npm ci`，再 `npm start`。首次使用时选择项目。若用户已指定目录，用 `npm --silent run agent -- project open "<项目文件夹>"`。
2. 运行 `npm --silent run agent -- status <角色 ID>` 读取已锁定原画、动作版本、任务、技能和骨骼产物。角色 ID 仅在当前项目中有效。读取项目自己的 `docs/` 和 `spine/recipes/` 了解制作记录。
3. 从现有进度继续。已有任务先等结果。重做只提交涉及的阶段或动作，并核对当前版本 ID。通过 `npm run agent -- sequence …` 或 `npm run agent -- bone …` 提交，逐个预览动作并核对导出。网页切换后重新读取状态。

## 两条路径

- **视频序列帧** 使用本机 Codex、远程 H3 和 FFmpeg。复用当前锁图，依次核对 `idle`、`move`、`attack`、`hit` 的当前版本，再统一帧率导出合并图集。SSH 和画风参考在[工具页](http://127.0.0.1:4317/index.html)配置。远程关机按当次任务要求执行。
- **骨骼动画** 先读[Spine 制作与验收](docs/spine-production.md)。可沿用视频锁图及 Codex 云端透明拆件，或使用工作流手册所述图片服务。用本机 Bone-2D 创建、检查并导出工程。交付包含中心 `body` 挂点、地面 `root` 和四个游戏动作。

## 数据边界

- `data/`、`references/` 和 `exports/` 相对于当前项目根目录。脚本从 `project current` 获取根目录。项目资产、临时验证和交付都写在项目里。
- 连接配置、加密凭据与最近打开记录属于当前用户，默认在 `%LOCALAPPDATA%\AnimStudio`。不把它们放进项目或 Git。使用 CLI 或状态 API 查询进度，不输出密钥。
- CLI 跟随同一端口上的工作台。可用 `ANIMSTUDIO_PORT` 选择端口，`ANIMSTUDIO_PROJECT` 显式指定或校验项目。操作当前项目前等待运行中任务结束。不要让多个主服务同时修改同一项目。
