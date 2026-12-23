import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { bone2dDir } from '../lib/agent-state.mjs';
import { createCameraMeasure, createReviewRenderer } from '../lib/bone-player.mjs';

function fixture(bounds) {
  return {
    samples: 0,
    updateWorldTransform(mode) {
      assert.equal(mode, 'none');
      this.samples++;
    },
    getBounds() {
      return bounds(this.clip, this.time);
    },
  };
}
function pose(skeleton, clip, time) {
  skeleton.clip = clip;
  skeleton.time = time;
}

test('one camera covers every action, including mid-swing poses and short attachment swaps', () => {
  const animations = [
    { name: 'idle', duration: 1 },
    { name: 'move', duration: 1 },
    { name: 'attack', duration: .5, bones: { arm: { rotate: [{ time: .213 }] } } },
    { name: 'hit', duration: .3, slots: { hand: { attachment: [{ time: .123 }] } } },
  ];
  const skeleton = fixture((clip, t) => {
    if (clip.name === 'move' && t === .25) return [-20, -5, 40, 60];
    if (clip.name === 'attack' && t === .213) return [-120, 0, 90, 140];
    if (clip.name === 'hit' && t === .123) return [20, 0, 50, 30];
    return [-15, 0, 25, 50];
  });
  const measure = createCameraMeasure({ animations, fps: 10 }, pose);
  const camera = measure(skeleton);
  assert.deepEqual(camera, { x: -25, y: 67.5, w: 190, h: 145 });
  const samples = skeleton.samples;
  for (const clip of animations) {
    pose(skeleton, clip, 0);
    assert.equal(measure(skeleton), camera);
    assert.equal(skeleton.clip, clip);
    assert.equal(skeleton.time, 0);
    assert.equal(skeleton.samples, samples);
  }
  const otherSkin = fixture(() => [0, 10, 20, 20]);
  assert.deepEqual(measure(otherSkin), { x: 10, y: 20, w: 20, h: 20 });
});

test('the viewer fits a static rig and ignores hidden attachments', () => {
  const rig = fixture((clip, time) => clip === null || time === .5 ? [0, 10, 10, 50] : null);
  const box = { x: 5, y: 35, w: 10, h: 50 };
  assert.deepEqual(createCameraMeasure({ animations: [] }, pose)(rig), box);
  const camera = createCameraMeasure({ animations: [{ duration: .5 }] }, pose);
  assert.deepEqual(camera(rig), box);
  assert.deepEqual(camera(fixture(() => null)), { x: 0, y: 0, w: 100, h: 100 });
});

test('the review renderer can fall back to a self-contained player without an editor', async () => {
  const render = createReviewRenderer(path.resolve('missing-bone-editor'));
  assert.equal(await render('<html></html>'), null);
});

test('old and new publications use the same review code while retaining their own data', async t => {
  if (!existsSync(path.join(bone2dDir, 'node_modules/vite/dist/node/index.js')) && !process.env.ANIMSTUDIO_BONE2D_DIR) {
    return t.skip('Set ANIMSTUDIO_BONE2D_DIR to test the installed renderer');
  }
  const render = createReviewRenderer(bone2dDir);
  const saved = title => ({
    title, smooth: true, images: { face: 'data:image/png;base64,' + title },
    skeleton: { animations: [{ name: 'idle', duration: 1 }, { name: 'attack', duration: .7 }] },
  });
  const legacy = data => '<script id="b2d-data" type="application/json">' + JSON.stringify(data)
    + '</script><script>legacyFitToCurrentAction()</script>';
  const first = saved('one'), second = saved('two');
  const oldCast = await render(legacy({ ...first, skill: { label: 'old-projectile-overlay' } }));
  assert.doesNotMatch(oldCast, /old-projectile-overlay/);
  const pages = await Promise.all([first, second].map(data => render(legacy(data))));
  for (const [i, page] of pages.entries()) {
    assert.ok(page);
    assert.doesNotMatch(page, /legacyFitToCurrentAction/);
    assert.match(page, /camera: 'shared'/);
    assert.match(page, /bone-review-pose/);
    const payload = page.match(/<script id="b2d-data" type="application\/json">([\s\S]*?)<\/script>/)[1];
    assert.deepEqual(JSON.parse(payload), [first, second][i]);
    assert.equal(await render(page), page);
  }
  assert.equal(await render('not a player'), null);
  assert.equal(await render(legacy({ title: 'no skeleton' })), null);
});
