import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import sharp from 'sharp';
import { characters } from './fixtures.mjs';
import { defaultPlan } from '../lib/skill-plans.mjs';
import { generateSkillEffect, unpackEffect } from '../lib/skill-render.mjs';
import { guidePng } from '../lib/skill-guides.mjs';
import { bursts, motifs } from '../public/skill-model.js';
import { ffmpeg } from '../lib/video.mjs';

const config = { mode: 'live', ffmpegPath: process.env.ANIMSTUDIO_FFMPEG || 'ffmpeg' };
const available = spawnSync(config.ffmpegPath, ['-version'], { windowsHide: true }).status === 0;
const integration = { skip: !available && 'Set ANIMSTUDIO_FFMPEG to run video decoding tests' };

test('every standalone guide can be read as transparent PNG and animated preview', async () => {
  for (const [stage, options] of Object.entries({main:motifs, ...bursts})) for (const motif of Object.keys(options)) {
    for (const count of [1, 6]) {
      const image = await sharp(await guidePng(motif, count, stage)).metadata();
      assert.equal(image.width, image.height * count);
      assert.equal(image.hasAlpha, true);
      assert.equal(image.format, 'png');
    }
  }
});

test('burst sheets are non-looping, preserve separate pieces, fade once and use the proper pivot', integration, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'animstudio-bursts-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const character = characters.find(c => c.id === 'acid');
  const shot = defaultPlan(character);
  for (const plan of [shot.launch, shot.hit]) {
    const jobId = randomUUID(), outputDir = join(dir, jobId);
    await generateSkillEffect({ config, character, jobId, outputDir, plan, transport: fixture });
    const meta = JSON.parse(await readFile(join(outputDir, 'effect.json'), 'utf8'));
    assert.equal(meta.loop, false);
    assert.equal(meta.pivot.x, plan.mode === 'launch' ? 240 : 128);
    assert.equal(meta.frameCount, plan.frames);
    let previous = -1;
    const alpha = [];
    for (const frame of meta.frames) {
      assert.ok(frame.sourceIndex > previous);
      previous = frame.sourceIndex;
      const a = await sharp(join(outputDir, frame.png)).extractChannel('alpha').raw().toBuffer();
      alpha.push(a.reduce((sum, n) => sum + n, 0));
      assert.ok(alpha.at(-1) > 0);
      if (frame.index === 0 && plan.mode === 'launch') {
        // Two detached droplets above and below the centre must survive the matte.
        assert.ok(a.subarray(0, 96 * 256).some(v => v >= 200));
        assert.ok(a.subarray(160 * 256).some(v => v >= 200));
      }
    }
    assert.ok(alpha.at(-1) < alpha[0] * .4);
  }
});

async function fixture({ request, reference, videoPath, config }) {
  assert.equal(request.kind, 'effect');
  const green = await sharp(reference).resize(260,260).flatten({ background: '#00ff00' })
    .extend({ top: 30, bottom: 30, left: 30, right: 30, background: '#00ff00' }).png().toBuffer();
  await ffmpeg(config, ['-f', 'image2pipe', '-i', 'pipe:0', '-vf', 'loop=loop=23:size=1:start=0',
    '-frames:v', '24', '-threads:v', '1', '-pix_fmt', 'yuv420p', videoPath], '编码测试片段', { input: green });
}

test('real extraction emits one still or the selected number of RGBA frames and a matching ZIP', integration, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'animstudio-effects-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const id of ['thrower', 'acid', 'spray']) {
    const plan = defaultPlan(characters.find(c => c.id === id));
    const jobId = randomUUID(), outputDir = join(dir, jobId);
    const character = characters.find(entry => entry.id === id);
    const asset = await generateSkillEffect({ config, character, jobId, outputDir, plan, transport: fixture });
    assert.equal(asset.id, jobId);
    const zip = unzipSync(await readFile(join(outputDir, 'effect.zip')));
    const meta = JSON.parse(Buffer.from(zip['effect.json']).toString('utf8'));
    assert.equal(meta.frameCount, plan.frames);
    assert.equal(meta.pivot.x, plan.mode === 'direct' ? 240 : 128);
    assert.equal(meta.loop, plan.mode === 'sequence');
    assert.equal(Object.keys(zip).length, plan.frames === 1 ? 2 : 2 + plan.frames);
    const sheet = await sharp(zip['effect.png']).metadata();
    assert.equal(sheet.width, 256 * plan.frames);
    assert.equal(sheet.hasAlpha, true);
    for (const f of meta.frames) {
      const rgba = await sharp(zip[f.png]).raw().toBuffer();
      const region = await sharp(zip['effect.png']).extract({ left: f.x, top: f.y, width: f.width, height: f.height }).raw().toBuffer();
      assert.deepEqual(region, rgba);
      let opaque = 0, lime = 0;
      for (let k = 0; k < rgba.length; k += 4) {
        if (rgba[k + 3] < 16) continue;
        const x = k / 4 % 256, y = Math.floor(k / 1024);
        if (x === 0 || y === 0 || x === 255 || y === 255) assert.fail('clipped effect');
        opaque++;
        if (rgba[k + 1] > 165 && rgba[k] > 118 && rgba[k + 2] < 110) lime++;
      }
      assert.ok(opaque > 500 && opaque < 256 * 256 * .8);
      if (plan.motif === 'acid') assert.ok(lime > 1000, 'the interior toxin colour survived');
    }
    if (plan.mode === 'sequence') {
      const next = randomUUID();
      const result = await generateSkillEffect({ config: { ...config, mode: 'demo' }, character,
        jobId: next, outputDir: join(dir, next), plan: { ...plan, frames: 4 },
        sourceVideo: join(outputDir, 'effect.mp4'), transport: () => assert.fail('resampling used H3') });
      assert.equal(result.plan.frames, 4);
    }
  }
});

test('a blank screen and a clipped silhouette never become successful effects', integration, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'animstudio-empty-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const color of ['0x00ff00', '0xff3030']) {
    const videoPath = join(dir, color + '.mp4');
    await ffmpeg(config, ['-f', 'lavfi', '-i', 'color=c=' + color + ':s=320x320:d=0.5', '-threads:v','1',videoPath], '编码测试片段');
    await assert.rejects(unpackEffect({ config, videoPath, plan: defaultPlan(characters.find(c => c.id === 'thrower')) }), /完整透明帧不足/);
  }
});
