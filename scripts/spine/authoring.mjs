import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

// Spine's editable edges use UV array offsets (twice the vertex index).
// Preserve every diagonal. Recomputing them in the editor can change the
// interpolation over a bent knee even when the vertex positions agree.
export function meshEdges({ uvs, triangles, hull }) {
  const n = uvs.length / 2;
  if (
    !Number.isInteger(n) ||
    !Number.isInteger(hull) ||
    hull < 3 ||
    hull > n ||
    !triangles.length ||
    triangles.length % 3
  )
    throw Error('网格轮廓或三角形不完整');
  const edges = new Map();
  function edge(i, j) {
    if (i === j || ![i, j].every((k) => Number.isInteger(k) && k >= 0 && k < n))
      throw Error('三角形索引无效');
    const key = Math.min(i, j) * n + Math.max(i, j);
    if (!edges.has(key)) edges.set(key, [2 * i, 2 * j]);
  }
  for (let i = 0; i < hull; i++) edge(i, (i + 1) % hull);
  for (let k = 0; k < triangles.length; k += 3) {
    const [a, b, c] = triangles.slice(k, k + 3);
    edge(a, b);
    edge(b, c);
    edge(c, a);
  }
  return [...edges.values()].flat();
}

const safeName = (name) => typeof name === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(name);
function fields(obj, allowed) {
  for (const key of Object.keys(obj))
    if (!allowed.includes(key)) throw Error('当前绑定模板不支持字段 ' + key);
}

// At 30 fps the 4.2 editor can snap nearby samples onto the same frame.
// Keep the one closest to the frame when they encode the same pose within
// rounding tolerance. Never silently merge two distinct poses.
function mergeFrameSamples(keys, kind) {
  const stamp = (k) => (k.time ?? 0) * 30;
  const error = (k) => Math.abs(stamp(k) - Math.round(stamp(k)));
  const out = [];
  const tolerance = 0.010001;
  for (const k of keys) {
    const prev = out.at(-1);
    if (!Number.isFinite(stamp(k)) || stamp(k) < 0 || (prev && stamp(k) < stamp(prev))) {
      throw Error('非法或逆序的关键帧 ' + kind);
    }
    if (
      !prev ||
      error(k) > tolerance ||
      error(prev) > tolerance ||
      Math.round(stamp(k)) !== Math.round(stamp(prev))
    ) {
      out.push(k);
      continue;
    }
    const d = kind === 'scale' ? 1 : 0;
    const props = kind === 'rotate' ? ['value'] : ['x', 'y'];
    if (props.some((n) => Math.abs((prev[n] ?? d) - (k[n] ?? d)) > (kind === 'scale' ? 0.0005 : 0.015))) {
      throw Error('Spine 4.2 在同一帧附近有不同姿势，请检查 ' + kind + ' ' + k.time);
    }
    if (error(k) < error(prev)) out[out.length - 1] = k;
  }
  // Spine 4.2.43 snaps samples within 0.01 frames to an integer.
  // Choose the closer stable timestamp (the frame or just outside its
  // snap range). Recenter the pose using the two adjacent segment slopes.
  // Keep extrema fixed and leave the two endpoints on their original beats.
  const zero = kind === 'scale' ? 1 : 0;
  const components = kind === 'rotate' ? ['value'] : ['x', 'y'];
  return out.map((key, index) => {
    const prev = out[index - 1],
      next = out[index + 1];
    if (!prev || !next || error(key) > tolerance || error(key) < 1e-8) return key;
    const frame = Math.round(stamp(key));
    const distance = stamp(key) - frame;
    const time = (frame + (Math.abs(distance) > 0.0051 ? Math.sign(distance) * 0.0102 : 0)) / 30;
    if (!(time > (prev.time ?? 0) && time < next.time)) throw Error('关键帧次序冲突 ' + kind);
    const adjusted = { time };
    for (const k of components) {
      const v = key[k] ?? zero;
      const l = (v - (prev[k] ?? zero)) / (key.time - (prev.time ?? 0));
      const r = ((next[k] ?? zero) - v) / (next.time - key.time);
      const slope = l * r > 0 ? (l + r) / 2 : 0;
      const lo = Math.min(prev[k] ?? zero, v, next[k] ?? zero);
      const hi = Math.max(prev[k] ?? zero, v, next[k] ?? zero);
      adjusted[k] = Math.min(hi, Math.max(lo, v + slope * (time - key.time)));
    }
    return adjusted;
  });
}

// This is deliberately limited to the transforms, simple slot switches and
// weighted attachments emitted by AnimStudio. It is not a general converter.
export function makeSource42(binding) {
  fields(binding, ['skeleton', 'bones', 'slots', 'skins', 'animations']);
  const { bones, slots, skins, animations } = structuredClone(binding);
  if (skins.length !== 1 || skins[0].name !== 'default' || bones[0].name !== 'root')
    throw Error('需要单一默认皮肤和 root');
  for (const bone of bones) fields(bone, ['name', 'x', 'y', 'parent', 'color']);
  for (const slot of slots) fields(slot, ['name', 'bone', 'attachment', 'color']);
  fields(skins[0], ['name', 'attachments']);
  for (const attachments of Object.values(skins[0].attachments)) {
    for (const [name, a] of Object.entries(attachments)) {
      if (!safeName(a.path ?? name)) throw Error('贴图名称无效');
      if (a.type === 'mesh') {
        fields(a, ['type', 'path', 'width', 'height', 'uvs', 'triangles', 'vertices', 'hull', 'edges']);
        a.edges = meshEdges(a);
      } else {
        fields(a, ['type', 'path', 'x', 'y', 'width', 'height', 'scaleX', 'scaleY', 'rotation']);
        if (a.type && a.type !== 'region') throw Error('附件类型不支持 ' + a.type);
      }
    }
  }
  for (const clip of Object.values(animations)) {
    fields(clip, ['bones', 'slots']);
    for (const tracks of Object.values(clip.bones)) {
      fields(tracks, ['translate', 'rotate', 'scale']);
      for (const [kind, keys] of Object.entries(tracks)) {
        for (const key of keys) fields(key, kind === 'rotate' ? ['time', 'value'] : ['time', 'x', 'y']);
        tracks[kind] = mergeFrameSamples(keys, kind);
      }
    }
    for (const tracks of Object.values(clip.slots ?? {})) {
      fields(tracks, ['attachment']);
      for (const key of tracks.attachment) fields(key, ['time', 'name']);
    }
  }
  return { skeleton: { spine: '4.2.43', fps: 30, images: './images/' }, bones, slots, skins, animations };
}

// Input is the full-precision binding JSON beside the workbench project.
// Its sibling, per-attachment PNGs are distinct from the packed runtime atlas.
export async function prepareSource42(source, out) {
  const id = path.basename(source, '.json');
  if (!safeName(id)) throw Error('工程名无效');
  const data = makeSource42(JSON.parse(await readFile(source, 'utf8')));
  const images = new Map();
  for (const list of Object.values(data.skins[0].attachments))
    for (const [name, a] of Object.entries(list)) {
      const file = (a.path ?? name) + '.png';
      if (!images.has(file)) images.set(file, await readFile(path.join(path.dirname(source), file)));
      const m = await sharp(images.get(file)).metadata();
      if (!m.hasAlpha || m.width !== a.width || m.height !== a.height) throw Error('核对贴图 ' + file);
    }
  await mkdir(out, { recursive: true });
  await mkdir(path.join(out, 'images'));
  for (const [file, bytes] of images) await writeFile(path.join(out, 'images', file), bytes, { flag: 'wx' });
  const target = path.join(out, 'monster_' + id + '.json');
  await writeFile(target, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  return target;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , source, out] = process.argv;
  if (!source || !out) throw Error('node scripts/spine/authoring.mjs <工作台绑定 JSON> <新目录>');
  console.log(await prepareSource42(path.resolve(source), path.resolve(out)));
}
