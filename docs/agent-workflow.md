# Agent 角色工作流

在工作台代码根目录运行命令。服务未启动时先用 `npm ci` 安装依赖，再执行 `npm start`。在[本地工作台](http://127.0.0.1:4317/)打开项目，或使用 `npm --silent run agent -- project open "<项目目录>"`。用 `project current` 核对当前路径，用 `npm --silent run agent -- status` 查看所有角色，追加角色 ID 可读候选、已锁定原画、动作、任务与产物。本文的 `data/` 等数据路径均相对当前项目，详见[项目管理](projects.md)。命令中的示例 ID `actor_001` 换成当前角色 ID。

## 视频序列帧

1. **规划角色**　明确角色定位、外形特征、攻击方式和所需动作。
2. **确认原画**　用 Codex 生成候选原画，选定并锁定一张作为所有动作的统一参考。
3. **生成视频**　把锁定的原画和动作要求交给远端 H3，分别生成待机、移动、攻击和受击视频。
4. **验收导出**　在工作台逐个预览并反复修改，确认后用 FFmpeg 抠图、抽帧，导出透明序列帧和合并图集。

角色已确认规划或已锁定原画时，从现有进度继续。Agent 可在 [连接设置](http://127.0.0.1:4317/index.html) 核对当前的正式模式、SSH 和画风参考图。

```powershell
npm run agent -- sequence actor_001 plan
npm run agent -- sequence actor_001 art --count 10
npm run agent -- sequence actor_001 lock --id '<candidate-id>'
npm run agent -- sequence actor_001 video --action idle --fps 24
npm run agent -- sequence actor_001 approve --action idle --id '<video-id>'
npm run agent -- sequence actor_001 export --fps 12 --resolution 2048
```

按用户要求从已完成阶段继续。锁图时将 `<candidate-id>` 替换为确认的候选 ID。`idle`、`move`、`attack`、`hit` 各自产生一个带版本 ID 的视频。逐个观看后将 `<video-id>` 替换为该动作当前版本的 ID，四个确认后才合并导出。生成帧率可设为 24 或 30 FPS。导出使用一套共用帧率和一张 1K、2K 或 4K 精灵图。重新生成某动作可传 `--feedback` 和 `--replace-id`。用任务 ID 在 `status` 或工作台核对生成结果，再检查导出的透明帧播放和图集。

## 普攻技能配置

每个角色只有一个普攻。在[技能配置](http://127.0.0.1:4317/?path=skill)的「Spine 来源」选择角色版本。两个入口使用同一个编辑器，技能素材单独保存。骨骼工程、同组验收和动作预览只含角色本身。

| 来源 | 角色数据 | 出手依据 |
| --- | --- | --- |
| [序列帧转 Spine](http://127.0.0.1:4317/?path=skill&source=sequence) | 已确认的攻击视频和合并图集。工作台复用原 PNG，为各动作生成 Spine 附件时间线。 | 图集的 `impactFrame` 与帧率，原有喷口追踪转为挂点的阶梯关键帧。 |
| [拆图骨骼](http://127.0.0.1:4317/?path=skill&source=bone) | 当前发布的 Bone-2D 工程导出的 Spine JSON、atlas 和 PNG，包括网格、换图和骨骼运动。 | 已发布的 `impactTime`，未填时取攻击时长的一半。 |

1. **选角色和来源**　两个版本都需要 `root`、`body` 和 `attack`。首次配置骨骼版会沿用已有序列帧方案和素材，按当前骨架重新选择发射点和出手时刻。保存后两版独立管理。新角色从项目 `skills.json` 读取预设，无预设时用「无特效」。
2. **定表现**　近战可只播放动作，或选「仅命中」在武器接触目标时播放一小段特效。投掷物可用单帧，毒液和能量球可用循环帧，短焰和射线贴着发射点播放一次。「生成建议」让本机 Codex 查看按当前 Spine 动作取样的五帧，「载入预演」只改草稿。
3. **对挂点**　打开「显示挂点」核对地面 `root` 和躯干 `body`。在「飞行」页选发射骨骼，也可用「发射点」或「离手点」在画面中拖动偏移。出手帧选择「原定」可保留两帧之间的准确出手时刻。界面从第 1 帧开始，配置从 0 计数。
4. **做独立素材**　保存后按需单独生成蓄力、发射、飞行或命中。投掷物在离手时切换为子弹，省略发射层。喷射和射线只用主素材。无特效方案不用提交 H3。修改位置、大小、弹道、速度和时机可复用原图，只有含源视频的版本支持重新抽帧。
5. **验收**　「仅看动作」检查角色，「仅看特效」检查单段图集。「合成预览」可选靶点或同来源角色，按目标 `body` 检查命中和受击，再试「模拟未命中」。预览目标只用于验收。可在[特效总览](http://127.0.0.1:4317/?path=skill&gallery=1)对齐出手，或在[命中对比](http://127.0.0.1:4317/?path=skill&gallery=1&stage=hit)对齐落点。
6. **导出**　「角色 Spine」和「当前技能」分别下载单角色资源。「导出全部」包含所选来源已保存的方案和透明素材，「全套角色与技能」另含独立的 Spine 目录。更换工程或图集后先核对出手和挂点，再保存并导出。

### 近战命中

选择「仅命中」后，在「命中帧」定位接触瞬间，用「接触点」对齐攻击端。建议在骨架上设置跟随攻击端的 `impact`，也可以从已有挂点加偏移。序列帧转 Spine 时，项目预设 `recommended.mode=hit` 的 `x`、`y` 按单格宽高的百分比定位 `impact`。两种来源需要分别核对触发帧和位置。

先按普攻表现筛选，再打开「特效总览」，即可对比同类动作。也可直接进入[仅命中总览](http://127.0.0.1:4317/?path=skill&gallery=hit)。总览按命中瞬间对齐，点击角色可以回到该角色的设置。

这一模式的 `plan` 顶层使用 `mode=hit`、`motif`、`prompt`、`frames`、`fps`、`size`、`offset`、`reason` 和 `mount`。帧数允许 3–12，帧率允许 8–36，显示宽度为角色单位的 4%–100%。子弹附带的命中特效仍为 4%–40%。只启用 `stageAssets.hit`，可单独生成或重做。检查第一帧和最亮的一帧，按角色体型、挥击范围与图内留白分别调整两种来源的显示宽度。选择一个受击目标检查接触点，再点「模拟未命中」确认目标保持待机、画面中没有残留亮点。

### Agent 命令

`status <角色 ID>` 返回 `spineSkills.bone` 和 `spineSkills.sequence`。读取目标来源的 `revision`、`source`、`plan`、`suggestion`、`assets` 和 `stageAssets`。每次保存、生成或重新抽帧后重新获取版本号。下面各行独立，替换尖括号中的值后执行，序列帧版将 `bone` 换成 `sequence`。

```powershell
npm --silent run agent -- status actor_001
npm --silent run agent -- bone actor_001 skill-plan --feedback '只吐一小滴，尾部再短些'
npm --silent run agent -- bone actor_001 skill-save --revision <当前版本号> --suggestion <建议ID>
npm --silent run agent -- bone actor_001 skill-save --revision <当前版本号> --spec plan.json
npm --silent run agent -- bone actor_001 skill-generate --revision <当前版本号> --stage main
npm --silent run agent -- bone actor_001 skill-extract --revision <当前版本号> --stage hit --id <已有命中素材ID>
```

`plan.json` 只放所选来源的 `plan` 对象。`mode` 可选 `none`、`hit`、`single`、`sequence`、`direct`。`offset` 表示相对默认触发帧的整数偏移。使用特效时 `mount` 指定 `bone`、`x`、`y`、`angle`，偏移使用角色坐标，向右、向上为正。喷射的方向偏移以顺时针角度表示。

「仅命中」的 `--stage` 默认为 `hit`，其余有素材的模式默认为 `main`。子弹可另设 `charge`、`launch`、`hit`，分别用于蓄力、发射和命中。各段独立保留最近 6 个素材版本。`ready` 表示当前动作和已启用素材均已就绪。远程生成复用工作台连接配置和 FFmpeg，任务标记为 `kind=effect`，不会重做角色动作。

通常只运行一个工作台。若需技能专用实例，将 `ANIMSTUDIO_SKILLS_ONLY` 设为 `1`，指定 `ANIMSTUDIO_PROJECT` 和独立的 `ANIMSTUDIO_PORT`。它固定在指定的项目，只写技能文件与新素材。任务进度留在内存，切换主工作台时它仍指向原项目。避免同时编辑同一角色的技能。

### 游戏接入

`GET /api/skills?source=bone` 和 `GET /api/skills?source=sequence` 返回版本 3 配置。`GET /api/skills.zip?source=bone` 下载技能包，追加 `&actors=1` 同时下载角色，追加 `&character=actor_001` 限定角色。旧调用不传 `source` 时保留版本 2 的序列帧百分比坐标。

- 每个条目对应 `type=normal` 和 `action=attack`。读取 `spine.version` 核对目标运行时兼容性。总清单中的资源路径相对 ZIP 根目录，分段清单的 `image` 相对该清单。角色在 `<角色ID>/spine/` 内，特效在其上级目录。
- 按 `spine.releaseSeconds` 在攻击动作中触发一次。保留小数精度，`triggerFrame` 和四舍五入的 `triggerMs` 供编辑器显示。`effect=null` 表示无额外素材。
- `mode=hit` 仅使用 `effect.hit.atlas` 和 `effect.hit.manifest`，包内为 `hit.png` 和 `hit.json`。没有飞行层、发射层或 `effect.atlas`。确认命中后，`placement=contact` 表示先取武器接触点，记下它相对命中瞬间目标 `body` 的偏移，播放期间将偏移加到目标当前 `body` 的位置上。按指定帧率播放一次，挥空跳过。
- 在出手时取 `effect.origin.bone` 相对角色的世界位置，加上角色坐标系中的 `x`、`y`，最后应用角色朝向和场景缩放。投射物只采样一次。持续喷射的 `follow=true`，每次更新位置与方向。序列帧的喷口跟随已写进 Spine，无需再叠加旧版 `track`。
- `charge` 在出手前跟随挂点播放一轮。`delivery=throw` 跳过 `launch`。发射类在原点朝初始飞行方向播放一次短闪。单帧子弹使用一张图，序列帧子弹只在飞行期间循环。`trajectory`、`rise`、`spin` 分别表示轨迹、弧高百分比、全程旋转角度。`growth` 可让子弹从 `from` 倍在前 `until` 比例航程内长到原尺寸。
- 工作台按 `flightMs` 模拟命中。游戏按实际碰撞移除子弹，在目标 `body` 播放一次 `hit`。打空或超时跳过命中。目标自身的 `hit` 受击动作单独处理。
- 透明图集使用单行正方形帧。按清单的 `frames` 取图，以左上角起算的像素 `pivot` 对齐锚点。每段图像在角色坐标系中的缩放倍数为 `spine.unit × size / 100 ÷ contentSize`。朝向翻转时同步镜像发射位置和方向。

## 骨骼动画

先读[Spine 制作与验收](spine-production.md)，了解重装步态、支撑脚、髋腹绑定、[从源文件重建](spine-production.md#从源文件重建)和四个动作的验收方法。

### 安装 Bone-2D

AnimStudio 使用 [iamgatz/Bone-2D](https://github.com/iamgatz/Bone-2D) 的命令行工具生成和导出骨骼工程，并用仓库中的播放器源码和 Vite 构建预览。请保留完整仓库及其 `node_modules`。

首次安装时，在 AnimStudio 根目录打开 PowerShell，使用 Node.js 22.12 或更新版本执行以下命令。示例将两个仓库并排放置，并选用已通过工作台集成测试的 Bone-2D 1.7.0（`ad40554`）。

```powershell
git clone https://github.com/iamgatz/Bone-2D.git ..\Bone-2D
git -C ..\Bone-2D switch --detach ad40554b4e639094206b752aad55071467b08307
npm --prefix ..\Bone-2D ci
npm --prefix ..\Bone-2D run cli -- help
```

最后一条命令会生成 `dist-cli/bone2d.js` 并显示 `Bone 2D command line` 帮助。已有可用仓库时可跳过安装。工作台依次读取环境变量 `ANIMSTUDIO_BONE2D_DIR`、本机 `settings.json` 的 `bone2dDir` 和默认路径 `..\Bone-2D`。自定义路径请填写仓库根目录，修改后重启工作台。

部件检查需要 Python 和 Pillow，可通过 `ANIMSTUDIO_PYTHON` 指定解释器。

### 使用视频工作流锁图和 Codex 云端拆件

先用 `status <角色 ID>` 核对 `project.selectedCandidate`。若骨骼路径已经使用同一张原画，直接从缺失的阶段继续。重新导入原画或部件会让当前下游预览回到等待状态。

1. 将锁图交给 Codex 内置图像工具，逐件生成透明 PNG 或已经分格的透明部件图集，补全被遮挡的关节。单件保留完整画布。已分格的部件图集用 `scripts/spine/build.mjs` 按角色参数登记到完整画布。
2. 把每张图的相对路径写入 `parts.json` 对应部件的 `file` 字段，用 `import-parts` 登记整组云端原图。
3. 在 `rig.json` 中校准位置、绘制顺序和动作曲线，用 `rig` 发布，再到工作台对照原画和复原效果。

以下命令展示首次导入的顺序。`source` 对应交付包中单个角色目录下的同名文件夹，路径均可替换为绝对路径。

```powershell
npm --silent run agent -- status actor_001
npm run agent -- bone actor_001 import-art --image source/art.png
npm run agent -- bone actor_001 import-parts --spec source/parts.json
npm run agent -- bone actor_001 rig --plan source/rig.json
```

### OpenRouter 和 Gemini 路径

原画使用 [OpenRouter 的 Nano Banana 3](https://openrouter.ai/google/gemini-nano-banana-3)。在工作台根目录运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/set-gemini-key.ps1 -Provider OpenRouter`，按提示粘贴密钥。脚本将它加密保存为 `%LOCALAPPDATA%\AnimStudio\openrouter-key.dpapi`，仅供当前 Windows 用户读取。也可设置进程环境变量 `OPENROUTER_API_KEY`，环境变量优先。

OpenRouter 使用专用图片接口 `/api/v1/images`，模型为 `google/gemini-nano-banana-3`，已验证的上游供应商是 Google Vertex。Agent 会读取 Windows 已启用的本机回环 HTTPS 请求代理，或使用 `ANIMSTUDIO_OPENROUTER_PROXY` 指定的代理地址。需要显式指定时在启动 Agent 的 PowerShell 中设置 `$env:ANIMSTUDIO_OPENROUTER_PROXY='http://127.0.0.1:7890'`。设为 `off` 会启用直连。配置代理后，代理请求失败会在任务区报告。

OpenRouter 原画默认由同一模型逐件分割。可用 `cut --provider google` 切换到 [Google Gemini 原生拆图](https://aistudio.google.com/docs/image-generation#layer-decomposition)。使用 Google API 时运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/set-gemini-key.ps1` 保存 Google AI Studio 密钥，或设置进程环境变量 `GEMINI_API_KEY`。Agent 在调用时读取密钥，工作台无需重启。

```powershell
npm run agent -- bone actor_001 concept --prompt concept.txt --reference style-a.png --reference style-b.png --aspect 1:1
npm run agent -- bone actor_001 cut --spec parts.json --provider openrouter
npm run agent -- bone actor_001 rig --plan rig.json
```

`concept.txt` 为 UTF-8 原画提示词。可以用 `import-art --image transparent.png` 接入已经选定的透明原画。Agent 核对角色造型及朝向后再拆图。`parts.json` 按要求的绘制顺序列出部件，明确远近、遮挡与完整关节。OpenRouter 返回逐件分割结果，每张应保留原画画布和透明背景。使用 Google 原生拆图时，2–5 个前景部件可一次拆分，背景层会舍弃。更多部件或 `--segment` 会逐件请求。源图需使用 Gemini 支持的标准画幅。

```json
[
  {"name":"torso","description":"躯干和外套，含肩部被上臂挡住的区域"},
  {"name":"head","description":"头与头饰，保留颈部和躯干重叠的轮廓"}
]
```

绑骨前检查各部件回叠后的位置、颜色和轮廓。Agent 可用 `import-parts --spec parts.json` 登记修过的透明 PNG。每项加 `file`，可用相对于清单文件的路径。`cut` 也接受带 `file` 的条目，用于复用与当前原画对齐的部件，剩余条目会继续生成。所有 PNG 需保留同一完整画布。网页可放大预览部件，`status` 包含每个部件的实际像素边界。

### 绑定和动作验收

`rig.json` 的 `at` 默认使用拆图画布的像素坐标，原点在左上角。若云端拆件偏移或整体画幅与锁图分辨率不同，可给槽位指定可选的目标矩形，例如 `{"part":"head","bone":"head","placement":[350,240,620,490]}`。`placement` 用左、上、右、下四个坐标指定可见内容在绑定姿势中的范围，与 `at` 使用同一坐标系。省略时使用该部件在原画布上的实际像素边界。普通附件用位置和缩放对齐，带 `mesh` 的附件按顶点权重绑定，均保留原贴图分辨率。

`root` 放在脚底基线，`body` 放在躯干中心。父骨骼排在子骨骼之前，`slots` 按从后到前绘制顺序列出每个部件。`animations` 使用 Spine 4.3 的动画 JSON 结构，时间单位是秒。下面是最小绑定示例，实际交付按角色补齐待机、跑步、攻击和受击。

可在绑定方案顶层写入 `"impactTime": 0.5`，标记从 `attack` 起点到出手的秒数，取值应在攻击时长内。近战选打到目标的时刻，投掷选道具离手的时刻。工作台用它对齐预览，技能编辑器按此值初始化 `spine.releaseSeconds`。导出的骨骼动画时长保持不变。

打开[同组骨骼验收](http://127.0.0.1:4317/bone-review.html?action=attack)，点「出手定格」对齐每只怪物的出手时刻，左右箭头以 1/30 秒为步长前后检查。点角色进入单独的播放器和下载区。旧版工程仍可单独查看，再次发布绑定方案后可加入同步播放。

同组页右上角显示「固定取景」时，每个角色的待机、跑步、攻击和受击共用一个取景框。播放器按四个动作的最大活动范围预留空间，切换时只换动作和时间，镜头中心和倍率保持不变。武器挥得远的角色在待机时会有较多留白。验收时可暂停并分别拖到动作起点，观察脚底基线和头部尺寸。单角色预览可手动缩放，双击恢复取景。

工作台会用本机 Bone-2D 播放器读取已发布的预览数据，兼容仍会按动作缩放的旧预览。版本对照时，若两边都提供取景范围，工作台会取并集，让新旧版以同样的倍率和地面位置播放。升级后请刷新已打开的验收页。若显示「原版预览」，说明有播放器未确认固定取景，可检查本机 Bone-2D 安装及依赖，重启工作台后再试。

点「对照原画」可同步比较锁图与拆件复原。拖动分界线检查轮廓和接缝，点「原画」或「拆件复原」查看单侧全图。复原按绑定时的绘制顺序和位置显示所有透明件。若使用原画像素坐标进行绑定，且云端返回的画布分辨率不同，请在方案顶层写入原画尺寸，如 `"canvas": [1024, 1024]`。省略时使用拆图画布的尺寸。

保留旧版做动作对照时，在提交新绑定前记下该角色的 `bone.rig.id`，在 `rig --plan rig.json` 后追加 `--compare-with <旧版工程 ID>`。对照版本须有本机的工程及预览文件。打开[跑步对照](http://127.0.0.1:4317/bone-review.html?action=move&compare=1)选择对应分组。

#### 左向双足角色的绑定

1. 沿用角色锁图，先看两只鞋尖是否都朝左。腿脚素材朝向正确的角色保留原件。若只有一边朝左，另一边可用 `source` 指向同一张完整透明件。以实际图像判断左右，槽位名可能按画面方向命名。四足支架、悬浮体和特殊不对称设计单独判断。
2. 让大腿骨挂在 `body` 下，原点在腰带内侧的髋关节，小腿骨从膝盖开始。脚挂在 `root` 下，分别控制两脚的位置和角度。每个槽位仍用自己的名称和骨骼。素材共用一个图集区域，无需翻转或覆盖原件。
3. 按实际关节位置在大腿、膝、鞋口和鞋底分配权重。下例只展示单个槽位，`source` 引用同一批拆件里的原始名称。`tint` 是可选的六位 RGB 乘色，可略压暗后排腿。

```json
{
  "part": "near_leg",
  "source": "far_leg",
  "bone": "near_leg",
  "placement": [466, 730, 587, 877],
  "mesh": {
    "columns": 8,
    "rows": [
      { "v": 0, "offset": -72, "weights": { "near_leg_thigh": 1 } },
      { "v": 0.26, "offset": -31, "weights": { "near_leg_thigh": 0.1, "near_leg_shin": 0.8, "near_leg": 0.1 } },
      { "v": 0.43, "weights": { "near_leg": 1 } },
      { "v": 1, "weights": { "near_leg": 1 } }
    ]
  }
}
```

`v` 沿可见贴图从上到下严格递增，首尾为 0 和 1。`offset` 为该行沿原画 X 轴的偏移像素，每行最多 4 根骨骼，正权重合计为 1。鞋口以下的各行完全跟随脚骨，避免鞋底弯折。髋部换位后仍要检查低头下压和后仰时的重叠量。

跑步按落脚、承重、蹬离和摆腿检查，重装角色留双脚承重阶段，敏捷角色可短暂腾空。支撑期让脚相对身体匀速向右移动，按鞋底轮廓补偿脚跟和脚尖滚动位置。游戏内的物体速度还需匹配动画每周期的前进距离、角色缩放和播放倍率。绑定和步态参考 [Spineboy 的腿部绑定](https://esotericsoftware.com/spine-examples-spineboy#Legs) 与 [Stanford 的动画关键姿势示例](https://web.stanford.edu/class/cs248/pdf/class_03_animation.pdf#page=17)。

#### 腰腹跟随腿骨

保留锁图和已验收的腿部曲线，只让跑步时的腹部、衣摆或底盘下缘随腿骨形变。在[腰腹特写](http://127.0.0.1:4317/bone-review.html?action=move&compare=1&focus=waist)检查行走时腹部与髋部的衔接。

`mesh.rows[].weights` 可写成整行共用的权重对象，也可写成从画面左到右排列的顶点权重数组。数组长度等于 `columns + 1`。每个顶点保留 1–4 个正权重，总和为 1。顶层网格属于躯干，靠近腿根时逐渐混入相应侧的大腿骨。腰带扣、铆钉等硬质部位应让相邻顶点具有相近的配比，避免金属件随腿伸缩。爬虫按四个支点分配底盘下缘的权重。

下面是一个简化槽位。坐标默认沿用原拆件位置，实际制作时需按腰部高度和左右髋关节调整。

```json
{
  "part": "core",
  "bone": "body",
  "mesh": {
    "actions": ["move"],
    "columns": 2,
    "rows": [
      { "v": 0, "weights": { "body": 1 } },
      { "v": 0.45, "weights": { "body": 1 } },
      { "v": 0.72, "weights": [
        { "body": 0.82, "far_leg_thigh": 0.18 },
        { "body": 0.90, "far_leg_thigh": 0.05, "near_leg_thigh": 0.05 },
        { "body": 0.82, "near_leg_thigh": 0.18 }
      ] },
      { "v": 1, "weights": [
        { "body": 0.75, "far_leg_thigh": 0.25 },
        { "body": 0.84, "far_leg_thigh": 0.08, "near_leg_thigh": 0.08 },
        { "body": 0.75, "near_leg_thigh": 0.25 }
      ] }
    ]
  }
}
```

省略 `mesh.actions` 时，所有动作默认使用网格。指定动作列表时，绑定静姿和其余动作保留普通附件，上例在 `move` 的槽位时间线上选用 `core_flex`。两个附件共用 `core` 贴图，原有的隐藏和重新显示时间保留。检查导出时应查看指定动作的附件关键帧及实际网格顶点，单看绑定静姿无法判断形变。重做时把验收通过的工程 ID 传给 `--compare-with`。

#### 随骨骼播放的局部序列帧

火苗、电弧和指示灯可以在原槽位上换图。把绑定静姿用的贴图作为首帧，后续帧与首帧使用相同的裁切框、透明画布尺寸和关节位置。在 `rig.json` 的对应槽位中声明额外帧，路径相对于绑定文件目录。

```json
{
  "part": "lamp",
  "bone": "lamp",
  "sequence": {
    "fps": 12,
    "frames": ["fx/lamp-1.png", "fx/lamp-2.png", "fx/lamp-3.png"]
  }
}
```

每个槽位可追加 1 至 63 张带透明通道的 PNG。默认目标帧率为 12，绑定时按各动作时长取最接近的整轮数，至少播放一轮，末尾回到首帧。附件复用原位置、缩放和网格权重，`mesh.actions` 指定的动作也会换帧。含独立显隐或换图关键帧的槽位需要单独编排。用制作脚本生成方案时，把同一配置写入 `recipe.sequences[部件名]`。复制方案时一并复制帧文件，重新导出后检查每个动作的附件轨道和图集尺寸。

#### 独立播放的普攻投射物

绑定方案负责角色、挂点与 `impactTime`。在出手前让武器或手掌带动 `muzzle` 或 `release`，在离手时隐藏角色手中的投掷物。角色身上常驻的火焰、液体等仍可使用附件换图。发布后到[普攻技能配置](#普攻技能配置)选择「拆图骨骼」并配置独立素材。旧版 `recipe.skill` 不再随角色发布。

#### 调整网格一端的接点

关节对齐时若需要保留另一端的轮廓，可在 `mesh.columnOffsets` 从左到右填写 `columns + 1` 对像素偏移 `[dx, dy]`，向右、向下为正。相邻列必须保持左右顺序，同一网格请勿同时使用行偏移。制作脚本的铰链网格用 `recipe.columnOffsets[部件名]` 传入 13 对偏移。工作台「对照原画」同步使用这些偏移。

#### 最小绑定示例

```json
{
  "bones": [
    {"name":"root","at":[512,896]},
    {"name":"body","parent":"root","at":[512,620]},
    {"name":"head","parent":"body","at":[496,458]}
  ],
  "slots": [
    {"part":"torso","bone":"body"},
    {"part":"head","bone":"head"}
  ],
  "animations": {
    "idle": {"bones":{"head":{"rotate":[{"value":0},{"time":0.8,"value":2},{"time":1.6,"value":0}]}}}
  }
}
```

`rig` 使用 Bone-2D 导入、校验和导出。若需要权重网格、约束或进一步修动作，可在指定的 Bone-2D 编辑器处理，再用 `publish --project character.bone2d` 发布保存了内嵌贴图的工程。预览采用 Bone-2D 自带的播放器。网页提供 `.bone2d` 与 Spine JSON、atlas、PNG 的 ZIP，导出版本记录在界面上。若目标游戏使用 Spine 4.2.43，可从工作台绑定源数据[生成可编辑的 4.2 工程](spine-production.md#交付可编辑的-spine-42-工程)，再按游戏配置导出二进制。

任务状态和素材保存在 `data/agent` 与 `data/media`。重做上游成功时，当前下游预览会回到待制作状态，已写入的旧素材文件保留。失败会在任务区显示，保留上一版成果。Agent 进程被强制中断且留下角色锁时，用 `bone <角色 ID> recover` 核对进程并恢复。工作台与 Agent 按同一个服务端口确定项目。

## 故障恢复与迁移

| 现象 | 处理 |
| --- | --- |
| 能查询 OpenRouter 密钥和模型，`chat/completions` 生图返回 403 | 实跑返回 `This model is not available in your region.`。本项目走 `/api/v1/images` 及 Google Vertex 路由。用工作台任务记录和返回码确认故障发生在哪个接口。 |
| Google 直连返回 429，配额上限为 0 | 检查该 Gemini 项目的结算及模型配额。需沿用当前 OpenRouter 流程时，拆图用 `--provider openrouter`。 |
| OpenRouter 拆图部分超时 | 在角色 `status` 查失败的拆图任务 ID，从 `data/media/<任务 ID>/` 找已成功的同批部件。在下一份清单的对应条目加 `file`，再运行 `cut` 补缺项。 |
| Bone-2D 或 Pillow 不可用 | 按[安装 Bone-2D](#安装-bone-2d)检查仓库路径和 `dist-cli/bone2d.js`，用 `ANIMSTUDIO_PYTHON` 指定含 Pillow 的解释器。 |

搬迁时先关闭项目，复制包含 `animstudio.project.json` 的整个文件夹，再用工作台打开新位置。换电脑或 Windows 用户后须重新配置 DPAPI 加密的 OpenRouter、Gemini 和 SSH 凭据，并核对 Bone-2D、Python、FFmpeg 等本机工具。

## 本地验证

`node --test tests/bone-workflow.test.mjs` 用隔离目录和模拟的 OpenRouter、Google REST 响应检查原画、拆件与 Bone-2D 导出。测试使用本地 Bone-2D 和 Python Pillow。
