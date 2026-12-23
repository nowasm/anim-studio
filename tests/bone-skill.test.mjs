import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import sharp from 'sharp';
import { createSkillPlayer, publishBoneSkill } from '../lib/bone-skill.mjs';
import { createCameraMeasure } from '../lib/bone-player.mjs';

async function fixture(t) {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'animstudio-cast-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const folder = path.join(temp, 'out'), src = path.join(temp, 'src');
  await Promise.all([mkdir(folder), mkdir(src)]);
  const strip = (width, channels) => sharp({ create: { width, height: 10, channels, background: '#af39' } }).png().toBuffer();
  const pixels = await strip(20, 4);
  await writeFile(path.join(src, 'effect.png'), pixels);
  await writeFile(path.join(temp, 'outside.png'), pixels);
  await writeFile(path.join(src, 'uneven.png'), await strip(17, 4));
  await writeFile(path.join(src, 'solid.png'), await strip(20, 3));
  const plan = { impactTime: .35, skill: {
    name: '投射', description: '单次发射', bone: 'tip', flightMs: 400, previewDistance: 100,
    stages: { main: { file: 'effect.png', fps: 10, size: 40, pivot: [.25, .5], growth: { from: .5, until: .25 } } },
  } };
  const skeleton = { bones: [{ name: 'tip' }], animations: [{ name: 'attack', duration: 1 }] };
  const publish = () => publishBoneSkill(plan, path.join(src, 'plan.json'), folder, 'actor', skeleton);
  return { plan, publish, folder, pixels };
}

test('optional projectile sheets stay in their own portable packet', async t => {
  const { plan, publish, folder, pixels } = await fixture(t);
  assert.equal(await publishBoneSkill({}), undefined);
  const { images, ...manifest } = await publish();
  const files = unzipSync(await readFile(path.join(folder, 'skill.zip')));
  assert.deepEqual(Object.keys(files).sort(), ['main.png', 'skill.json']);
  assert.deepEqual(JSON.parse(Buffer.from(files['skill.json'])), manifest);
  assert.ok(pixels.equals(files['main.png']));
  assert.equal(images.main, 'data:image/png;base64,' + pixels.toString('base64'));
  assert.deepEqual(manifest.stages.main.growth, plan.skill.stages.main.growth);
  assert.equal(manifest.stages.main.frames, 2);
  assert.equal(manifest.stages.main.tileSize, 10);
  assert.equal(manifest.stages.main.loop, true);
  assert.equal(manifest.release, .35);
});

test('a bad marker, strip, path, pivot or duration fails before delivery', async t => {
  const { plan, publish, folder } = await fixture(t);
  const { stages } = plan.skill, main = stages.main;
  for (const change of [{ file: '../outside.png' }, { file: 'uneven.png' }, { file: 'solid.png' },
    { pivot: [1.1, .5] }, { growth: { from: 0, until: .1 } }, { fps: 0 }, { size: -1 }]) {
    stages.main = { ...main, ...change };
    await assert.rejects(publish);
  }
  delete stages.main;
  await assert.rejects(publish, /main/);
  stages.main = main;
  for (const phase of ['charge', 'launch', 'hit']) {
    stages[phase] = { ...main, fps: 2 };
    await assert.rejects(publish, /时长/);
    delete stages[phase];
  }
  plan.impactTime = -.1;
  await assert.rejects(publish, /出手/);
  plan.impactTime = .35;
  plan.skill.bone = 'missing';
  await assert.rejects(publish, /骨骼/);
  await assert.rejects(readFile(path.join(folder, 'skill.zip')), { code: 'ENOENT' });
});

test('seeking samples the exact launch pose once and a single hit follows a free projectile', async t => {
  const { plan, publish } = await fixture(t);
  const { stages } = plan.skill;
  for (const key of ['charge', 'launch', 'hit']) stages[key] = { file: 'effect.png', size: 20, fps: 10 };
  plan.impactTime = .353;
  const manifest = await publish();
  const player = createSkillPlayer(manifest, new Map(Object.keys(stages).map(k => [k, k])));
  const tip = { data: { name: 'tip' } };
  const skeleton = { bones: [tip], getBounds: () => [0, 0, 30, 30], updateWorldTransform() {} };
  const pose = (_, clip, time) => {
    tip.worldX = time === .353 ? 10 : 20;
    tip.worldY = time === .2 ? 90 : 25;
  };
  const camera = createCameraMeasure({ animations: [{ name: 'attack', duration: 1 }] }, pose, player);
  const box = camera(skeleton);
  assert.equal(box.x - box.w / 2, -100);
  assert.equal(box.x + box.w / 2, 40);
  assert.equal(box.y + box.h / 2, 100);
  const draw = time => {
    pose(skeleton, null, time);
    const calls = [];
    const ctx = { drawImage(img, sx, sy, sw, sh, x, y, w) {
      calls.push([img, sx, +x.toFixed(2), +y.toFixed(2), +w.toFixed(2)]);
    } };
    player.draw({ width: 500, height: 300, getContext: () => ctx }, skeleton, time, 0, 0, 1);
    return calls;
  };
  assert.deepEqual(draw(.753), [['hit', 0, 150, 115, 20]]);
  assert.deepEqual(draw(0), []);
  assert.deepEqual(draw(.2), [['charge', 0, 260, 50, 20]]);
  assert.deepEqual(draw(.353), [['launch', 0, 250, 115, 20], ['main', 0, 255, 115, 20]]);
  assert.deepEqual(draw(.553), [['main', 0, 200, 105, 40]]);
  assert.deepEqual(draw(.653), [['main', 10, 175, 105, 40]]);
  assert.deepEqual(draw(.753), [['hit', 0, 150, 115, 20]]);
  assert.deepEqual(draw(.953), []);
  assert.equal(camera(skeleton), box);
});
