import sharp from 'sharp';
import { MeshAttachment, RegionAttachment } from '@esotericsoftware/spine-core';
import { frameTime, timing } from '../public/skill-model.js';

// The planner runs without a browser, including on the CLI. Sample posed
// mesh triangles in atlas UVs, supersampling the five small reference tiles.
const side = 480;
const quad = [0, 1, 2, 2, 3, 0];
function drawSlot(out, pages, sk, slot, space) {
  const pose = slot.appliedPose, a = pose.attachment;
  if (!slot.bone.active || !a || !pose.color.a) return;
  const mesh = a instanceof MeshAttachment;
  if (!mesh && !(a instanceof RegionAttachment)) return;
  const seq = a.sequence, frame = seq.resolveIndex(pose);
  const { data, info: { width, height } } = pages.get(seq.regions[frame].page);
  const uv = seq.getUVs(frame), indices = mesh ? a.triangles : quad;
  const v = new Float64Array(mesh ? a.worldVerticesLength : 8);
  if (mesh) a.computeWorldVertices(sk, slot, 0, v.length, v, 0, 2);
  else a.computeWorldVertices(slot, a.getOffsets(pose), v, 0, 2);
  for (let i = 0; i < v.length; i += 2) {
    v[i] = (v[i] - space.left) * side / space.size;
    v[i + 1] = (space.top - v[i + 1]) * side / space.size;
  }
  const tint = ['r', 'g', 'b', 'a'].map(k => pose.color[k] * a.color[k]);
  for (let n = 0; n < indices.length; n += 3) {
    const i = indices[n] * 2, j = indices[n + 1] * 2, k = indices[n + 2] * 2;
    const x = v[i], y = v[i + 1];
    const ax = v[j] - x, ay = v[j + 1] - y, bx = v[k] - x, by = v[k + 1] - y;
    const det = ax * by - ay * bx;
    if (Math.abs(det) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(x, v[j], v[k])));
    const x1 = Math.min(side, Math.ceil(Math.max(x, v[j], v[k])));
    const y0 = Math.max(0, Math.floor(Math.min(y, v[j + 1], v[k + 1])));
    const y1 = Math.min(side, Math.ceil(Math.max(y, v[j + 1], v[k + 1])));
    for (let row = y0; row < y1; row++) for (let col = x0; col < x1; col++) {
      const dx = col + .50001 - x, dy = row + .50003 - y;
      const u = (dx * by - dy * bx) / det, w = (dy * ax - dx * ay) / det;
      if (u < 0 || w < 0 || u + w > 1) continue;
      const pixel = (d, size) => Math.max(0, Math.min(size - 1, Math.floor(size *
        ((1 - u - w) * uv[i + d] + u * uv[j + d] + w * uv[k + d]))));
      const src = 4 * (pixel(1, height) * width + pixel(0, width)), dst = 3 * (row * side + col);
      const alpha = tint[3] * data[src + 3] / 255;
      for (let c = 0; c < 3; c++) out[dst + c] = Math.round(out[dst + c] * (1 - alpha) + data[src + c] * tint[c] * alpha);
    }
  }
}

export async function spinePoseStrip({ actor, pages, source }, plan, file) {
  const loaded = await Promise.all(pages.map(f => sharp(f).ensureAlpha().raw().toBuffer({ resolveWithObject: true })));
  const textures = new Map(actor.atlas.pages.map((page, i) => [page, loaded[i]]));
  const { triggerFrame } = timing(plan, source);
  const poses = await Promise.all([-2, -1, 0, 1, 2].map(async (offset, i) => {
    const frame = Math.max(0, Math.min(source.frameCount - 1, triggerFrame + offset));
    const sk = actor.apply(frameTime(source, frame) / 1000);
    const out = Buffer.alloc(side * side * 3, Buffer.from([56, 62, 74]));
    for (const slot of sk.drawOrder.appliedPose) drawSlot(out, textures, sk, slot, source.space);
    const input = await sharp(out, { raw: { width: side, height: side, channels: 3 } }).resize(240).png().toBuffer();
    return { input, left: i * 240, top: 0 };
  }));
  return sharp({ create: { width: 1200, height: 240, channels: 3, background: '#383e4a' } })
    .composite(poses).png().toFile(file);
}
