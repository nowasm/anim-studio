import { readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

// Each frame is a separate atlas region. Reuse the slot's attachment geometry,
// including its mesh weights, instead of parenting the effect to a second rig.
export function sequenceKeys(duration, names, fps) {
  if (!(Number.isFinite(duration) && duration > 0 && names.length >= 2
      && Number.isFinite(fps) && fps > 0 && fps <= 120)) throw Error('序列帧的时长、帧数或帧率无效。');
  const cycles = Math.max(1, Math.round(duration * fps / names.length));
  const count = cycles * names.length;
  if (count > 10000) throw Error('附件时间线超出 10000 帧。');
  return Array.from({ length: count + 1 }, (_, k) => ({
    ...(k ? { time: k === count ? duration : Number((k * duration / count).toFixed(6)) } : {}),
    name: names[k % names.length],
  }));
}

export async function bindSequences({ plan, planFile, folder, textures, attachments, atlas }) {
  const slots = plan.slots.filter(slot => slot.sequence !== undefined);
  if (!slots.length) return;
  const base = await realpath(path.dirname(path.resolve(planFile)));
  const taken = new Set([...textures.keys(), ...plan.slots.map(s => s.part)]);
  for (const slot of slots) {
    const { part, source = part } = slot;
    const { frames, fps = 12 } = slot.sequence ?? {};
    if (!Array.isArray(frames) || frames.length < 1 || frames.length > 63)
      throw Error(part + ' 的 sequence.frames 需要列出首帧以外的 1 至 63 张 PNG。');
    const { width, height } = textures.get(source);
    const variants = [];
    for (const [j, file] of frames.entries()) {
      if (typeof file !== 'string' || !/\.png$/i.test(file) || path.isAbsolute(file))
        throw Error(part + ' 的序列帧需要使用绑定目录内 PNG 的相对路径。');
      const src = await realpath(path.resolve(base, file));
      const relative = path.relative(base, src);
      if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
        throw Error('序列帧必须位于绑定方案目录内。');
      const name = part + '_seq' + String(j + 1).padStart(2, '0');
      if (taken.has(name)) throw Error('重复的序列帧名称 ' + name);
      taken.add(name);
      const bytes = await readFile(src);
      const meta = await sharp(bytes).metadata();
      if (meta.format !== 'png' || !meta.hasAlpha || meta.width !== width || meta.height !== height)
        throw Error(file + ' 必须是与首帧同尺寸的透明 PNG，尺寸 ' + width + ' × ' + height + '。');
      await writeFile(path.join(folder, name + '.png'), bytes);
      textures.set(name, { width, height });
      atlas.push([name + '.png', 'size: ' + width + ',' + height, 'filter: Linear,Linear', 'pma: false',
        name, 'bounds: 0,0,' + width + ',' + height, ''].join('\n'));
      variants.push(name);
    }
    const compiled = new Map();
    for (const [action, clip] of Object.entries(plan.animations)) {
      const channel = ((clip.slots ??= {})[part] ??= {});
      const keys = channel.attachment ?? [];
      const original = keys[0]?.name ?? part;
      if (keys.length > 1 || (keys.length && (keys[0].time || !keys[0].name)) || !attachments[part][original])
        throw Error(part + ' 的 ' + action + ' 已有显隐或换图轨道，不能同时使用自动序列帧。');
      if (!compiled.has(original)) {
        const names = [original];
        for (const tex of variants) {
          const key = original === part ? tex : tex + '_flex';
          attachments[part][key] = { ...attachments[part][original], path: tex };
          names.push(key);
        }
        compiled.set(original, names);
      }
      const duration = Math.max(0, ...Object.values(clip.bones ?? {}).flatMap(bone =>
        Object.values(bone).map(track => track.at(-1)?.time ?? 0)));
      channel.attachment = sequenceKeys(duration, compiled.get(original), fps);
    }
  }
}
