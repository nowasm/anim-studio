import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { skinStrip } from '../lib/bone-strip.mjs';

test('strip meshes retain their rest pose in each bone space and reject broken bindings', () => {
  const bones = new Map([['body', { at: [25, 20] }], ['boot', { at: [14, 65] }]]);
  const slot = { part: 'leg', mesh: { columns: 2, rows: [
    { v: 0, offset: 8, weights: { body: 1 } },
    { v: .5, weights: { body: .25, boot: .75 } },
    { v: 1, weights: { boot: 1 } },
  ] } };
  const build = () => skinStrip(slot, bones, [5, 10, 25, 70], 40, 120);
  const { uvs, triangles, vertices, hull } = build();
  assert.equal(uvs.length, 18);
  assert.equal(hull, 8);
  assert.equal(triangles.length, 24);
  let j = 0;
  for (let i = 0; i < uvs.length; i += 2) {
    const u = uvs[i], v = uvs[i+1], n = vertices[j++];
    assert.equal(n, v === .5 ? 2 : 1);
    let sum = 0;
    for (let k = 0; k < n; k++) {
      const [bone, dx, dy, weight] = vertices.slice(j, j+4);
      const [x, y] = [...bones.values()][bone].at;
      assert.equal(x + dx, 5 + 20*u + (v === 0 ? 8 : 0));
      assert.equal(y - dy, 10 + 60*v);
      sum += weight;
      j += 4;
    }
    assert.equal(sum, 1);
  }
  assert.equal(j, vertices.length);
  let area = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = triangles.slice(i, i+3).map(p => p*2);
    const twice = (uvs[b]-uvs[a])*(uvs[c+1]-uvs[a+1]) - (uvs[c]-uvs[a])*(uvs[b+1]-uvs[a+1]);
    assert(twice < 0);
    area -= twice / 2;
  }
  assert.equal(area, 1);
  slot.mesh.rows[1].weights = { missing: 1 };
  assert.throws(build, /权重/);
  slot.mesh.rows[1].weights = { body: .4, boot: .7 };
  assert.throws(build, /权重/);
  slot.mesh.rows[1] = { v: 0, weights: { boot: 1 } };
  assert.throws(build, /递增/);
  slot.mesh.columns = 0;
  assert.throws(build, /列数/);
});

test('the waist blends two leg bones left to right, including interior and reversed hull vertices', () => {
  const bones = new Map([
    ['body', { at: [40, 45] }], ['far_leg', { at: [18, 80] }], ['near_leg', { at: [61, 79] }],
  ]);
  const rows = [
    { v: 0, weights: { body: 1 } },
    { v: .7, weights: [{ body: .8, far_leg: .2 }, { body: .9, far_leg: .05, near_leg: .05 }, { body: .7, near_leg: .3 }] },
    { v: 1, weights: [{ body: .6, far_leg: .4 }, { body: .7, far_leg: .1, near_leg: .2 }, { body: .5, near_leg: .5 }] },
  ];
  const build = () => skinStrip({ part: 'core', mesh: { columns: 2, rows } }, bones, [8, 12, 72, 88], 64, 76);
  const { uvs, vertices } = build();
  let j = 0;
  for (let i = 0; i < uvs.length; i += 2) {
    const u = uvs[i], v = uvs[i+1], n = vertices[j++];
    const row = rows.find(r => r.v === v);
    const expected = Array.isArray(row.weights) ? row.weights[u*2] : row.weights;
    const got = {};
    for (let k = 0; k < n; k++) {
      const [bone, dx, dy, weight] = vertices.slice(j, j+4);
      const [name, { at }] = [...bones][bone];
      got[name] = weight;
      assert.equal(at[0] + dx, 8 + u*64);
      assert.equal(at[1] - dy, 12 + v*76);
      j += 4;
    }
    assert.deepEqual(got, expected);
  }
  assert.equal(j, vertices.length);
  rows[1].weights[1] = { body: .9, far_leg: .3 };
  assert.throws(build, /第 2 行第 2 个顶点/);
  rows[1].weights.pop();
  assert.throws(build, /3 个顶点/);
});

test('agent publishes OpenRouter art and Gemini layers, then builds a playable Bone-2D project', async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'animstudio-bone-test-'));
  const fetchBefore = globalThis.fetch;
  const envBefore = { ...process.env };
  t.after(async () => {
    globalThis.fetch = fetchBefore;
    for (const key of ['ANIMSTUDIO_DATA_DIR', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'ANIMSTUDIO_OPENROUTER_PROXY']) {
      if (Object.hasOwn(envBefore, key)) process.env[key] = envBefore[key];
      else delete process.env[key];
    }
    await rm(temp, { recursive: true, force: true });
  });
  process.env.ANIMSTUDIO_DATA_DIR = temp;
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.OPENROUTER_API_KEY = 'sk-or-v1-test-key';
  process.env.ANIMSTUDIO_OPENROUTER_PROXY = 'off';
  const { runBoneStage } = await import('../lib/bone-workflow.mjs');
  const { readBoneWorkflow, bone2dCli } = await import('../lib/agent-state.mjs');
  if (!existsSync(bone2dCli) && !process.env.ANIMSTUDIO_BONE2D_DIR) {
    return t.skip('Set ANIMSTUDIO_BONE2D_DIR to run the external editor integration test');
  }
  const { openRouterNanoBanana } = await import('../lib/openrouter-images.mjs');
  await assert.rejects(openRouterNanoBanana({
    input: [{ type: 'text', text: 'Timeout fixture' }],
    request: () => new Promise(() => {}), timeoutMs: 15,
  }), /图片请求超时/);
  execFileSync(process.env.ANIMSTUDIO_PYTHON || 'python', ['-c', `
from PIL import Image, ImageDraw
concept = Image.new('RGBA', (128, 128))
for name, box, color in [('torso', (41, 59, 90, 103), '#d48c58'), ('head', (37, 23, 88, 68), '#b7aec9')]:
    part = Image.new('RGBA', (128, 128))
    ImageDraw.Draw(part).ellipse(box, fill=color)
    part.save(name + '.png')
    concept.alpha_composite(part)
concept.save('concept.png')
Image.new('RGBA', (128, 128), '#ffffff').save('background.png')
`], { cwd: temp });
  const jobTypes = [];
  globalThis.fetch = async (url, options) => {
    const request = JSON.parse(options.body);
    if (url === 'https://openrouter.ai/api/v1/images') {
      jobTypes.push('concept');
      assert.equal(options.headers.Authorization, 'Bearer sk-or-v1-test-key');
      assert.equal(request.model, 'google/gemini-nano-banana-3');
      assert.equal(request.background, 'transparent');
      assert.equal(request.output_format, 'png');
      assert.equal(request.aspect_ratio, '1:1');
      assert.equal(request.resolution, '2K');
      assert.match(request.prompt, /both toes pointing in the direction of travel/);
      assert.deepEqual(request.provider, { only: ['google-vertex'], allow_fallbacks: false });
      assert.match(request.input_references[0].image_url.url, /^data:image\/png;base64,/);
      return Response.json({ data: [{ b64_json: await readFile(path.join(temp, 'concept.png'), 'base64') }] });
    }
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(options.headers['x-goog-api-key'], 'test-key');
    assert.equal(options.headers['Api-Revision'], '2026-05-20');
    assert.equal(request.model, 'gemini-nano-banana-3');
    assert.equal(request.generation_config?.thinking_level, 'high');
    jobTypes.push('cut');
    assert.equal(request.response_format.background, undefined);
    assert.equal(request.input[0].type, 'image');
    const names = ['background', 'torso', 'head'];
    const content = await Promise.all(names.map(async name => ({
      type: 'image', data: await readFile(path.join(temp, name + '.png'), 'base64'),
    })));
    return Response.json({ steps: [{ type: 'model_output', content }] });
  };
  const id = 'test_actor';
  const prompt = path.join(temp, 'prompt.txt');
  const spec = path.join(temp, 'parts.json');
  const plan = path.join(temp, 'rig.json');
  await writeFile(prompt, 'A transparent game character');
  await writeFile(spec, JSON.stringify([
    { name: 'torso', description: 'The orange body' },
    { name: 'head', description: 'The purple head' },
  ]));
  await writeFile(plan, JSON.stringify({
    bones: [
      { name: 'root', at: [64, 104] }, { name: 'body', parent: 'root', at: [64, 77] },
      { name: 'head', parent: 'body', at: [63, 60] },
    ],
    slots: [{ part: 'torso', bone: 'body' }, { part: 'head', bone: 'head', placement: [48, 27, 74, 50] }],
    impactTime: 0.375,
    animations: {
      idle: { bones: { head: { rotate: [{ value: 0 }, { time: 0.5, value: 8 }, { time: 1, value: 0 }] } } },
      attack: { bones: { head: { rotate: [{ value: 0 }, { time: 0.375, value: -15 }, { time: 0.8, value: 0 }] } } },
    },
  }));
  const art = await runBoneStage(id, 'concept', { prompt, reference: [path.join(temp, 'concept.png')] });
  assert.equal(art.concept.width, 128);
  assert.match(art.concept.source, /OpenRouter/);
  const layers = await runBoneStage(id, 'cut', { spec, provider: 'google' });
  assert.deepEqual(layers.parts.pieces.map(piece => piece.name), ['torso', 'head']);
  const { rig } = await runBoneStage(id, 'rig', { plan });
  assert.deepEqual(jobTypes, ['concept', 'cut']);
  assert.deepEqual(rig.animations, ['idle', 'attack']);
  assert.equal(rig.reviewUrl, rig.playerUrl + '#review');
  assert.equal(rig.impactTime, 0.375);
  assert.deepEqual(rig.setup.canvas, [128, 128]);
  assert.deepEqual(rig.setup.slots, [
    { part: 'torso', placement: layers.parts.pieces[0].bounds },
    { part: 'head', placement: [48, 27, 74, 50] },
  ]);
  assert.equal(rig.bones, 3);
  const artifactPath = path.join(temp, 'media', rig.id);
  const project = JSON.parse(await readFile(path.join(artifactPath, id + '.bone2d'), 'utf8'));
  assert.deepEqual(Object.keys(project.images), ['torso', 'head']);
  const spine = JSON.parse(await readFile(path.join(artifactPath, 'spine', id + '.json'), 'utf8'));
  assert.equal(spine.animations.idle.bones.head.rotate[1].value, 8);
  const attachments = spine.skins[0].attachments;
  assert.equal(attachments.torso.torso.width, 50);
  const head = attachments.head.head;
  assert.deepEqual([head.x, head.y, head.width, head.height, head.scaleX, head.scaleY], [-2, 21.5, 52, 46, 0.5, 0.5]);
  const invalid = JSON.parse(await readFile(plan, 'utf8'));
  invalid.canvas = [128, -128];
  await writeFile(plan, JSON.stringify(invalid));
  await assert.rejects(runBoneStage(id, 'rig', { plan }), /canvas/);
  delete invalid.canvas;
  invalid.impactTime = 0.875;
  await writeFile(plan, JSON.stringify(invalid));
  await assert.rejects(runBoneStage(id, 'rig', { plan }), /impactTime/);
  assert.equal(readBoneWorkflow(id).rig.id, rig.id);
  delete invalid.impactTime;
  invalid.slots[1].placement = [64, 27, 46, 50];
  await writeFile(plan, JSON.stringify(invalid));
  await assert.rejects(runBoneStage(id, 'rig', { plan }), /placement/);
  assert.equal(readBoneWorkflow(id).rig.id, rig.id);
  const player = await readFile(path.join(artifactPath, 'preview.b2d-player'), 'utf8');
  assert.match(player, /b2d-data/);
  assert.match(player, /bone-review-ready/);
  assert.match(player, /bone-review-pose/);
  const archive = await readFile(path.join(artifactPath, 'spine.zip'));
  assert.equal(archive.subarray(0, 2).toString(), 'PK');
  await assert.rejects(runBoneStage(id, 'import-art', { image: path.join(temp, 'background.png') }), /透明/);
  const state = readBoneWorkflow(id);
  assert.equal(state.job.status, 'failed');
  assert.equal(state.rig.id, rig.id);
  globalThis.fetch = async () => Response.json({
    error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded. Metric: generate_requests, limit: 0, model: gemini-nano-banana-3' },
  }, { status: 429 });
  await assert.rejects(runBoneStage(id, 'cut', { spec, provider: 'google' }), /模型配额上限为 0/);
  assert.match(readBoneWorkflow(id).job.message, /模型配额上限为 0/);
  assert.equal(readBoneWorkflow(id).rig.id, rig.id);
  globalThis.fetch = async () => Response.json({ error: { message: 'Insufficient credits' } }, { status: 402 });
  await assert.rejects(runBoneStage(id, 'concept', { prompt }), /HTTP 402.*余额不足/);
  assert.equal(readBoneWorkflow(id).concept.id, art.concept.id);
  globalThis.fetch = async () => Response.json({ error: { message: 'This model is not available in your region.' } }, { status: 403 });
  await assert.rejects(runBoneStage(id, 'concept', { prompt }), /HTTP 403.*当前请求地区/);
  assert.match(readBoneWorkflow(id).job.message, /当前请求地区/);
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/images');
    const request = JSON.parse(options.body);
    assert.match(request.prompt, /^Isolate only/);
    assert.match(request.prompt, /hip pivot/);
    assert.equal(request.input_references.length, 1);
    const part = request.prompt.includes('orange body') ? 'torso' : 'head';
    return Response.json({ data: [{ b64_json: await readFile(path.join(temp, part + '.png'), 'base64') }] });
  };
  const openRouterParts = await runBoneStage(id, 'cut', { spec });
  assert.match(openRouterParts.parts.source, /OpenRouter/);
  assert.deepEqual(openRouterParts.parts.pieces.map(piece => piece.name), ['torso', 'head']);

  // The two slots deliberately share a single atlas region, while the
  // second still has independent geometry, bone weights and tint.
  invalid.slots[1] = {
    part: 'head', source: 'torso', bone: 'head', placement: [48, 27, 74, 50], tint: 'c8cfdd',
    mesh: { columns: 3, rows: [
      { v: 0, offset: -5, weights: { body: 1 } },
      { v: .4, weights: { body: .4, head: .6 } },
      { v: 1, weights: { head: 1 } },
    ] },
  };
  await writeFile(plan, JSON.stringify(invalid));
  const { rig: shared } = await runBoneStage(id, 'rig', { plan, 'compare-with': rig.id });
  assert.equal(shared.baselineId, rig.id);
  assert.equal(shared.setup.slots[1].source, 'torso');
  assert.deepEqual(shared.setup.slots[1].bands, [[0,-5],[.4,0],[1,0]]);
  const root = path.join(temp, 'media', shared.id);
  const exported = JSON.parse(await readFile(path.join(root, 'spine', id + '.json'), 'utf8'));
  const embedded = JSON.parse(await readFile(path.join(root, id + '.bone2d'), 'utf8'));
  assert.deepEqual(Object.keys(embedded.images), ['torso']);
  assert.equal(exported.slots[1].color, 'c8cfddff');
  const mesh = exported.skins[0].attachments.head.head;
  assert.equal(mesh.type, 'mesh');
  assert.equal(mesh.path, 'torso');
  assert.equal(mesh.hull, 10);
  assert.equal(mesh.triangles.length, 36);
  await assert.rejects(runBoneStage(id, 'rig', { plan, 'compare-with': openRouterParts.parts.id }), /compare-with/);
  invalid.slots[1].source = 'missing';
  await writeFile(plan, JSON.stringify(invalid));
  await assert.rejects(runBoneStage(id, 'rig', { plan }), /source/);
  assert.equal(readBoneWorkflow(id).rig.id, shared.id);

  // A motion-specific weighted torso is an alternate attachment, not a
  // duplicate atlas image. Unrelated actions retain the original region.
  const scoped = JSON.parse(await readFile(plan, 'utf8'));
  scoped.slots[1] = { part: 'head', bone: 'head', placement: [48, 27, 74, 50] };
  scoped.slots[0].mesh = {
    columns: 1, actions: ['move'], rows: [
      { v: 0, weights: { body: 1 } },
      { v: 1, weights: [{ body: .85, head: .15 }, { body: .6, head: .4 }] },
    ],
  };
  scoped.animations.move = structuredClone(scoped.animations.idle);
  scoped.animations.move.slots = { torso: { attachment: [{ time: .3 }, { time: .6, name: 'torso' }] } };
  await writeFile(plan, JSON.stringify(scoped));
  const { rig: motionRig } = await runBoneStage(id, 'rig', { plan });
  const motionFile = path.join(temp, 'media', motionRig.id, 'spine', id + '.json');
  const motion = JSON.parse(await readFile(motionFile, 'utf8'));
  const { torso, torso_flex: flex } = motion.skins[0].attachments.torso;
  assert.deepEqual(torso, attachments.torso.torso);
  assert.equal(motion.slots[0].attachment, 'torso');
  assert.equal(flex.type, 'mesh');
  assert.equal(flex.path, 'torso');
  assert.deepEqual(motion.animations.idle, spine.animations.idle);
  assert.deepEqual(motion.animations.attack, spine.animations.attack);
  assert.deepEqual(motion.animations.move.slots.torso.attachment.map(k => [k.time ?? 0, k.name ?? null]),
    [[0, 'torso_flex'], [.3, null], [.6, 'torso_flex']]);
  for (const actions of [[], ['unknown'], ['move', 'move']]) {
    scoped.slots[0].mesh.actions = actions;
    await writeFile(plan, JSON.stringify(scoped));
    await assert.rejects(runBoneStage(id, 'rig', { plan }), /mesh.actions/);
    assert.equal(readBoneWorkflow(id).rig.id, motionRig.id);
  }
});
