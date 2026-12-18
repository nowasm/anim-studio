import { createHash } from 'node:crypto';
import { assetFor, bursts, compatible, isBullet, makePlan, materialReady, modes, timing, flightStyle, withStages } from '../public/skill-model.js';

// Recommendations, tracked muzzle offsets and throw rules belong to the project.
export function defaultPlan(character) {
  return structuredClone(character?.skillPreset?.recommended
    ?? makePlan('none', null, '保留普攻动作，按原命中帧结算。'));
}

export function attackSource(character, project) {
  const attack = project.spriteAtlas?.layout?.actions.find(action => action.id === 'attack');
  const video = project.animations?.attack;
  const frameCount = attack?.frameCount || character.actions.find(a => a.id === 'attack').frames;
  const fps = attack?.fps || 12;
  const impactFrame = attack?.impactFrame ?? Math.floor(frameCount / 2);
  const ready = Boolean(video?.approved && project.spriteAtlas?.atlasUrl && attack?.frames.length === frameCount);
  const key = createHash('sha256').update(JSON.stringify([video?.id, project.spriteAtlas?.atlasUrl,
    impactFrame, frameCount, fps, ready])).digest('hex').slice(0, 20);
  const preset = character.skillPreset;
  const track = preset?.track?.length === frameCount ? preset.track : undefined;
  return { key, ready, frameCount, fps, impactFrame, track, throwOnly: Boolean(preset?.throwOnly) };
}

function invalid(message) {
  throw Object.assign(new Error(message), { status: 400 });
}

function validateBurst(spec, stage, motif) {
  if (spec === null) return null;
  if (!spec || spec.mode !== stage || spec.motif !== motif || !Object.hasOwn(bursts[stage], motif)
      || typeof spec.prompt !== 'string' || !spec.prompt.trim() || spec.prompt.trim().length > 600
      || Object.keys(spec).some(k => !['mode', 'motif', 'prompt', 'size', 'frames', 'fps'].includes(k))) {
    invalid('请检查发射与命中素材的造型和提示词。');
  }
  for (const [key, min, max] of [['size', 4, 40], ['frames', 3, 12], ['fps', 8, 36]]) {
    if (!Number.isInteger(spec[key]) || spec[key] < min || spec[key] > max) invalid(`${stage}.${key} 须为 ${min} 至 ${max} 的整数。`);
  }
  return { ...spec, prompt: spec.prompt.trim() };
}

export function validatePlan(plan, source) {
  if (!plan || typeof plan !== 'object' || !Object.hasOwn(modes, plan.mode) || typeof plan.mode !== 'string') invalid('请选择普攻表现。');
  const integer = (key, min, max) => {
    if (!Number.isInteger(plan[key]) || plan[key] < min || plan[key] > max) invalid(`${key} 须为 ${min} 至 ${max} 的整数。`);
    return plan[key];
  };
  const text = (key, label, max) => {
    if (typeof plan[key] !== 'string' || !plan[key].trim() || plan[key].trim().length > max) invalid(`${label}须为 1 至 ${max} 个字符。`);
    return plan[key].trim();
  };
  const value = { mode: plan.mode, reason: text('reason', '规划说明', 240),
    offset: integer('offset', -source.impactFrame, source.frameCount - 1 - source.impactFrame) };
  if (plan.mode !== 'none') {
    if (typeof plan.motif !== 'string' || !compatible(plan.mode, plan.motif)) invalid('素材造型与普攻表现不匹配。');
    Object.assign(value, { motif: plan.motif, prompt: text('prompt', '特效提示词', 600),
      x: integer('x', 0, 100), y: integer('y', 0, 100), size: integer('size', 4, 100),
      frames: plan.mode === 'single' ? integer('frames', 1, 1) : integer('frames', 3, 16), fps: integer('fps', 6, 24) });
    if (isBullet(plan.mode)) {
      if (!['straight', 'arc'].includes(plan.trajectory)) invalid('请选择直线或抛物线。');
      const { delivery, launch, hit } = withStages(plan);
      if (!['throw', 'fire'].includes(delivery) || (source.throwOnly && delivery !== 'throw')
        || (plan.delivery !== undefined && delivery !== plan.delivery)) invalid('请检查投掷或发射方式。');
      if (delivery === 'throw' && plan.launch != null) invalid('投掷物离手时不播放发射特效。');
      Object.assign(value, { trajectory: plan.trajectory, flightMs: integer('flightMs', 100, 1500), delivery,
        launch: validateBurst(launch, 'launch', plan.motif), hit: validateBurst(hit, 'hit', plan.motif) });
    }
  }
  if (Object.keys(plan).some(key => !Object.hasOwn(value, key))) invalid('每个角色只可设置一个普通攻击。请移除多余的字段。');
  return value;
}

export function skillView(character, project, saved = {}) {
  const source = attackSource(character, project);
  const recommended = defaultPlan(character);
  const upgraded = p => withStages(source.throwOnly && isBullet(p.mode) ? { ...p, delivery: 'throw' } : p);
  const plan = saved.plan ? upgraded(saved.plan) : recommended;
  const stale = Boolean(saved.plan && saved.sourceKey !== source.key);
  const assets = saved.assets || [];
  const view = {
    type: 'normal', revision: saved.revision || 0, source, recommended, plan, stale,
    savedAt: saved.savedAt, suggestion: saved.suggestion?.sourceKey === source.key
      ? { ...saved.suggestion, plan: upgraded(saved.suggestion.plan) } : undefined,
    assets, stageAssets: saved.stageAssets || {},
  };
  return { ...view, asset: assetFor(view, 'main'), ready: materialReady(view) };
}

function exportBurst(view, stage) {
  const spec = view.plan[stage];
  if (!spec) return null;
  const asset = assetFor(view, stage);
  return {
    motif: spec.motif, size: spec.size, frames: spec.frames, fps: spec.fps, loop: false,
    event: stage === 'launch' ? 'release' : 'hit', anchor: stage === 'launch' ? 'origin' : 'target',
    rotateWithFlight: stage === 'launch', atlas: asset?.atlasUrl || null, manifest: asset?.manifestUrl || null,
  };
}

export function exportSkill(character, view) {
  const { source, plan, asset } = view;
  const { triggerFrame, startMs } = timing(plan, source);
  return {
    characterId: character.id, name: character.name, type: 'normal', action: 'attack',
    ready: materialReady(view),
    triggerFrame, triggerMs: Math.round(startMs), attackFps: source.fps, attackFrames: source.frameCount, mode: plan.mode,
    effect: plan.mode === 'none' ? null : {
      motif: plan.motif,
      origin: { x: plan.x, y: plan.y }, size: plan.size, track: plan.mode === 'direct' ? source.track : undefined,
      frames: plan.frames, fps: plan.fps, loop: plan.mode === 'sequence',
      trajectory: plan.trajectory, flightMs: plan.flightMs,
      ...(isBullet(plan.mode) ? { ...flightStyle(plan), delivery: plan.delivery,
        launch: exportBurst(view, 'launch'), hit: exportBurst(view, 'hit') } : {}),
      atlas: asset?.atlasUrl || null, manifest: asset?.manifestUrl || null,
    },
  };
}
