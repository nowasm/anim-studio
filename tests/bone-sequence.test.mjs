import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { bindSequences, sequenceKeys } from '../lib/bone-sequence.mjs';
import { skinStrip } from '../lib/bone-strip.mjs';

test('a short gesture and a long loop each contain complete attachment cycles', () => {
  const names = ['lamp', 'a', 'b', 'c', 'd'];
  for (const [duration, reps] of [[.32, 1], [1.71, 4]]) {
    const keys = sequenceKeys(duration, names, 12);
    assert.equal(keys.length, 1 + reps * names.length);
    assert.deepEqual(keys[0], { name: 'lamp' });
    assert.deepEqual(keys.at(-1), { time: duration, name: 'lamp' });
    keys.forEach(({ name, time }, i) => {
      assert.equal(name, names[i % names.length]);
      if (i) assert(time > (keys[i - 1].time ?? 0));
    });
  }
  for (const fps of [NaN, 0, Infinity, 121]) assert.throws(() => sequenceKeys(1, names, fps));
  assert.throws(() => sequenceKeys(0, names, 12));
});

async function fixture(t) {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'animstudio-sequence-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const folder = path.join(temp, 'out'), source = path.join(temp, 'src');
  await Promise.all([mkdir(source), mkdir(folder)]);
  const bytes = await sharp({ create: { width: 13, height: 19, channels: 4, background: '#aceb' } }).png().toBuffer();
  await writeFile(path.join(source, 'next.png'), bytes);
  await writeFile(path.join(temp, 'outside.png'), bytes);
  const region = { path: 'source', width: 13, height: 19, x: 35, y: -50 };
  const mesh = skinStrip({ part: 'lamp', mesh: { columns: 1, rows: [
    { v: 0, weights: { body: 1 } }, { v: 1, weights: { body: 1 } },
  ] } }, new Map([['body', { at: [0, 0] }]]), [1, 2, 14, 21], 13, 19);
  const bones = { body: { translate: [{}, { time: .5 }], rotate: [{}, { time: .8, value: 2 }] } };
  const slot = { part: 'lamp', source: 'source', sequence: { frames: ['next.png'] } };
  const plan = { slots: [slot], animations: {
    idle: { bones },
    move: { bones, slots: { lamp: { attachment: [{ name: 'lamp_flex' }] } } },
  } };
  return { plan, planFile: path.join(source, 'rig.json'), folder, atlas: [],
    textures: new Map([['source', { width: 13, height: 19 }]]),
    attachments: { lamp: { lamp: region, lamp_flex: { ...mesh, path: 'source' } } } };
}

test('slot swaps preserve the region, mesh weights, and per-action attachment choice', async t => {
  const data = await fixture(t);
  await bindSequences(data);
  const { lamp, lamp_flex, lamp_seq01, lamp_seq01_flex } = data.attachments.lamp;
  assert.deepEqual(lamp_seq01, { ...lamp, path: 'lamp_seq01' });
  assert.deepEqual(lamp_seq01_flex, { ...lamp_flex, path: 'lamp_seq01' });
  assert.equal(data.textures.size, 2);
  assert.equal(data.atlas.length, 1);
  assert.deepEqual(await readFile(path.join(data.folder, 'lamp_seq01.png')),
    await readFile(path.resolve(data.planFile, '../next.png')));
  for (const [name, clip] of Object.entries(data.plan.animations)) {
    const keys = clip.slots.lamp.attachment, postfix = name === 'move' ? '_flex' : '';
    assert.equal(keys[0].name, 'lamp' + postfix);
    assert.equal(keys[1].name, 'lamp_seq01' + postfix);
    assert.equal(keys.at(-1).time, .8);
    assert(keys.every(k => Object.hasOwn(data.attachments.lamp, k.name)));
  }
});

test('unsafe or mismatched frames and existing visibility tracks fail validation', async t => {
  const data = await fixture(t);
  const slot = data.plan.slots[0];
  for (const frames of [[], [null], ['../outside.png'], [path.resolve(data.planFile, '../next.png')], ['bad.jpg']]) {
    slot.sequence = { frames };
    await assert.rejects(bindSequences(data));
  }
  slot.sequence.frames = ['next.png'];
  data.textures.get('source').width = 42;
  await assert.rejects(bindSequences(data), /尺寸/);
  data.textures.get('source').width = 13;
  data.plan.animations.idle.slots = { lamp: { attachment: [{ name: 'lamp' }, { time: .3 }] } };
  await assert.rejects(bindSequences(data), /显隐/);
});

test('asymmetric hinge offsets change the rest pose without moving the opposite edge', () => {
  const bones = new Map([['body', { at: [10, 30] }]]);
  const mesh = { columns: 2, columnOffsets: [[-4, 8], [-2, 3], [0, 0]],
    rows: [{ v: 0, weights: { body: 1 } }, { v: 1, weights: { body: 1 } }] };
  const build = () => skinStrip({ part: 'fin', mesh }, bones, [10, 20, 40, 50], 30, 30);
  const { uvs, vertices } = build();
  for (let j = 0; j < uvs.length / 2; j++) {
    const [u, v] = uvs.slice(2 * j, 2 * j + 2), [dx, dy] = mesh.columnOffsets[u * 2];
    assert.deepEqual(vertices.slice(j*5, j*5+5), [1, 0, u*30+dx, 10-v*30-dy, 1]);
  }
  mesh.rows[0].offset = 1;
  assert.throws(build, /同时/);
  delete mesh.rows[0].offset;
  mesh.columnOffsets[1] = [-20, 0];
  assert.throws(build, /翻转/);
  mesh.columnOffsets.length = 1;
  assert.throws(build, /columnOffsets/);
});
