import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { realpath } from 'node:fs/promises';
import { loadProject } from '../lib/projects.mjs';

let projectSession;

const help = `Usage
  npm run agent -- project [list|current|close]
  npm run agent -- project open <folder or animstudio.project.json>
  npm run agent -- project create <folder> [--name name]
  npm run agent -- project add-character <name> [--id actor_id] [--group id] [--role role] [--brief text]
  npm run agent -- status [character]
  npm run agent -- sequence <character> plan [--notes text]
  npm run agent -- sequence <character> art [--count 10]
  npm run agent -- sequence <character> lock --id candidate-id
  npm run agent -- sequence <character> video --action idle|move|attack|hit [--fps 24|30] [--feedback text] [--replace-id video-id]
  npm run agent -- sequence <character> approve --action idle|move|attack|hit --id video-id
  npm run agent -- sequence <character> export [--fps 12] [--resolution 1024|2048|4096]
  npm run agent -- <sequence|bone> <character> skill-plan [--feedback text]
  npm run agent -- <sequence|bone> <character> skill-save --revision n [--spec plan.json | --suggestion id]
  npm run agent -- <sequence|bone> <character> skill-generate --revision n [--stage main|charge|launch|hit]
  npm run agent -- <sequence|bone> <character> skill-extract --revision n --id asset-id [--stage main|charge|launch|hit]
  npm run agent -- bone <character> concept --prompt file [--reference image ...] [--aspect 1:1] [--size 2K]
  npm run agent -- bone <character> import-art --image transparent.png
  npm run agent -- bone <character> cut --spec parts.json [--provider openrouter|google] [--size 2K] [--segment]
  npm run agent -- bone <character> import-parts --spec parts.json
  npm run agent -- bone <character> rig --plan rig.json [--compare-with rig-id]
  npm run agent -- bone <character> publish --project animation.bone2d
  npm run agent -- bone <character> recover

Character IDs are returned by status. See docs/agent-workflow.md.`;

const optionsFor = {
  plan: { notes: { type: 'string' } },
  art: { count: { type: 'string' } },
  lock: { id: { type: 'string', required: true } },
  video: {
    action: { type: 'string', required: true },
    fps: { type: 'string' },
    feedback: { type: 'string' },
    'replace-id': { type: 'string' },
  },
  approve: { action: { type: 'string', required: true }, id: { type: 'string', required: true } },
  export: { fps: { type: 'string' }, resolution: { type: 'string' } },
  'skill-plan': { feedback: { type: 'string' } },
  'skill-save': {
    revision: { type: 'string', required: true },
    spec: { type: 'string' },
    suggestion: { type: 'string' },
  },
  'skill-generate': { revision: { type: 'string', required: true }, stage: { type: 'string' } },
  'skill-extract': {
    revision: { type: 'string', required: true },
    id: { type: 'string', required: true },
    stage: { type: 'string' },
  },
  concept: {
    prompt: { type: 'string', required: true },
    reference: { type: 'string', multiple: true },
    aspect: { type: 'string' },
    size: { type: 'string' },
  },
  'import-art': { image: { type: 'string', required: true } },
  cut: {
    spec: { type: 'string', required: true },
    provider: { type: 'string' },
    size: { type: 'string' },
    segment: { type: 'boolean' },
  },
  'import-parts': { spec: { type: 'string', required: true } },
  rig: { plan: { type: 'string', required: true }, 'compare-with': { type: 'string' } },
  publish: { project: { type: 'string', required: true } },
  recover: {},
};

const routes = {
  plan: (o) => ['PUT', '', { planConfirmed: true, notes: o.notes }],
  art: (o) => ['POST', '/art', { count: o.count }],
  lock: (o) => ['PUT', '', { selectedId: o.id }],
  video: (o) => [
    'POST',
    '/animation',
    { action: o.action, fps: o.fps, feedback: o.feedback, replaceId: o['replace-id'] },
  ],
  approve: (o) => ['PUT', '/animation/' + o.action, { id: o.id, approved: true }],
  export: (o) => ['POST', '/export', { fps: o.fps, resolution: o.resolution }],
};

async function api(path, method = 'GET', payload) {
  const port = Number(process.env.ANIMSTUDIO_PORT || 4317);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ANIMSTUDIO_PORT 无效。');
  const response = await fetch('http://127.0.0.1:' + port + path, {
    method,
    headers: {
      ...(payload && { 'Content-Type': 'application/json' }),
      ...(projectSession && { 'X-AnimStudio-Project': projectSession }),
    },
    ...(payload ? { body: JSON.stringify(payload) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || '工作台 HTTP ' + response.status);
  return value;
}

function snapshot(data, id) {
  return {
    project: data.project[id],
    jobs: data.jobs.filter((job) => job.characterId === id),
    bone: data.workflow.bone[id],
    skill: data.skills?.[id],
  };
}

async function main([mode, id, command, ...args]) {
  if (!mode || [mode, id, command, ...args].includes('--help') || mode === 'help') return help;
  if (!['status', 'sequence', 'bone', 'project'].includes(mode)) throw new Error('未知路径。请使用 --help。');
  const session = await api('/api/projects');
  projectSession = session.session;
  const selected = session.current;
  if (selected && (mode !== 'project' || id === 'add-character' || id === 'close')) {
    if (
      process.env.ANIMSTUDIO_PROJECT &&
      path.relative(loadProject(process.env.ANIMSTUDIO_PROJECT).root, selected.root)
    ) {
      throw new Error('ANIMSTUDIO_PROJECT 与工作台当前项目不一致。');
    }
    if (
      process.env.ANIMSTUDIO_DATA_DIR &&
      path.relative(await realpath(process.env.ANIMSTUDIO_DATA_DIR), path.join(selected.root, 'data'))
    ) {
      throw new Error('ANIMSTUDIO_DATA_DIR 与工作台当前项目不一致。');
    }
  }
  if (mode === 'project') {
    if (!id || id === 'list')
      return {
        current: selected,
        recent: session.recent,
        defaultParent: session.defaultParent,
        busy: session.busy,
      };
    if (id === 'current') return selected;
    if (id === 'close') return (await api('/api/projects/close', 'POST', {})).current;
    if (!command) throw new Error('请使用 --help 查看项目命令。');
    const { values } = parseArgs({
      args,
      options: Object.fromEntries(['name', 'id', 'group', 'brief', 'role'].map((k) => [k, { type: 'string' }])),
    });
    if (id === 'open' || id === 'create') {
      const folder = path.resolve(command);
      const name = values.name ?? path.basename(folder);
      return (await api('/api/projects/' + id, 'POST', { folder, name })).current;
    }
    if (id === 'add-character') {
      const { actor, current } = await api('/api/projects/add-character', 'POST', {
        ...values,
        groupId: values.group,
        name: command,
      });
      return { actor, current };
    }
    throw new Error('未知项目操作。请使用 --help。');
  }
  if (!selected) {
    if (mode === 'status' && !id) return [];
    throw new Error('请先在工作台打开项目。');
  }
  const data = await api('/api/workflows');
  const character = data.characters.find((item) => item.id === id);
  if ((id || mode !== 'status') && !character) throw new Error('角色 ID 无效。使用 status 列出角色。');
  if (mode === 'status') {
    if (command) throw new Error('status 只接受一个可选角色 ID。');
    if (id) {
      const item = snapshot(data, id);
      if ('skillSource' in data) {
        const url = '/api/characters/' + id + '/skill?source=';
        item.spineSkills = { sequence: await api(url + 'sequence'), bone: await api(url + 'bone') };
      }
      return item;
    }
    return data.characters.map(({ id, name }) => {
      const { project, jobs, bone, skill } = snapshot(data, id);
      return {
        id,
        name,
        locked: project.selectedId,
        videos: Object.keys(project.animations),
        atlas: Boolean(project.spriteAtlas),
        rig: Boolean(bone.rig),
        skill: skill && {
          mode: skill.plan.mode,
          revision: skill.revision,
          ready:
            skill.ready ??
            (skill.source.ready && !skill.stale && (skill.plan.mode === 'none' || !!skill.asset)),
        },
        active: jobs.filter((job) => ['queued', 'running'].includes(job.status)).map((job) => job.id),
        boneJob: bone.job,
      };
    });
  }
  const skillCommand = ['skill-plan', 'skill-save', 'skill-generate', 'skill-extract'].includes(command);
  const allowed =
    mode === 'sequence'
      ? Object.hasOwn(routes, command) || skillCommand
      : skillCommand || ['concept', 'import-art', 'cut', 'import-parts', 'rig', 'publish', 'recover'].includes(command);
  if (!allowed) throw new Error('命令不属于所选路径。请使用 --help。');
  const spec = optionsFor[command];
  const { values } = parseArgs({ args, options: spec });
  for (const [key, setting] of Object.entries(spec)) {
    if (setting.required && !values[key]) throw new Error('请提供 --' + key);
  }
  if (mode === 'bone' && !skillCommand) {
    if (session.skillsOnly) throw new Error('不能通过技能专用服务写入骨骼数据。');
    const target = loadProject(selected.root);
    if (target.id !== selected.id) throw new Error('项目文件已变更，请重新打开。');
    process.env.ANIMSTUDIO_DATA_DIR = target.dataDir;
    const { runBoneStage } = await import('../lib/bone-workflow.mjs');
    return runBoneStage(character.id, command, values, async () => {
      if ((await api('/api/projects')).session !== projectSession)
        throw new Error('项目已切换，请核对当前项目。');
    });
  }
  if (skillCommand) {
    const url = '/api/characters/' + id + '/skill';
    const source = '?source=' + mode;
    const current = await api(url + source);
    if (mode === 'bone' && current.source.kind !== 'bone') throw new Error('请更新工作台服务后再操作骨骼技能。');
    if (values.stage && values.stage !== 'main' && !current.stageAssets) {
      throw new Error('当前工作台未启用分段特效，请检查 ANIMSTUDIO_PORT。');
    }
    if (values.revision !== undefined && values.revision !== String(current.revision))
      throw new Error('技能方案版本已变化，请重新查询 status。');
    const version = { revision: current.revision, sourceKey: current.source.key };
    if (command === 'skill-plan') return api(url + '/plan' + source, 'POST', { ...version, feedback: values.feedback });
    if (command === 'skill-generate')
      return api(url + '/generate' + source, 'POST', { ...version, stage: values.stage });
    if (command === 'skill-extract')
      return api(url + '/extract' + source, 'POST', { ...version, stage: values.stage, assetId: values.id });
    if (values.spec && values.suggestion) throw new Error('--spec 和 --suggestion 只能选一个。');
    if (values.suggestion && values.suggestion !== current.suggestion?.id)
      throw new Error('AI 方案已变化，请核对建议 ID。');
    const plan = values.spec
      ? JSON.parse((await readFile(values.spec, 'utf8')).replace(/^\uFEFF/, ''))
      : values.suggestion
        ? current.suggestion.plan
        : current.plan;
    return api(url + source, 'PUT', { ...version, plan });
  }
  if (values.action && !character.actions.some((action) => action.id === values.action))
    throw new Error('动作 ID 无效。');
  for (const key of ['count', 'fps', 'resolution']) {
    if (values[key] !== undefined) {
      if (!/^\d+$/.test(values[key])) throw new Error('--' + key + ' 需要整数。');
      values[key] = Number(values[key]);
    }
  }
  const [method, suffix, payload] = routes[command](values);
  if (command === 'export') {
    const { project } = snapshot(await api('/api/workflows'), id);
    payload.videos = Object.fromEntries(character.actions.map(({ id }) => [id, project.animations[id]?.id]));
  }
  const response = await api('/api/characters/' + id + suffix, method, payload);
  return method === 'POST' ? response : snapshot(await api('/api/workflows'), id);
}

try {
  const output = await main(process.argv.slice(2));
  console.log(typeof output === 'string' ? output : JSON.stringify(output, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
