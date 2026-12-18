import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planSpriteAtlas } from '../lib/sprite-atlas.mjs';

test('impactFrame is local to the attack, including frame zero and the final frame', () => {
  for (const impactFrame of [0, 5, 6, 11]) {
    const { actions } = planSpriteAtlas(2048, [
      { id: 'idle', frames: 12, fps: 12, impactFrame: 2 },
      { id: 'attack', frames: 12, fps: 12, impactFrame },
    ]);
    assert.ok(!Object.hasOwn(actions[0], 'impactFrame'));
    assert.equal(actions[1].impactFrame, impactFrame);
    assert.equal(actions[1].frames[impactFrame].index, impactFrame);
  }
});

test('old attacks without a timing marker remain valid, out-of-bounds frames are rejected', () => {
  const attack = { id: 'attack', frames: 12, fps: 12 };
  assert.ok(!Object.hasOwn(planSpriteAtlas(2048, [attack]).actions[0], 'impactFrame'));
  for (const impactFrame of [-1, 12]) {
    assert.throws(() => planSpriteAtlas(2048, [{ ...attack, impactFrame }]), /命中帧/);
  }
});
