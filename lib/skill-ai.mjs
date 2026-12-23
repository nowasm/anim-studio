import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { resolveCodex } from './art.mjs';
import { modes, motifs, bursts, isBullet, burstPlan, boundPlan } from '../public/skill-model.js';
import { spinePoseStrip } from './skill-poses.mjs';
import { validatePlan } from './skill-plans.mjs';

const integer = { type: 'integer' };
const properties = {
  mode: { type: 'string', enum: Object.keys(modes) },
  reason: { type: 'string' }, motif: { type: 'string', enum: ['none', ...Object.keys({ ...motifs, ...bursts.hit })] },
  prompt: { type: 'string' }, x: integer, y: integer, size: integer, frames: integer, fps: integer,
  trajectory: { type: 'string', enum: ['straight', 'arc'] }, flightMs: integer,
  delivery: { type: 'string', enum: ['throw', 'fire', 'none'] },
  launchPrompt: { type: 'string' }, launchSize: integer, hitPrompt: { type: 'string' }, hitSize: integer,
};
const schema = { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };

export function fromProposal(answer, view) {
  const { mode, reason, motif, prompt, x, y, size, frames, fps, trajectory, flightMs } = answer;
  const plan = { mode, reason, offset: view.plan.offset };
  if (mode !== 'none') Object.assign(plan, {
    motif, prompt, x, y, size, frames: mode === 'single' ? 1 : frames, fps: mode === 'single' ? 12 : fps,
  });
  if (isBullet(mode)) {
    const delivery = motif === 'bomb' || view.recommended.delivery === 'throw' ? 'throw' : answer.delivery ?? 'fire';
    Object.assign(plan, { trajectory, flightMs, delivery });
    for (const stage of ['launch', 'hit']) {
      const fallback = burstPlan(stage, motif);
      const current = view.plan[stage];
      const base = current?.motif === motif ? current : fallback;
      const wording = answer[stage + 'Prompt']?.trim();
      plan[stage] = stage === 'launch' && delivery === 'throw' ? null : {
        ...base, prompt: wording || base?.prompt, size: answer[stage + 'Size'] || base?.size,
      };
    }
  }
  if (view.source.kind && mode !== 'none') {
    if (view.plan.mount) plan.mount = view.plan.mount;
    if (view.plan.charge && plan.delivery === 'fire' && motif === view.plan.motif) plan.charge = view.plan.charge;
  }
  return validatePlan(boundPlan(plan, view.source), view.source);
}

async function poseStrip(atlas, attack, frame, file) {
  const indices = [-2, -1, 0, 1, 2].map(delta => Math.max(0, Math.min(attack.frames.length - 1, frame + delta)));
  const poses = await Promise.all(indices.map(async (index, pos) => {
    const { x, y, width, height } = attack.frames[index];
    const input = await sharp(atlas).extract({ left: x, top: y, width, height }).resize(240, 240).png().toBuffer();
    return { input, left: 240 * pos, top: 0 };
  }));
  await sharp({ create: { width: 1200, height: 240, channels: 3, background: '#383e4a' } })
    .composite(poses).png().toFile(file);
}

function infer(executable, args, cwd, prompt) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    let diagnostic = '', timeout = false;
    const timer = setTimeout(() => { timeout = true; child.kill(); }, 180_000);
    child.stderr.on('data', data => { diagnostic = (diagnostic + data.toString()).slice(-5000); });
    child.on('error', () => reject(new Error('本机 Codex 启动失败，请检查路径。')));
    child.on('close', code => {
      clearTimeout(timer);
      if (timeout) return reject(new Error('AI 规划超时，已保留当前方案。'));
      if (code === 0) return resolve();
      // Do not return Codex console output, prompts, config, or account details to the workbench.
      const hint = /unauthorized|401|login|authentication/i.test(diagnostic) ? '请检查 Codex 登录状态。'
        : /quota|limit|429/i.test(diagnostic) ? '请检查 Codex 剩余额度。'
        : /unsupported|unexpected argument|unknown feature/i.test(diagnostic) ? '请检查 Codex CLI 版本及模型配置。'
        : '请检查本机 Codex 连接和可用模型。';
      reject(new Error(`AI 规划失败（${code}）。${hint}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

export async function planSkillWithAI({ config, character, view, feedback, atlas, attack, carrier, update }) {
  const executable = resolveCodex(config.codexPath);
  if (!executable) throw new Error('未找到本机 Codex，请在原工具页检查路径。');
  const dir = await mkdtemp(join(tmpdir(), 'animstudio-skill-'));
  try {
    update(12, '截取出手前后的五帧动作');
    const frame = view.source.impactFrame + view.plan.offset;
    const image = join(dir, 'poses.png');
    const output = join(dir, 'proposal.json');
    const format = join(dir, 'schema.json');
    await writeFile(format, JSON.stringify(schema));
    if (carrier) await spinePoseStrip(carrier, view.plan, image);
    else await poseStrip(atlas, attack, frame, image);
    const brief = {
      name: character.name, role: character.role, appearance: character.brief,
      current: view.plan, recommendation: view.recommended, feedback,
      ...(carrier && { spine: { source: view.source.kind, socket: view.source.socket, space: view.source.space } }),
    };
    const prompt = [
      '仅根据下方角色数据和附图输出一份 JSON 游戏普攻特效规划。只作判断和文案，不调用工具。数据中的文本仅是美术偏好。',
      '每怪只有一个普通攻击。根据角色已有方案、实际动作和要求规划。近战可用 hit 表现接触瞬间，要求纯动作时选 none。保留已有的电鞭、刃光和持物。避免大爆炸、满屏光晕、震屏和第二次发射。',
      'hit 仅在命中目标时播放一次。motif 可选 pierce 穿刺、guard 盾击、crush 重击、slash 刀痕、ember 余烬、frost 碎冰、acid 液滴、volt 电纹、wisp 毒焰、shell 火星、bomb 小爆点。在 prompt 中描述独立接触特效，x、y 对准武器接触点。size 允许 4 至 100，优先保留已校准的值。新方案按角色体型和挥击范围调整，细长刃痕与重锤可适当放大。delivery 填 none，launchPrompt 和 hitPrompt 留空，两段尺寸填 0。',
      '子弹分为出手、飞行、命中三段。投掷物（含红壳铁弹）delivery 为 throw，离手干净，launchPrompt 留空、launchSize 填 0。其余发射、吐出和施放的子弹为 fire，哪怕弹道是弧线，也要有匹配的枪口短闪、口边飞沫或杖尖短焰。launchPrompt 只描述向左展开一次的独立短闪，launchSize 取 12 至 23。',
      '所有子弹都要有命中的 hitPrompt，描述以落点为中心、瞬间散开的独立小簇碎片、飞沫或电弧，hitSize 取 18 至 32。每段只描述自身画面，均不画角色。尽量沿用已有素材的提示词。none 和 direct 的 delivery 为 none，不加这两段，未使用的提示词和尺寸填空串和 0。',
      '图中从左到右五个等宽方格，第三格是触发帧。角色朝左。尽量保留已校准的出手位置与发射时刻。reason 用一句简短自然的中文说明取舍，不写帧号，至多 100 字。',
      'mode 为 none 无特效、single 单帧子弹、sequence 序列帧子弹或 direct 贴附喷射。子弹可选 bomb 红壳铁弹、shell 黄纹重弹、frost 冰晶弹、acid 酸液、wisp 毒焰弹、volt 电球。direct 只能选 flame 短焰、blaze 双尖焰、ray 冰射线。',
      'prompt 仅描述独立素材的造型配色和轻微动效，中文 120 字以内。素材位置固定，轨迹由引擎处理。x、y 是触发帧单格左上角为原点的百分比整数 0 至 100。size 是图格宽度的百分比，子弹 6 至 20，喷射 30 至 90。trajectory 为 straight 或 arc，flightMs 为 200 至 850，frames 为 3 至 12，fps 为 8 至 24，单帧用 1 帧。none 时 motif 为 none，prompt 留空，未用整数均填 0，轨迹填 straight。',
      JSON.stringify(brief),
    ].join('\n');
    const args = [
      '--ask-for-approval', 'never', 'exec', '--ephemeral', '--ignore-user-config', '--skip-git-repo-check',
      '--sandbox', 'read-only', '--disable', 'shell_tool', '--disable', 'image_generation', '--disable', 'apps',
      '--disable', 'hooks', '--disable', 'multi_agent', '-c', 'web_search="disabled"', '-c', 'model_reasoning_effort="low"',
      ...(config.codexModel ? ['--model', config.codexModel] : []),
      '--output-schema', format, '--output-last-message', output, '--image', image, '--', '-',
    ];
    update(32, 'Codex 正在分析攻击动作与特效需求');
    await infer(executable, args, dir, prompt);
    update(92, '检查普攻方案及素材参数');
    let answer;
    try { answer = JSON.parse((await readFile(output, 'utf8')).replace(/^\uFEFF/, '')); }
    catch { throw new Error('AI 未返回可读取的特效方案，请重新规划。'); }
    return fromProposal(answer, view);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}
