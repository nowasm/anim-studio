import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { attackSource, exportSkill, skillView, validatePlan } from '../lib/skill-plans.mjs';
import { readActor, sequenceSkeleton, sequenceSave } from '../lib/skill-spine.mjs';
import { boundPlan, bursts, effectUrl, makePlan, materialReady, sampleSkill, stagePlan, timing } from '../public/skill-model.js';
import { contactPoint, opponentPose } from '../public/skill-spine.js';
import { guidePng } from '../lib/skill-guides.mjs';
import { h3EffectRequest } from '../lib/skill-render.mjs';
import { fromProposal } from '../lib/skill-ai.mjs';

const plan = makePlan('hit', 'guard', '盾缘触敌时闪一次。', { frames: 6, fps: 24, x: 12, y: 65 });
const character = { id: 'defender', name: '盾手', skillPreset: { recommended: plan }, actions: [{ id: 'attack', frames: 3 }] };
const frames = [0, 1, 2].map(i => ({ x: i * 100, y: 0, width: 100, height: 100 }));
const project = { animations: { attack: { id: 'v1', approved: true } }, spriteAtlas: { atlasUrl: '/media/t/actor.png',
  layout: { tileSize: 100, width: 300, height: 100, actions: [{ id: 'attack', impactFrame: 2, frameCount: 3, fps: 10, frames }] } } };
const video = attackSource(character, project);
const packet = sequenceSkeleton(character, project);
const source = { ...video, kind: 'sequence', key: 'seq1', socket: 'impact', reference: packet.reference, space: packet.space,
  bones: packet.skeleton.bones.map(b => b.name) };
const spec = boundPlan(plan, source);

test('contact strip runs once at the authored event, extends the timeline and suppresses misses', () => {
  const src = { ...source, releaseMs: 203.78, durationMs: 300 };
  const { startMs, hitMs, endMs, durationMs } = timing(spec, src);
  assert.equal(startMs, 203.78);
  assert.equal(hitMs, startMs);
  assert.equal(endMs, hitMs + 250);
  assert.equal(durationMs, 0);
  assert.equal(sampleSkill(spec, src, hitMs - .01).hit, null);
  for (let i = 0; i < 6; i++) {
    const t = hitMs + i * 1000 / 24;
    const shot = sampleSkill(spec, src, t);
    assert.equal(shot.hit.frame, i);
    assert.equal(shot.effect, null);
    assert.equal(shot.launch, null);
    assert.equal(sampleSkill(spec, src, t, { landed: false }).hit, null);
  }
  assert.equal(sampleSkill(spec, src, endMs).hit, null);
  assert.equal(timing({ ...spec, offset: -1 }, src).hitMs, 100);
});

test('sequence contact point round trips and the independently bound skeleton uses the same material', () => {
  assert.equal(spec.mount.bone, 'impact');
  const saved = sequenceSave(spec, { source, actor: readActor(packet) }, video);
  assert.deepEqual(saved.plan, plan);
  const data = { ...saved, sourceKey: video.key, carrierKey: source.key, revision: 3 };
  const view = skillView(character, project, data, source);
  assert(!materialReady(view));
  assert.equal(stagePlan(view.plan, 'main'), null);
  assert.equal(effectUrl(view.plan, 'main'), '');
  assert.match(effectUrl(view.plan, 'hit'), /guide\/hit\/guard\/6/);
  data.stageAssets = { hit: [{ id: 'fx', plan, atlasUrl: 'hit.png', manifestUrl: 'hit.json' }] };
  for (const ready of [skillView(character, project, data, source),
    skillView(character, project, {}, { ...source, kind: 'bone', key: 'b1', reference: undefined }, data)]) {
    assert(materialReady(ready));
    const item = exportSkill(character, ready);
    assert.equal(item.mode, 'hit');
    assert.equal(item.spine.marker, 'impact');
    assert.equal(item.spine.target, 'body');
    assert.equal(item.effect.hit.atlas, 'hit.png');
    assert.equal(item.effect.hit.anchor, 'target');
    assert.equal(item.effect.hit.event, 'hit');
    assert.equal(item.effect.hit.placement, 'contact');
    assert.equal(item.effect.hit.loop, false);
    for (const k of ['flightMs', 'launch', 'atlas', 'trajectory', 'charge']) assert(!Object.hasOwn(item.effect, k));
    assert(!materialReady({ ...ready, plan: { ...ready.plan, prompt: '新贴图' } }));
    assert(materialReady({ ...ready, plan: { ...ready.plan, size: 29, fps: 18 } }));
  }
});

test('hit validates only one strip and supports the AI schema, H3 key poses and guide preview', async () => {
  assert.deepEqual(validatePlan(spec, source), spec);
  for (const extra of [{ launch: {} }, { hit: {} }, { trajectory: 'arc' }, { flightMs: 360 },
    { motif: 'ray' }, { frames: 2 }, { size: 101 }, { fps: 37 }]) {
    assert.throws(() => validatePlan({ ...spec, ...extra }, source), { status: 400 });
  }
  const proposed = fromProposal({ ...plan, delivery: 'none', launchSize: 0, hitSize: 0 }, { source, plan: spec });
  assert.deepEqual(proposed, spec);
  for (const motif of Object.keys(bursts.hit)) {
    const p = validatePlan(makePlan('hit', motif, '触点短闪'), video);
    assert.equal(h3EffectRequest(character, p).action.label, bursts.hit[motif][0]);
    const img = await sharp(await guidePng(motif, 4, 'hit')).metadata();
    assert.equal(img.width, img.height * 4);
    assert(img.hasAlpha);
  }
});

test('large standalone strikes reuse the strip while projectile bursts retain their own size limit', () => {
  const wide = validatePlan({ ...spec, size: 78 }, source);
  const asset = { plan, atlasUrl: 'hit.png', manifestUrl: 'hit.json' };
  const view = skillView(character, project, { plan: wide, sourceKey: video.key, stageAssets: { hit: [asset] } }, source);
  assert.equal(exportSkill(character, view).effect.hit.size, 78);
  assert.equal(exportSkill(character, view).effect.hit.atlas, 'hit.png');
  assert.equal(validatePlan({ ...spec, size: 100 }, source).size, 100);
  const bullet = makePlan('single', 'shell', '小型弹丸');
  bullet.hit.size = 41;
  assert.throws(() => validatePlan(bullet, video), { status: 400 });
});

test('a melee opponent is within weapon reach, stays grounded, and steps out for a miss', () => {
  const actor = { point: bone => ({ x: 0, y: bone === 'root' ? 0 : 42 }), duration: () => 500 };
  const enemy = { actor, source };
  const a = opponentPose(enemy, 340, 99, 100, true, 375);
  const b = opponentPose(enemy, 340, 100, 100, true, 375);
  const c = opponentPose(enemy, 340, 100, 100, false, 375);
  assert.deepEqual(a.box, b.box);
  assert.deepEqual(b.body, b.contact);
  const tip = { x: 375, y: 337 };
  assert.deepEqual(contactPoint(tip, b), tip);
  assert.deepEqual(contactPoint(tip, { ...b, body: { x: b.contact.x - 16, y: b.contact.y + 4 } }), { x: 359, y: 341 });
  assert(a.contact.x > 315 && a.contact.x < 375);
  assert(c.contact.x < a.contact.x - 100);
  assert.equal(c.box.top, b.box.top);
  assert.deepEqual([a.clip, b.clip, c.clip], ['idle', 'hit', 'idle']);
});
