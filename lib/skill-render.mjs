import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { zipSync } from 'fflate';
import { fetchH3Video, ffmpeg, probeVideo } from './video.mjs';
import { guidePng } from './skill-guides.mjs';
import { bursts, motifs } from '../public/skill-model.js';

const tile = 256;
const side = 320;
const pixels = side * side;
const raw = { width: side, height: side, channels: 4 };

export function h3EffectRequest(character, plan) {
  if (plan.mode === 'none') throw new Error('该普攻没有特效，无须提交 H3。');
  const motion = {
    charge: '三片细火弧在中心旋转收拢，最后凝聚为固定在正中央的亮芯。',
    single: '单个实体静置在画面正中央，保持参考图的轮廓与角度，仅表面反光轻微掠过一次。',
    sequence: '单个物体中心固定，朝向与大小恒定，内部色块有节奏地轻微变化，末帧回到首帧造型，连续循环。',
    direct: '右侧根部始终钉在同一个位置，沿水平方向向左短促伸展一次，随后回收。全程都能看见这条细长的完整轮廓。',
    launch: '右侧发光起点牢牢固定，左侧尖端沿原有方向脉冲式舒展一次，分成几粒很小的碎光迅速淡出，结束时只剩均匀的底色。',
    hit: '以画面正中心为固定接触点，亮芯只闪动一次，外围的小碎片沿原有方向放射状迸开少许，变细变暗直至消失，结束时只剩均匀的底色。',
  }[plan.mode];
  return {
    version: 1, kind: 'effect', character: { id: character.id, name: character.name },
    // The deployed adapter uses action.id only to choose the H3 clip length.
    action: { id: 'hit', label: (bursts[plan.mode] || motifs)[plan.motif][0], fps: 24, frames: plan.frames, exportFps: plan.fps },
    prompt: [
      '游戏中的单个独立二维手绘特效素材，保持输入图形的配色、造型、深色描边与硬边分色。',
      plan.prompt, motion,
      '构图和机位锁定。图形四周留出充足的空白，画面中其余区域始终是平整、均匀、纯亮绿色 RGB(0,255,0) 幕布。',
    ].join('\n'),
    framing: { background: '#00FF00', camera: 'locked', loop: plan.mode === 'sequence', size: 640 },
  };
}

// Key the saturated screen, keeping the yellow-green toxin highlights. Recover
// edge colour before resizing so no green is blended into the transparent PNGs.
function matte(bytes) {
  const out = Buffer.alloc(pixels * 4);
  for (let i = 0; i < pixels; i++) {
    const r = bytes[i * 3], g = bytes[i * 3 + 1], b = bytes[i * 3 + 2];
    const excess = g - 1.12 * Math.max(r, b) - 28;
    const alpha = 1 - Math.max(0, Math.min(1, excess / 178));
    if (alpha < .12) continue;
    const k = i * 4;
    out[k] = Math.min(255, r / alpha);
    out[k + 2] = Math.min(255, b / alpha);
    out[k + 1] = excess > 0 ? Math.min(g, Math.max(out[k], out[k + 2]) + 26) : g;
    out[k + 3] = Math.round(255 * alpha);
  }
  return out;
}

// Preserve detached sparks in one-shots. Ordinary projectiles and jets still
// require a single clean silhouette. Ignore matte dust and clipped frames.
function silhouette(rgba, burst) {
  const labels = new Uint32Array(pixels), queue = new Uint32Array(pixels);
  const areas = [0];
  let label = 0, best = 0, area = 0;
  for (let i = 0; i < pixels; i++) {
    if (labels[i] || rgba[i * 4 + 3] < 54) continue;
    labels[i] = ++label;
    queue[0] = i;
    let size = 1;
    for (let j = 0; j < size; j++) {
      const p = queue[j];
      for (const n of [p - side, p + side, p - 1, p + 1]) {
        if (n < 0 || n >= pixels || labels[n] || rgba[n * 4 + 3] < 54) continue;
        queue[size++] = n;
        labels[n] = label;
      }
    }
    areas[label] = size;
    if (size > area) { best = label; area = size; }
  }
  if (area < 250 || area > pixels * .78) return null;
  let left = side, right = 0, top = side, bottom = 0;
  for (let i = 0; i < pixels; i++) {
    if (labels[i] !== best && (!burst || areas[labels[i]] < 28)) { rgba[i * 4 + 3] = 0; continue; }
    const x = i % side, y = Math.floor(i / side);
    left = Math.min(x, left); right = Math.max(x, right);
    top = Math.min(y, top); bottom = Math.max(y, bottom);
  }
  if (left < 2 || top < 2 || right >= side - 2 || bottom >= side - 2) return null;
  const width = right - left + 1, height = bottom - top + 1;
  let totalY = 0, samples = 0;
  for (let x = right - Math.floor(width * .05); x <= right; x++) {
    for (let y = top; y <= bottom; y++) {
      if (rgba[(y * side + x) * 4 + 3]) { totalY += y; samples++; }
    }
  }
  return { rgba, left, top, width, height, area, rootY: totalY / samples - top };
}

function selectFrames(candidates, plan) {
  const valid = candidates.filter(Boolean);
  if (valid.length < plan.frames) throw new Error('H3 的完整透明帧不足，请缩小素材或重新生成。');
  if (bursts[plan.mode]) {
    // Start on the key pose. Sampling only the first impulse avoids the
    // second flash H3 sometimes creates towards the end of a clip.
    const last = Math.min(valid.length - 1, Math.max(plan.frames - 1, plan.mode === 'launch' ? 8 : 13));
    return Array.from({ length: plan.frames }, (_, i) => valid[Math.round(i * last / (plan.frames - 1))]);
  }
  const median = valid.map(item => item.area).sort((a, b) => a - b)[Math.floor(valid.length / 2)];
  const closest = (a, b) => Math.abs(Math.log(a / b));
  const widest = Math.max(...valid.map(frame => frame.width));
  const peak = Math.max(...valid.map(frame => frame.area));
  if (plan.frames === 1) {
    const score = f => closest(f.area, median) + .1 * Math.abs(f.index / candidates.length - .5);
    return [valid.sort((a, b) => score(a) - score(b))[0]];
  }
  // Prefer evenly sampled, stable runs. Looping projectiles also need a good seam.
  let chosen, best = Infinity;
  for (let stride = Math.max(1, Math.floor(candidates.length / plan.frames)); stride > 0; stride--) {
    for (let start = 0; start + stride * (plan.frames - 1) < candidates.length; start++) {
      const sequence = Array.from({ length: plan.frames }, (_, i) => candidates[start + i * stride]);
      if (sequence.some(frame => !frame)) continue;
      const first = sequence[0], last = sequence.at(-1);
      let cost = .24 * (1 - stride * plan.frames / candidates.length);
      if (plan.mode === 'direct') {
        // H3 can hold a thin line for most of a fire clip. Score the burst,
        // not the median frame, and keep one contiguous rise and fall.
        const ray = plan.motif === 'ray';
        for (const [i, frame] of sequence.entries()) {
          const t = i / (sequence.length - 1);
          const area = ray ? .74 - .53 * t : 1 - .57 * t ** 1.5;
          const width = ray ? 1 : 1 - .22 * t;
          if (!ray && frame.height / frame.width < .18) cost += .4;
          cost += (closest(frame.area, peak * area) + closest(frame.width, widest * width)) / sequence.length;
        }
      } else {
        cost += closest(first.width, last.width) + closest(first.area, last.area);
        cost += sequence.reduce((sum, frame) => sum + closest(frame.area, median), 0) / sequence.length;
      }
      if (cost < best) { chosen = sequence; best = cost; }
    }
  }
  if (!chosen) throw new Error('H3 视频的有效画面不连续，请重新生成。');
  return chosen;
}

// Remove residual green in the two-pixel outer band only. The interior lime
// colours of acid and toxic fire are intentional.
function cleanRim(rgba) {
  const steps = [-1, 1, -tile, tile, -2, 2, -2 * tile, 2 * tile];
  for (let k = 0; k < rgba.length; k += 4) {
    if (!rgba[k + 3]) continue;
    const limit = Math.max(rgba[k], rgba[k + 2]) + 2;
    if (rgba[k + 1] > limit && steps.some(d => rgba[k + d * 4 + 3] < 225)) rgba[k + 1] = limit;
  }
  return rgba;
}

// Shape the decay even if H3 holds the bright key pose for the entire clip.
// The core vanishes first. An outer fragment can survive until the last tile.
function dissipate(bytes, t, launch) {
  const cutoff = (t - .32) * (launch ? 1 : 1.15);
  const fade = 1 - (launch ? .7 : .78) * t ** 2;
  for (let p = 0; p < tile * tile; p++) {
    const k = p * 4 + 3;
    if (!bytes[k]) continue;
    const dx = p % tile - (launch ? 240 : 128), dy = Math.floor(p / tile) - 128;
    const radius = Math.hypot(dx, dy) / (launch ? 224 : 112);
    bytes[k] = Math.round(bytes[k] * fade * Math.min(1, Math.max(.04, (radius - cutoff) * 3.8 + .65)));
  }
}

export async function unpackEffect({ config, videoPath, plan }) {
  const burst = Boolean(bursts[plan.mode]);
  const info = await probeVideo(config, videoPath);
  if (info.duration > 10) throw new Error('特效片段超过 10 秒。');
  const rgb = await ffmpeg(config, [
    '-i', videoPath, '-an', '-vf', `scale=${side}:${side}:flags=lanczos`,
    '-frames:v', '60', '-threads:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-',
  ], '解码 H3 特效视频', { stdoutLimit: pixels * 3 * 60 });
  const stride = pixels * 3;
  if (rgb.length % stride) throw new Error('特效视频解码不完整。');
  const decoded = Array.from({ length: rgb.length / stride }, (_, index) => {
    const frame = silhouette(matte(rgb.subarray(index * stride, (index + 1) * stride)), burst);
    return frame ? { ...frame, index } : null;
  });
  const selected = selectFrames(decoded, plan);
  const direct = plan.mode === 'direct' || plan.mode === 'launch';
  const base = Math.min(...selected.map(({ width, height, rootY }) =>
    224 / Math.max(width, direct ? 2 * Math.max(rootY, height - rootY) : height)));
  const frames = await Promise.all(selected.map(async ({ rgba, left, top, width, height, rootY }, index) => {
    const t = index / Math.max(1, selected.length - 1);
    const scale = base * (plan.mode === 'hit' ? .68 + .32 * Math.min(1, t * 3.3) : 1);
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    const input = await sharp(rgba, { raw }).extract({ left, top, width, height })
      .resize(w, h, { fit: 'fill' }).png().toBuffer();
    const aligned = await sharp({ create: { width: tile, height: tile, channels: 4, background: '#0000' } })
      .composite([{ input, left: direct ? 240 - w : Math.round((tile - w) / 2),
        top: Math.round(tile / 2 - (direct ? rootY * scale : h / 2)) }]).raw().toBuffer();
    if (burst) dissipate(aligned, plan.mode === 'charge' ? 1 - t : t, direct);
    return sharp(cleanRim(aligned), { raw: { width: tile, height: tile, channels: 4 } }).png().toBuffer();
  }));
  return { frames, indices: selected.map(f => f.index) };
}

export async function generateSkillEffect({ character, plan, config, outputDir, jobId, update = () => {}, sourceVideo,
  transport = fetchH3Video }) {
  if (!sourceVideo && config.mode !== 'live') throw new Error('请在原工具页启用真实生成并配置 H3。');
  const request = h3EffectRequest(character, plan);
  await mkdir(outputDir, { recursive: true });
  update(5, '制作独立特效参考图');
  const reference = await guidePng(plan.motif, 1, bursts[plan.mode] ? plan.mode : 'main');
  const videoPath = join(outputDir, 'effect.mp4');
  await writeFile(join(outputDir, 'reference.png'), reference);
  if (sourceVideo) await copyFile(sourceVideo, videoPath);
  else await transport({ config, request, reference, videoPath, jobId, update });
  update(68, '抠绿、检测边界并对齐透明帧');
  const { frames, indices } = await unpackEffect({ config, videoPath, plan });
  update(89, '打包独立特效素材');
  const count = frames.length;
  // Copy scanlines verbatim. A second alpha-composite pass rounds some
  // semitransparent edge RGB values, even over a fully transparent canvas.
  let sheet = frames[0];
  if (count > 1) {
    const row = tile * 4;
    const pixels = Buffer.alloc(row * tile * count);
    for (const [index, png] of frames.entries()) {
      const bytes = await sharp(png).raw().toBuffer();
      for (let y = 0; y < tile; y++) {
        bytes.copy(pixels, (y * count + index) * row, y * row, (y + 1) * row);
      }
    }
    sheet = await sharp(pixels, { raw: { width: tile * count, height: tile, channels: 4 } }).png().toBuffer();
  }
  const manifest = {
    version: 1, characterId: character.id, type: 'normal', mode: plan.mode, motif: plan.motif,
    image: 'effect.png', width: count * tile, height: tile, tileSize: tile,
    pivot: { x: plan.mode === 'direct' || plan.mode === 'launch' ? 240 : 128, y: 128 }, contentSize: 224,
    fps: plan.fps, loop: plan.mode === 'sequence', frameCount: count,
    frames: frames.map((_, i) => ({
      index: i, x: i * tile, y: 0, width: tile, height: tile, sourceIndex: indices[i],
      png: count === 1 ? 'effect.png' : `frame-${String(i).padStart(2,'0')}.png`,
    })),
  };
  const files = { 'effect.png': sheet, 'effect.json': Buffer.from(JSON.stringify(manifest, null, 2)) };
  manifest.frames.forEach(({ png }, i) => { files[png] = frames[i]; });
  const zip = zipSync(files, { level: 0 });
  await Promise.all(Object.entries({ ...files, 'effect.zip': zip })
    .map(([name, bytes]) => writeFile(join(outputDir, name), bytes)));
  const url = `/media/${jobId}/effect`;
  return { id: jobId, createdAt: new Date().toISOString(), plan, atlasUrl: url + '.png',
    videoUrl: url + '.mp4', manifestUrl: url + '.json', zipUrl: url + '.zip' };
}
