import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { unzipSync } from 'fflate';
import sharp from 'sharp';
import { animationSpecVersion } from '../lib/catalog.mjs';
import { planSpriteAtlas } from '../lib/sprite-atlas.mjs';
import { readActor, sequenceSkeleton, sequenceSave } from '../lib/skill-spine.mjs';
import { attackSource, exportSkill, skillView, validatePlan } from '../lib/skill-plans.mjs';
import { boundPlan, burstPlan, frameTime, makePlan, sampleSkill, timing } from '../public/skill-model.js';
import { castOrigin, opponentPose } from '../public/skill-spine.js';

const id = 'caster';
const page = '11111111-1111-4111-8111-111111111111';
const rigId = '22222222-2222-4222-8222-222222222222';
const points = { tile: 100, root: [45, 84], body: [48, 50] };
function sample() {
  const actions = ['idle', 'move', 'attack', 'hit'].map(id => ({ id, fps: 12, frames: 12, impactFrame: 5 }));
  const recommended = makePlan('direct', 'ray', '短射线', { x: 30, y: 40 });
  const track = Array.from({ length: 12 }, (_, i) => [-i, i, i * 2]);
  const character = { id, actions, skillPreset: { track, recommended } };
  const layout = planSpriteAtlas(1024, actions);
  const project = {
    animationSpecVersion, candidates: [], selectedId: 'locked',
    spriteAtlas: { layout, atlasUrl: '/media/' + page + '/frame.png' },
    animations: { attack: { id: 'approved', approved: true } },
  };
  const packet = sequenceSkeleton(character, project, points);
  const source = { ...attackSource(character, project), kind: 'sequence', space: packet.space,
    reference: packet.reference, socket: 'muzzle', bones: packet.skeleton.bones.map(b => b.name) };
  return { character, project, packet, source, unit: layout.tileSize };
}

test('sequence Spine uses the calibrated ground, body, stepped muzzle, exact 12 fps slots and the original atlas', () => {
  const { character, project, packet, source, unit } = sample();
  const actor = readActor(packet);
  const { sk, apply, clip } = actor;
  assert.deepEqual(sk.data.animations.map(a => a.name), ['idle', 'move', 'attack', 'hit']);
  assert.equal(clip.duration, 1);
  assert.equal(actor.atlas.pages[0].name, id + '.png');
  for (let i = 0; i < 12; i++) {
    apply(i / 12);
    assert.equal(sk.findSlot('frame').appliedPose.attachment.name, 'attack_' + String(i + 1).padStart(2, '0'));
    const muzzle = sk.findBone('muzzle').appliedPose;
    assert.ok(Math.abs(muzzle.worldX - unit * (-15 - i) / 100) < .001);
    assert.ok(Math.abs(muzzle.worldY - unit * (44 - i) / 100) < .001);
    assert.ok(Math.abs(Math.atan2(muzzle.c, muzzle.a) * 180 / Math.PI + i * 2) < .001);
  }
  const body = sk.findBone('body').appliedPose;
  assert.ok(Math.abs(body.worldX - .03 * unit) < .001);
  assert.ok(Math.abs(body.worldY - .34 * unit) < .001);
  assert.equal(sk.findBone('root').appliedPose.worldY, 0);
  const plan = boundPlan({ ...character.skillPreset.recommended, x: 33, y: 44 }, source);
  assert.equal(plan.mount.bone, 'muzzle');
  const saved = sequenceSave(plan, { actor, source }, attackSource(character, project));
  assert.equal(saved.plan.x, 33);
  assert.equal(saved.plan.y, 44);
  assert.equal(saved.plan.mount, undefined);
  assert.deepEqual(saved.mount, plan.mount);
  packet.skeleton.bones = packet.skeleton.bones.filter(b => b.name !== 'body');
  assert.throws(() => readActor(packet), /body/);
});

test('a sub-frame release matches the selected sample, with independent charge, launch, flight and impact', () => {
  const { character, project, source } = sample();
  const real = { ...source, kind: 'bone', fps: 30, frameCount: 30, impactFrame: 13, releaseMs: 5000 / 12 };
  const plan = boundPlan(makePlan('sequence', 'wisp', '单发', { flightMs: 360, charge: burstPlan('charge', 'wisp') }), real);
  const { startMs, hitMs } = timing(plan, real);
  assert.equal(startMs, frameTime(real, 13));
  assert.equal(startMs, real.releaseMs);
  for (let i = 0; i < real.frameCount; i++) assert.equal(sampleSkill(plan, real, frameTime(real, i)).attackFrame, i);
  assert.ok(sampleSkill(plan, real, startMs - 1).charge);
  const release = sampleSkill(plan, real, startMs);
  assert.equal(release.charge, undefined);
  assert.equal(release.launch.frame, 0);
  assert.equal(release.effect.progress, 0);
  assert.equal(sampleSkill(plan, real, hitMs).effect, null);
  assert.equal(sampleSkill(plan, real, hitMs).hit.frame, 0);
  assert.equal(sampleSkill(plan, real, hitMs, { landed: false }).hit, null);
  const view = skillView(character, project, { plan, sourceKey: real.key }, real);
  const item = exportSkill(character, view);
  assert.equal(item.spine.releaseSeconds, startMs / 1000);
  assert.equal(item.effect.origin.follow, false);
  assert.equal(item.spine.target, 'body');
  assert.equal(item.effect.charge.event, 'windup');
  assert.equal(item.ready, false);
  assert.throws(() => validatePlan({ ...plan, mount: { ...plan.mount, bone: 'nonexistent' } }, real), /挂点/);
  assert.throws(() => validatePlan({ ...plan, delivery: 'throw', launch: null }, real), /蓄力/);
});

test('projectile samples once, sustained emitter follows, and a mirrored target takes the hit on body above root', () => {
  const actor = {
    point(name, ms, clip) {
      if (name === 'root') return { x: 0, y: 0 };
      return { x: ms / 100, y: clip === 'hit' ? 10 : 20, angle: 17 };
    },
    duration: () => 1000,
  };
  const source = { kind: 'bone', space: { size: 100, top: 90, left: -50 }, frameCount: 30, impactFrame: 15, fps: 30 };
  const plan = { offset: 0, mode: 'single', flightMs: 300, mount: { bone: 'body', x: 2, y: 3, angle: 1 } };
  const box = { left: 0, top: 0, size: 100 };
  const { x, y, angle } = castOrigin(actor, source, plan, 700, box);
  assert.ok(Math.abs(x - 57) < 1e-6);
  assert.equal(y, 67);
  assert.equal(angle, 18);
  assert.ok(Math.abs(castOrigin(actor, source, plan, 700, box, true).x - 59) < 1e-6);
  const target = { actor, source };
  const current = opponentPose(target, 320, 880, 800, true);
  assert.equal(current.clip, 'hit');
  assert.equal(current.ms, 80);
  assert.ok(current.body.x < current.contact.x);
  assert.ok(current.contact.y < 320);
  const miss = opponentPose(target, 320, 880, 800, false);
  assert.equal(miss.clip, 'idle');
  assert.deepEqual(miss.contact, current.contact);
});

test('both sources use the same API, isolate writes and archives, and reject stale source and seed versions', async t => {
  const sandbox = await mkdtemp(join(tmpdir(), 'animstudio-spine-skill-'));
  let server;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(sandbox, { recursive: true, force: true });
  });
  process.env.ANIMSTUDIO_HOME = join(sandbox, 'home');
  delete process.env.ANIMSTUDIO_DATA_DIR;
  const { createProject, writeJson } = await import('../lib/projects.mjs');
  const { root, dataDir, id: projectId } = createProject({
    name: 'Sample', folder: join(sandbox, 'art'), character: { name: 'Example', id },
  });
  const { project, character, packet } = sample();
  const png = await sharp({ create: { width: 1024, height: 1024, channels: 4, background: '#edf3ff' } }).png().toBuffer();
  const folder = join(dataDir, 'media', rigId, 'spine');
  const media = join(dataDir, 'media', page);
  await mkdir(folder, { recursive: true });
  await mkdir(media, { recursive: true });
  await mkdir(join(dataDir, 'agent', 'skills'), { recursive: true });
  await writeFile(join(media, 'frame.png'), png);
  writeJson(join(root, 'spine', 'sequence-points.json'), { [id]: points });
  writeJson(join(root, 'skills.json'), { [id]: character.skillPreset });
  writeJson(join(dataDir, 'state.json'), { projectId, config: { mode: 'demo' }, project: { [id]: project }, jobs: [] });
  packet.skeleton.skeleton.fps = 30;
  writeJson(join(folder, id + '.json'), packet.skeleton);
  await writeFile(join(folder, id + '.atlas'), packet.atlas);
  await writeFile(join(folder, id + '.png'), png);
  const rig = { id: rigId, projectUrl: '/media/' + rigId + '/actor.bone2d', impactTime: 5 / 12 };
  const actorFile = join(dataDir, 'agent', id + '.json');
  writeJson(actorFile, { rig, history: [] });
  const plan = { ...character.skillPreset.recommended, offset: 2, x: 35 };
  const seedFile = join(dataDir, 'agent', 'skills', id + '.json');
  const asset = { id: page, plan, atlasUrl: '/media/' + page + '/effect.png', manifestUrl: '/media/' + page + '/effect.json' };
  await writeFile(join(media, 'effect.png'), png);
  writeJson(join(media, 'effect.json'), { image: 'effect.png', frames: [{ png: 'frame.png' }] });
  writeJson(seedFile, { revision: 3, sourceKey: attackSource(character, project).key, plan, assets: [asset] });
  process.env.ANIMSTUDIO_PROJECT = root;
  process.env.ANIMSTUDIO_PORT = '0';
  process.env.ANIMSTUDIO_SKILLS_ONLY = '0';
  ({ server } = await import('../server.mjs'));
  if (!server.listening) await once(server, 'listening');
  const host = 'http://127.0.0.1:' + server.address().port;
  const url = host + '/api/characters/' + id + '/skill';
  const get = async url => (await fetch(url)).json();
  const { session } = await get(host + '/api/projects');
  const view = kind => get(url + '?source=' + kind);
  const put = (kind, current, plan) => fetch(url + '?source=' + kind, {
    method: 'PUT', headers: { 'X-AnimStudio-Project': session, 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision: current.revision, sourceKey: current.source.key, plan }),
  });
  const archive = async url => {
    const res = await fetch(url);
    assert.equal(res.status, 200);
    return unzipSync(new Uint8Array(await res.arrayBuffer()));
  };
  assert.equal((await get(host + '/api/workflows?source=auto')).skillSource, 'bone');
  const first = await view('bone'), sequence = await view('sequence');
  assert.ok(first.inherited && first.ready && sequence.ready);
  assert.equal(first.source.fps, 30);
  assert.equal(first.plan.offset, 0);
  assert.equal(first.plan.mount.x, 0);
  assert.equal(sequence.source.fps, 12);
  assert.equal(sequence.plan.offset, 2);
  assert.notEqual(first.source.key, sequence.source.key);
  assert.equal((await put('bone', sequence, sequence.plan)).status, 409);
  const changed = { ...sequence.plan, mount: { ...sequence.plan.mount, x: 4.5 } };
  assert.equal((await put('sequence', sequence, changed)).status, 200);
  assert.deepEqual((await view('sequence')).plan, changed);
  assert.equal((await get(url)).plan.x, 33);
  assert.equal((await put('bone', first, first.plan)).status, 409);
  const before = await readFile(seedFile, 'utf8');
  const borrowed = await view('bone');
  const tuned = { ...borrowed.plan, mount: { bone: 'body', x: -13, y: 8, angle: 3 } };
  assert.equal((await put('bone', borrowed, tuned)).status, 200);
  const saved = await view('bone');
  assert.equal(saved.inherited, undefined);
  assert.deepEqual(saved.plan, tuned);
  assert.equal(await readFile(seedFile, 'utf8'), before);
  assert.equal((await put('bone', borrowed, tuned)).status, 409);
  assert.equal((await fetch(url + '?source=other')).status, 400);
  assert.equal((await fetch(host + saved.source.url + '&page=1')).status, 404);
  assert.equal((await fetch(host + saved.source.url + '&page=0')).status, 200);
  assert.equal((await get(host + '/api/skills')).version, 2);
  for (const kind of ['bone', 'sequence']) {
    const v = await view(kind);
    const standalone = await archive(host + v.source.url + '&download=1');
    assert.deepEqual(Object.keys(standalone).sort(), [id + '.atlas', id + '.json', id + '.png']);
    const link = host + '/api/skills.zip?source=' + kind + '&character=' + id;
    const fx = await archive(link);
    assert.ok(fx[id + '/effect.png']);
    assert.ok(!Object.keys(fx).some(k => k.includes('/spine/')));
    const all = await archive(link + '&actors=1');
    const decode = key => Buffer.from(all[key]).toString();
    const meta = JSON.parse(decode('skills.json'));
    assert.equal(meta.version, 3);
    assert.equal(meta.source, kind);
    const [{ spine, effect }] = meta.skills;
    assert.equal(spine.marker, kind === 'bone' ? 'body' : 'muzzle');
    assert.equal(effect.origin.follow, true);
    assert.equal(spine.body, 'body');
    assert.equal(spine.root, 'root');
    assert.equal(spine.releaseSeconds, (kind === 'bone' ? 5 : 7) / 12);
    const actor = readActor({ skeleton: JSON.parse(decode(spine.skeleton)), atlas: decode(spine.atlas) });
    assert.equal(actor.sk.data.animations.length, 4);
  }
  writeJson(actorFile, { rig: { ...rig, impactTime: .6 }, history: [] });
  assert.equal((await view('bone')).stale, true);
  assert.equal((await fetch(host + saved.source.url)).status, 409);
  assert.equal((await put('bone', saved, tuned)).status, 409);
  assert.equal((await view('sequence')).stale, false);
});
