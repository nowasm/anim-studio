import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, statSync } from 'node:fs';
import { copyFile, lstat, mkdir, open, readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

const windows = process.platform === 'win32';
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const candidateTimeout = 12 * 60 * 1000;
const desktopModels = ['gpt-6.2-astra', 'gpt-6.2-sol'];
const standaloneModels = ['gpt-6.1-sol', 'gpt-6.1-terra'];
const directions = [
  '优先考虑参考图的线条节奏和贴近设计卡的标准轮廓。',
  '在设计卡限定内探索不同的不对称表情和眉眼组合，显示角色性格。',
  '在配色范围内探索明暗面积分配与标志道具的几何切面。',
  '在保持设计卡比例和装备的前提下探索头、躯干与道具的外轮廓节奏。',
  '在配色范围内调整次色与角色识别色的面积，强调缩略图辨识度。',
  '以细锐结构线和利落硬边切光为主探索另一种成熟画法。',
  '保持角色必要元素，探索额外一种微妙的重心姿态和表情。',
  '转换轮廓中次要形状的大小关系，保留角色标志道具与阵营识别。',
  '探索装备与身体之间的留白和遮挡关系，让双手、武器和尾巴在完整剪影中清楚可分。',
  '探索毛皮、布料和金属之间的硬边材质对比，在角色设计卡范围内强化主次关系并简化零碎细节。',
];
export const maxArtCandidates = directions.length;

function isExecutable(file) {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

export function resolveCodex(configured = '') {
  const bundled = process.env.CODEX_APP_RUNTIME_CLI_PATH;
  if (!configured.trim() && bundled && path.isAbsolute(bundled) && isExecutable(bundled)) return bundled;
  const command = configured.trim() || 'codex';
  const explicit = path.isAbsolute(command) || /[/\\]/.test(command);
  const searchDirs = (process.env.PATH || '').split(path.delimiter).filter(path.isAbsolute);
  const files = explicit ? [path.resolve(command)] : searchDirs.map(dir => path.join(dir, command));

  for (const file of files) {
    if (!windows && isExecutable(file)) return file;
    if (!windows) continue;

    const extension = path.extname(file).toLowerCase();
    if (!extension && isExecutable(`${file}.exe`)) return `${file}.exe`;
    if (extension === '.exe' && isExecutable(file)) return file;

    // npm's Windows cmd/ps1 shims can be resolved without evaluating a shell.
    if (!['codex', 'codex.cmd', 'codex.ps1'].includes(path.basename(file).toLowerCase())) continue;
    const cpu = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
    if (!cpu) continue;
    const packageRoot = path.join(path.dirname(file), 'node_modules', '@openai', 'codex');
    const executableParts = [`${cpu}-pc-windows-msvc`, 'bin', 'codex.exe'];
    const native = [
      path.join(packageRoot, 'node_modules', '@openai', `codex-win32-${process.arch}`, 'vendor', ...executableParts),
      path.join(packageRoot, '..', `codex-win32-${process.arch}`, 'vendor', ...executableParts),
      path.join(packageRoot, 'vendor', ...executableParts),
    ].find(isExecutable);
    if (native) return native;
  }
  return null;
}

async function isPng(file) {
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size < 45 || info.size > 32 * 1024 * 1024) return false;
    const handle = await open(file, 'r');
    try {
      const header = Buffer.alloc(25);
      const { bytesRead } = await handle.read(header, 0, header.length, 0);
      return bytesRead === header.length && header.subarray(0, 8).equals(pngSignature)
        && header.subarray(12, 16).toString() === 'IHDR'
        && header.readUInt32BE(16) > 0 && header.readUInt32BE(20) > 0;
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
}

async function demoSources(character, references, count) {
  const examples = [...(character.demoImagePaths || []), character.demoImagePath].filter(Boolean);
  const fallback = references.filter(reference => reference.path).map(reference => reference.path);
  const distinct = new Map();
  for (const group of [examples, fallback]) {
    for (const file of new Set(group)) {
      if (!await isPng(file)) continue;
      const hash = createHash('sha256').update(await readFile(file)).digest('hex');
      distinct.set(hash, file);
      if (distinct.size === count) break;
    }
    if (distinct.size) break;
  }
  if (!distinct.size) throw new Error('找不到可读取的演示参考 PNG。请在原工具页上传 PNG 画风参考图，或为项目配置参考图。');
  return [...distinct.values()];
}

function makePrompt(character, index, count, references) {
  const customStyle = references.some(reference => reference.customStyle);
  const referenceNotes = references.map((reference, i) =>
    `附件 ${i + 1}：${reference.customStyle ? '用户设置的画风参考图' : reference.label}`).join('\n');
  return [
    '调用 Codex 内置 $imagegen / image_generation 生成一张新的 PNG 游戏角色原画。',
    '直接使用内置图片生成工具的透明背景选项。使用工具的原始 PNG 产出即可。避免写程序绘图、用命令处理图片或调用外部 API。',
    '纯透明背景，正方形画布，仅显示一个全身角色，角色和武器完整入画，四周有动画活动余量。适用于后续生成固定机位的动作视频。',
    '沿用规划中的 2D 游戏视角，双脚踩同一水平线，禁止字标、影子、地板、粒子、动作线和武器特效。',
    `角色：${character.name}（${character.id}）\n${character.prompt}`,
    character.extraNotes && `本轮评审备注：${character.extraNotes}`,
    referenceNotes && (customStyle
      ? `所有附件都是正式生图的画风参考。综合多张图共同的笔触、线条节奏、色块、光影与材质风格；保留设计卡指定的角色身份、装备、轮廓和配色。不要照搬附件中的角色、道具、文字或构图。\n${referenceNotes}`
      : `附图用于核对角色设计文档的美术语言。不要照搬附件角色、道具或场景。\n${referenceNotes}`),
    `本轮候选 ${index + 1}/${count} 的探索方向：${directions[index % directions.length]}`,
    '完成后只回复生成工具返回的 PNG 文件路径。',
  ].filter(Boolean).join('\n\n');
}

function executeCodex(executable, args, prompt, cwd, env) {
  return new Promise((resolve, reject) => {
    const proc = spawn(executable, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const stdout = createInterface({ input: proc.stdout });
    let threadId;
    let lastError = '';
    let lastStderr = '';
    let toolFailure = '';
    const saved = new Set();
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error('Codex 等待此候选原画超过 12 分钟。请检查网络连接或稍后重试。'));
    }, candidateTimeout);

    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', chunk => { lastStderr = (lastStderr + chunk).slice(-3000); });
    stdout.on('line', line => {
      try {
        const event = JSON.parse(line);
        if (event.type === 'thread.started' && /^[\w-]{1,100}$/.test(event.thread_id || '')) {
          threadId = event.thread_id;
        }
        if (event.type === 'error' || event.type === 'turn.failed') {
          const reported = event.error?.message || event.message;
          if (typeof reported === 'string') lastError = reported;
        }
        const item = event.item;
        if (event.type === 'item.completed' && ['image_generation', 'imageGeneration'].includes(item?.type)) {
          const file = item.saved_path || item.savedPath;
          if (typeof file === 'string' && path.isAbsolute(file)) saved.add(file);
          if (item.failure?.type) toolFailure = item.failure.type;
        }
      } catch {
        // CLI startup chatter is independent from its JSONL event stream.
      }
    });
    proc.stdin.on('error', () => {});
    proc.stdin.end(prompt, 'utf8');
    proc.once('error', error => {
      clearTimeout(timer);
      reject(new Error(`无法启动本机 Codex（${error.code || 'UNKNOWN'}）。请检查 Codex 路径。`));
    });
    proc.once('close', code => {
      clearTimeout(timer);
      const reported = (lastError || lastStderr).trim();
      let message = reported;
      try { message = JSON.parse(reported).error?.message || reported; }
      catch { /* Codex also reports plain-text errors. */ }
      const detail = message.replace(/\s+/g, ' ').slice(-420);
      if (code !== 0) {
        const error = new Error(`Codex 退出（${code ?? '信号终止'}）。${detail || '请检查本机 Codex 登录和模型设置。'}`);
        error.modelUnavailable = /model_not_found|model.+not supported when using Codex|model.+does not exist|do not have access to (?:the|this) model/i.test(reported);
        reject(error);
      } else {
        resolve({ threadId, saved, toolFailure });
      }
    });
  });
}

async function generatedPng({ threadId, saved, toolFailure }) {
  const generatedDir = path.resolve(process.env.CODEX_HOME || path.join(homedir(), '.codex'), 'generated_images');
  const files = [...saved].reverse().filter(file => {
    const relative = path.relative(generatedDir, file);
    return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
  });
  if (threadId) {
    const threadDir = path.join(generatedDir, threadId);
    const names = await readdir(threadDir).catch(() => []);
    files.push(...names.filter(file => path.extname(file).toLowerCase() === '.png')
      .sort().reverse().map(file => path.join(threadDir, file)));
  }
  for (const file of new Set(files)) {
    if (await isPng(file)) return file;
  }
  if (/usage.?limit/i.test(toolFailure)) throw new Error('Codex 图片生成额度已用完。请等待额度恢复后重试。');
  throw new Error('Codex 本轮没有产出可读取的 PNG。请确认 `codex login status` 和本机所选模型支持内置图片生成。');
}

export async function runArt({
  config, character, count, outputDir, references = [], styleReferences = [],
  update = () => {}, onCandidate = () => {},
}) {
  if (!Number.isInteger(count) || count < 1 || count > maxArtCandidates) {
    throw new Error(`候选数量必须为 1–${maxArtCandidates} 张。`);
  }
  const directory = path.resolve(outputDir);
  await mkdir(directory, { recursive: true });
  const destinations = Array.from({ length: count }, (_, index) => path.join(directory, `candidate-${index + 1}.png`));

  if (config.mode === 'demo') {
    const sources = await demoSources(character, [...references, ...styleReferences], count);
    if (sources.length < count) update(10, `演示素材包含 ${sources.length} 张不同图片，剩余候选复用演示素材。`);
    for (const [index, destination] of destinations.entries()) {
      await copyFile(sources[index % sources.length], destination);
      await onCandidate(destination, index);
    }
    update(96, '演示候选已存入工作台。');
    return destinations;
  }

  const executable = resolveCodex(config.codexPath);
  if (!executable) throw new Error('找不到本机 Codex。请安装 Codex CLI，或在连接设置中填写 codex.exe 的绝对路径。');
  const suitable = styleReferences.length
    ? styleReferences.map(reference => ({ ...reference, customStyle: true }))
    : references.filter(reference => !character.referenceIds?.length || character.referenceIds.includes(reference.id));
  const attached = [];
  for (const reference of suitable.filter(reference => reference.path)) {
    if (reference.customStyle) {
      const info = await lstat(reference.path).catch(() => null);
      if (!info?.isFile() || !info.size) throw new Error('已设置的画风参考图文件不可读，请重新上传。');
      attached.push(reference);
    } else if (await isPng(reference.path)) attached.push(reference);
  }
  const args = [
    '--ask-for-approval', 'never', 'exec', '--skip-git-repo-check', '--ephemeral',
    '--json', '--color', 'never', '--sandbox', 'read-only', '--enable', 'image_generation',
    '--disable', 'hooks', '-c', 'model_reasoning_effort="low"', '--cd', directory,
    ...attached.flatMap(reference => ['--image', path.resolve(reference.path)]),
  ];
  const usingDesktop = executable === process.env.CODEX_APP_RUNTIME_CLI_PATH;
  const models = config.codexModel ? [config.codexModel] : usingDesktop ? desktopModels : standaloneModels;
  const env = { ...process.env };
  if (!usingDesktop) delete env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE;
  let modelIndex = 0;
  const generated = new Set();
  for (const [index, destination] of destinations.entries()) {
    const progress = Math.round(8 + (index / count) * 84);
    const prompt = makePrompt(character, index, count, attached);
    let result;
    while (!result) {
      const model = models[modelIndex];
      update(progress, `Codex ${model} 正在生成候选 ${index + 1}/${count}…`);
      try {
        result = await executeCodex(executable, [...args, '--model', model, '--', '-'], prompt, directory, env);
      } catch (error) {
        if (!error.modelUnavailable) throw error;
        if (modelIndex === models.length - 1) {
          const target = config.codexModel ? `模型 ${model}` : `内置模型（${models.join('、')}）`;
          throw new Error(`当前 Codex 账号无法使用${target}。请在「连接设置 → Codex 生图模型」填写账号支持的模型 ID，或检查 Codex 登录账号。`);
        }
        modelIndex++;
      }
    }
    const file = await generatedPng(result);
    const hash = createHash('sha256').update(await readFile(file)).digest('hex');
    if (generated.has(hash)) throw new Error(`Codex 返回了重复的第 ${index + 1} 张候选。请重试生成任务。`);
    generated.add(hash);
    await copyFile(file, destination);
    await onCandidate(destination, index);
  }
  update(96, '原画候选已存入工作台。');
  return destinations;
}
