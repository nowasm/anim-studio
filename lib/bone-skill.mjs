import path from 'node:path';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { zipSync } from 'fflate';
import sharp from 'sharp';

// An attack can have one independent projectile. Nothing in this packet is
// a Spine attachment. A real game chooses its target and resolves collisions.
export async function publishBoneSkill(plan, planFile, folder, actor, skeleton) {
  if (!plan.skill) return;
  const { name, description, bone, previewDistance, flightMs, stages } = plan.skill;
  const duration = skeleton.animations.find(a => a.name === 'attack')?.duration;
  const release = plan.impactTime;
  if (typeof name !== 'string' || !name.trim() || typeof description !== 'string' || !description.trim()
      || !skeleton.bones.some(b => b.name === bone)) throw Error('普攻名称、描述或发射骨骼无效。');
  if (!(duration > 0 && Number.isFinite(release) && release >= 0 && release < duration
      && Number.isFinite(previewDistance) && previewDistance > 0 && Number.isFinite(flightMs) && flightMs > 0))
    throw Error('请检查普攻的出手时间、演示距离和飞行时长。');
  const manifest = {
    version: 1, actor, name, description, type: 'normal', action: 'attack', bone, release,
    trajectory: 'straight', previewDistance, flightMs, stages: {},
  };
  const base = await realpath(path.dirname(path.resolve(planFile)));
  const images = {}, files = {};
  for (const key of ['charge', 'launch', 'main', 'hit']) {
    const stage = stages?.[key];
    if (!stage && key !== 'main') continue;
    const { file, size, fps, pivot = [.5, .5] } = stage ?? {};
    if (typeof file !== 'string' || !/\.png$/i.test(file) || path.isAbsolute(file)
        || !(Number.isFinite(size) && size > 0 && Number.isFinite(fps) && fps > 0 && fps <= 120)
        || !Array.isArray(pivot) || pivot.length !== 2 || !pivot.every(x => Number.isFinite(x) && x >= 0 && x <= 1))
      throw Error(key + ' 需要透明图集、尺寸、帧率和归一化轴心。');
    const src = await realpath(path.resolve(base, file));
    const rel = path.relative(base, src);
    if (rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw Error('技能图集必须在绑定方案目录内。');
    const png = await readFile(src);
    const { format, width, height, hasAlpha } = await sharp(png).metadata();
    if (format !== 'png' || !hasAlpha || !height || width % height !== 0)
      throw Error(key + ' 需要横向排列的正方形透明 PNG 帧。');
    const frames = width / height, image = key + '.png';
    const event = { charge: 'windup', launch: 'release', main: 'release', hit: 'hit' }[key];
    manifest.stages[key] = { image, event, frames, fps, loop: key === 'main', size, pivot, tileSize: height };
    if (key === 'main' && stage.growth) {
      const { from, until } = stage.growth;
      if (!(Number.isFinite(from) && from > 0 && from <= 1 && Number.isFinite(until) && until > 0 && until <= 1))
        throw Error('弹体起始比例和长至原尺寸的飞行进度须大于 0 且不超过 1。');
      manifest.stages.main.growth = { from, until };
    }
    files[image] = png;
    images[key] = 'data:image/png;base64,' + png.toString('base64');
  }
  const length = stage => stage ? stage.frames / stage.fps : 0;
  const { charge, launch, hit } = manifest.stages;
  if (length(charge) > release + 1e-6 || release + Math.max(length(launch), flightMs / 1000 + length(hit)) > duration + 1e-6)
    throw Error('蓄力、飞行或命中超出普攻演示时长。');
  files['skill.json'] = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(path.join(folder, 'skill.zip'), zipSync(files, { level: 0 }));
  return { ...manifest, images };
}

// Legacy packet preview only. Read the release point once per skin,
// so a paused seek lands in the same place as uninterrupted playback.
export function createSkillPlayer(skill, images) {
  const { stages, flightMs, release, previewDistance } = skill;
  const travel = flightMs / 1000;
  const muzzle = skeleton => skeleton.bones.find(b => b.data.name === skill.bone);
  const chargeStart = stages.charge ? Math.max(0, release - stages.charge.frames / stages.charge.fps) : release;
  let origin;
  function measure(skeleton, time, extend) {
    if (time < chargeStart || time > release) return;
    const { worldX: x, worldY: y } = muzzle(skeleton);
    const include = (stage, at) => {
      if (!stage) return;
      const { pivot, size } = stage;
      extend(at - size * pivot[0], y - size * (1 - pivot[1]), size, size);
    };
    include(stages.charge, x);
    if (time !== release) return;
    origin = { x, y };
    // Both ends bound the whole line, even when the pivot is off center.
    include(stages.launch, x);
    include(stages.main, x);
    include(stages.main, x - previewDistance);
    include(stages.hit, x - previewDistance);
  }
  function draw(over, skeleton, time, x, y, scale) {
    const ctx = over.getContext('2d');
    if (!ctx || !origin) return;
    const paint = (key, t, wx, wy, growth = 1) => {
      const stage = stages[key], image = images.get(key);
      if (!stage || !image || t < -1e-6) return;
      const index = Math.floor(Math.max(0, t) * stage.fps + 1e-6);
      if (!stage.loop && index >= stage.frames) return;
      const size = stage.size * scale * growth, tile = stage.tileSize;
      ctx.drawImage(image, (index % stage.frames) * tile, 0, tile, tile,
        over.width / 2 + (wx - x) * scale - size * stage.pivot[0],
        over.height / 2 - (wy - y) * scale - size * stage.pivot[1], size, size);
    };
    const t = time - release;
    if (t < -1e-6) {
      if (stages.charge) {
        const bone = muzzle(skeleton);
        paint('charge', time - chargeStart, bone.worldX, bone.worldY);
      }
      return;
    }
    paint('launch', t, origin.x, origin.y);
    if (t < travel - 1e-6) {
      const progress = Math.max(0, t / travel);
      const growth = stages.main.growth;
      const scale = growth ? growth.from + (1 - growth.from) * Math.min(1, progress / growth.until) : 1;
      paint('main', t, origin.x - previewDistance * progress, origin.y, scale);
    } else {
      paint('hit', t - travel, origin.x - previewDistance, origin.y);
    }
  }
  return { action: 'attack', samples: [chargeStart, release], chargeStart, release, measure, draw };
}
