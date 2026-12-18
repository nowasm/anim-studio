import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { blankCatalog, catalogFor, readJson } from '../lib/catalog.mjs';

const temp = mkdtempSync(join(tmpdir(), 'animstudio-projects-'));
delete process.env.ANIMSTUDIO_PROJECT;
delete process.env.ANIMSTUDIO_DATA_DIR;
process.env.ANIMSTUDIO_PORT = '0';
process.env.ANIMSTUDIO_HOME = join(temp, 'user');
process.env.ANIMSTUDIO_PROJECTS_DIR = join(temp, 'projects');
process.env.ANIMSTUDIO_SKILLS_ONLY = '0';
const { createProject, loadProject, selectedFolder, settingsFile, studioDir, writeJson, manifestName } =
  await import('../lib/projects.mjs');

let server, url, session;
const headers = (token) => ({ 'Content-Type': 'application/json', 'X-AnimStudio-Project': token });
const data = (route) => fetch(url + route).then((r) => r.json());
const describe = () => data('/api/projects');
const send = (route, input, method = 'POST', token = session) =>
  fetch(url + route, { method, headers: headers(token), body: JSON.stringify(input) });
async function change(action, input, expected = 200) {
  const r = await send('/api/projects/' + action, input);
  const result = await r.json();
  assert.equal(r.status, expected, result.error);
  if (r.ok) {
    assert.notEqual(result.session, session);
    session = result.session;
  } else {
    assert.equal((await describe()).session, session);
  }
  return result;
}
const open = (folder) => change('open', { folder });
const character = { id: 'scout', name: 'Scout' };
const actorURL = '/api/characters/scout';

before(async () => {
  ({ server } = await import('../server.mjs'));
  if (!server.listening) await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port;
  session = (await describe()).session;
});
after(async () => {
  if (server) {
    const done = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await done;
  }
  rmSync(temp, { recursive: true, force: true });
});

test('clean checkout starts without a project and creates an editable empty catalog', async () => {
  assert.equal((await describe()).current, null);
  assert.deepEqual((await data('/api/workflows')).characters, []);
  assert.equal((await fetch(url + '/index.html', { redirect: 'manual' })).status, 302);
  assert.equal((await fetch(url + '/api/state')).status, 409);
  const first = await change('create', { name: '空白 & 示例' });
  assert.equal(first.current.count, 0);
  assert.equal(first.current.root, join(temp, 'projects', '空白 & 示例'));
  assert.equal(selectedFolder(), first.current.root);
  assert.match(await (await fetch(url)).text(), /空白 &amp; 示例/);
  const result = await change('add-character', { name: '测试', brief: '双手持盾' });
  assert.equal(result.actor, 'actor_001');
  assert.equal(result.current.count, 1);
  await change('add-character', { name: '重复', id: result.actor }, 409);
  await change('add-character', { name: '坏路径', id: '../outside' }, 400);
  const list = await data('/api/workflows');
  assert.equal(list.characters.length, 1);
  assert.equal(list.characters[0].brief, '双手持盾');
  assert.deepEqual(
    list.characters[0].actions.map((c) => c.id),
    ['idle', 'move', 'attack', 'hit']
  );
  assert.equal(list.skills[result.actor].plan.mode, 'none');
  assert.equal(list.mode, 'demo');
  await change('close', {});
  assert.equal(selectedFolder(), undefined);
  assert.equal((await describe()).recent[0].root, first.current.root);
});

test('two projects with matching IDs and file names never share drafts, media, bone state, credentials or mode', async () => {
  const a = createProject({ name: 'Alpha', character });
  const b = createProject({ name: 'Beta', character });
  assert.notEqual(a.id, b.id);
  const key = randomUUID();
  for (const p of [a, b]) {
    mkdirSync(join(p.dataDir, 'media', key));
    writeFileSync(join(p.dataDir, 'media', key, 'frame.png'), p.name);
    writeJson(join(p.dataDir, 'agent', 'scout.json'), { history: [p.name] });
  }
  await open(join(a.root, manifestName));
  const first = session;
  assert.equal((await send(actorURL, { notes: 'green', planConfirmed: true }, 'PUT')).status, 200);
  assert.equal((await send('/api/config', { mode: 'live', codexModel: 'machine-model' }, 'PUT')).status, 200);
  const media = '/media/' + key + '/frame.png';
  assert.equal(await (await fetch(url + media)).text(), 'Alpha');
  const stored = readJson(join(a.dataDir, 'state.json'));
  assert.deepEqual(stored.config, { mode: 'live' });
  assert.equal(stored.projectId, a.id);
  assert.equal(readJson(settingsFile).codexModel, 'machine-model');
  assert(!Object.hasOwn(readJson(settingsFile), 'mode'));
  assert(!existsSync(join(a.root, 'settings.json')));
  // A copied project cannot replace local executable or connection settings.
  writeJson(join(b.dataDir, 'state.json'), { ...b.state, config: { codexModel: 'project-value' } });
  await open(b.root);
  const active = await data('/api/state');
  assert.equal(active.config.codexModel, 'machine-model');
  assert.equal(active.config.mode, 'demo');
  assert.equal(active.project.scout.notes, '');
  assert.equal(await (await fetch(url + media)).text(), 'Beta');
  assert.deepEqual((await data('/api/workflows')).workflow.bone.scout.history, ['Beta']);
  const stale = await send(actorURL, { notes: 'unwanted' }, 'PUT', first);
  assert.equal(stale.status, 409);
  assert.equal(stale.headers.get('X-AnimStudio-Stale'), '1');
  assert.equal((await fetch(url + actorURL, { method: 'PUT', body: '{}' })).status, 409);
  assert.equal((await send(actorURL, { notes: 'blue' }, 'PUT')).status, 200);
  await open(a.root);
  const back = await data('/api/workflows');
  assert.equal(back.project.scout.notes, 'green');
  assert.equal(back.mode, 'live');
  assert.deepEqual(back.workflow.bone.scout.history, ['Alpha']);
  assert.equal(readJson(join(b.dataDir, 'state.json')).project.scout.notes, 'blue');
  assert.equal((await send(actorURL, { notes: 'outdated' }, 'PUT', first)).status, 409);
  assert.equal((await describe()).recent.filter((p) => p.root === a.root).length, 1);
});

test('reject incomplete, mismatched or unsafe projects without replacing the active session or overwriting files', async () => {
  const active = await change('create', { name: 'Good', character });
  const invalid = createProject({ name: '不会覆盖', character });
  const original = readFileSync(join(invalid.root, manifestName));
  await change('create', { name: 'Second', folder: invalid.root }, 409);
  assert.deepEqual(readFileSync(join(invalid.root, manifestName)), original);
  await change('create', { name: 'Nested', folder: join(invalid.root, 'inside') }, 400);
  await change('create', { name: 'In code', folder: join(studioDir, 'never-create') }, 400);
  await change('create', { name: 'In settings', folder: join(temp, 'user', 'project') }, 400);
  await change('open', { folder: join(temp, 'missing') }, 404);
  const stateFile = join(invalid.dataDir, 'state.json');
  writeJson(stateFile, { ...invalid.state, projectId: randomUUID() });
  await change('open', { folder: invalid.root }, 400);
  writeJson(stateFile, { ...invalid.state, styleReferences: [{ id: '../other', ext: '.png' }] });
  await change('open', { folder: invalid.root }, 400);
  writeJson(stateFile, invalid.state);
  writeFileSync(join(invalid.root, 'catalog.json'), '{');
  await change('open', { folder: invalid.root }, 400);
  assert.equal(selectedFolder(), active.current.root);
  assert.equal((await describe()).current.id, active.current.id);
  assert.equal((await fetch(url + '/data/state.json')).status, 404);
});

test('in-flight body and agent lock both block project switches, moving a closed project preserves its contents', async () => {
  const a = createProject({ name: 'Active', character }),
    b = createProject({ name: 'Next' });
  await open(a.root);
  const lock = join(a.dataDir, 'agent', 'scout.lock');
  writeFileSync(lock, String(process.pid));
  await change('open', { folder: b.root }, 409);
  await change('close', {}, 409);
  rmSync(lock);
  const stream = httpRequest(url + actorURL, { method: 'PUT', headers: headers(session) });
  const result = once(stream, 'response');
  stream.write('{"notes":');
  try {
    for (let i = 0; i < 30 && !(await describe()).busy; i++) await wait(10);
    assert((await describe()).busy);
    await change('open', { folder: b.root }, 409);
  } finally {
    stream.end('"last saved"}');
  }
  const [res] = await result;
  res.resume();
  assert.equal(res.statusCode, 200);
  await open(b.root);
  const newRoot = join(temp, 'moved project');
  renameSync(a.root, newRoot);
  await change('open', { folder: a.root }, 404);
  await open(newRoot);
  assert.equal((await data('/api/state')).project.scout.notes, 'last saved');
  assert.equal(loadProject(newRoot).id, a.id);
});

test('custom project movement and attack cues survive without assumptions about a roster or role IDs', () => {
  const catalog = blankCatalog();
  catalog.characters.push({
    id: 'floating',
    name: 'Flying',
    hover: true,
    role: '远程',
    actions: [
      { id: 'move', prompt: '悬空平移', fps: 24 },
      { id: 'attack', description: '吐气一次', frames: 18 },
    ],
  });
  const [entry] = catalogFor('.', catalog).characters;
  assert.equal(entry.hover, true);
  assert.equal(entry.actions[1].prompt, '悬空平移');
  assert.equal(entry.actions[1].fps, 24);
  assert.match(entry.actions[2].prompt, /吐气一次/);
  assert.equal(entry.actions[2].frames, 18);
  assert.throws(() => catalogFor('.', catalog, { unknown: {} }));
  catalog.characters.push(catalog.characters[0]);
  assert.throws(() => catalogFor('.', catalog), /重复/);
});
