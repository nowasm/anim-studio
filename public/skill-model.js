// 一个角色只有一个普通攻击。素材的播放与角色动作在运行时合成。
export const modes = {
  none: '无特效', hit: '仅命中', single: '单帧子弹', sequence: '序列帧子弹', direct: '喷射 / 射线',
};

export const motifs = {
  bomb: ['红壳铁弹', '暗红圆铁壳，中间一圈橙色金属箍，顶端弯曲的短引线，深褐外轮廓，色块清楚。'],
  shell: ['黄纹重弹', '短粗的深灰金属弹体朝左，铜黄箍带和两枚小铆钉，边缘有一块暖色反光。'],
  frost: ['冰晶弹', '一枚左尖右厚的冰蓝晶体，冷白切面和蓝灰背光，晶体内部闪过一道微弱亮纹。'],
  acid: ['酸液滴', '一滴黄绿色黏稠酸液，左端圆润，朝右短短拉丝，琥珀暗边，表面高光轻颤。'],
  wisp: ['毒焰弹', '小团黄绿毒焰，亮黄焰心，橄榄绿外层，朝右分叉的两个短焰尖轻摆。'],
  volt: ['电能球', '单个青蓝小电球，深蓝描边，白蓝折线只在球面内闪动，球径稳定。'],
  flame: ['短焰', '右端固定的细小橙红焰根，向左舒展出短锥状火舌，暖黄内焰跳动一次后收束。'],
  blaze: ['双尖焰', '右端固定，左侧双尖的橙红焰束短促地舒展一次，淡黄焰芯，边沿分成两瓣再收拢。'],
  ray: ['冷光束', '一条极细的冰青色水平光束，从右端向左亮起一次，淡白细芯，末端尖锐，随即熄灭。'],
};

export const isBullet = mode => mode === 'single' || mode === 'sequence';
export const canTarget = mode => mode === 'hit' || isBullet(mode);
export const primaryStage = plan => plan.mode === 'hit' ? 'hit' : 'main';
export const stages = { main: '飞行', charge: '蓄力', launch: '发射', hit: '命中' };
export const bursts = {
  charge: {
    wisp: ['聚火', '三道细薄黄绿火弧围绕掌心旋转，向中央收紧成一颗小巧的亮芯。', 20],
  },
  launch: {
    shell: ['黄铜短闪', '右端固定，左侧短促绽开琥珀色锯齿闪焰，亮黄芯和细黄铜火星迅速缩灭。', 22],
    frost: ['冷凝闪', '右端固定，三簇冰白与浅青的棱形冷凝气尖向左跳出，瞬间分散融化。', 19],
    acid: ['酸滴飞沫', '几滴大小不一的细小黄绿液珠从右向左分开弹出，深橄榄色细边与小亮点，迅速散开收小。', 17],
    wisp: ['毒焰短闪', '右端固定，淡黄绿小焰冠猛地张开一瞬，尖端向左翻卷后消散。', 18],
    volt: ['电弧脉冲', '上下两侧的青蓝分叉电纹向左张开，白色细芯闪过一次，电弧迅速收细。', 21],
  },
  hit: {
    pierce: ['穿刺火星', '一道短促的银白尖芒刺向左侧，几颗暖色碎火星向两旁弹开消失。', 21],
    guard: ['盾击震纹', '一道厚实的金色弧状震纹向左弹开，中心白亮，边角迸出几枚短小碎片。', 24],
    crush: ['重击碎屑', '一道扁平橘黄撞击亮斑，几块有棱角的小碎石向两侧上方弹起落下。', 26],
    slash: ['斩击亮痕', '一道短促细长的斜向刀痕，银白刃口和浅金尖芒交错，碎光沿切线消散。', 24],
    ember: ['熔火余烬', '一小簇橙红火舌和几粒金色余烬向上卷起，亮黄内芯闪过一次后收灭。', 24],
    bomb: ['铁弹爆点', '中心暖黄火芯短促炸开，外层橘红色团状烟瓣向四周散成几片细碎火星，迅速熄灭。', 32],
    shell: ['冲击火星', '小簇白黄色撞击星芒，外圈是橙红楔形短火星，中心变暗，边缘碎屑迅速飞散冷却。', 28],
    frost: ['碎冰迸裂', '中心一闪冰白冷光，五块尖锐冰蓝晶片沿不同角度迸散，切面轻闪并消融。', 26],
    acid: ['酸液溅开', '一小滩黄绿黏液触点摊开，三五颗高光液珠沿弧线向外溅出、落下，消融。', 24],
    wisp: ['毒焰散开', '小团黄绿毒火触点向上分成数瓣弯曲焰舌，焰心由明至暗，焰尖向外飘散。', 26],
    volt: ['电纹迸裂', '青蓝色中心一点亮起，四五道短分叉电纹呈不规则星形向外传开，白色细芯一次闪断。', 25],
  },
};

export function burstPlan(stage, motif) {
  const spec = bursts[stage]?.[motif];
  if (!spec) return null;
  return { mode: stage, motif, prompt: spec[1], size: spec[2], frames: stage === 'hit' ? 6 : 4, fps: stage === 'hit' ? 20 : 24 };
}

// A projectile can follow an arc even when launched. Delivery, not trajectory,
// determines whether there is a release flash. Old single-layer plans upgrade in memory.
export function withStages(plan) {
  if (!isBullet(plan.mode)) return plan;
  const delivery = plan.motif === 'bomb' ? 'throw' : plan.delivery ?? 'fire';
  return {
    ...plan, delivery,
    launch: delivery === 'throw' ? null : plan.launch === undefined ? burstPlan('launch', plan.motif) : plan.launch,
    hit: plan.hit === undefined ? burstPlan('hit', plan.motif) : plan.hit,
  };
}

// A contact strike has one hit strip. It shares the projectile hit library
// without allocating a dummy launch or in-flight asset.
export function stagePlan(plan, stage) {
  if (plan.mode === 'hit') return stage === 'hit' ? plan : null;
  return stage === 'main' ? plan : plan[stage];
}
export function effectUrl(plan, stage, asset) {
  const spec = stagePlan(plan, stage);
  if (!spec || spec.mode === 'none') return '';
  return asset?.atlasUrl || `/api/skills/guide/${stage === 'main' ? '' : stage + '/'}${spec.motif}/${spec.frames}.png`;
}
export const versions = (view, stage) => stage === 'main' ? view.assets : view.stageAssets?.[stage] || [];
export function assetFor(view, stage, plan = view.plan, preferred) {
  const spec = stagePlan(plan, stage);
  const options = versions(view, stage).filter(item => samePixels(spec, item.plan));
  return options.find(item => item.id === preferred) || options[0] || null;
}

export function materialReady(view) {
  return view.source.ready && !view.stale && (view.plan.mode === 'none' ||
    Object.keys(stages).every(stage => !stagePlan(view.plan, stage) || !!assetFor(view, stage)));
}
export const motifOptions = mode => mode === 'hit' ? bursts.hit : motifs;
export const compatible = (mode, motif) => mode === 'hit' ? Object.hasOwn(bursts.hit, motif) : Object.hasOwn(motifs, motif)
  && mode !== 'none' && (mode === 'direct') === ['flame', 'blaze', 'ray'].includes(motif);

export function makePlan(mode, motif, reason, overrides = {}) {
  const plan = { mode, reason, offset: 0 };
  if (mode === 'none') return { ...plan, ...overrides };
  if (mode === 'hit') return { ...plan, x: 18, y: 58, ...burstPlan('hit', motif), ...overrides };
  return withStages({
    ...plan, motif, prompt: motifs[motif][1],
    x: 22, y: 58, size: mode === 'direct' ? 62 : 14,
    frames: mode === 'single' ? 1 : 6, fps: 12,
    ...(isBullet(mode) ? { trajectory: 'straight', flightMs: 480 } : {}),
    ...overrides,
  });
}

// Only rendering parameters invalidate pixels. Placement and flight tuning reuse the same asset.
export function samePixels(a, b) {
  return !!a && !!b && a.mode !== 'none' && ['mode', 'motif', 'prompt', 'frames']
    .every(key => a[key] === b[key]);
}

// The authored event can fall between the samples in the thumbnail strip.
// Substitute it for the nearest sample in both playback and seeking.
export function frameTime(source, index) {
  return index === source.impactFrame && source.releaseMs != null
    ? source.releaseMs : index * 1000 / source.fps;
}

export function frameAt(source, timeMs) {
  let i = Math.floor(timeMs * source.fps / 1000 + 1e-6);
  if (frameTime(source, i + 1) <= timeMs + 1e-6) i++;
  else if (i > 0 && timeMs + 1e-6 < frameTime(source, i)) i--;
  return Math.max(0, i);
}

export function timing(plan, source) {
  const triggerFrame = Math.max(0, Math.min(source.frameCount - 1, source.impactFrame + plan.offset));
  const startMs = frameTime(source, triggerFrame);
  const durationMs = isBullet(plan.mode) ? plan.flightMs : plan.mode === 'direct' ? plan.frames * 1000 / plan.fps : 0;
  const hitMs = startMs + durationMs;
  const endMs = Math.max(source.durationMs ?? source.frameCount * 1000 / source.fps,
    hitMs + burstMs(stagePlan(plan, 'hit')), startMs + burstMs(plan.launch));
  return { triggerFrame, startMs, durationMs, hitMs, endMs };
}

export const burstMs = spec => spec ? spec.frames * 1000 / spec.fps : 0;

// Offsets are in unscaled Spine units, in the actor's axes (right, up).
// Only old sequence presets have absolute percentages on the source tile.
export function mountFor(plan, source) {
  if (plan.mount) return plan.mount;
  const ref = source.reference;
  const scale = (source.space?.unit || 0) / 100;
  return {
    bone: source.socket || 'body',
    x: ref && plan.x != null ? +((plan.x - ref.x) * scale).toFixed(4) : 0,
    y: ref && plan.y != null ? +((ref.y - plan.y) * scale).toFixed(4) : 0,
    angle: 0,
  };
}

export function boundPlan(plan, source) {
  if (!source.kind || !source.ready || plan.mode === 'none') return plan;
  const { x, y, ...rest } = plan;
  return { ...rest, mount: mountFor(plan, source) };
}

function sampleOnce(spec, local) {
  if (!spec || local < -1e-6 || local >= burstMs(spec) - 1e-6) return null;
  return { frame: Math.min(spec.frames - 1, Math.floor(Math.max(0, local) * spec.fps / 1000 + 1e-6)) };
}

export function originAt(plan, source, frame) {
  // Tracker samples are relative to the reference pose, in percent of the uncropped tile.
  const [dx, dy, angle] = plan.mode === 'direct' && source.track?.[frame] || [0, 0, 0];
  return { x: plan.x + dx, y: plan.y + dy, angle };
}

export function flightStyle(plan) {
  return {
    rise: plan.trajectory === 'arc' ? (plan.motif === 'acid' ? 11 : 25) : 0,
    spin: plan.motif === 'bomb' ? -252 : 0,
  };
}

// Choose the parabola from its apex, not its midpoint. A high muzzle can then
// send an ice shard upwards first without crossing the top of the preview.
export function inFlight(plan, origin, target, progress, tileSize) {
  const { rise, spin } = flightStyle(plan);
  const dx = target.x - origin.x, dy = target.y - origin.y;
  const ceiling = tileSize * plan.size / 200 + 9;
  const apex = Math.max(ceiling, Math.min(origin.y, target.y) - rise * tileSize / 100);
  const height = rise ? (Math.sqrt(Math.max(0, origin.y - apex)) + Math.sqrt(Math.max(0, target.y - apex))) ** 2 : 0;
  return {
    x: origin.x + dx * progress,
    y: origin.y + dy * progress - height * progress * (1 - progress),
    angle: spin ? spin * progress * Math.PI / 180 : Math.atan2(height * (1 - 2 * progress) - dy, -dx),
  };
}

export function sampleSkill(plan, source, timeMs, { landed = true } = {}) {
  const { startMs, durationMs, hitMs } = timing(plan, source);
  const attackFrame = Math.min(source.frameCount - 1, frameAt(source, timeMs));
  const local = timeMs - startMs;
  const charge = sampleOnce(plan.charge, local + burstMs(plan.charge));
  const launch = plan.delivery === 'fire' ? sampleOnce(plan.launch, local) : null;
  const hit = landed ? sampleOnce(stagePlan(plan, 'hit'), timeMs - hitMs) : null;
  if (!durationMs || local < -1e-6 || local >= durationMs - 1e-6) return { attackFrame, effect: null, launch, hit, ...(charge && { charge }) };
  const progress = Math.max(0, local / durationMs);
  const index = Math.floor(Math.max(0, local) * plan.fps / 1000 + 1e-6);
  const frame = isBullet(plan.mode) ? index % plan.frames : Math.min(index, plan.frames - 1);
  const position = source.kind ? {} : originAt(plan, source, attackFrame);
  return { attackFrame, launch, hit, effect: { ...position, frame, progress } };
}
