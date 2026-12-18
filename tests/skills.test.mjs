import assert from 'node:assert/strict';
import { test } from 'node:test';
import { characters } from './fixtures.mjs';
import { attackSource, defaultPlan, exportSkill, skillView, validatePlan } from '../lib/skill-plans.mjs';
import { fromProposal } from '../lib/skill-ai.mjs';
import { assetFor, burstMs, burstPlan, inFlight, isBullet, originAt, sampleSkill, timing, samePixels, withStages } from '../public/skill-model.js';
import { h3EffectRequest } from '../lib/skill-render.mjs';

const bomber = characters.find(c => c.id === 'thrower');
const model = id => defaultPlan(characters.find(c => c.id === id));
const project = {
  animations: { attack: { id: 'video', approved: true } },
  spriteAtlas: {
    atlasUrl: '/media/current/atlas.png',
    layout: { actions: [{ id: 'attack', fps: 12, frameCount: 12, frames: Array(12).fill({}), impactFrame: 5 }] },
  },
};
const source = attackSource(bomber, project);

test('each actor has just one ordinary attack, based on the approved motion', () => {
  const totals = {};
  for (const character of characters) {
    const view = skillView(character, project);
    assert.equal(view.type, 'normal');
    const plan = validatePlan(view.plan, view.source);
    assert.deepEqual(plan, view.plan);
    totals[plan.mode] = (totals[plan.mode] || 0) + 1;
    if (plan.mode === 'none') {
      assert.deepEqual(Object.keys(plan).sort(), ['mode', 'offset', 'reason']);
      const item = exportSkill(character, view);
      assert.equal(item.effect, null);
      assert.equal(item.ready, true);
      assert.throws(() => h3EffectRequest(character, plan), /无须提交/);
    } else {
      const request = h3EffectRequest(character, plan);
      assert.equal(request.kind, 'effect');
      assert.equal(request.action.id, 'hit');
      assert.ok(request.prompt.includes(plan.prompt));
      assert.ok(!request.prompt.includes(character.name));
      assert.equal(exportSkill(character, view).ready, false);
    }
  }
  assert.deepEqual(totals, { none: 5, single: 2, direct: 3, sequence: 4 });
  assert.equal(model('spark').motif, 'volt');
  assert.equal(model('basic').mode, 'none');
  assert.equal(model('light').mode, 'none');
  assert.equal(model('hover').mode, 'none');
});

test('the trigger comes from the attack tile, including index 0 and the last frame', () => {
  const plan = model(bomber.id);
  for (const n of [0, 5, 11]) {
    const item = { ...source, impactFrame: n };
    const { startMs, endMs } = timing(plan, item);
    assert.equal(startMs, n * 1000 / 12);
    assert.equal(sampleSkill(plan, item, startMs - 1).effect, null);
    assert.equal(sampleSkill(plan, item, startMs).attackFrame, n);
    assert.equal(sampleSkill(plan, item, startMs).effect.frame, 0);
    assert.equal(sampleSkill(plan, item, startMs + 423).effect.frame, 0);
    assert.equal(sampleSkill(plan, item, startMs + plan.flightMs).effect, null);
    assert.ok(endMs >= startMs + plan.flightMs);
  }
  assert.equal(sampleSkill(model('plain'), source, 500).effect, null);
});

test('the thrown bomb starts over the last held shell on the first empty-hand frame', () => {
  const plan = model(bomber.id);
  const { startMs, triggerFrame, hitMs } = timing(plan, source);
  assert.equal(triggerFrame, 5);
  const held = sampleSkill(plan, source, startMs - .01);
  assert.equal(held.attackFrame, 4);
  assert.equal(held.effect, null);
  const release = sampleSkill(plan, source, startMs);
  assert.equal(release.attackFrame, 5);
  assert.equal(release.launch, null);
  assert.equal(release.effect.progress, 0);
  // In the 256 px flight tile, the fuse shifts the centre of the round body to (128.5, 153.6).
  const scale = 292 * plan.size / 100 / 224;
  const cx = release.effect.x * 2.92 + .5 * scale;
  const cy = release.effect.y * 2.92 + 25.6 * scale;
  assert.ok(Math.hypot(cx - 146, cy - 151) < 2);
  assert.ok(Math.abs(172 * scale - 36) < 2);
  const runtime = exportSkill(bomber, skillView(bomber, project));
  assert.deepEqual(runtime.effect.origin, { x: release.effect.x, y: release.effect.y });
  assert.equal(runtime.effect.size, plan.size);
  assert.equal(runtime.effect.launch, null);
  assert.equal(sampleSkill(plan, source, hitMs).hit.frame, 0);
});

test('animated projectiles loop in flight only, once-only effects stop and follow the nozzle', () => {
  const orb = { ...model('spark'), flightMs: 1200 };
  const { startMs } = timing(orb, source);
  assert.equal(sampleSkill(orb, source, startMs + 480).effect.frame, 5);
  assert.equal(sampleSkill(orb, source, startMs + 510).effect.frame, 0);
  assert.equal(sampleSkill(orb, source, startMs + 1201).effect, null);
  const fire = model('spray');
  const track = attackSource(characters.find(c => c.id === 'spray'), project);
  assert.notDeepEqual(originAt(fire, track, 4), originAt(fire, track, 6));
  const ray = model('ray');
  assert.equal(sampleSkill(ray, source, startMs + 100).effect.frame, 1);
  for (let ms = 167; ms < 600; ms += 10) assert.equal(sampleSkill(ray, source, startMs + ms).effect, null);
});

test('the high ice projectile rises before falling, keeping its apex inside the preview', () => {
  const plan = model('frost');
  const path = t => inFlight(plan, { x: 512, y: 69 }, { x: 86, y: 256 }, t, 408);
  assert.ok(path(.1).y < path(0).y);
  for (let t = 0; t < 1; t += .01) assert.ok(path(t).y > 36);
  assert.equal(path(1).y, 256);
  assert.equal(path(1).x, 86);
});

test('only changes to pixels require new material, stale attack versions need a review', () => {
  const view = skillView(bomber, project);
  const asset = { plan: view.plan, atlasUrl: 'saved' };
  const saved = { assets: [asset], stageAssets: { hit: [{ plan: view.plan.hit }] },
    plan: { ...view.plan, x: 38, flightMs: 730, offset: 1 }, sourceKey: source.key };
  const current = skillView(bomber, project, saved);
  assert.ok(samePixels(view.plan, saved.plan));
  assert.equal(current.asset, asset);
  assert.equal(exportSkill(bomber, current).ready, true);
  assert.equal(exportSkill(bomber, current).triggerFrame, 6);
  saved.plan.prompt += '红色加深。';
  assert.equal(skillView(bomber, project, saved).asset, null);
  const stale = skillView(bomber, { ...project, animations: { attack: { id: 'other', approved: true } } }, saved);
  assert.equal(stale.stale, true);
  assert.equal(exportSkill(bomber, stale).ready, false);
  assert.equal(attackSource(bomber, {}).ready, false);
  assert.equal(attackSource(bomber, { ...project, animations: {} }).ready, false);
});

test('inconsistent, out of range, extra skill and malformed AI fields are not accepted', () => {
  const plan = model(bomber.id);
  for (const patch of [{ frames: 2 }, { x: -1 }, { y: 101 }, { size: Infinity }, { x: .2 },
    { offset: -6 }, { offset: 7 }, { fps: '12' }, { flightMs: 1501 }, { prompt: ' ' },
    { motif: 'blaze' }, { mode: 'fire' }, { mode: 'direct' }, { mode: 'none' }, { extra: [] }]) {
    assert.throws(() => validatePlan({ ...plan, ...patch }, source), { status: 400 });
  }
  const view = skillView(bomber, project);
  const proposal = fromProposal({ mode: 'none', reason: '按落点命中。', motif: 'none', frames: 0 }, view);
  assert.deepEqual(proposal, { mode: 'none', reason: '按落点命中。', offset: 0 });
  assert.throws(() => fromProposal({ ...plan, mode: 'sequence', frames: 1 }, view), { status: 400 });
  assert.equal(view.plan.mode, 'single');
});

test('six projectile attacks have impacts, only the five emitters flash and throwing has no muzzle', () => {
  const counts = { projectiles: 0, launch: 0, hit: 0 };
  for (const c of characters) {
    const plan = model(c.id);
    const src = attackSource(c, project);
    if (!isBullet(plan.mode)) {
      assert.ok(!plan.hit && !plan.launch);
      continue;
    }
    counts.projectiles++;
    const t = timing(plan, src);
    const sample = (ms, options) => sampleSkill(plan, src, ms, options);
    const release = sample(t.startMs);
    assert.equal(release.hit, null);
    assert.equal(release.effect.frame, 0);
    assert.equal(sample(t.startMs - .01).launch, null);
    if (plan.launch) {
      counts.launch++;
      assert.equal(plan.delivery, 'fire');
      assert.equal(release.launch.frame, 0);
      assert.equal(sample(t.startMs + burstMs(plan.launch) - .01).launch.frame, plan.launch.frames - 1);
      assert.equal(sample(t.startMs + burstMs(plan.launch)).launch, null);
    } else {
      assert.equal(c.id, bomber.id);
      assert.equal(plan.delivery, 'throw');
      assert.equal(release.launch, null);
    }
    assert.equal(sample(t.hitMs - .01).hit, null);
    assert.ok(sample(t.hitMs - .01).effect);
    assert.equal(sample(t.hitMs).effect, null);
    assert.equal(sample(t.hitMs).hit.frame, 0);
    counts.hit++;
    assert.equal(sample(t.hitMs, { landed:false }).hit, null);
    assert.equal(sample(t.hitMs + burstMs(plan.hit) - .01).hit.frame, plan.hit.frames - 1);
    assert.equal(sample(t.hitMs + burstMs(plan.hit)).hit, null);
    assert.ok(t.endMs >= t.hitMs + burstMs(plan.hit));
    const legacy = { ...plan };
    delete legacy.delivery;
    delete legacy.launch;
    delete legacy.hit;
    assert.deepEqual(withStages(legacy), plan);
    assert.deepEqual(validatePlan(legacy, src), plan);
  }
  assert.deepEqual(counts, { projectiles: 6, launch: 5, hit: 6 });
});

test('independent versions preserve flight and release when impact changes, export follows contact events', () => {
  const character = characters.find(c => c.id === 'launcher');
  const plan = model(character.id);
  const src = attackSource(character, project);
  const image = (name, spec) => ({ id: name, plan: structuredClone(spec), atlasUrl: name + '.png', manifestUrl: name + '.json' });
  const saved = { plan, assets: [image('flight', plan)], sourceKey: src.key,
    stageAssets: { launch: [image('flash', plan.launch)], hit: [image('burst', plan.hit)] } };
  const view = () => skillView(character, project, saved);
  const exported = () => exportSkill(character, view());
  assert.equal(exported().ready, true);
  assert.equal(exported().effect.trajectory, 'arc');
  assert.equal(exported().effect.delivery, 'fire');
  assert.equal(exported().effect.launch.event, 'release');
  assert.equal(exported().effect.launch.anchor, 'origin');
  assert.equal(exported().effect.hit.event, 'hit');
  assert.equal(exported().effect.hit.anchor, 'target');
  assert.equal(exported().effect.hit.loop, false);
  plan.hit.size++;
  plan.hit.fps++;
  assert.equal(exported().effect.hit.atlas, 'burst.png');
  plan.hit.prompt += '火星稀疏。';
  assert.equal(exported().ready, false);
  assert.equal(exported().effect.hit.atlas, null);
  assert.equal(assetFor(view(), 'main').id, 'flight');
  assert.equal(assetFor(view(), 'launch').id, 'flash');
  plan.hit = null;
  assert.equal(exported().ready, true);
  assert.equal(exported().effect.hit, null);
  assert.ok(model(character.id).hit);
});

test('throw rules, AI defaults, optional layers and mismatched stage data are validated', () => {
  const plan = model(bomber.id);
  const mortar = characters.find(c => c.id === 'launcher');
  const arc = model(mortar.id);
  const shot = skillView(mortar, project);
  for (const patch of [{ delivery:'fire' }, { launch:arc.launch }, { hit:arc.hit },
    ...[{ size:41 }, { fps:7 }, { frames:2 }, { mode:'launch' }, { prompt:'' }, { extra:1 }].map(p => ({ hit:{...plan.hit, ...p} }))]) {
    assert.throws(() => validatePlan({...plan,...patch}, source), { status:400 });
  }
  assert.throws(() => validatePlan(arc,source),{status:400});
  assert.throws(() => validatePlan({...arc, delivery:'throw'},shot.source),{status:400});
  const thrown = validatePlan({...arc, delivery:'throw', launch:null},shot.source);
  assert.equal(thrown.launch,null);
  assert.equal(thrown.hit.mode,'hit');
  const answer = { ...plan, launchPrompt:'不应出现', hitPrompt:'一圈短促火星。', hitSize:28, delivery:'fire' };
  const proposal = fromProposal(answer, skillView(bomber, project));
  assert.equal(proposal.launch, null);
  assert.equal(proposal.hit.prompt,answer.hitPrompt);
  assert.equal(proposal.hit.size,28);
  assert.equal(fromProposal(arc, shot).launch.prompt,burstPlan('launch','shell').prompt);
  assert.equal(h3EffectRequest(mortar,arc.launch).framing.loop,false);
  assert.equal(h3EffectRequest(bomber,plan.hit).framing.loop,false);
});
