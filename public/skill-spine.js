// Only the actor passes through the Spine renderer. The skill canvas owns the
// timeline, projectile and impact, so a shot cannot be baked into attack.
import { mountFor, timing } from './skill-model.js';

let renderer;
const side = 832;
function surface(S) {
  if (renderer) return renderer;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true });
  if (!gl) throw Error('需要启用 WebGL 2 才能预览 Spine。');
  const scene = new S.SceneRenderer(canvas, gl);
  gl.clearColor(0, 0, 0, 0);
  renderer = { canvas, gl, scene };
  return renderer;
}

// One offscreen drawing surface also serves thumbnails and the gallery. Each
// actor owns its own pose and textures and releases them on unmount.
export function loadSpine(source) {
  const controller = new AbortController();
  const { signal } = controller;
  let atlas;
  const result = {
    destroy() {
      controller.abort();
      atlas?.dispose();
      atlas = null;
    },
  };
  result.ready = (async () => {
    const [S, res] = await Promise.all([
      import('/api/spine-runtime.js'),
      window.animStudio.fetch(source.url, { signal, cache: 'no-store' }),
    ]);
    const packet = await res.json();
    if (!res.ok || packet.key !== source.key) throw Error(packet.error || '角色版本已更新。');
    const { scene, gl, canvas } = surface(S);
    const sheet = new S.TextureAtlas(packet.atlas);
    const images = await Promise.all(sheet.pages.map(async (_, i) => {
      const img = new Image();
      img.src = source.url + '&page=' + i;
      await img.decode();
      return img;
    }));
    signal.throwIfAborted();
    atlas = sheet;
    atlas.pages.forEach((page, i) => page.setTexture(new S.GLTexture(scene.context, images[i], page.pma)));
    const data = new S.SkeletonJson(new S.AtlasAttachmentLoader(atlas)).readSkeletonData(packet.skeleton);
    const sk = new S.Skeleton(data);
    result.duration = name => (data.findAnimation(name)?.duration || 0) * 1000;
    const { size, left, top } = source.space;
    let previousClip, previousTime;
    function pose(ms, name = 'attack') {
      const clip = data.findAnimation(name) || data.findAnimation('attack');
      const t = Math.max(0, Math.min(ms / 1000, clip.duration));
      if (previousClip === clip && previousTime === t) return;
      sk.setupPose();
      clip.apply(sk, 0, Math.fround(t), false, null, 1, S.MixFrom.setup, false, false, false);
      sk.updateWorldTransform(S.Physics.none);
      previousTime = t;
      previousClip = clip;
    }
    result.point = (bone, ms, name) => {
      pose(ms, name);
      const p = (sk.findBone(bone) || sk.findBone('body')).appliedPose;
      return { x: p.worldX, y: p.worldY, angle: -Math.atan2(p.c, p.a) * 180 / Math.PI };
    };
    result.draw = (ctx, ms, box, name) => {
      pose(ms, name);
      scene.camera.setViewport(size, size);
      scene.camera.position.x = left + size / 2;
      scene.camera.position.y = top - size / 2;
      gl.clear(gl.COLOR_BUFFER_BIT);
      scene.begin();
      scene.drawSkeleton(sk);
      scene.end();
      ctx.save();
      if (box.flip) {
        ctx.translate(2 * box.left + box.size, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(canvas, box.left, box.top, box.size, box.size);
      ctx.restore();
    };
  })();
  return result;
}

export function actorBox(source, mode, paired = false) {
  const size = source.kind === 'sequence' ? 392 : 316;
  const center = mode === 'none' || (mode === 'hit' && !paired) ? 380 : 523;
  return { left: center - size / 2, top: (400 - size) / 2, size };
}

export function screenPoint(source, box, pos) {
  const { left, top, size } = source.space;
  const x = (pos.x - left) / size;
  return {
    x: box.left + (box.flip ? 1 - x : x) * box.size,
    y: box.top + (top - pos.y) * box.size / size,
  };
}

// The opponent is preview-only. Keep its foot on the caster's ground line
// and aim at the body at contact, independent of the current seek position.
export function opponentPose({ actor, source }, ground, time, hitMs, landed, strikeX) {
  const size = source.kind === 'sequence' ? 326 : 268;
  const box = { left: 156 - size / 2, top: 0, size, flip: true };
  const idleMs = actor.duration('idle');
  const hit = landed && time >= hitMs && actor.duration('hit');
  const clip = hit ? 'hit' : 'idle';
  const ms = hit ? time - hitMs : time % idleMs;
  box.top = ground - screenPoint(source, box, actor.point('root', 0, 'idle')).y;
  const at = (name, t) => screenPoint(source, box, actor.point('body', t, name));
  const contact = actor.duration('hit') ? at('hit', 0) : at('idle', hitMs % idleMs);
  if (Number.isFinite(strikeX)) {
    // Place the target just inside the reach of the weapon. Measure once
    // against its hit pose so seeking never drags it along with the hand.
    const x = Math.max(size / 2, strikeX - size * (landed ? .085 : .56));
    box.left += x - contact.x;
    contact.x = x;
  }
  return { box, ms, clip, contact, body: at(clip, ms) };
}

// The strike starts at the sampled weapon tip. Carry its offset from the
// target's body through recoil, independently of the attacking hand.
export function contactPoint(origin, victim) {
  if (!victim) return origin;
  return {
    x: origin.x + (victim.body.x - victim.contact.x),
    y: origin.y + (victim.body.y - victim.contact.y),
  };
}

// Projectiles sample once at the event even if a user seeks directly to hit.
// A sustained beam and a charging hand instead follow the current pose.
export function castOrigin(actor, source, plan, time, box, follow = false) {
  const { startMs } = timing(plan, source);
  const m = mountFor(plan, source);
  const point = actor.point(m.bone, follow ? time : startMs);
  const origin = screenPoint(source, box, { x: point.x + m.x, y: point.y + m.y });
  return { ...origin, angle: point.angle + m.angle };
}
