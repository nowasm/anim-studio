import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { AtlasAttachmentLoader, MixFrom, Physics, Skeleton, SkeletonJson, TextureAtlas } from '@esotericsoftware/spine-core';
import { readJson } from './catalog.mjs';
import { errorWith, inside } from './http.mjs';
import { attackSource } from './skill-plans.mjs';
import { timing } from '../public/skill-model.js';

const digest = values => createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 20);
const number = x => +x.toFixed(6);
export const sourceNames = ['sequence', 'bone'];

export function skillSourceKind(value) {
  if (value === null) return null; // Older video-only clients.
  if (!sourceNames.includes(value)) throw errorWith(400, '请选择序列帧或骨骼来源。');
  return value;
}

// One attachment per frame, reusing the original texture. Coordinates in the
// project calibration are in top-left pixels. Spine uses the foot as (0, 0).
export function sequenceSkeleton(character, project, points = {}) {
  const { layout } = project.spriteAtlas;
  const { tileSize: unit, actions } = layout;
  const scale = unit / (points.tile || unit);
  const [rx, ry] = points.root?.map(v => v * scale) || [unit / 2, unit * .817];
  const [bx, by] = points.body?.map(v => v * scale) || [unit / 2, unit * .58];
  const position = (x, y) => ({ x: number(x - rx), y: number(ry - y) });
  const src = attackSource(character, project);
  const preset = character.skillPreset?.recommended;
  const socket = preset?.mode === 'hit' ? 'impact' : src.throwOnly || preset?.delivery === 'throw' ? 'release' : 'muzzle';
  const reference = { x: preset?.x ?? 100 * bx / unit, y: preset?.y ?? 100 * by / unit };
  const bones = [
    { name: 'root' }, { name: 'body', parent: 'root', ...position(bx, by) },
    { name: socket, parent: 'root', ...position(reference.x * unit / 100, reference.y * unit / 100) },
  ];
  const animations = {}, attachments = {};
  const regions = [character.id + '.png', 'size:' + layout.width + ',' + layout.height, 'filter:Linear,Linear', 'pma:false'];
  for (const clip of actions) {
    const attachment = clip.frames.map(({ x, y, width, height }, i) => {
      const name = clip.id + '_' + String(i + 1).padStart(2, '0');
      regions.push(name, 'bounds:' + [x, y, width, height].join(','));
      attachments[name] = { width, height, ...position(width / 2, height / 2) };
      return { time: i / clip.fps, name };
    });
    if (!attachment.length) continue;
    attachment.push({ time: attachment.length / clip.fps, name: (['idle', 'move'].includes(clip.id) ? attachment[0] : attachment.at(-1)).name });
    const anim = animations[clip.id] = { slots: { frame: { attachment } } };
    if (clip.id === 'attack' && src.track) {
      const keys = fn => src.track.map((v, i) => ({ time: i / clip.fps, curve: 'stepped', ...fn(v) }));
      anim.bones = { [socket]: {
        translate: keys(([x, y]) => ({ x: number(x * unit / 100), y: number(-y * unit / 100) })),
        rotate: keys(([, , angle]) => ({ value: -angle })),
      } };
    }
  }
  const skeleton = {
    skeleton: { spine: '4.3.13', fps: src.fps, x: -rx, y: ry - unit, width: unit, height: unit },
    bones, slots: [{ name: 'frame', bone: 'root', attachment: Object.keys(attachments)[0] }],
    skins: [{ name: 'default', attachments: { frame: attachments } }], animations,
  };
  return { skeleton, atlas: regions.join('\n') + '\n', reference, space: { left: -rx, top: ry, size: unit, unit } };
}

// Both the AI pose strip and the browser use the exported Spine data, including
// animated attachment changes. Never read effect pixels from the actor player.
export function readActor(packet) {
  const atlas = new TextureAtlas(packet.atlas);
  const data = new SkeletonJson(new AtlasAttachmentLoader(atlas)).readSkeletonData(packet.skeleton);
  const sk = new Skeleton(data), clip = data.findAnimation('attack');
  if (!clip?.duration || !sk.findBone('root') || !sk.findBone('body'))
    throw errorWith(409, 'Spine 需要 root、body 挂点和 attack 动作。');
  function apply(sec) {
    sk.setupPose();
    // Spine stores the key times in Float32Array. Compare in the same
    // precision so 1/12 s selects the second attachment, not the first.
    clip.apply(sk, 0, Math.fround(sec), false, null, 1, MixFrom.setup, false, false, false);
    sk.updateWorldTransform(Physics.none);
    return sk;
  }
  return { sk, clip, apply, atlas };
}

// Retain a projection for older sequence clients. The attachment and its
// offsets live alongside it and are authoritative in the Spine editor.
export function sequenceSave(plan, { actor, source }, video) {
  if (!plan.mount) return { plan };
  const { mount, ...legacy } = plan;
  const { startMs, triggerFrame } = timing(plan, source);
  const p = actor.apply(startMs / 1000).findBone(mount.bone).appliedPose;
  const { left, top, unit } = source.space;
  const [dx, dy] = plan.mode === 'direct' && video.track?.[triggerFrame] || [0, 0];
  const percent = value => Math.round(Math.max(0, Math.min(100, value)));
  return { mount, plan: { ...legacy, x: percent((p.worldX + mount.x - left) * 100 / unit - dx),
    y: percent((top - p.worldY - mount.y) * 100 / unit - dy) } };
}

function attackSpace(actor, unit) {
  let l = Infinity, b = Infinity, r = -Infinity, t = -Infinity;
  const count = Math.min(240, Math.ceil(actor.clip.duration * 60));
  for (let i = 0; i <= count; i++) {
    const { x, y, width, height } = actor.apply(actor.clip.duration * i / count).getBoundsRect();
    if (!(width > 0 && height > 0)) continue;
    l = Math.min(l, x); b = Math.min(b, y); r = Math.max(r, x + width); t = Math.max(t, y + height);
  }
  if (!Number.isFinite(l)) throw errorWith(409, '攻击动作没有可见附件。');
  const size = Math.ceil(Math.max(r - l, t - b) * 1.16);
  return { size, unit: unit || size, left: number((l + r - size) / 2), top: number((b + t + size) / 2) };
}

export function makeSpineSources(dataDir, mediaPath) {
  const cache = new Map();
  const points = readJson(path.resolve(dataDir, '../spine/sequence-points.json'), {});
  return function lookup(c, project, rig, kind) {
    const seq = kind === 'sequence', video = attackSource(c, project);
    const preset = c.skillPreset?.recommended;
    const key = digest([kind, c.id, seq ? [video.key, points[c.id], preset?.x, preset?.y, video.track,
      ...(preset?.mode === 'hit' ? ['impact'] : [])]
      : [rig?.id, rig?.impactTime]]);
    const cached = cache.get(kind + c.id);
    if (cached?.source.key === key && cached.pages.every(f => existsSync(f))) return cached;
    const fallback = { kind, key, ready: false, fps: seq ? video.fps : 30, frameCount: seq ? video.frameCount : 1,
      impactFrame: seq ? video.impactFrame : 0, throwOnly: video.throwOnly };
    const unavailable = message => ({ source: { ...fallback, message } });
    if (seq && !video.ready) return unavailable('请先确认攻击视频并导出序列帧图集。');
    if (!seq && !rig?.projectUrl) return unavailable('请先在骨骼流程发布角色工程。');
    try {
      let packet, pages;
      if (seq) {
        packet = sequenceSkeleton(c, project, points[c.id]);
        pages = [mediaPath(project.spriteAtlas.atlasUrl)];
      } else {
        const folder = path.dirname(mediaPath(rig.projectUrl));
        const json = inside(folder, 'spine/' + c.id + '.json');
        const atlas = inside(folder, 'spine/' + c.id + '.atlas');
        packet = { skeleton: readJson(json), atlas: readFileSync(atlas, 'utf8') };
        const parsed = new TextureAtlas(packet.atlas);
        pages = parsed.pages.map(p => {
          if (!/^[\w.-]+\.png$/i.test(p.name)) throw errorWith(409, 'Spine 图集文件名无效。');
          return inside(folder, 'spine/' + p.name);
        });
      }
      if (!pages.length || pages.some(f => !existsSync(f))) return unavailable('缺少 Spine 图集贴图，请重新导出。');
      const actor = readActor(packet);
      const bones = packet.skeleton.bones.map(b => b.name);
      const socket = ['release', 'muzzle', 'impact', 'body'].find(n => bones.includes(n));
      const fps = seq ? video.fps : packet.skeleton.skeleton.fps || 30;
      const duration = seq ? video.frameCount / fps : actor.clip.duration;
      const frameCount = seq ? video.frameCount : Math.max(1, Math.ceil(duration * fps - 1e-4));
      const release = seq ? video.impactFrame / fps : rig.impactTime ?? duration / 2;
      const impactFrame = Math.min(frameCount - 1, Math.round(release * fps));
      const space = packet.space || attackSpace(actor, rig.setup?.canvas?.[0]);
      const url = '/api/characters/' + c.id + '/skill/spine?source=' + kind + '&key=' + key;
      const source = {
        ...fallback, ready: true, fps, frameCount, impactFrame, durationMs: duration * 1000,
        releaseMs: release * 1000, socket, bones, space, reference: packet.reference,
        version: packet.skeleton.skeleton.spine, rigId: seq ? undefined : rig.id, url,
      };
      const item = { source, packet, pages, actor };
      cache.set(kind + c.id, item);
      return item;
    } catch (e) {
      return unavailable(e.status === 409 ? e.message : '无法读取 Spine 动作或图集，请重新导出。');
    }
  };
}
