import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, copyFile, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { agentMediaDir, agentMediaUrl, agentStateDir, bone2dCli, bone2dDir, readBoneWorkflow } from './agent-state.mjs';
import { makeBonePlayer } from './bone-player.mjs';
import { inside } from './http.mjs';
import { skinStrip } from './bone-strip.mjs';
import { bindSequences } from './bone-sequence.mjs';
import { aspectRatios, nanoBanana, nanoBananaModel } from './nano-banana.mjs';
import { openRouterModel, openRouterNanoBanana } from './openrouter-images.mjs';

const execute = promisify(execFile);
const imageHelper = fileURLToPath(new URL('../scripts/agent-image-tools.py', import.meta.url));
const safeName = value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,47}$/.test(value);
const jsonFile = async file => JSON.parse((await readFile(path.resolve(file), 'utf8')).replace(/^\uFEFF/, ''));
const writeJson = (file, value) => writeFile(file, JSON.stringify(value, null, 2));
const mediaPath = url => {
  expect(/^\/media\/[a-f0-9-]{36}\//.test(url), '项目的素材 URL 无效。');
  return inside(agentMediaDir, url.slice('/media/'.length).split('/').map(decodeURIComponent).join(path.sep));
};

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

async function python(...args) {
  const { stdout } = await execute(process.env.ANIMSTUDIO_PYTHON || 'python', [imageHelper, ...args], {
    timeout: 120_000, windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' },
  });
  return stdout;
}

async function inspect(file, output) {
  return JSON.parse(await python('image', file, ...(output ? [output] : [])));
}

async function runBone(...args) {
  await access(bone2dCli).catch(() => {
    throw new Error('未找到 Bone-2D，请设置 ANIMSTUDIO_BONE2D_DIR 或本机 settings.json 的 bone2dDir。');
  });
  return execute(process.execPath, [bone2dCli, ...args], { cwd: bone2dDir, timeout: 120_000, windowsHide: true });
}

function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

async function writeState(file, workflow) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await writeJson(temp, workflow);
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

const stages = {
  concept: ['concept', 'OpenRouter · Nano Banana 3 正在生成原画'],
  'import-art': ['concept', '正在检查原画'],
  cut: ['parts', 'Nano Banana 3 正在拆分部件'],
  'import-parts': ['parts', '正在检查部件和透明通道'],
  rig: ['rig', '正在绑定部件并生成 Bone-2D 工程'],
  publish: ['rig', '正在检查并导出 Bone-2D 工程'],
};

export async function runBoneStage(id, command, options, checkSession) {
  expect(agentStateDir && agentMediaDir, '请先打开项目。');
  await mkdir(agentStateDir, { recursive: true });
  const lock = path.join(agentStateDir, id + '.lock');
  if (command === 'recover') {
    await checkSession?.();
    const owner = Number(await readFile(lock, 'utf8'));
    expect(owner && !alive(owner), '任务仍在执行，或锁文件缺少可核对的进程号。');
    const workflow = readBoneWorkflow(id);
    if (workflow.job?.status === 'running') {
      workflow.job = { ...workflow.job, status: 'failed', message: 'Agent 进程已中断', finishedAt: new Date().toISOString() };
      workflow.history = [workflow.job, ...(workflow.history ?? [])].slice(0, 12);
      await writeState(path.join(agentStateDir, id + '.json'), workflow);
    }
    await rm(lock);
    return workflow;
  }
  const [stage, label] = stages[command];
  const handle = await open(lock, 'wx').catch(error => {
    if (error.code === 'EEXIST') throw new Error('该角色已有骨骼任务。若进程已中断，请先执行 bone recover。');
    throw error;
  });
  try {
    await handle.writeFile(String(process.pid));
  } finally {
    await handle.close();
  }
  const run = randomUUID();
  const folder = path.join(agentMediaDir, run);
  const manifest = path.join(agentStateDir, id + '.json');
  try {
    // After the lock exists, project switching waits for this process.
    await checkSession?.();
    const workflow = readBoneWorkflow(id);
    await mkdir(folder, { recursive: true });
    const job = { id: run, stage, status: 'running', message: label, createdAt: new Date().toISOString() };
    workflow.job = job;
    const update = async message => {
      job.message = message;
      await writeState(manifest, workflow);
    };
    await writeState(manifest, workflow);
    try {
      const context = { run, folder, workflow, id, update };
      if (stage === 'concept') {
        workflow.concept = await concept(command, options, context);
        delete workflow.parts;
        delete workflow.rig;
      } else if (stage === 'parts') {
        workflow.parts = await parts(command, options, context);
        delete workflow.rig;
      } else {
        workflow.rig = await rig(command, options, context);
      }
      Object.assign(job, { status: 'completed', message: '产物已发布' });
    } catch (error) {
      const message = String(error.stderr?.trim() || error.message).slice(0, 800);
      Object.assign(job, { status: 'failed', message });
      throw new Error(message);
    } finally {
      job.finishedAt = new Date().toISOString();
      workflow.history = [job, ...(workflow.history ?? [])].slice(0, 12);
      await writeState(manifest, workflow);
    }
    return workflow;
  } finally {
    await rm(lock);
  }
}

function pngData(bytes, mime_type = 'image/png') {
  return { type: 'image', mime_type, data: bytes.toString('base64') };
}

async function concept(command, options, { folder, run }) {
  const filename = path.join(folder, 'concept.png');
  if (command === 'import-art') {
    await copyFile(options.image, filename);
  } else {
    const prompt = (await readFile(options.prompt, 'utf8')).trim();
    expect(prompt, '原画提示词文件不能为空。');
    const input = [];
    for (const file of options.reference ?? []) {
      const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
      const format = mime[path.extname(file).toLowerCase()];
      expect(format, '参考图支持 PNG、JPG 或 WebP。');
      input.push(pngData(await readFile(file), format));
    }
    const stride = 'For a side-view or three-quarter walking biped, show both boots in profile with both toes pointing in the direction of travel. Keep any explicitly specified stance or asymmetry.';
    input.push({ type: 'text', text: prompt + '\n' + stride });
    const [image] = await openRouterNanoBanana({ input, aspect: options.aspect, size: options.size });
    await writeFile(filename, image);
  }
  const info = await inspect(filename);
  expect(info.bounds && info.transparent, '原画需要非空且有实际透明像素的 PNG。');
  return {
    id: run, url: agentMediaUrl(run, 'concept.png'), width: info.width, height: info.height,
    source: command === 'concept' ? 'OpenRouter · ' + openRouterModel : '导入原画', createdAt: new Date().toISOString(),
  };
}

function closestAspect({ width, height }) {
  const ratio = width / height;
  const distance = aspect => {
    const [w, h] = aspect.split(':').map(Number);
    return Math.abs(Math.log(ratio / (w / h)));
  };
  const best = [...aspectRatios].sort((a, b) => distance(a) - distance(b))[0];
  expect(distance(best) < 0.012, '拆图需要受支持的画幅。请先对原画补齐透明画布，再导入。');
  return best;
}

async function parts(command, options, { folder, run, workflow, update }) {
  expect(workflow.concept, '请先生成或导入骨骼路径的透明原画。');
  const specFile = path.resolve(options.spec);
  const spec = await jsonFile(specFile);
  expect(Array.isArray(spec) && spec.length >= 2 && spec.length <= 24, '部件清单需要 2–24 项。');
  expect(spec.every(item => safeName(item?.name)) && new Set(spec.map(item => item.name)).size === spec.length,
    '部件 name 必须是唯一的英文小写标识。');
  const provider = options.provider ?? (workflow.concept.source?.startsWith('OpenRouter') ? 'openrouter' : 'google');
  expect(['openrouter', 'google'].includes(provider), '拆图服务请选择 openrouter 或 google。');
  const viaRouter = provider === 'openrouter';
  let batch;
  let segment;
  if (command === 'cut') {
    expect(spec.every(item => typeof item.description === 'string' && item.description.trim()),
      '每个部件都需要 description，指出相对画面的左右、遮挡和轮廓。');
    const sourceFile = mediaPath(workflow.concept.url);
    const cutInput = path.join(folder, 'source-for-cut.png');
    await python('clean-alpha', sourceFile, cutInput);
    const source = pngData(await readFile(cutInput));
    await rm(cutInput);
    const aspect = closestAspect(workflow.concept);
    const imageRequest = viaRouter ? openRouterNanoBanana : nanoBanana;
    const request = (text, decompose = false) => imageRequest({
      input: [source, { type: 'text', text }], aspect, size: options.size, decompose,
      ...(viaRouter ? { timeoutMs: 120_000 } : {}),
    });
    const registration = 'Keep the exact original full canvas, character angle, scale and pixel registration. Never re-center or add shadows, effects, or labels. Preserve shape and palette. Fill only concealed overlap needed for joint movement. If the requested part contains a thigh, extend its hidden top behind the pelvis to the original hip pivot, preserving the visible silhouette and toe direction.';
    if (!viaRouter && spec.length <= 5 && !options.segment && spec.every(item => !item.file)) {
      const ordered = spec.map(({ description }, i) => (i + 2) + ') ' + description).join('\n');
      const result = await request(
        'Decompose into exactly ' + (spec.length + 1) + ' registered PNG layers, in this order:\n'
        + '1) background without the character.\n' + ordered + '\nAll foreground layers have real alpha. ' + registration, true,
      );
      expect(result.length === spec.length + 1, 'Nano Banana 3 返回的分层数量不符，可使用 --segment 逐件拆分。');
      batch = result.slice(1);
    } else {
      segment = async ({ name, description }) => {
        const result = await request('Isolate only the specified animation part as one transparent RGBA PNG. '
          + description + '. ' + registration + ' Erase every other part as well as all background pixels.');
        expect(result.length === 1, name + ' 的分割结果数量不符。');
        return result[0];
      };
    }
  }
  const pieces = [];
  async function savePiece(item, image) {
    const file = path.join(folder, item.name + '.png');
    if (image) {
      await writeFile(file, image);
    } else {
      expect(typeof item.file === 'string' && item.file, '导入的部件需要 file 路径。');
      await copyFile(path.resolve(path.dirname(specFile), item.file), file);
    }
    const info = await inspect(file);
    expect(info.bounds && info.transparent, item.name + ' 缺少有效的透明部件。');
    const concept = workflow.concept;
    expect(Math.abs(Math.log((info.width / info.height) / (concept.width / concept.height))) < 0.012,
      item.name + ' 的画幅与原画不一致。');
    return {
      width: info.width, height: info.height,
      piece: { name: item.name, description: String(item.description ?? '').slice(0, 300), url: agentMediaUrl(run, item.name + '.png'), bounds: info.bounds },
    };
  }
  const concurrency = segment && viaRouter ? 2 : 1;
  const failures = [];
  let canvas;
  for (let start = 0; start < spec.length; start += concurrency) {
    const group = spec.slice(start, start + concurrency);
    if (segment) {
      await update((viaRouter ? 'OpenRouter' : 'Gemini') + ' 拆图 ' + pieces.length + '/' + spec.length
        + ' · 正在处理 ' + group.map(item => item.name + (item.file ? '（复用）' : '')).join('、'));
    }
    const results = await Promise.allSettled(group.map(async (item, offset) =>
      savePiece(item, segment && !item.file ? await segment(item) : batch?.[start + offset])));
    for (const [index, result] of results.entries()) {
      if (result.status === 'rejected') {
        if (!segment || !viaRouter) throw result.reason;
        failures.push(group[index].name + ' · ' + result.reason.message);
        continue;
      }
      const { width, height, piece } = result.value;
      if (!canvas) canvas = { width, height };
      expect(canvas.width === width && canvas.height === height, '拆出的部件必须使用同一个完整画布。');
      pieces.push(piece);
    }
  }
  expect(!failures.length, '已保留 ' + pieces.length + '/' + spec.length + ' 个部件。' + failures.join('；'));
  return {
    id: run, conceptId: workflow.concept.id, ...canvas, pieces,
    source: command === 'cut' ? (viaRouter ? 'OpenRouter · ' + openRouterModel : nanoBananaModel) : '导入部件',
    createdAt: new Date().toISOString(),
  };
}

function validatePlan(plan, parts) {
  expect(plan && Array.isArray(plan.bones) && plan.bones.length >= 2, '绑定方案需要 bones 数组。');
  if (plan.canvas !== undefined) {
    expect(Array.isArray(plan.canvas) && plan.canvas.length === 2 && plan.canvas.every(n => Number.isFinite(n) && n > 0),
      'canvas 应为绑定坐标系的 [宽, 高]。');
  }
  expect(plan.bones[0]?.name === 'root' && !plan.bones[0].parent, '第一根骨骼必须是 root。');
  expect(plan.bones.some(bone => bone?.name === 'body' && bone.parent === 'root'), '需要 root 下的 body 挂点。');
  const bones = new Map();
  for (const bone of plan.bones) {
    expect(bone && safeName(bone.name) && !bones.has(bone.name) && Array.isArray(bone.at)
      && bone.at.length === 2 && bone.at.every(Number.isFinite), '骨骼名必须唯一，at 应为两个像素坐标。');
    expect(bone.name === 'root' || bones.has(bone.parent), '父骨骼必须先于子骨骼定义。');
    bones.set(bone.name, bone);
  }
  expect(Array.isArray(plan.slots) && plan.slots.length === parts.pieces.length, '需要按绘制顺序绑定每个部件。');
  const names = new Set(parts.pieces.map(piece => piece.name));
  const available = new Set(names);
  for (const slot of plan.slots) {
    expect(slot && names.delete(slot.part) && bones.has(slot.bone), 'slots 必须给每个部件分配一根存在的骨骼。');
    expect(slot.source === undefined || available.has(slot.source), 'source 必须是当前拆图中存在的部件。');
    expect(slot.tint === undefined || (typeof slot.tint === 'string' && /^[0-9a-f]{6}$/i.test(slot.tint)),
      'tint 必须为 6 位 RGB 十六进制颜色。');
    if (slot.placement !== undefined) {
      const box = slot.placement;
      expect(Array.isArray(box) && box.length === 4 && box.every(Number.isFinite)
        && box[2] > box[0] && box[3] > box[1], slot.part + ' 的 placement 应为 [左, 上, 右, 下]，宽高须为正数。');
    }
  }
  expect(plan.animations && typeof plan.animations === 'object' && !Array.isArray(plan.animations)
    && Object.keys(plan.animations).length && Object.keys(plan.animations).every(safeName), '至少提供一个命名的 Spine 动画。');
  for (const { part, mesh } of plan.slots) {
    if (mesh?.actions === undefined) continue;
    const actions = mesh.actions;
    expect(Array.isArray(actions) && actions.length > 0 && new Set(actions).size === actions.length
      && actions.every(a => typeof a === 'string' && Object.hasOwn(plan.animations, a)),
      part + ' 的 mesh.actions 需要列出已定义的动作名，且不得重复。');
  }
  if (plan.impactTime !== undefined) {
    expect(plan.animations.attack && Number.isFinite(plan.impactTime) && plan.impactTime >= 0,
      'impactTime 需要对应攻击动作，单位为秒。');
  }
  return bones;
}

async function bindParts(options, { workflow, folder, id }, plan) {
  expect(workflow.parts?.pieces.length, '请先完成骨骼路径的拆图。');
  // A review reference belongs to this workstation, never to the portable
  // binding plan. Only accept a completed project belonging to this actor.
  const baseline = options['compare-with'];
  if (baseline !== undefined) {
    const known = workflow.history?.some(job => job.id === baseline && job.stage === 'rig' && job.status === 'completed');
    expect(/^[0-9a-f-]{36}$/.test(baseline) && (known || workflow.rig?.baselineId === baseline || workflow.rig?.id === baseline),
      'compare-with 需要该角色已完成的骨骼工程 ID。');
    await access(path.join(agentMediaDir, baseline, 'preview.b2d-player'));
    await access(path.join(agentMediaDir, baseline, id + '.bone2d'));
  }
  const { pieces } = workflow.parts;
  const bones = validatePlan(plan, workflow.parts);
  const partsByName = new Map(pieces.map(piece => [piece.name, piece]));
  const atlas = [];
  const attachments = {};
  const textures = new Map();
  for (const slot of plan.slots) {
    const { part, bone, placement, source = part } = slot;
    if (!textures.has(source)) {
      const filename = source + '.png';
      const { bounds } = await inspect(mediaPath(partsByName.get(source).url), path.join(folder, filename));
      const width = bounds[2] - bounds[0], height = bounds[3] - bounds[1];
      textures.set(source, { width, height });
      atlas.push([filename, 'size: ' + width + ',' + height, 'filter: Linear,Linear', 'pma: false',
        source, 'bounds: 0,0,' + width + ',' + height, ''].join('\n'));
    }
    const { width, height } = textures.get(source);
    const [x, y] = bones.get(bone).at;
    // Independently generated layers may be off-register. Keep their pixels and
    // atlas dimensions intact, and position the attachment in setup-pose space.
    const rect = placement ?? partsByName.get(part).bounds;
    const [l, t, r, b] = rect;
    const region = {
      x: (l + r) / 2 - x, y: y - (t + b) / 2, width, height,
      ...(placement || source !== part ? { scaleX: (r - l) / width, scaleY: (b - t) / height } : {}),
    };
    const mesh = slot.mesh === undefined ? null : skinStrip(slot, bones, rect, width, height);
    const geometry = slot.mesh?.actions ? region : mesh ?? region;
    attachments[part] = {
      [part]: source === part ? geometry : { ...geometry, path: source },
    };
    if (slot.mesh?.actions) {
      // Keep the region in setup and the other clips. A Spine attachment
      // timeline selects the skinned instance of the same atlas texture.
      const name = part + '_flex';
      attachments[part][name] = { ...mesh, path: source };
      for (const action of slot.mesh.actions) {
        const animation = plan.animations[action];
        const slots = animation.slots ??= {};
        const channel = slots[part] ??= {};
        const keys = channel.attachment ?? [];
        expect(Array.isArray(keys), part + ' 的 attachment 关键帧应为数组。');
        // Keep any pre-existing hide/show keys and other slot channels.
        channel.attachment = keys.map(key => key.name === part ? { ...key, name } : key);
        if (!keys.length || keys[0].time > 0) channel.attachment.unshift({ name });
      }
    }
  }
  await bindSequences({ plan, planFile: options.plan, folder, textures, attachments, atlas });
  const skeletonFile = path.join(folder, id + '.json');
  const atlasFile = path.join(folder, id + '.atlas');
  const projectFile = path.join(folder, id + '.bone2d');
  await writeJson(skeletonFile, {
    skeleton: { spine: '4.3.13' },
    bones: [...bones.values()].map(({ name, parent, at }) => {
      if (!parent) return { name };
      const [x, y] = bones.get(parent).at;
      return { name, parent, x: at[0] - x, y: y - at[1] };
    }),
    slots: plan.slots.map(({ part, bone, tint }) => ({
      name: part, bone, attachment: part, ...(tint ? { color: tint + 'ff' } : {}),
    })),
    skins: [{ name: 'default', attachments }],
    animations: plan.animations,
  });
  await writeFile(atlasFile, atlas.join('\n'));
  const imported = await runBone('import', skeletonFile, projectFile, '--atlas-file', atlasFile);
  expect(!imported.stderr.trim(), imported.stderr.trim());
  const project = await jsonFile(projectFile);
  expect(project.project.skeleton.animations.length === Object.keys(plan.animations).length
    && Object.keys(project.images).length === textures.size
    && [...textures.keys()].every(name => Object.hasOwn(project.images, name)), 'Bone-2D 导入后缺少动画或贴图。');
  if (plan.impactTime !== undefined) {
    const attack = project.project.skeleton.animations.find(animation => animation.name === 'attack');
    expect(attack && plan.impactTime <= attack.duration, 'impactTime 超出攻击动作时长。');
  }
  // A setup pose in the same coordinates as the original, before any animation
  // or auto-framing in the player. Only reference the published layers.
  return {
    impactTime: plan.impactTime,
    ...(baseline ? { baselineId: baseline } : {}),
    setup: {
      canvas: plan.canvas ?? [workflow.parts.width, workflow.parts.height],
      slots: plan.slots.map(({ part, source, placement, mesh, tint }) => ({
        part, placement: placement ?? partsByName.get(part).bounds,
        ...(source && source !== part ? { source } : {}),
        ...(tint ? { tint } : {}),
        ...(!mesh?.actions && mesh?.rows.some(row => row.offset) ? { bands: mesh.rows.map(row => [row.v, row.offset ?? 0]) } : {}),
          ...(!mesh?.actions && mesh?.columnOffsets ? { columnOffsets: mesh.columnOffsets } : {}),
      })),
    },
  };
}

async function rig(command, options, context) {
  const { id, run, folder, update } = context;
  const projectName = id + '.bone2d';
  const projectFile = path.join(folder, projectName);
  const plan = command === 'rig' ? await jsonFile(options.plan) : null;
  let review;
  if (command === 'rig') review = await bindParts(options, context, plan);
  else await copyFile(options.project, projectFile);
  await update('Bone-2D 正在检查工程并导出图集');
  await runBone('check', projectFile);
  const project = await jsonFile(projectFile);
  const { skeleton } = project.project;
  expect(skeleton.animations.length > 0, '工程需要至少一个动画。');
  expect(project.project.images.every(({ name }) => /^data:image\/(png|jpeg|webp|gif);base64,/.test(project.images?.[name] ?? '')),
    'Bone-2D 工程缺少嵌入图片，请保存包含贴图的工程。');
  const output = path.join(folder, 'spine');
  const result = await runBone('export', projectFile, output, '--format', 'json', '--atlas', '--max-size', '4096');
  expect(!result.stderr.trim(), result.stderr.trim());
  await python('zip', path.join(folder, 'spine.zip'), output);
  const exported = await jsonFile(path.join(output, skeleton.name + '.json'));
  await update('正在构建 Bone-2D 动画播放器');
  const player = await makeBonePlayer(bone2dDir, project);
  await writeFile(path.join(folder, 'preview.b2d-player'), player);
  return {
    id: run, partsId: command === 'rig' ? context.workflow.parts.id : null,
    projectUrl: agentMediaUrl(run, projectName), spineUrl: agentMediaUrl(run, 'spine.zip'),
    playerUrl: '/bone-preview/' + run, reviewUrl: '/bone-preview/' + run + '#review', ...review,
    spineVersion: exported.skeleton.spine,
    bones: skeleton.bones.length, animations: skeleton.animations.map(animation => animation.name),
    createdAt: new Date().toISOString(),
  };
}
