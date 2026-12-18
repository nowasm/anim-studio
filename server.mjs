import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { check } from './lib/catalog.mjs';
import { body, fileResponse, inside, json } from './lib/http.mjs';
import {
  createProject,
  defaultParent,
  loadProject,
  recentProjects,
  remember,
  selectedFolder,
  studioDir,
  withNewActor,
  writeJson,
} from './lib/projects.mjs';
import { createWorkbench } from './lib/workbench.mjs';
import { chooseFolder } from './lib/folder-dialog.mjs';

const publicDir = path.join(studioDir, 'public');
const skillsOnly = process.env.ANIMSTUDIO_SKILLS_ONLY === '1';
const flag = process.argv.indexOf('--project');
const port = Number(process.env.ANIMSTUDIO_PORT || 4317);
let current,
  app,
  startupMessage = '',
  pendingWrites = 0;
let session = randomUUID();

function activate(project, updateCatalog = false, startup = false) {
  // Fully read the new state before replacing the running instance. There is
  // no await between the final busy check, persistence and instance swap.
  const candidate = createWorkbench(project);
  if (updateCatalog) writeJson(path.join(project.root, 'catalog.json'), project.catalog);
  if (!skillsOnly && !startup) remember(project);
  current = project;
  app = candidate;
  session = randomUUID();
  startupMessage = '';
}

function describe() {
  return {
    session,
    current: current?.summary ?? null,
    recent: recentProjects(),
    groups: current?.spec.groups ?? [],
    defaultParent,
    startupMessage,
    skillsOnly,
    busy: pendingWrites > 0 || Boolean(app?.busy()),
    canBrowse: process.platform === 'win32',
  };
}

function guard(req, res, required = false) {
  const requested = req.headers['x-animstudio-project'];
  if ((required || requested !== undefined) && requested !== session) {
    res.setHeader('X-AnimStudio-Stale', '1');
    check(false, '项目已经切换，请刷新页面再操作。', 409);
  }
}

async function projects(req, res, route) {
  if (req.method === 'GET' && !route) return json(res, describe());
  check(
    req.method === 'POST' && ['open', 'create', 'add-character', 'browse', 'close'].includes(route),
    '未找到项目操作。',
    404
  );
  check(!skillsOnly, '技能专用服务不能切换项目。', 403);
  guard(req, res, true);
  const input = await body(req);
  if (route === 'browse') return json(res, { folder: await chooseFolder() });
  guard(req, res, true);
  check(!pendingWrites && !app?.busy(), '当前项目有任务或保存操作正在进行，请完成后再切换。', 409);
  let actor;
  if (route === 'close') {
    remember(null);
    current = app = undefined;
    startupMessage = '';
    session = randomUUID();
  } else if (route === 'add-character') {
    check(current, '请先打开项目。');
    const next = withNewActor(current, input);
    activate(next.project, true);
    actor = next.actor.id;
  } else {
    activate(route === 'create' ? createProject(input) : loadProject(input.folder));
  }
  return json(res, { ...describe(), actor });
}

function html(req, res, file) {
  if (!existsSync(file)) return fileResponse(req, res, file);
  const esc = (text) =>
    String(text).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const attrs = {
    legacy: current?.manifest.adoptLegacyPreferences === true ? '1' : '0',
    project: current?.name || 'AnimStudio',
    session,
    id: current?.id || '',
    count: current?.summary.count || 0,
  };
  const content = readFileSync(file, 'utf8')
    .replace(
      /<head>\s*<meta charset="utf-8">/i,
      '<head><meta charset="utf-8"><script src="/project-context.js" data-session="{{session}}" data-id="{{id}}" data-count="{{count}}" data-name="{{project}}" data-import="{{legacy}}"></script>'
    )
    .replace(/\{\{(project|session|id|count|legacy)\}\}/g, (_, key) => esc(attrs[key]));
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(content),
  });
  res.end(req.method === 'HEAD' ? undefined : content);
}

async function handle(req, res) {
  const host = req.headers.host;
  check(
    /^(?:127\.0\.0\.1|localhost):\d+$/.test(host || '') &&
      (!req.headers.origin || req.headers.origin === 'http://' + host),
    '该工作台仅限本机访问。',
    403
  );
  const url = new URL(req.url, 'http://' + host);
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    check(false, '地址格式错误。');
  }
  const route = /^\/api\/projects(?:\/([a-z-]+))?$/.exec(pathname);
  if (route) return projects(req, res, route[1]);
  const read = ['GET', 'HEAD'].includes(req.method);
  if (read && !/^\/(?:api|media|reference|style-reference|bone-preview)\//.test(pathname)) {
    const filename = pathname === '/' ? 'workflow.html' : pathname.slice(1);
    const file = inside(publicDir, filename);
    if (path.extname(file) === '.html') {
      if (!current?.summary.count && filename !== 'workflow.html') {
        res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
        return res.end();
      }
      return html(req, res, file);
    }
    return fileResponse(req, res, file);
  }
  guard(req, res, !read);
  if (!current && req.method === 'GET' && pathname === '/api/workflows') {
    return json(res, {
      characters: [],
      project: {},
      jobs: [],
      skills: {},
      workflow: { bone: {} },
      mode: 'demo',
    });
  }
  check(app, '请先打开或新建项目。', 409);
  if (!read) pendingWrites++;
  try {
    return await app.handle(req, res, url, pathname);
  } finally {
    if (!read) pendingWrites--;
  }
}

export const server = createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'"
  );
  handle(req, res).catch((error) => {
    if (res.headersSent) return res.destroy();
    if (!error.status) console.error(error);
    json(
      res,
      { error: error.status ? error.message : '操作未完成，请检查工作台日志和项目文件。' },
      error.status || 500
    );
  });
});

const initial = flag === -1 ? selectedFolder() : process.argv[flag + 1];
if (flag !== -1 && !initial) throw new Error('请在 --project 后提供项目文件夹。');
if (initial) {
  try {
    activate(loadProject(initial), false, true);
  } catch (error) {
    if (flag !== -1 || process.env.ANIMSTUDIO_PROJECT || process.env.ANIMSTUDIO_DATA_DIR) throw error;
    startupMessage = '无法恢复上次项目。' + error.message;
    console.warn(startupMessage);
  }
}
server.listen(port, '127.0.0.1', () => {
  if (current && !skillsOnly) remember(current);
  console.log(
    `AnimStudio 工作台已就绪 http://127.0.0.1:${server.address().port}  ${current?.name || '请选择项目'}`
  );
});
