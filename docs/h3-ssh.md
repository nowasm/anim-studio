# 接入 SSH 上的 MiniMax-H3

## 配置工作台

在「连接设置」选择正式模式，填写 SSH 主机、端口和用户名。选择「密码」后填写远端账号密码，工作台会使用 Windows 当前用户加密保存。也可选择「SSH 密钥或 Agent」。Windows 上可以填写 FFmpeg 的完整路径，FFprobe 需与它放在同一目录。

| 字段 | 示例 |
| --- | --- |
| SSH 主机 | `h3-gpu.local` |
| SSH 端口 | `22` |
| SSH 用户名 | `animator` |
| 认证方式 | 密码 |
| SSH 登录密码 | 远端账号的登录密码 |
| H3 启动程序 | `/opt/h3/bin/animstudio-h3` |

首次接入时，在终端执行 `ssh -p 22 animator@h3-gpu.local`，核对机器指纹并确认。工作台使用 OpenSSH 的 `known_hosts` 进行校验。选择密钥认证时，可填本机私钥路径，例如 `~/.ssh/id_ed25519`，也支持 Windows 的 `%USERPROFILE%\.ssh\id_ed25519` 和带引号的绝对路径。带口令的私钥可先用 `ssh-add` 加载，随后将私钥路径留空使用 Agent。

点击「保存并测试 SSH」可先验证登录和临时目录管理。填写了 H3 启动程序时，测试还会检查它能否执行。工作台在登录账号的家目录下使用 `~/.cache/animstudio/jobs/`，为每个测试和视频任务建立独立目录，并在任务返回后清理。

## 使用已安装的 ComfyUI H3

本项目的 `scripts/animstudio-h3` 和 `scripts/animstudio-h3.py` 可接入远端已有的 ComfyUI 安装。两者放在同一个远程目录，并为 `animstudio-h3` 添加执行权限。在「H3 启动程序」中填入该文件的绝对路径。

升级已有安装时，将新版 `animstudio-h3.py` 上传到启动脚本所在目录，再运行 `animstudio-h3 --check`。新版适配器同时接受 `idle`、`move`、`attack` 和 `hit`，其中 `idle` 用于角色到达目标点后等待攻击冷却。

启动脚本默认使用 `~/ComfyUI`、`~/miniconda3/bin/python` 和 `127.0.0.1:6006`。它使用已有的 `user/default/workflows/monster_h3_api_template.json`。ComfyUI 未运行时，提交生成会启动本地服务，日志写入 `~/.cache/animstudio/comfyui/server.log`。可先运行 `animstudio-h3 --start` 启动服务，再用 `animstudio-h3 --check` 验证工作流与模型选项，检查过程不会提交视频任务。

## H3 启动程序接口

启动程序是 GPU 服务器上现有 H3 推理流程的适配脚本。它的路径须为 Linux 绝对路径，脚本需有可执行权限和 shebang。根据服务器实际部署，在脚本内调用现有的 CLI、服务或工作流，并等待生成结束。工作台调用它一次，并以以下固定参数传入文件绝对路径。

```sh
/opt/h3/bin/animstudio-h3 \
  --input /home/animator/.cache/animstudio/jobs/<本次临时目录>/base.png \
  --request /home/animator/.cache/animstudio/jobs/<本次临时目录>/request.json \
  --output /home/animator/.cache/animstudio/jobs/<本次临时目录>/video.mp4
```

- `--input` 指向在工作台锁定的原画 PNG。
- `--request` 指向 UTF-8 JSON。使用 `prompt` 字段作为动作指令，其中包含角色一致性、镜头、绿幕和特效分离要求。结构化参数包括 `version`、`character`（`id`、`name`）、`action`（`id`、`label`、`fps`、`frames`、`exportFps`）和 `framing`（`background`、`loop`、`camera`、`size`）。`action.fps` 是用户选择的生成视频帧率（24 或 30）。`action.frames` 和 `action.exportFps` 分别表示序列帧数量和建议导出帧率。
- `--output` 指向本次任务的交付 MP4，编码为 H.264 8 位 4:2:0。请在写完文件后返回 0，失败时将可诊断的信息写到标准错误并返回非零退出码。

生成视频须使用固定镜头、角色留边、RGB `#00FF00` 纯绿背景。待机时角色朝左站稳，以呼吸和轻微重心变化循环。跑步应提供至少两个连续周期，保留朝左跑动的步态，实际右到左的位移由游戏驱动。攻击朝左出招。受击呈现角色受到冲击后回稳的身体反应。攻击和受击都从准备姿势启动，演完后回到同一姿势。视频宽高各为 64 到 4096 像素，时长为 0.15 到 120 秒，下载上限 256 MB。

工作台按选定的视频帧率生成固定帧率的预览 MP4。若远端返回的帧率有差异，FFmpeg 会通过丢帧或重复帧转换，保持播放速度。四段视频都确认后，可在角色导出面板预览 12 + 12 + 12 + 10 张帧的排布，选择整张精灵图的分辨率和共用的导出帧率。工作台检查透明背景和主体，把 46 帧排进一张方形 7 × 7 精灵图。每张独立 PNG 使用精灵图的格子尺寸，ZIP 包含全部帧、各动作的 GIF、合并精灵图和含 FPS 与帧矩形坐标的 JSON。验收用的 MP4 可单独下载。

「测试 SSH」检查连接与远程文件权限。H3 模型加载、动作效果和移动循环衔接可从首次实际生成的结果验收。
