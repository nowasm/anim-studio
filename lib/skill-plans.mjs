import { createHash } from 'node:crypto';
import { assetFor, boundPlan, bursts, compatible, isBullet, makePlan, materialReady, modes, timing, flightStyle, stagePlan, withStages } from '../public/skill-model.js';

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

function validateBurst(spec, stage, motif, maxSize = 40) {
  if (spec === null) return null;
  if (!spec || spec.mode !== stage || spec.motif !== motif || !Object.hasOwn(bursts[stage], motif)
      || typeof spec.prompt !== 'string' || !spec.prompt.trim() || spec.prompt.trim().length > 600
      || Object.keys(spec).some(k => !['mode', 'motif', 'prompt', 'size', 'frames', 'fps'].includes(k))) {
    invalid('请检查发射与命中素材的造型和提示词。');
  }
  for (const [key, min, max] of [['size', 4, maxSize], ['frames', 3, 12], ['fps', 8, 36]]) {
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
    if (source.kind) {
      const mount = plan.mount;
      const valid = (k, max) => Number.isFinite(mount[k]) && Math.abs(mount[k]) <= max;
      if (!mount || !source.bones?.includes(mount.bone) || !valid('x', source.space.unit * 2)
          || !valid('y', source.space.unit * 2) || !valid('angle', 180)) invalid('请检查 Spine 挂点、偏移或方向。');
      const { bone, x, y, angle } = mount;
      value.mount = { bone, x, y, angle };
    } else Object.assign(value, { x: integer('x', 0, 100), y: integer('y', 0, 100) });
    if (plan.mode === 'hit') {
      const { mode, motif, prompt, size, frames, fps } = plan;
      // A long swing can span more than one setup canvas. Standalone hits
      // use the same width range as other primary effects.
      Object.assign(value, validateBurst({ mode, motif, prompt, size, frames, fps }, 'hit', motif, 100));
    } else {
      Object.assign(value, { motif: plan.motif, prompt: text('prompt', '特效提示词', 600), size: integer('size', 4, 100),
        frames: plan.mode === 'single' ? integer('frames', 1, 1) : integer('frames', 3, 16), fps: integer('fps', 6, 24) });
    }
    if (isBullet(plan.mode)) {
      if (!['straight', 'arc'].includes(plan.trajectory)) invalid('请选择直线或抛物线。');
      const { delivery, launch, hit } = withStages(plan);
      if (!['throw', 'fire'].includes(delivery) || (source.throwOnly && delivery !== 'throw')
        || (plan.delivery !== undefined && delivery !== plan.delivery)) invalid('请检查投掷或发射方式。');
      if (delivery === 'throw' && plan.launch != null) invalid('投掷物离手时不播放发射特效。');
      if (plan.charge !== undefined) {
        if (plan.charge && delivery === 'throw') invalid('投掷物不使用蓄力特效。');
        value.charge = validateBurst(plan.charge, 'charge', plan.motif);
      }
      Object.assign(value, { trajectory: plan.trajectory, flightMs: integer('flightMs', 100, 1500), delivery,
        launch: validateBurst(launch, 'launch', plan.motif), hit: validateBurst(hit, 'hit', plan.motif) });
    }
  }
  if (Object.keys(plan).some(key => !Object.hasOwn(value, key))) invalid('每个角色只可设置一个普通攻击。请移除多余的字段。');
  return value;
}

export function skillView(character, project, saved = {}, spine, seed) {
  const video = attackSource(character, project);
  const source = spine || video;
  const upgraded = p => boundPlan(withStages(source.throwOnly && isBullet(p.mode) ? { ...p, delivery: 'throw' } : p), source);
  const baseline = saved.recommended ?? defaultPlan(character);
  const recommended = upgraded(baseline);
  const borrowed = !saved.plan && seed?.plan && source.kind === 'bone';
  const material = borrowed ? seed : saved;
  // Use the authored release event and socket, never the other rig's offsets.
  const adapt = p => {
    const { mount, ...original } = p;
    return upgraded({ ...original, offset: 0 });
  };
  const savedPlan = source.kind === 'sequence' && saved.mount ? { ...saved.plan, mount: saved.mount } : saved.plan;
  const plan = borrowed ? adapt(seed.plan) : savedPlan ? upgraded(savedPlan) : recommended;
  const stale = Boolean(saved.plan && (saved.sourceKey !== (source.kind === 'sequence' ? video.key : source.key)
    || (spine && saved.carrierKey && saved.carrierKey !== source.key)
    || (plan.mount && !source.bones?.includes(plan.mount.bone))));
  const assets = material.assets || [];
  const view = {
    // Before the first independent save, also guard changes to the borrowed plan.
    type: 'normal', revision: material.revision || 0, source, recommended, plan, stale,
    ...(saved.title && { title: saved.title }), ...(borrowed && { inherited: true }),
    savedAt: saved.savedAt, suggestion: saved.suggestion?.sourceKey === source.key
      ? { ...saved.suggestion, plan: upgraded(saved.suggestion.plan) } : undefined,
    assets, stageAssets: material.stageAssets || {},
  };
  return { ...view, asset: assetFor(view, 'main'), ready: materialReady(view) };
}

function exportBurst(view, stage) {
  const spec = stagePlan(view.plan, stage);
  if (!spec) return null;
  const asset = assetFor(view, stage);
  return {
    motif: spec.motif, size: spec.size, frames: spec.frames, fps: spec.fps, loop: false,
    event: { charge: 'windup', launch: 'release', hit: 'hit' }[stage],
    anchor: stage === 'hit' ? 'target' : stage === 'charge' ? 'bone' : 'origin',
    ...(view.plan.mode === 'hit' && { placement: 'contact' }),
    rotateWithFlight: stage === 'launch', atlas: asset?.atlasUrl || null, manifest: asset?.manifestUrl || null,
  };
}

export function exportSkill(character, view) {
  const { source, plan, asset } = view;
  const { triggerFrame, startMs } = timing(plan, source);
  const origin = source.kind ? { ...plan.mount, follow: plan.mode === 'direct' } : { x: plan.x, y: plan.y };
  const spine = source.kind && { source: source.kind, sourceKey: source.key, rigId: source.rigId,
    version: source.version, root: 'root', body: 'body', unit: source.space?.unit, durationMs: source.durationMs,
    releaseSeconds: startMs / 1000, marker: plan.mount?.bone || source.socket, target: 'body' };
  return {
    characterId: character.id, name: character.name, type: 'normal', action: 'attack',
    ...(view.title && { title: view.title }), ...(spine && { spine }),
    ready: materialReady(view),
    triggerFrame, triggerMs: Math.round(startMs), attackFps: source.fps, attackFrames: source.frameCount, mode: plan.mode,
    effect: plan.mode === 'none' ? null : plan.mode === 'hit' ? {
      motif: plan.motif, origin, hit: exportBurst(view, 'hit'),
    } : {
      motif: plan.motif, origin,
      size: plan.size, track: plan.mode === 'direct' ? source.track : undefined,
      frames: plan.frames, fps: plan.fps, loop: plan.mode === 'sequence',
      trajectory: plan.trajectory, flightMs: plan.flightMs,
      ...(isBullet(plan.mode) ? { ...flightStyle(plan), delivery: plan.delivery,
        ...(plan.charge && { charge: exportBurst(view, 'charge') }),
        ...(asset?.growth && { growth: asset.growth }),
        launch: exportBurst(view, 'launch'), hit: exportBurst(view, 'hit') } : {}),
      atlas: asset?.atlasUrl || null, manifest: asset?.manifestUrl || null,
    },
  };
}
