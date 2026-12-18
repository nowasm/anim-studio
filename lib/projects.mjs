import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { blankCatalog, catalogFor, characterDraft, check, label, readJson } from './catalog.mjs';

export const studioDir = fileURLToPath(new URL('..', import.meta.url));
export const home = path.resolve(
  process.env.ANIMSTUDIO_HOME ||
    path.join(process.env.LOCALAPPDATA || path.join(homedir(), '.local', 'share'), 'AnimStudio')
);
export const defaultParent = path.resolve(
  process.env.ANIMSTUDIO_PROJECTS_DIR || path.join(studioDir, '..', 'AnimStudioProjects')
);
export const manifestName = 'animstudio.project.json';
export const settingsFile = path.join(home, 'settings.json');
const recentFile = path.join(home, 'projects.json');
const isFolder = (p) => existsSync(p) && lstatSync(p).isDirectory();
const uuid = (id) => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);

export function writeJson(file, data) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(tmp, file);
        break;
      } catch (error) {
        if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 5)
          throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * 2 ** attempt);
      }
    }
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}

function localPath(input) {
  check(typeof input === 'string' && input.trim() && !input.includes('\0'), '请选择本机的项目文件夹。');
  const clean = input.trim().replace(/^"(.+)"$/, '$1');
  check(!/^(?:\\\\|\/\/)/.test(clean), '请使用本机路径。');
  return path.resolve(clean);
}

function contains(folder, file) {
  const relative = path.relative(folder, file);
  return (
    relative === '' ||
    (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
  );
}

function checkRoot(root) {
  check(
    !contains(studioDir, root) && !contains(home, root) && !contains(root, home) && !contains(root, studioDir),
    '请选择工作台代码和本机设置目录以外的独立文件夹。'
  );
  for (let parent = path.dirname(root); parent !== path.dirname(parent); parent = path.dirname(parent)) {
    check(!existsSync(path.join(parent, manifestName)), '项目不能放进另一个项目的文件夹中。');
  }
}

function preflight(root, more) {
  // Do not accept links to other projects for any managed store.
  for (const name of more ?? [
    manifestName,
    'catalog.json',
    'skills.json',
    'reviews.json',
    'references',
    'data',
    'exports',
    'data/agent',
    'data/agent/skills',
    'data/state.json',
    'data/media',
    'data/style-references',
  ]) {
    const full = path.join(root, name);
    try {
      check(!lstatSync(full).isSymbolicLink(), name + ' 不可链接到其他目录。');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

export function loadProject(input, override) {
  const selected = localPath(input);
  const folder = path.basename(selected).toLowerCase() === manifestName ? path.dirname(selected) : selected;
  check(existsSync(folder), '找不到项目文件夹。移动后请重新选择路径。', 404);
  const root = realpathSync(folder);
  checkRoot(root);
  check(isFolder(root) && existsSync(path.join(root, manifestName)), '所选文件夹缺少 ' + manifestName + '。');
  preflight(root);
  const manifest = readJson(path.join(root, manifestName));
  check(manifest?.version === 1 && uuid(manifest.id), '项目格式不受支持，请核对项目文件和版本。');
  const { id } = manifest;
  const name = label(manifest.name, '项目名称');
  const catalog = override ?? readJson(path.join(root, 'catalog.json'));
  const presets = readJson(path.join(root, 'skills.json'), {});
  const reviews = readJson(path.join(root, 'reviews.json'), {});
  check(reviews && typeof reviews === 'object' && !Array.isArray(reviews), '请检查 reviews.json。');
  const spec = catalogFor(root, catalog, presets);
  const dataDir = path.join(root, 'data');
  check(
    isFolder(dataDir) && isFolder(path.join(dataDir, 'media')) && existsSync(path.join(dataDir, 'state.json')),
    '项目数据不完整，请确认已连同 data 目录一起复制。'
  );
  const state = readJson(path.join(dataDir, 'state.json'));
  const actorIds = new Set(spec.characters.map((c) => c.id));
  check(
    state?.project &&
      !Array.isArray(state.project) &&
      typeof state.project === 'object' &&
      Array.isArray(state.jobs) &&
      Object.keys(state.project).every((key) => actorIds.has(key)),
    '角色清单与保存的状态不一致。请检查 catalog.json 和 data/state.json。'
  );
  check(state.projectId === id, '项目标识与保存的状态不符，请检查项目文件夹。');
  check(
    Array.isArray(state.styleReferences ?? []) &&
      (state.styleReferences || []).every(
        (r) => /^[a-f0-9]{64}$/.test(r?.id) && /^\.(png|jpg|webp)$/.test(r?.ext)
      ),
    '项目画风参考图记录无效。'
  );
  const poolId = manifest.poolId,
    styleId = manifest.styleId;
  check(uuid(poolId) && uuid(styleId) && poolId !== styleId, '项目候选池标识无效。');
  preflight(root, [
    ...[poolId, styleId].flatMap((key) => ['data/media/' + key, 'data/media/' + key + '/manifest.json']),
    ...[...actorIds].flatMap((key) => ['data/agent/' + key + '.json', 'data/agent/skills/' + key + '.json']),
    ...(state.styleReferences ?? []).map(({ id, ext }) => 'data/style-references/' + id + ext),
  ]);
  return {
    root,
    id,
    name,
    dataDir,
    manifest,
    catalog,
    reviews,
    spec,
    state,
    summary: { root, id, name, count: spec.characters.length },
  };
}

export function createProject({ name, folder, character }) {
  name = label(name, '项目名称', 80);
  check(
    !/[\\/:*?"<>|]/.test(name) &&
      !name.endsWith('.') &&
      !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name),
    '项目名称不能包含路径分隔符、保留文件名或特殊字符。'
  );
  const dest = localPath(folder || path.join(defaultParent, name));
  checkRoot(dest);
  let ancestor = dest;
  while (!existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    check(parent !== ancestor, '找不到目标磁盘。');
    ancestor = parent;
  }
  checkRoot(path.resolve(realpathSync(ancestor), path.relative(ancestor, dest)));
  const catalog = blankCatalog();
  if (character) catalog.characters.push(characterDraft(character, catalog));
  const manifest = { version: 1, id: randomUUID(), name, poolId: randomUUID(), styleId: randomUUID() };
  mkdirSync(dest, { recursive: true });
  const root = realpathSync(dest);
  checkRoot(root);
  check(
    isFolder(root) && readdirSync(root).length === 0,
    '新项目需要空文件夹。已有项目请使用“打开项目”。',
    409
  );
  for (const f of ['data', 'data/media', 'data/agent', 'references', 'exports', 'spine/recipes'])
    mkdirSync(path.join(root, f), { recursive: true });
  // Publish the marker last. Never overwrite an existing project or run project code.
  const put = (file, value) =>
    writeFileSync(path.join(root, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  put('catalog.json', catalog);
  put('skills.json', {});
  put('data/state.json', {
    projectId: manifest.id,
    config: { mode: 'demo' },
    styleReferences: [],
    project: {},
    jobs: [],
  });
  put(manifestName, manifest);
  return loadProject(root);
}

export function withNewActor(project, input) {
  const fresh = loadProject(project.root);
  check(
    fresh.id === project.id && JSON.stringify(fresh.catalog) === JSON.stringify(project.catalog),
    '项目清单已变化，重新打开项目后再添加。',
    409
  );
  const actor = characterDraft(input, fresh.catalog);
  const catalog = { ...fresh.catalog, characters: [...fresh.catalog.characters, actor] };
  return { project: loadProject(project.root, catalog), actor };
}

function registry() {
  try {
    const saved = readJson(recentFile, { recent: [] });
    check(Array.isArray(saved?.recent), '最近项目记录无效。');
    return {
      recent: saved.recent
        .filter((p) => p && uuid(p.id) && typeof p.root === 'string' && typeof p.name === 'string')
        .slice(0, 12),
      closed: saved.closed === true,
    };
  } catch {
    // A damaged preference file should not prevent opening the workbench.
    return { recent: [], corrupt: true };
  }
}

export function recentProjects() {
  return registry().recent;
}

export function remember(project) {
  const { recent, corrupt } = registry();
  const next = project
    ? [project.summary, ...recent.filter((p) => path.relative(p.root, project.root) !== '')]
    : recent;
  mkdirSync(home, { recursive: true, mode: 0o700 });
  if (corrupt) copyFileSync(recentFile, recentFile + '.' + randomUUID() + '.bak');
  writeJson(recentFile, { closed: !project, recent: next.slice(0, 12) });
}

export function selectedFolder() {
  if (process.env.ANIMSTUDIO_PROJECT) return process.env.ANIMSTUDIO_PROJECT;
  if (process.env.ANIMSTUDIO_DATA_DIR) {
    const data = path.resolve(process.env.ANIMSTUDIO_DATA_DIR);
    return path.basename(data).toLowerCase() === 'data' ? path.dirname(data) : data;
  }
  const saved = registry();
  return saved.closed ? undefined : saved.recent[0]?.root;
}

export function readSettings() {
  // Only the machine's own settings can choose executables, SSH or credentials.
  const settings = readJson(settingsFile, {});
  const fields = [
    'codexPath',
    'codexModel',
    'ffmpegPath',
    'sshHost',
    'sshPort',
    'sshUser',
    'sshAuth',
    'sshKeyPath',
    'sshPasswordBox',
    'remoteCommand',
  ];
  return Object.fromEntries(fields.filter((k) => Object.hasOwn(settings, k)).map((k) => [k, settings[k]]));
}

export function storeSettings(config) {
  const { mode, ...machine } = config;
  // The optional external editor is configured on the machine, outside the web form.
  const { bone2dDir } = readJson(settingsFile, {});
  if (bone2dDir) machine.bone2dDir = bone2dDir;
  mkdirSync(home, { recursive: true, mode: 0o700 });
  writeJson(settingsFile, machine);
}
