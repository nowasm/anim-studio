import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { readAtlas, registerTile } from '../scripts/spine/cloud-atlas.mjs';
import { perform, geometry } from '../scripts/spine/perform.mjs';
import { meshEdges, makeSource42 } from '../scripts/spine/authoring.mjs';
import { pose, rotate, stride } from '../scripts/spine/stride.mjs';

test('atlas registration reads independent cloud cells losslessly and rejects a joint over a boundary', async () => {
  const width = 120,
    height = 60;
  const data = Buffer.alloc(width * height * 4);
  for (let y = 7; y <= 52; y++)
    for (let x = 6; x <= 113; x++) {
      if (x < 63 || x > 69) data.writeUInt32BE(x < 63 ? 0xa13324ff : 0x00bdaaa7, 4 * (y * width + x));
    }
  const encode = () =>
    sharp(data, { raw: { width, height, channels: 4 } })
      .png()
      .toBuffer();
  const atlas = await readAtlas(await encode(), [2, 1]);
  const second = atlas.region(1);
  assert.deepEqual(second.rect, [70, 7, 114, 53]);
  const { image, bounds } = await registerTile(second, [99, 99], 64);
  assert.deepEqual(bounds, [20, 18, 64, 64]);
  const restored = await sharp(image).extract({ left: 20, top: 18, width: 44, height: 46 }).raw().toBuffer();
  assert.deepEqual(restored, second.rgba);
  for (let x = 63; x <= 69; x++) data.writeUInt32BE(0xa13324ff, 4 * (width * 30 + x));
  await assert.rejects(readAtlas(await encode(), [2, 1]), /透明格间距/);
});

function heavy() {
  return {
    body: [450, 560],
    root: [450, 874],
    marker: ['impact', 'blade', 130, 678],
    impactTime: 0.5,
    parts: [
      ['far_leg', 0, [270, 610, 434, 874], [360, 654]],
      ['near_leg', 0, [488, 610, 652, 874], [504, 654]],
      ['blade', 1, [125, 517, 350, 687], [294, 567, 'arm']],
      ['arm', 2, [245, 456, 410, 616], [369, 499]],
      ['core', 3, [292, 305, 655, 704]],
    ],
    legs: {
      far_leg: [360, 338, 358, 426, [0.16, 0.42, 0.68]],
      near_leg: [515, 544, 592, 461, [0.16, 0.42, 0.68], -96, 0.5],
    },
    walk: [0.944, 0.57, 148, 43, 11, 14, 10, 5.6, 2, 8],
    waist: [0.4, 0.18, 0.05, 0.12],
    idle: [2.08, 6, -1, 2],
    layers: { move: { arm: [12, 5, 0, 0.1], blade: [-4, 0, 1, 0.2] } },
    attack: {
      duration: 1.07,
      poses: {
        body: [
          [-6, 16, -9],
          [8, -34, 11],
        ],
        arm: [-68, -15],
        blade: [-35, 4],
      },
    },
    hit: {
      duration: 0.59,
      poses: {
        body: [
          [1, -5, 2],
          [-5, 23, -5],
        ],
        arm: [1, -8],
      },
    },
  };
}

test('heavy stride separates both footfalls and keeps continuous support', () => {
  const p = geometry(heavy());
  const paths = Array.from({ length: 480 }, (_, i) =>
    p.legs.map((leg) => {
      const s = stride(leg, p, i / 480 + leg.phase);
      return { lift: s.lift, ankle: leg.A[0] + s.dx };
    })
  );
  const separation = paths.map(([a, b]) => a.ankle - b.ankle);
  assert(Math.min(...separation) < -165 && Math.max(...separation) > 165);
  assert(paths.every((feet) => feet.some((s) => s.lift < 0.01)));
  assert(paths.filter((feet) => feet.every((s) => s.lift < 0.01)).length / paths.length > 0.12);
  for (const leg of p.legs) {
    const start = stride(leg, p, 0).dx;
    for (let j = 0; j < 40; j++) {
      assert(Math.abs(stride(leg, p, (j * p.duty) / 40).dx - start - (2 * p.dist * j) / 40) < 1e-5);
    }
  }
});

test('draw order can differ from grip hierarchy; reused legs remain independent and only move selects the belly', () => {
  const soles = new Map(
    ['far_leg', 'near_leg'].map((n) => [n, { w: 48, h: 84, rgba: Buffer.alloc(4 * 48 * 84, 255) }])
  );
  const plan = perform(heavy(), soles);
  const order = plan.bones.map((b) => b.name);
  assert(order.indexOf('arm') < order.indexOf('blade'));
  assert(plan.slots.findIndex((s) => s.part === 'blade') < plan.slots.findIndex((s) => s.part === 'arm'));
  assert.equal(plan.slots[1].source, 'far_leg');
  assert.deepEqual(plan.slots.at(-1).mesh.actions, ['move']);
  assert.deepEqual(plan.slots.at(-1).mesh.rows[0].weights, { body: 1 });
  const bottom = plan.slots.at(-1).mesh.rows.at(-1).weights;
  assert(bottom[0].far_leg_thigh > 0 && bottom.at(-1).near_leg_thigh > 0);
  const move = plan.animations.move.bones;
  assert.notDeepEqual(move.near_leg.translate, move.far_leg.translate);
  for (const clip of Object.values(plan.animations)) {
    assert(!clip.bones.root);
    const t = clip.bones.body.translate.at(-1).time;
    for (const values of Object.values(clip.bones)) assert.deepEqual(pose(values, 0), pose(values, t));
  }
  assert.deepEqual(pose(plan.animations.attack.bones.body, 0.5).d, [-34, 11]);
  const bad = heavy();
  bad.parts[3][3] = [369, 499, 'blade'];
  assert.throws(() => perform(bad, soles), /cyclic/);
});

function withGrips() {
  const recipe = heavy();
  recipe.parts[2][3] = [310, 554];
  delete recipe.layers.move.arm;
  delete recipe.attack.poses.arm;
  delete recipe.hit.poses.arm;
  recipe.layers.idle = { blade: [2, 3, 1, 0.05] };
  recipe.hit.poses.blade = [3, -9];
  recipe.parts.push(['second_arm', 4, [270, 460, 410, 620], [392, 501]]);
  recipe.grips = { arm: ['blade', 288, 565], second_arm: ['blade', 331, 548] };
  return recipe;
}

function planOf(recipe) {
  const boot = { w: 48, h: 84, rgba: Buffer.alloc(4 * 48 * 84, 255) };
  return perform(recipe, new Map(Object.keys(recipe.legs ?? {}).map((n) => [n, boot])));
}

test('walking, hovering and two-handed rigs bake closed clips with fixed ground roots', () => {
  const floating = heavy();
  delete floating.walk;
  delete floating.legs;
  delete floating.waist;
  floating.parts = floating.parts.filter(([name]) => !name.endsWith('_leg'));
  floating.hover = [1.5, 0, 0, 0, 0, 6, 9, 1, 1, 2];
  for (const [file, recipe] of Object.entries({ walking: heavy(), floating, grip: withGrips() })) {
    const plan = planOf(recipe),
      seen = new Set();
    assert.deepEqual(Object.keys(plan.animations), ['idle', 'move', 'attack', 'hit']);
    assert.equal(plan.bones[0].name, 'root');
    for (const { name, parent } of plan.bones) {
      if (parent) assert(seen.has(parent));
      assert(!seen.has(name));
      seen.add(name);
    }
    assert(seen.has(recipe.marker[0]));
    assert(plan.impactTime > 0 && plan.impactTime < recipe.attack.duration);
    for (const { bones } of Object.values(plan.animations)) {
      assert(!bones.root);
      const T = bones.body.translate.at(-1).time;
      for (const [name, tracks] of Object.entries(bones)) {
        assert(seen.has(name));
        for (const keys of Object.values(tracks)) {
          assert(
            keys.every(
              (k, j) => Object.values(k).every(Number.isFinite) && (!j || k.time > (keys[j - 1].time ?? 0))
            ),
            file + ' ' + name
          );
        }
        for (const keys of Object.values(tracks)) {
          const { time = 0, ...first } = keys[0];
          const { time: lastTime, ...last } = keys.at(-1);
          assert.equal(time, 0);
          assert.equal(lastTime, T);
          assert.deepEqual(first, last, file + ' ' + name);
        }
      }
    }
    for (const { mesh } of plan.slots)
      if (mesh)
        for (const { weights } of mesh.rows) {
          for (const w of Array.isArray(weights) ? weights : [weights]) {
            assert(Object.keys(w).every((n) => seen.has(n)));
            assert(Object.values(w).every((v) => v > 0));
            assert(Object.keys(w).length <= 4);
            assert(Math.abs(Object.values(w).reduce((a, b) => a + b) - 1) < 1e-6);
          }
        }
  }
});
test('both gloves follow the hammer through the fast strike between keys', async () => {
  const recipe = withGrips(),
    plan = planOf(recipe);
  const pivot = (n) => plan.bones.find((b) => b.name === n).at;
  let worst = 0;
  for (const { bones } of Object.values(plan.animations))
    for (let i = 0; i <= 480; i++) {
      const t = (i / 480) * bones.body.translate.at(-1).time;
      for (const [name, [weapon, x, y]] of Object.entries(recipe.grips)) {
        const at = (n) => {
          const [u, v] = pivot(n),
            p = pose(bones[n], t);
          const d = n === weapon ? [0, 0] : pose(bones[n + '_grip'], t).d;
          const [ax, ay] = rotate([(x - u + d[0]) * p.s[0], (y - v + d[1]) * p.s[1]], p.r);
          return [ax + u + p.d[0], ay + v + p.d[1]];
        };
        const a = at(weapon),
          b = at(name);
        worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1]));
      }
    }
  assert(worst < 1, 'wrist deviation: ' + worst);
});
test('editable mesh edges keep the inner diagonal and only identical near-frame keys are merged', () => {
  const m = { type: 'mesh', uvs: [0, 0, 0, 1, 1, 1, 1, 0], hull: 4, triangles: [0, 1, 2, 2, 3, 0] };
  const edges = meshEdges(m);
  assert.equal(edges.length, 10);
  assert.deepEqual(edges.slice(8).sort(), [0, 4]);
  assert.throws(() => meshEdges({ ...m, triangles: [0, 1, 4] }));
  const samples = [
    { time: 0.33333, value: 12 },
    { time: 0.33353, value: 12.004 },
  ];
  const source = {
    bones: [{ name: 'root' }, { name: 'body', parent: 'root' }],
    slots: [],
    skins: [{ name: 'default', attachments: { core: { core: m } } }],
    animations: { attack: { bones: { body: { rotate: samples } } } },
  };
  const doc = makeSource42(source);
  assert.deepEqual(doc.skins[0].attachments.core.core.edges, edges);
  assert.equal(doc.animations.attack.bones.body.rotate.length, 1);
  assert.equal(samples.length, 2);
  samples[1].value = 14;
  assert.throws(() => makeSource42(source), /不同姿势/);
  assert.throws(() => makeSource42({ ...source, physics: [] }), /不支持字段/);
});

test('editor subframe stabilization preserves wing speed, extremes and clip boundaries', () => {
  const stabilize = (rotate) => {
    const doc = makeSource42({
      bones: [{ name: 'root' }, { name: 'wing', parent: 'root' }],
      slots: [],
      skins: [{ name: 'default', attachments: {} }],
      animations: { move: { bones: { wing: { rotate } } } },
    });
    return doc.animations.move.bones.wing.rotate;
  };
  // A constant turn at 1000 degrees per second has visible tip travel
  // even 0.17 ms away from an editor frame. Both sides of the snap range.
  const input = [0, 0.0335, 0.067, 0.09996, 0.12123].map((time) => ({ time, value: 1000 * time }));
  const output = stabilize(input);
  assert.deepEqual(output[0], input[0]);
  assert.deepEqual(output.at(-1), input.at(-1));
  assert.equal(output.length, input.length);
  for (const { time, value } of output.slice(1, -1)) {
    const error = Math.abs(time * 30 - Math.round(time * 30));
    assert(error < 1e-8 || error > 0.01);
    assert(Math.abs(value - time * 1000) < 1e-8);
  }
  const peak = stabilize([{}, { time: 0.03348, value: 15 }, { time: 0.06999, value: -5 }]);
  assert.equal(peak[1].value, 15);
  assert.throws(() => stabilize([{ time: 0.4 }, { time: 0.2 }]), /逆序/);
});
