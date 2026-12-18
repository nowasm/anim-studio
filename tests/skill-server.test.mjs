import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { animationSpecVersion } from '../lib/catalog.mjs';
import { makePlan } from '../public/skill-model.js';
import { planSpriteAtlas } from '../lib/sprite-atlas.mjs';

test('normal attack API persists only one plan and protects animation versions, demo mode and stale edits', async t => {
  const sandbox = await mkdtemp(join(tmpdir(), 'animstudio-skill-api-'));
  const id = 'thrower';
  process.env.ANIMSTUDIO_HOME = join(sandbox, 'home');
  delete process.env.ANIMSTUDIO_DATA_DIR;
  const { createProject, writeJson } = await import('../lib/projects.mjs');
  const { root: folder, dataDir: dir, id: projectId } = createProject({
    name: 'Sample', folder: join(sandbox, 'art'), character: { name: 'Example', id },
  });
  writeJson(join(folder, 'skills.json'), { [id]: { throwOnly: true, recommended: makePlan('single', 'bomb', '投掷。') } });
  const layout = planSpriteAtlas(2048, [{ id: 'attack', fps: 12, frames: 12, impactFrame: 5 }]);
  const actor = {
    animationSpecVersion, candidates: [], selectedId: 'locked-art',
    spriteAtlas: { layout, atlasUrl: '/media/11111111-1111-4111-8111-111111111111/sprite.png' },
    animations: { attack: { id: 'locked-attack', approved: true } },
  };
  const initial = { projectId, config: { mode: 'demo' }, project: { [id]: actor }, jobs: [] };
  const stateFile = join(dir, 'state.json');
  await writeFile(stateFile, JSON.stringify(initial));
  process.env.ANIMSTUDIO_PROJECT = folder;
  process.env.ANIMSTUDIO_PORT = '0';
  process.env.ANIMSTUDIO_SKILLS_ONLY = '0';
  const { server } = await import('../server.mjs');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(sandbox, { recursive: true, force: true });
  });
  if (!server.listening) await once(server, 'listening');
  const root = 'http://127.0.0.1:' + server.address().port;
  const url = root + '/api/characters/' + id + '/skill';
  const { session } = await (await fetch(root + '/api/projects')).json();
  const current = () => fetch(url).then(r => r.json());
  const request = (method, path, payload) => fetch(url + path, {
    method, headers: { 'X-AnimStudio-Project': session, 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  assert.equal((await fetch(root + '/api/skills.zip')).status, 409);
  const settings = await current();
  assert.equal(settings.plan.mode, 'single');
  assert.equal(settings.source.ready, true);
  const original = await readFile(stateFile, 'utf8');
  const first = { revision: 0, sourceKey: settings.source.key };
  assert.equal((await request('POST', '/generate', first)).status, 409);
  assert.equal((await request('POST', '/generate', { ...first, stage:'launch' })).status, 400);
  assert.equal((await request('POST', '/generate', { ...first, stage:'hit' })).status, 409);
  assert.equal((await request('POST', '/generate', { ...first, stage:'else' })).status, 400);
  assert.equal((await request('PUT', '', { ...first, plan:settings.plan, stageIds:{hit:'wrong'} })).status, 400);
  assert.equal((await request('POST', '/extract', { ...first, assetId: 'other' })).status, 409);
  assert.equal((await request('PUT', '', { ...first, plan: { ...settings.plan, frames: 2 } })).status, 400);
  assert.equal((await request('PUT', '', { ...first, plan: settings.plan, sourceKey: 'old' })).status, 409);
  assert.equal((await request('PUT', '', { ...first, plan: settings.plan, assetId: 'other' })).status, 400);
  const plan = makePlan('none', null, '测试普攻。');
  const competing = await Promise.all([1, 2].map(() => request('PUT', '', { ...first, plan })));
  assert.deepEqual(competing.map(r => r.status).sort(), [200, 409]);
  const saved = await current();
  assert.deepEqual(saved.plan, plan);
  assert.equal(saved.revision, 1);
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'agent', 'skills', id + '.json'), 'utf8')).plan, plan);
  assert.equal((await request('POST', '/generate', { ...first, revision: 1 })).status, 400);
  assert.equal((await fetch(root + '/api/skills.zip')).status, 200);
  assert.equal((await fetch(root + '/api/skills/guide/acid/6.png')).status, 200);
  assert.equal((await fetch(root + '/api/skills/guide/hit/bomb/6.png')).status, 200);
  assert.equal((await fetch(root + '/api/skills/guide/launch/bomb/4.png')).status, 404);
  assert.equal((await fetch(root + '/api/skills/guide/launch/acid/4.png')).status, 200);
  assert.equal((await fetch(root + '/api/skills/guide/acid/99.png')).status, 400);
  assert.equal((await fetch(root + '/api/skills/guide/unavailable/6.png')).status, 404);
  const api = await fetch(root + '/api/skills').then(r => r.json());
  assert.equal(api.skills.length, 1);
  assert.equal(api.version, 2);
  assert.equal(api.skills.filter(item => item.ready).length, 1);
  assert.equal(api.skills.find(item => item.characterId === id).effect, null);
  assert.equal((await readFile(stateFile, 'utf8')), original);
  assert.equal((await fetch(root + '/api/characters/no_such_id/skill')).status, 404);
});
