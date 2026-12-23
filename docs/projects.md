# 项目管理

## 打开、创建与切换

在工作台代码目录启动 `npm start`，访问[本地工作台](http://127.0.0.1:4317/)。无需预先下载任何角色。

1. 首次启动选择「打开项目」，浏览或粘贴包含 `animstudio.project.json` 的文件夹。也可以直接粘贴该文件的路径。
2. 新建时填写名称。默认写入仓库同级 `AnimStudioProjects/<项目名>`。如果指定保存位置，该位置就是项目根目录，须为空或尚未创建。
3. 空项目会提示添加第一个角色。输入名称，按需填写 ID、定位和描述。之后点击角色清单旁的「＋」继续添加。
4. 点击左上角项目名，在最近打开列表中切换，或选择其他目录。切换前先保存页面草稿。一个主工作台同一时间打开一个项目，同一浏览器的其他工作台标签页也会切换。
5. 重启默认恢复上次打开的项目。「关闭当前项目」会回到项目选择界面，不删除任何文件。关闭后再启动也停在项目选择界面。

项目名称可以相同，路径用于区分具体目录。项目与本机设置必须放在代码目录之外。不要把一个项目建在另一个项目里。移动或备份前先等待任务结束并关闭项目，**复制整个项目目录**。如果旧路径已失效，重新打开新位置即可。

## 从命令行操作

已启动工作台时，在代码根目录使用以下命令。示例路径可替换。

```powershell
npm --silent run agent -- project current
npm --silent run agent -- project list
npm --silent run agent -- project create "D:\Art Projects\Demo" --name "角色样片"
npm --silent run agent -- project add-character "巡逻员" --id scout --role "远程" --brief "手持短弓，朝左"
npm --silent run agent -- status scout
npm --silent run agent -- project close
npm --silent run agent -- project open "D:\Art Projects\Demo"
```

服务未运行时，可用 `npm start -- --project "D:\Art Projects\Demo"` 启动指定项目。`--project` 只影响这次启动。路径无效时会报错，避免误开其他目录。

| 设置 | 用途 |
| --- | --- |
| `ANIMSTUDIO_BONE2D_DIR` | [iamgatz/Bone-2D](https://github.com/iamgatz/Bone-2D) 仓库根目录，也可在本机 `settings.json` 中设置 `bone2dDir`。见[安装说明](agent-workflow.md#安装-bone-2d) |
| `ANIMSTUDIO_FFMPEG` | 本机未保存工具路径时的 FFmpeg 位置 |
| `ANIMSTUDIO_PORT` | 工作台和 CLI 的同一本机端口，默认 `4317` |
| `ANIMSTUDIO_PROJECT` | 显式指定启动项目。CLI 在操作前校验项目，防止误写。要跟随界面切换，清除该变量 |
| `ANIMSTUDIO_PROJECTS_DIR` | 新建项目时的默认父目录 |
| `ANIMSTUDIO_HOME` | 工具路径、连接设置、最近项目和加密凭据的本机目录。Windows 默认为 `%LOCALAPPDATA%\AnimStudio` |
| `ANIMSTUDIO_DATA_DIR` | 兼容旧命令，须指向项目内的 `data` 子目录。新工作流使用 `ANIMSTUDIO_PROJECT` |

## 项目里有什么

| 路径 | 用途 |
| --- | --- |
| `animstudio.project.json` | 项目格式版本、项目 UUID、显示名称、候选和画风清单标识 |
| `catalog.json` | 分组、角色、规划与动作参数、参考图索引及动作版本 |
| `references/` | `catalog.json` 登记的参考 PNG |
| `skills.json` | 首次使用的技能预设及出手轨迹，可为空对象 |
| `reviews.json` | 可选的画风、候选分批、颜色、动作对照和试场参数 |
| `data/state.json` | 本项目的演示或正式模式、锁图、候选、动作、任务和导出索引 |
| `data/agent/` | 骨骼制作记录和任务锁 |
| `data/agent/skills/<角色ID>.json` | 序列帧转 Spine 的普攻方案与素材版本，沿用原视频流程记录 |
| `data/agent/skills/bone/<角色ID>.json` | 拆图骨骼的普攻方案与素材版本 |
| `spine/sequence-points.json` | 可选的序列帧地面点和躯干点标定 |
| `data/media/`、`data/style-references/` | 原画、拆件、工程、视频、序列帧、技能、预览、画风参考和候选清单 |
| `spine/recipes/`、`exports/` | 项目专用绑定参数和可独立交付的导出 |
| `docs/`、`qa/`、`archive/` | 可选的项目记录、验收用例和历史资料 |

只读预览不会改变角色定稿。`skills.json` 提供默认方案，已保存的角色方案保存在 `data/agent/skills/`。不要用默认方案覆盖已保存记录。工具路径、服务连接和凭据保存在本机，项目文件不能指定要执行的程序。换电脑或 Windows 用户后需重新配置这些设置。

### 两种 Spine 来源

[技能配置](agent-workflow.md#普攻技能配置)使用角色的 `root` 和 `body`。序列帧转 Spine 时会保留原图集，按项目根目录的 `spine/sequence-points.json` 标定挂点。每个键为角色 ID，`tile` 为标定时的单格边长，`root` 和 `body` 是相对该格左上角的像素坐标。换分辨率后按边长等比缩放。下例为一张 256 像素方格的标定。

```json
{ "actor_001": { "tile": 256, "root": [128, 209], "body": [128, 148] } }
```

没有标定时，两点默认在水平中心，距上边分别为格高的 81.7% 和 58%。修改标定后重新打开项目并核对旧版技能。拆图骨骼直接读取已发布工程的挂点。在两个来源间切换不会改写角色，首次保存骨骼技能后，两份方案可独立调节和导出。

### 批量规划

少量角色直接在工作台添加。批量规划可在关闭项目后编辑该项目的 `catalog.json`，再重新打开。最小示例如下。

```json
{
  "animationSpecVersion": "actions-v1",
  "groups": [{ "id": "main", "name": "巡逻队", "short": "巡逻队" }],
  "references": [],
  "characters": [
    {
      "id": "scout", "groupId": "main", "name": "巡逻员", "role": "远程",
      "brief": "手持短弓，朝左",
      "actions": [{ "id": "attack", "description": "拉弓松弦一次，短停后收回。" }]
    }
  ]
}
```

- ID 使用小写字母开头，后接小写字母、数字或下划线。不同项目可复用同一个角色 ID。已制作的角色要保留原 ID，避免状态失去关联。
- `actions` 省略的动作使用默认值。已有项目保留原 `animationSpecVersion`，修改此值会使当前动作进入历史版本。
- 在 `references/` 放置项目参考 PNG，登记为 `{"id":"sample","label":"构图参考","file":"sample.png"}`，以 `referenceIds` 指定角色所用的参考 ID。工具页也可以上传自定义画风参考。演示模式需有可用的 PNG。
- 已有项目迁移时，连同清单、素材和历史数据一起移动。只复制 `data/` 无法恢复规划和项目专用配置。

## 写入保护与排错

- 切换会先读取并检查新项目。清单无效、标识不符或文件缺失时保留当前项目。工作台保存中、有排队任务或骨骼任务锁时请等待完成。中断的骨骼任务按[恢复步骤](agent-workflow.md#故障恢复与迁移)处理。
- 自写的本机脚本先读取 `GET /api/projects` 并核对 `current.root` 和 `current.id`。将返回的 `session` 放入 `X-AnimStudio-Project` 请求头。所有写入请求都要带此头。遇到 `409` 且 `X-AnimStudio-Stale: 1` 时重新核对项目和版本，禁止直接重试旧写入。
- `POST /api/projects/open` 接受 `{"folder":"..."}`，`create` 接受 `{"name":"...","folder":"..."}`，`add-character` 接受 `name` 以及可选的 `id`、`role`、`groupId`、`brief`。`close` 接受 `{}`。操作成功后旧会话失效。
- 主服务负责保存状态。仅在同一台机器访问，使用可信的本机项目目录。备份项目时不要打包本机设置。Git 忽略规则只影响未跟踪文件，已经写入旧提交的素材仍留在历史中。
