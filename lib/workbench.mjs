import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { maxArtCandidates, resolveCodex, runArt } from './art.mjs';
import { hasSshPassword, protectSshPassword } from './ssh-password.mjs';
import { hideInvalidIdentityValue, localSshIdentityFiles, resolveSshIdentity } from './ssh-identity.mjs';
import { defaultVideoFps, eraseVideoFrames, exportCharacterAtlas, readVideoFrame, repairVideoLoop, runVideo, testConnection, videoFpsOptions } from './video.mjs';
import { atlasResolutions } from './sprite-atlas.mjs';
import { bone2dDir, workflowStatus, readBoneWorkflow } from './agent-state.mjs';
import { createReviewRenderer } from './bone-player.mjs';
import { attackSource, exportSkill, skillView, validatePlan } from './skill-plans.mjs';
import { makeSpineSources, sequenceSave, skillSourceKind } from './skill-spine.mjs';
import { guidePng } from './skill-guides.mjs';
import { planSkillWithAI } from './skill-ai.mjs';
import { generateSkillEffect } from './skill-render.mjs';
import { bursts, motifs, primaryStage, samePixels, stages, stagePlan, versions } from '../public/skill-model.js';
import { zipSync } from 'fflate';
import { json, body, errorWith, fileResponse, inside } from './http.mjs';
import { readSettings, storeSettings, writeJson } from './projects.mjs';

const localFfmpeg = process.env.ANIMSTUDIO_FFMPEG;
const defaultExportFps = 12;
const defaults = {
  mode: 'demo',
  codexPath: '',
  codexModel: '',
  ffmpegPath: localFfmpeg || '',
  sshHost: '',
  sshPort: 22,
  sshUser: '',
  sshAuth: 'password',
  sshKeyPath: '',
  remoteCommand: '',
};

const active = job => job.status === 'queued' || job.status === 'running';
const animationJob = job => ['animation', 'export'].includes(job.type);

const executable = (configured, names) => {
  if (configured && /[\\/]/.test(configured)) return existsSync(configured);
  return (configured ? [configured] : names).some(name => {
    const result = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [name], {
      windowsHide: true, timeout: 2000, stdio: 'ignore',
    });
    return result.status === 0;
  });
};

function detectRuntime(config) {
  return {
    codex: !!resolveCodex(config.codexPath),
    ffmpeg: executable(config.ffmpegPath, ['ffmpeg']),
    ssh: executable('', ['ssh']),
  };
}

function imageExtension(bytes) {
  if (bytes.length < 32) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    && bytes.toString('ascii', 12, 16) === 'IHDR') return '.png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return '.jpg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return '.webp';
  return null;
}

// All queues, mutable state and file paths belong to one project instance.
export function createWorkbench(projectFile) {
  const { spec, dataDir, state: saved, manifest, reviews } = projectFile;
  const { groups, characters, references, animationSpecVersion } = spec;

  const mediaDir = path.join(dataDir, 'media');
  const renderReview = createReviewRenderer(bone2dDir);
  const styleDir = path.join(dataDir, 'style-references');
  const styleLimit = 8;
  const imageBytes = 8 * 1024 * 1024;
  const uploadBytes = 32 * 1024 * 1024;
  const stateFile = path.join(dataDir, 'state.json');
  const skillDir = path.join(dataDir, 'agent', 'skills');
  const skillFile = (id, kind) => path.join(skillDir, kind === 'bone' ? 'bone' : '', id + '.json');
  const spineSources = makeSpineSources(dataDir, mediaPath);
  // A separate skill session can preview the same locked actors while a legacy
  // workbench owns state.json. It may only publish skill files and new media.
  const skillsOnly = process.env.ANIMSTUDIO_SKILLS_ONLY === '1';
  const poolManifestFile = path.join(mediaDir, manifest.poolId, 'manifest.json');
  const styleCompareManifestFile = path.join(mediaDir, manifest.styleId, 'manifest.json');
  const validPoolTags = new Set(['', ...groups.map(g => g.id), 'drop']);
  const validCompareDecisions = new Set(['', 'after', 'before', 'redo']);
  const groupInfoMap = new Map(groups.map(group => [group.id, group]));

  const initialProject = Object.fromEntries(characters.map(({ id }) => [id, {
    planConfirmed: false, notes: '', selectedId: null, candidates: [], animations: {}, spriteAtlas: null, animationSpecVersion,
  }]));
  const characterMap = new Map(characters.map(character => [character.id, character]));
  const referenceMap = new Map(references.map(reference => [reference.id, reference.path]));

  function restoreProject(id, savedProject) {
    const project = { ...initialProject[id], ...savedProject };
    if (!savedProject || savedProject.animationSpecVersion === animationSpecVersion) return project;
    const { animations, spriteAtlas, animationHistory = [] } = project;
    const history = Object.keys(animations).length || spriteAtlas
      ? [...animationHistory, { version: savedProject.animationSpecVersion || 'legacy', animations, spriteAtlas }]
      : animationHistory;
    return { ...project, animationSpecVersion, animations: {}, spriteAtlas: null, animationHistory: history };
  }

  const savedConfig = readSettings();

  let state = {
    config: {
      ...defaults,
      ...(savedConfig.sshHost || savedConfig.sshKeyPath || process.platform !== 'win32' ? { sshAuth: 'key' } : {}),
      ...savedConfig,
      mode: saved.config?.mode === 'live' ? 'live' : 'demo',
    },
    styleReferences: saved.styleReferences || [],
    project: Object.fromEntries(characters.map(({ id }) => [id, restoreProject(id, saved.project?.[id])])),
    jobs: (saved.jobs || []).map(job => active(job)
      ? { ...job, status: 'failed', message: '工作台关闭时任务中断，请重新提交。', finishedAt: new Date().toISOString() }
      : job),
  };

  function commit(next) {
    if (!skillsOnly) {
      writeJson(stateFile, { ...next, projectId: projectFile.id, config: {mode: next.config.mode} });
    }
    state = next;
  }

  function applyProject(id, project) {
    commit({ ...state, project: { ...state.project, [id]: project } });
  }

  let runtime = detectRuntime(state.config);
  const visibleCharacters = characters.map(({ demoImagePath, demoImagePaths, skillPreset, ...character }) => character);
  const visibleReferences = references.map(({ path: filename, file, ...reference }) => reference);

  function publicState() {
    const { sshPasswordBox, sshKeyPath, ...config } = state.config;
    const sshKeyPathNeedsCorrection = hideInvalidIdentityValue(sshKeyPath);
    return {
      characters: visibleCharacters,
      tower: reviews.tower,
      project: Object.fromEntries(Object.entries(state.project).map(([id, { animationHistory, ...project }]) => {
        const selectedCandidate = project.candidates.find(candidate => candidate.id === project.selectedId) ?? null;
        return [id, { ...project, selectedCandidate, demo: selectedCandidate?.demo ?? false }];
      })),
      jobs: state.jobs.filter(job => !animationJob(job) || job.animationSpecVersion === animationSpecVersion),
      config: {
        ...config,
        sshKeyPath: sshKeyPathNeedsCorrection ? '' : sshKeyPath,
        sshKeyPathNeedsCorrection,
        sshPasswordSaved: hasSshPassword(state.config),
      },
      sshIdentityFiles: localSshIdentityFiles(),
      references: visibleReferences,
      styleReferences: state.styleReferences.map(reference => ({
        id: reference.id, label: reference.label, url: `/style-reference/${reference.id}`,
      })),
      styleLimit,
      maxArtCandidates,
      defaultVideoFps,
      videoFpsOptions,
      spriteAtlas: { defaultFps: defaultExportFps, defaultResolution: atlasResolutions[0], resolutions: atlasResolutions },
      runtime,
    };
  }

  async function uploadStyles(req) {
    const contentType = req.headers['content-type'] || '';
    if (!/^multipart\/form-data\s*;/i.test(contentType)) throw errorWith(415, '请选择要上传的图片。');
    if (Number(req.headers['content-length']) > uploadBytes) throw errorWith(413, '单次上传最多 32 MB。');
    const chunks = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > uploadBytes) throw errorWith(413, '单次上传最多 32 MB。');
      chunks.push(chunk);
    }
    let form;
    try {
      form = await new Response(Buffer.concat(chunks), { headers: { 'Content-Type': contentType } }).formData();
    } catch {
      throw errorWith(400, '图片上传格式有误。');
    }
    const files = form.getAll('images');
    if (!files.length || files.length > styleLimit) throw errorWith(400, `请选择 1–${styleLimit} 张图片。`);
    const additions = new Map();
    for (const file of files) {
      if (!(file instanceof File) || file.size < 1 || file.size > imageBytes) {
        throw errorWith(400, '每张参考图需小于或等于 8 MB。');
      }
      const bytes = Buffer.from(await file.arrayBuffer());
      const ext = imageExtension(bytes);
      if (!ext) throw errorWith(415, '画风参考图支持 PNG、JPG 和 WebP。');
      const id = createHash('sha256').update(bytes).digest('hex');
      const label = file.name.split(/[/\\]/).at(-1).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 180) || '画风参考图';
      if (!additions.has(id)) additions.set(id, { id, ext, label, bytes });
    }
    const pending = [...additions.values()].filter(({ id }) => !state.styleReferences.some(reference => reference.id === id));
    if (state.styleReferences.length + pending.length > styleLimit) {
      throw errorWith(400, `最多设置 ${styleLimit} 张画风参考图，请先移除部分图片。`);
    }
    mkdirSync(styleDir, { recursive: true });
    const added = pending.map(({ bytes, ...reference }) => {
      const target = stylePath(reference);
      if (!existsSync(target)) writeFileSync(target, bytes);
      return reference;
    });
    if (added.length) commit({ ...state, styleReferences: [...state.styleReferences, ...added] });
  }

  function stylePath({ id, ext }) {
    return inside(styleDir, id + ext);
  }

  function mediaUrl(file) {
    const relative = path.relative(mediaDir, file);
    inside(mediaDir, relative);
    return '/media/' + relative.split(path.sep).map(encodeURIComponent).join('/');
  }

  function mediaPath(url) {
    return inside(mediaDir, url.slice('/media/'.length).split('/').map(decodeURIComponent).join(path.sep));
  }

  function getCharacter(id) {
    const character = characterMap.get(id);
    if (!character) throw errorWith(404, '该角色不存在。');
    return character;
  }

  function getAction(character, id) {
    const action = character.actions.find(action => action.id === id);
    if (!action) throw errorWith(404, '该动作不存在。');
    return action;
  }

  function cleanConfig(input) {
    const config = { ...state.config };
    for (const [key, value] of Object.entries(input)) {
      if (!Object.hasOwn(defaults, key)) continue;
      if (key === 'mode') {
        if (value !== 'demo' && value !== 'live') throw errorWith(400, '请选择演示或正式模式。');
        config.mode = value;
      } else if (key === 'sshAuth') {
        if (value !== 'password' && value !== 'key') throw errorWith(400, '请选择 SSH 密码或密钥登录。');
        config.sshAuth = value;
      } else if (key === 'sshPort') {
        const port = Number(value);
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw errorWith(400, 'SSH 端口应在 1–65535 之间。');
        config.sshPort = port;
      } else {
        if (typeof value !== 'string' || value.length > 2000 || /[\r\n\0]/.test(value)) {
          throw errorWith(400, '设置字段格式有误。');
        }
        config[key] = value.trim();
        if (key === 'codexModel' && config[key] && !/^[a-z0-9][a-z0-9._-]{0,99}$/i.test(config[key])) {
          throw errorWith(400, 'Codex 模型 ID 只能包含英文字母、数字、点、下划线和连字符。');
        }
      }
    }
    if (config.sshAuth === 'key' && Object.hasOwn(input, 'sshKeyPath')) {
      try { config.sshKeyPath = resolveSshIdentity(config.sshKeyPath); }
      catch (error) { throw errorWith(400, error.message); }
    }
    const password = input.sshPassword;
    if (password !== undefined && password !== '') {
      if (typeof password !== 'string' || /[\r\n\0]/.test(password) || Buffer.byteLength(password) > 768) {
        throw errorWith(400, 'SSH 密码最多 768 字节，不能包含换行。');
      }
      if (config.sshAuth !== 'password' || !config.sshHost || !config.sshUser) {
        throw errorWith(400, '请先选择密码登录，并填写 SSH 主机与用户名。');
      }
      try {
        config.sshPasswordBox = protectSshPassword(config, password);
        if (hideInvalidIdentityValue(config.sshKeyPath)) config.sshKeyPath = '';
      }
      catch (error) { throw errorWith(400, error.message); }
    }
    return config;
  }

  function updateCharacter(character, input) {
    const { id } = character;
    const project = { ...state.project[id] };
    if (state.jobs.some(job => job.characterId === id && active(job))) {
      throw errorWith(409, '该角色正在处理任务，请等任务结束后再修改。');
    }
    if (Object.hasOwn(input, 'planConfirmed')) {
      if (typeof input.planConfirmed !== 'boolean') throw errorWith(400, '规划状态有误。');
      if (!input.planConfirmed && project.selectedId) throw errorWith(409, '该角色已有锁定原画。');
      project.planConfirmed = input.planConfirmed;
    }
    if (Object.hasOwn(input, 'notes')) {
      if (typeof input.notes !== 'string' || input.notes.length > 2000) throw errorWith(400, '备注最多 2000 字。');
      project.notes = input.notes.trim();
    }
    if (Object.hasOwn(input, 'selectedId')) {
      if (!project.planConfirmed) throw errorWith(409, '请先确认角色规划。');
      if (!project.candidates.some(candidate => candidate.id === input.selectedId)) {
        throw errorWith(400, '请从当前角色的候选原画中选择。');
      }
      if (project.selectedId !== input.selectedId) {
        project.selectedId = input.selectedId;
        project.animations = {};
        project.spriteAtlas = null;
      }
    }
    applyProject(id, project);
  }

  const queue = [];
  const running = new Set();
  const maxParallelJobs = 2;

  function jobGroup(job) {
    return job.characterId ?? job.type;
  }

  function enqueue(spec, work) {
    const job = {
      id: randomUUID(), ...spec, status: 'queued', progress: 0, message: '排队中',
      ...(animationJob(spec) ? { animationSpecVersion } : {}),
      createdAt: new Date().toISOString(),
    };
    // Preserve active jobs if a long-running generation causes the history to grow.
    const jobs = [job, ...state.jobs.filter(active), ...state.jobs.filter(job => !active(job)).slice(0, 49)];
    commit({ ...state, jobs });
    queue.push({ job, work, config: { ...state.config } });
    setImmediate(drain);
    return job;
  }

  function updateJob(id, fields, project = state.project) {
    commit({ ...state, project, jobs: state.jobs.map(job => job.id === id ? { ...job, ...fields } : job) });
  }

  function drain() {
    while (running.size < maxParallelJobs) {
      const next = queue.findIndex(({ job }) => !running.has(jobGroup(job)));
      if (next === -1) return;
      const [entry] = queue.splice(next, 1);
      const group = jobGroup(entry.job);
      running.add(group);
      runJob(entry).catch(console.error).finally(() => {
        running.delete(group);
        drain();
      });
    }
  }

  async function runJob({ job, work, config }) {
    const update = (progress, message) => updateJob(job.id, { progress, message });
    try {
      updateJob(job.id, { status: 'running', message: '处理中' });
      const outcome = await work({
        config, jobId: job.id, update, outputDir: path.join(mediaDir, job.id),
      });
      const project = outcome.updateCharacter ? {
        ...state.project,
        [job.characterId]: outcome.updateCharacter(state.project[job.characterId]),
      } : state.project;
      if (outcome.updateSkill) writeSkill(job.characterId, job.skillSource, outcome.updateSkill);
      updateJob(job.id, {
        status: 'completed', progress: 100, message: outcome.message,
        finishedAt: new Date().toISOString(),
      }, project);
    } catch (error) {
      updateJob(job.id, {
        status: 'failed', message: String(error.message || error).slice(0, 3500),
        finishedAt: new Date().toISOString(),
      });
    }
  }

  function workingCharacter(character) {
    return { ...character, extraNotes: state.project[character.id].notes };
  }

  function refreshActors() {
    if (!skillsOnly || !existsSync(stateFile)) return;
    const latest = JSON.parse(readFileSync(stateFile, 'utf8'));
    state.project = Object.fromEntries(characters.map(({ id }) => [id, restoreProject(id, latest.project?.[id])]));
    state.config = { ...defaults, ...readSettings(), mode: latest.config?.mode === 'live' ? 'live' : 'demo' };
  }

  function readSkill(id, kind) {
    const file = skillFile(id, kind);
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  }

  function writeSkill(id, kind, change) {
    const file = skillFile(id, kind);
    mkdirSync(path.dirname(file), { recursive: true });
    const lock = file + '.lock';
    try {
      writeFileSync(lock, String(process.pid), { flag: 'wx' });
    } catch (error) {
      if (error.code === 'EEXIST') throw errorWith(409, '该角色正在保存技能，请稍后重试。');
      throw error;
    }
    try {
      refreshActors();
      writeJson(file, change(readSkill(id, kind)));
    } finally {
      unlinkSync(lock);
    }
  }

  function carrier(character, kind, workflow) {
    const { id } = character;
    const rig = kind === 'bone' ? (workflow?.bone[id] ?? readBoneWorkflow(id, dataDir)).rig : null;
    return spineSources(character, state.project[id], rig, kind);
  }

  function currentSkill(character, kind, workflow) {
    const { id } = character;
    const saved = readSkill(id, kind);
    const spine = kind ? carrier(character, kind, workflow).source : undefined;
    const seed = kind === 'bone' && !saved.plan ? readSkill(id, 'sequence') : undefined;
    return skillView(character, state.project[id], saved, spine, seed);
  }

  function checkSkillInput(character, input, kind) {
    const view = currentSkill(character, kind);
    if (view.revision !== input.revision || view.source.key !== input.sourceKey) {
      throw errorWith(409, '方案或攻击版本已更新，请读取最新配置后重试。');
    }
    if (!view.source.ready) throw errorWith(409, view.source.message || '请先确认攻击动作并导出角色图集。');
    return view;
  }

  function changeSkill(character, command, input, kind) {
    const id = character.id;
    const verify = () => checkSkillInput(character, input, kind);
    const view = verify();
    if (state.jobs.some(job => job.characterId === id && active(job))) throw errorWith(409, '该角色还有任务在处理。');
    const save = (plan, assets, stageAssets = view.stageAssets) => {
      const previous = readSkill(id, kind);
      const video = kind === 'sequence' && attackSource(character, state.project[id]);
      return {
        ...(video ? sequenceSave(plan, carrier(character, kind), video) : { plan }),
        ...(kind && { carrierKey: view.source.key }), ...(previous.title && { title: previous.title }),
        ...(previous.recommended && { recommended: previous.recommended }),
        assets, stageAssets, sourceKey: video ? video.key : view.source.key,
        revision: view.revision + 1, savedAt: new Date().toISOString(),
      };
    };
    if (command === 'save') {
      const plan = validatePlan(input.plan, view.source);
      const chosen = (stage, assetId) => {
        const assets = [...versions(view, stage)];
        if (!assetId) return assets;
        const index = assets.findIndex(item => item.id === assetId && samePixels(stagePlan(plan, stage), item.plan));
        if (index < 0) throw errorWith(400, '该素材版本与当前方案不匹配。');
        assets.unshift(...assets.splice(index, 1));
        return assets;
      };
      const assets = chosen('main', input.assetId);
      const stageAssets = Object.fromEntries(Object.keys(stages).filter(k => k !== 'main').map(k => [k, chosen(k, input.stageIds?.[k])]));
      writeSkill(id, kind, () => {
        verify();
        return save(plan, assets, stageAssets);
      });
      return currentSkill(character, kind);
    }
    if (command === 'plan') {
      const feedback = input.feedback ?? '';
      if (typeof feedback !== 'string' || feedback.length > 400) throw errorWith(400, '调整要求最多 400 字。');
      const plan = validatePlan(input.plan ?? view.plan, view.source);
      return enqueue({ type: 'skill-plan', characterId: id, skillSource: kind }, async ({ config, update, jobId }) => {
        verify();
        const sprite = state.project[id].spriteAtlas;
        const proposal = await planSkillWithAI({
          config, character, view: { ...view, plan }, feedback, update,
          ...(kind ? { carrier: carrier(character, kind) }
            : { atlas: mediaPath(sprite.atlasUrl), attack: sprite.layout.actions.find(a => a.id === 'attack') }),
        });
        return {
          message: 'AI 方案已就绪，可先预演再保存。',
          updateSkill: previous => {
            verify();
            return { ...previous, suggestion: { id: jobId, sourceKey: view.source.key, plan: proposal } };
          },
        };
      });
    }
    if (view.stale) throw errorWith(409, '攻击版本已变化，请检查触发位置并重新保存。');
    const plan = validatePlan(view.plan, view.source);
    if (plan.mode === 'none') throw errorWith(400, '无特效的普通攻击无需生成素材。');
    const stage = input.stage ?? primaryStage(plan);
    if (typeof stage !== 'string' || !Object.hasOwn(stages, stage)) throw errorWith(400, '请选择有效的特效阶段。');
    const spec = stagePlan(plan, stage);
    if (!spec) throw errorWith(400, '该普攻没有启用这段特效。');
    const extract = command === 'extract';
    const original = extract && versions(view, stage).find(item => item.id === input.assetId
      && item.plan.motif === spec.motif && item.plan.prompt === spec.prompt);
    if (extract && !original?.videoUrl) throw errorWith(409, '请先选择造型、提示词一致的 H3 素材版本。');
    if (!extract && (state.config.mode !== 'live' || !state.config.remoteCommand || !state.config.sshHost)) {
      throw errorWith(409, '请先在原工具页配置 H3 并启用真实生成。');
    }
    return enqueue({ type: extract ? 'skill-extract' : 'skill-generate', characterId: id, stage, skillSource: kind }, async context => {
      verify();
      const asset = await generateSkillEffect({ ...context, character, plan: spec,
        sourceVideo: original ? mediaPath(original.videoUrl) : null });
      if (original) asset.sourceId = original.id;
      return {
        message: `已生成 ${spec.frames} 帧${plan.mode === 'direct' ? '喷射' : stages[stage]}素材。`,
        updateSkill: () => {
          verify();
          const history = [asset, ...versions(view, stage)].slice(0, 6);
          return stage === 'main' ? save(plan, history)
            : save(plan, view.assets, { ...view.stageAssets, [stage]: history });
        },
      };
    });
  }

  function spineFiles(character, item) {
    const { packet, pages, actor } = item;
    return {
      [character.id + '.json']: Buffer.from(JSON.stringify(packet.skeleton)),
      [character.id + '.atlas']: Buffer.from(packet.atlas),
      ...Object.fromEntries(actor.atlas.pages.map((page, i) => [page.name, readFileSync(pages[i])])),
    };
  }

  function sendZip(res, files, name) {
    const bytes = zipSync(files, { level: 0 });
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="' + name + '.zip"', 'Cache-Control': 'no-store' });
    res.end(bytes);
  }

  async function downloadSkills(res, kind, includeActors, only) {
    const files = {};
    const items = [];
    const snapshot = (only ? [getCharacter(only)] : characters).map(character => [
      character, currentSkill(character, kind), includeActors && carrier(character, kind),
    ]);
    for (const [character, view, actor] of snapshot) {
      const item = exportSkill(character, view);
      if (!item.ready) throw errorWith(409, `${character.name} 的普攻尚未就绪，请检查图集、方案或特效素材。`);
      if (actor) {
        const folder = character.id + '/spine/';
        item.spine.skeleton = folder + character.id + '.json';
        item.spine.atlas = folder + character.id + '.atlas';
        for (const [file, bytes] of Object.entries(spineFiles(character, actor))) files[folder + file] = bytes;
      }
      for (const stage of Object.keys(stages)) {
        if (!stagePlan(view.plan, stage)) continue;
        const effect = stage === 'main' ? item.effect : item.effect?.[stage];
        if (!effect) continue;
        const stem = stage === 'main' ? 'effect' : stage;
        const atlas = await readFile(mediaPath(effect.atlas));
        const manifest = JSON.parse(await readFile(mediaPath(effect.manifest), 'utf8'));
        effect.atlas = character.id + '/' + stem + '.png';
        effect.manifest = character.id + '/' + stem + '.json';
        files[effect.atlas] = atlas;
        manifest.image = stem + '.png';
        manifest.fps = effect.fps;
        for (const frame of manifest.frames) delete frame.png;
        files[effect.manifest] = Buffer.from(JSON.stringify(manifest, null, 2));
      }
      items.push(item);
    }
    files['skills.json'] = Buffer.from(JSON.stringify({ version: kind ? 3 : 2, source: kind || undefined, skills: items }, null, 2));
    sendZip(res, files, (only || 'normal-attacks') + (kind ? '-' + kind : ''));
  }

  function startArt(character, input) {
    const project = state.project[character.id];
    if (!project.planConfirmed) throw errorWith(409, '请先确认角色规划。');
    const count = input.count === undefined ? maxArtCandidates : input.count;
    if (!Number.isInteger(count) || count < 1 || count > maxArtCandidates) {
      throw errorWith(400, `候选数量应是 1–${maxArtCandidates} 的整数。`);
    }
    if (state.jobs.some(job => job.type === 'art' && job.characterId === character.id && active(job))) {
      throw errorWith(409, '该角色已有原画任务。');
    }
    if (state.config.mode === 'live' && !runtime.codex) throw errorWith(409, '请先在连接设置里配置本机 Codex。');
    const planned = workingCharacter(character);
    const styleReferences = state.styleReferences.map(reference => ({ ...reference, path: stylePath(reference) }));
    return enqueue({ type: 'art', characterId: character.id, count, produced: 0 }, async params => {
      let produced = 0;
      function onCandidate(file, index) {
        if (index !== produced || produced >= count) throw new Error('返回的候选原画顺序有误。');
        const current = state.project[character.id];
        const candidate = {
          id: `${params.jobId}-${index + 1}`, url: mediaUrl(file), demo: params.config.mode === 'demo',
          createdAt: new Date().toISOString(),
        };
        const next = produced + 1;
        updateJob(params.jobId, {
          produced: next,
          progress: Math.round(8 + next / count * 84),
          message: `已保存候选原画 ${next}/${count}`,
        }, { ...state.project, [character.id]: { ...current, candidates: [...current.candidates, candidate] } });
        produced = next;
      }
      const files = await runArt({
        ...params, character: planned, count, references, styleReferences, onCandidate,
      });
      if (produced !== count || files.length !== count || new Set(files).size !== count) {
        throw new Error('返回的候选原画数量与任务设置不符。');
      }
      return { message: `已准备 ${produced} 张候选原画` };
    });
  }

  function hasConflictingAnimationJob(characterId, actionId) {
    return state.jobs.some(job => job.characterId === characterId && active(job)
      && (job.action === actionId || (job.type === 'export' && !job.action)));
  }

  function startAnimation(character, input) {
    const action = getAction(character, input.action);
    const videoFps = input.fps === undefined ? defaultVideoFps : input.fps;
    if (!videoFpsOptions.includes(videoFps)) throw errorWith(400, '生成视频帧率请选择 24 FPS 或 30 FPS。');
    if (input.feedback !== undefined && (typeof input.feedback !== 'string' || input.feedback.length > 2000)) {
      throw errorWith(400, '修改意见最多 2000 字。');
    }
    const feedback = input.feedback?.trim();
    const project = state.project[character.id];
    if (input.replaceId !== undefined && input.replaceId !== project.animations[action.id]?.id) {
      throw errorWith(409, '该动作已更新，请重新预览当前视频后再生成。');
    }
    const candidate = project.candidates.find(candidate => candidate.id === project.selectedId);
    if (!candidate) throw errorWith(409, '请先锁定一张原画。');
    if (state.config.mode === 'live') {
      if (candidate.demo) throw errorWith(409, '当前锁定的是演示图。请先生成并锁定一张正式原画。');
      if (!state.config.sshHost || !state.config.sshUser) throw errorWith(409, '请先填写 SSH 主机和登录用户名。');
      if (state.config.sshAuth === 'password' && !hasSshPassword(state.config)) {
        throw errorWith(409, '请先保存当前 SSH 主机的登录密码。');
      }
      if (!state.config.remoteCommand) throw errorWith(409, '还需配置远程 H3 启动程序。SSH 登录信息只用于连接服务器。');
      if (!runtime.ffmpeg) throw errorWith(409, '请先在连接设置里配置 FFmpeg。');
    }
    if (hasConflictingAnimationJob(character.id, action.id)) {
      throw errorWith(409, '该动作已有生成任务。');
    }
    const requestedAction = feedback ? {
      ...action, prompt: `${action.prompt}\n本次生成的修改意见（相应动作细节按此调整）：\n${feedback}`,
    } : action;
    return enqueue({ type: 'animation', characterId: character.id, action: action.id, fps: videoFps, feedback, replaceId: input.replaceId }, async params => {
      const output = await runVideo({
        ...params, character, action: requestedAction, videoFps, sourceImage: mediaPath(candidate.url),
      });
      const animation = {
        id: params.jobId, sourceId: candidate.id, demo: params.config.mode === 'demo', approved: false,
        videoUrl: mediaUrl(output.videoPath), videoFps: output.videoFps, frames: [],
        loop: output.loop, feedback,
        originalVideoUrl: output.originalVideoPath && mediaUrl(output.originalVideoPath),
        createdAt: new Date().toISOString(),
      };
      return {
        message: `${action.label}视频已生成（${output.videoFps} FPS），等待确认`,
        updateCharacter: current => ({
          ...current, spriteAtlas: null, animations: { ...current.animations, [action.id]: animation },
        }),
      };
    });
  }

  function startLoopRepair(character, action, input) {
    const result = state.project[character.id].animations[action.id];
    if (!result?.videoUrl || input.id !== result.id) throw errorWith(409, `请先打开当前版本的${action.label}视频。`);
    if (result.loop) throw errorWith(409, '该视频已检查循环接缝。');
    if (!runtime.ffmpeg) throw errorWith(409, '请先在连接设置里配置 FFmpeg。');
    if (hasConflictingAnimationJob(character.id, action.id)) {
      throw errorWith(409, `${action.label}动作已有正在处理的任务。`);
    }
    return enqueue({
      type: 'animation', operation: 'loop', characterId: character.id, action: action.id,
    }, async params => {
      const videoPath = mediaPath(result.videoUrl);
      const output = await repairVideoLoop({ ...params, actionId: action.id, videoPath });
      const changed = output.videoPath !== videoPath;
      const animation = changed ? {
        id: params.jobId, sourceId: result.sourceId, demo: result.demo, approved: false,
        videoUrl: mediaUrl(output.videoPath), videoFps: output.videoFps, frames: [],
        originalVideoUrl: result.originalVideoUrl || result.videoUrl, loop: output.loop, feedback: result.feedback,
        createdAt: new Date().toISOString(),
      } : { ...result, loop: output.loop };
      return {
        message: changed ? `${action.label}循环首尾已对齐，等待确认`
          : output.loop.status === 'smooth' ? '原视频的循环接缝已通过检查' : '未找到可靠的循环接缝，已保留原视频',
        updateCharacter: current => ({
          ...current, spriteAtlas: changed ? null : current.spriteAtlas, animations: { ...current.animations, [action.id]: animation },
        }),
      };
    });
  }

  function startFrameEdit(character, action, input) {
    const result = state.project[character.id].animations[action.id];
    if (!result?.videoUrl || input.id !== result.id) throw errorWith(409, '动作视频已更新，请重新打开逐帧编辑。');
    if (!runtime.ffmpeg) throw errorWith(409, '请先在连接设置中配置本机 FFmpeg。');
    if (hasConflictingAnimationJob(character.id, action.id)) throw errorWith(409, '该动作已有正在处理的任务。');
    const { edits } = input;
    const validStroke = stroke => Array.isArray(stroke) && stroke.length >= 3 && stroke.length % 2 === 1
      && stroke.length <= 1201 && Number.isInteger(stroke[0]) && stroke[0] >= 1 && stroke[0] <= 128
      && stroke.slice(1).every(value => Number.isInteger(value) && value >= 0 && value < 4096);
    if (!Array.isArray(edits) || !edits.length || edits.length > 240 || !edits.every(edit => edit
      && Number.isInteger(edit.frame) && edit.frame >= 0 && edit.frame < 240
      && Array.isArray(edit.strokes) && edit.strokes.length > 0 && edit.strokes.every(validStroke))
      || new Set(edits.map(edit => edit.frame)).size !== edits.length) {
      throw errorWith(400, '逐帧擦除的数据无效。');
    }
    return enqueue({ type: 'animation', operation: 'edit', characterId: character.id, action: action.id }, async params => {
      const output = await eraseVideoFrames({ ...params, edits, videoPath: mediaPath(result.videoUrl), anchored: result.loop?.status === 'anchored' });
      const { frames, gifUrl, zipUrl, exportFps, loopPreview, ...previous } = result;
      const animation = {
        ...previous, id: params.jobId, approved: false, frames: [], videoUrl: mediaUrl(output.videoPath),
        videoFps: output.videoFps, originalVideoUrl: result.originalVideoUrl || result.videoUrl,
        createdAt: new Date().toISOString(),
      };
      return { message: `${action.label}逐帧擦除已保存，等待确认`, updateCharacter: current => ({
        ...current, spriteAtlas: null, animations: { ...current.animations, [action.id]: animation },
      }) };
    });
  }

  function exportSettings(character, input, previewOnly = false) {
    const resolution = input.resolution ?? atlasResolutions[0];
    if (!atlasResolutions.includes(resolution)) throw errorWith(400, '精灵图分辨率请选择 1K、2K 或 4K。');
    const fps = input.fps === undefined ? defaultExportFps : input.fps;
    if (!Number.isInteger(fps) || fps < 1 || fps > 60) throw errorWith(400, '导出帧率应是 1–60 的整数。');
    if (!runtime.ffmpeg) throw errorWith(409, '请先在连接设置里配置 FFmpeg。');
    if (state.jobs.some(job => job.characterId === character.id && active(job) && ['animation', 'export'].includes(job.type))) {
      throw errorWith(409, '该角色已有视频或导出任务，请等待完成。');
    }
    const project = state.project[character.id];
    const videos = Object.fromEntries(character.actions.map(action => {
      const result = project.animations[action.id];
      if (previewOnly) {
        if (!result?.videoUrl || result.sourceId !== project.selectedId) throw errorWith(409, `请先生成${action.label}视频。`);
      } else if (!result?.approved || !result.videoUrl) {
        throw errorWith(409, `请先确认${action.label}视频。`);
      }
      if (input.videos?.[action.id] !== result.id) throw errorWith(409, `${action.label}视频版本已更新，请重新确认后导出。`);
      return [action.id, {
        videoPath: mediaPath(result.videoUrl),
        anchored: result.loop?.status === 'anchored',
        impactFrame: result.impactFrame,
      }];
    }));
    return { resolution, fps, videos };
  }

  async function previewExport(character, query, res) {
    const { resolution, fps, videos } = exportSettings(character, {
      resolution: Number(query.get('resolution')),
      fps: Number(query.get('fps')),
      videos: Object.fromEntries(character.actions.map(({ id }) => [id, query.get(id)])),
    }, true);
    const config = { ...state.config };
    const outputDir = await mkdtemp(path.join(dataDir, '.atlas-preview-'));
    const update = () => {
      if (res.destroyed) throw errorWith(499, '贴图预览已关闭。');
    };
    try {
      const { atlasPath } = await exportCharacterAtlas({
        config, character, videos, resolution, fps, outputDir, update, previewOnly: true,
      });
      if (res.destroyed) return;
      const image = await readFile(atlasPath);
      if (res.destroyed) return;
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': image.length, 'Cache-Control': 'no-store' });
      res.end(image);
    } catch (error) {
      if (!res.destroyed) throw error;
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  }

  function startExport(character, input) {
    const { resolution, fps, videos } = exportSettings(character, input);
    return enqueue({ type: 'export', characterId: character.id, resolution, fps }, async params => {
      const output = await exportCharacterAtlas({ ...params, character, videos, resolution, fps });
      const exportedAt = new Date().toISOString();
      const spriteAtlas = {
        resolution, fps, layout: output.layout, atlasUrl: mediaUrl(output.atlasPath),
        manifestUrl: mediaUrl(output.manifestPath), zipUrl: mediaUrl(output.zipPath), createdAt: exportedAt,
      };
      const updateCharacter = current => {
        const animations = { ...current.animations };
        for (const sequence of output.sequences) {
          const { sheetUrl, zipUrl, ...result } = animations[sequence.id];
          animations[sequence.id] = {
            ...result, exportFps: sequence.fps, frames: sequence.frames.map(mediaUrl),
            gifUrl: mediaUrl(sequence.gifPath), exportedAt,
          };
        }
        return { ...current, spriteAtlas, animations };
      };
      return {
        message: `已导出 ${output.layout.totalFrames} 张透明帧和一张 ${resolution} × ${resolution} 精灵图`,
        updateCharacter,
      };
    });
  }

  function readPoolManifest() {
    if (!existsSync(poolManifestFile)) {
      return { poolUuid: manifest.poolId, total: 0, items: {}, rejectedSources: {}, approvedSources: {} };
    }
    const raw = JSON.parse(readFileSync(poolManifestFile, 'utf8'));
    return {
      poolUuid: raw.poolUuid || manifest.poolId,
      total: Number(raw.total) || Object.keys(raw.items || {}).length,
      items: raw.items && typeof raw.items === 'object' ? raw.items : {},
      rejectedSources: raw.rejectedSources && typeof raw.rejectedSources === 'object' ? raw.rejectedSources : {},
      approvedSources: raw.approvedSources && typeof raw.approvedSources === 'object' ? raw.approvedSources : {},
    };
  }

  function writePoolManifest(next) {
    mkdirSync(path.dirname(poolManifestFile), { recursive: true });
    writeJson(poolManifestFile, next);
  }

  function rosterLookupBySource() {
    const map = Object.create(null);
    const groupSlots = new Map();
    for (const character of visibleCharacters) {
      const slot = (groupSlots.get(character.groupId) || 0) + 1;
      groupSlots.set(character.groupId, slot);
      if (!character.sourceTag) continue;
      map[character.sourceTag] = {
        id: character.id,
        name: character.name,
        role: character.role,
        groupId: character.groupId,
        groupShort: character.groupShort,
        slotIndex: slot,
        artApproved: Boolean(character.artApproved),
      };
    }
    return map;
  }

  function publicPoolState() {
    const raw = readPoolManifest();
    const rosterBySource = rosterLookupBySource();
    const rejectedSources = { ...raw.rejectedSources };
    const approvedSources = { ...raw.approvedSources };
    const items = {};
    for (const [id, item] of Object.entries(raw.items)) {
      const sourceTag = `pool:${id}`;
      const rawRoster = rosterBySource[sourceTag] || null;
      const rawCuration = typeof item.curation === 'string' ? item.curation : '';
      const manualGroup = groupInfoMap.has(rawCuration) ? rawCuration : '';
      const deprecated = rawCuration === 'drop' || Boolean(rejectedSources[sourceTag]);
      if (deprecated) rejectedSources[sourceTag] = true;
      const isApproved = !deprecated && Boolean(rawRoster?.artApproved || approvedSources[sourceTag] || manualGroup);
      if (isApproved && manualGroup) approvedSources[sourceTag] = true;
      const targetGroup = manualGroup ? groupInfoMap.get(manualGroup) : null;
      const roster = rawRoster
        ? {
          ...rawRoster,
          groupId: targetGroup ? targetGroup.id : rawRoster.groupId,
          groupShort: targetGroup ? targetGroup.short : rawRoster.groupShort,
          artApproved: isApproved,
        }
        : null;
      const poolGroup = !deprecated && !roster && targetGroup ? targetGroup : null;
      const effectiveState = deprecated
        ? 'drop'
        : isApproved
          ? 'approved'
          : roster
            ? 'new'
            : 'available';
      const effectiveTag = deprecated ? 'drop' : (manualGroup || roster?.groupId || '');
      items[id] = {
        ...item,
        curation: rawCuration,
        deprecated,
        artApproved: isApproved,
        roster,
        poolSelection: poolGroup ? { groupId: poolGroup.id, groupShort: poolGroup.short, artApproved: true } : null,
        effectiveState,
        effectiveTag,
      };
    }
    const refs = references.map(({file,id,label,url}) => {
      const sourceTag = `ref:${file}`;
      const roster = rosterBySource[sourceTag] || null;
      const deprecated = Boolean(rejectedSources[sourceTag]);
      const artApproved = !deprecated && Boolean(roster?.artApproved || approvedSources[sourceTag]);
      return { file, id, label, url, sourceTag, roster, deprecated, artApproved };
    });
    return {
      poolUuid: raw.poolUuid,
      total: raw.total,
      groups, title: reviews.poolTitle, batches: reviews.batches, batchSize: reviews.batchSize, tagColors: reviews.tagColors,
      items,
      refs,
      rejectedSources,
      approvedSources,
      rosterBySource,
    };
  }

  function updatePoolCuration(input) {
    const raw = readPoolManifest();
    const items = { ...raw.items };
    const rejectedSources = { ...raw.rejectedSources };
    const approvedSources = { ...raw.approvedSources };

    let sourceTag = typeof input.sourceTag === 'string' ? input.sourceTag.trim() : '';
    let poolId = typeof input.poolId === 'string' ? input.poolId.trim() : '';
    if (!poolId && sourceTag.startsWith('pool:')) poolId = sourceTag.slice(5);
    if (!sourceTag && poolId) sourceTag = `pool:${poolId}`;
    if (!sourceTag && !poolId) throw errorWith(400, '缺少候选图或角色来源标识。');

    const action = typeof input.action === 'string' ? input.action.trim() : '';
    if (!['drop', 'restore', 'tag', 'approve', 'unapprove'].includes(action)) throw errorWith(400, '无效的筛选操作。');

    if (poolId) {
      if (!items[poolId]) throw errorWith(404, `候选池中不存在 ${poolId}。`);
      const current = { ...items[poolId] };
      if (action === 'drop') {
        current.curation = 'drop';
        rejectedSources[sourceTag] = true;
        delete approvedSources[sourceTag];
      } else if (action === 'restore') {
        if (current.curation === 'drop') current.curation = '';
        delete rejectedSources[sourceTag];
      } else if (action === 'approve') {
        if (current.curation === 'drop') current.curation = '';
        delete rejectedSources[sourceTag];
        approvedSources[sourceTag] = true;
      } else if (action === 'unapprove') {
        delete approvedSources[sourceTag];
      } else {
        const tag = typeof input.tag === 'string' ? input.tag.trim() : '';
        if (!validPoolTags.has(tag)) throw errorWith(400, '无效的分组标记。');
        current.curation = tag;
        if (tag === 'drop') {
          rejectedSources[sourceTag] = true;
          delete approvedSources[sourceTag];
        } else if (groupInfoMap.has(tag)) {
          delete rejectedSources[sourceTag];
          approvedSources[sourceTag] = true;
        } else {
          delete rejectedSources[sourceTag];
          delete approvedSources[sourceTag];
        }
      }
      items[poolId] = current;
    } else {
      if (action === 'drop') {
        rejectedSources[sourceTag] = true;
        delete approvedSources[sourceTag];
      } else if (action === 'restore') {
        delete rejectedSources[sourceTag];
      } else if (action === 'approve') {
        delete rejectedSources[sourceTag];
        approvedSources[sourceTag] = true;
      } else if (action === 'unapprove') {
        delete approvedSources[sourceTag];
      } else {
        throw errorWith(400, '非候选池图片仅支持通过、淘汰或恢复。');
      }
    }

    writePoolManifest({ ...raw, items, rejectedSources, approvedSources });
    return publicPoolState();
  }

  function buildWorkflowPayload(includePool = false, kind = null) {
    const { characters: baseCharacters, project, jobs, config } = publicState();
    const pool = publicPoolState();
    const workflow = workflowStatus(baseCharacters, dataDir);
    if (kind === 'auto') kind = baseCharacters.some(c => workflow.bone[c.id]?.rig) ? 'bone' : 'sequence';
    const existingSources = new Set();

    const mergedCharacters = baseCharacters.map(character => {
      if (character.sourceTag) existingSources.add(character.sourceTag);
      const poolId = character.sourceTag?.startsWith('pool:') ? character.sourceTag.slice(5) : '';
      const poolItem = poolId ? pool.items[poolId] : null;
      const rejected = Boolean(pool.rejectedSources[character.sourceTag]);
      const approved = !rejected && Boolean(character.artApproved || pool.approvedSources[character.sourceTag] || poolItem?.artApproved);
      const overrideGroup = includePool && poolItem && !rejected && groupInfoMap.has(poolItem.curation)
        ? groupInfoMap.get(poolItem.curation)
        : null;
      return {
        ...character,
        ...(overrideGroup ? {
          groupId: overrideGroup.id,
          groupName: overrideGroup.name,
          groupShort: overrideGroup.short,
          shieldType: overrideGroup.shield,
        } : {}),
        artApproved: approved,
      };
    });

    if (includePool) {
      const picked = Object.values(pool.items)
        .filter(item => !item.deprecated && item.poolSelection && !existingSources.has(`pool:${item.id}`))
        .sort((a, b) => a.index - b.index);

      for (const item of picked) {
        const group = groupInfoMap.get(item.poolSelection.groupId);
        if (!group) continue;
        const cid = `pool_${item.id}`;
        mergedCharacters.push({
          id: cid,
          code: group.id,
          groupId: group.id,
          groupName: group.name,
          groupShort: group.short,
          shieldType: group.shield,
          scaleKey: 'poolPick',
          sourceTag: `pool:${item.id}`,
          artApproved: true,
          poolPick: true,
          directRefFile: null,
          name: `池选 #${String(item.index).padStart(2, '0')} (${item.id})`,
          role: '候选池自选',
          brief: item.seed || '在候选池手动选入该分组',
          detail: item.seed || '',
          referenceIds: [],
          prompt: '',
          actions: [],
        });
        workflow.bone[cid] = {
          concept: {
            id: item.id,
            url: item.url,
            width: 1254,
            height: 1254,
            source: '候选池自选',
            createdAt: item.updatedAt || null,
          },
          parts: null,
          rig: null,
          job: null,
          history: [],
        };
      }
    }

    return {
      characters: mergedCharacters,
      artSubtitle: reviews.artSubtitle,
      galleryColors: reviews.galleryColors,
      project,
      jobs,
      skills: Object.fromEntries(characters.map(character => [character.id, currentSkill(character, kind, workflow)])),
      skillSource: kind,
      skillsOnly,
      skillTools: { stages: true, codex: runtime.codex, extract: runtime.ffmpeg, h3: config.mode === 'live' && !!config.remoteCommand && !!config.sshHost && runtime.ssh && runtime.ffmpeg },
      mode: config.mode,
      workflow,
      rejectedSources: pool.rejectedSources,
      approvedSources: pool.approvedSources,
    };
  }

  function readStyleCompareManifest() {
    if (!existsSync(styleCompareManifestFile)) {
      return {
        beforeUuid: manifest.poolId,
        afterUuid: manifest.styleId,
        total: 0,
        items: {},
        decisions: {},
      };
    }
    const raw = JSON.parse(readFileSync(styleCompareManifestFile, 'utf8'));
    return {
      beforeUuid: raw.beforeUuid || manifest.poolId,
      afterUuid: raw.afterUuid || manifest.styleId,
      total: Number(raw.total) || Object.keys(raw.items || {}).length,
      updatedAt: raw.updatedAt || null,
      items: raw.items && typeof raw.items === 'object' ? raw.items : {},
      decisions: raw.decisions && typeof raw.decisions === 'object' ? raw.decisions : {},
    };
  }

  function updateStyleCompareDecision(input) {
    const id = typeof input.id === 'string' ? input.id.trim() : '';
    const decision = typeof input.decision === 'string' ? input.decision.trim() : '';
    if (!id || !validCompareDecisions.has(decision)) throw errorWith(400, '无效的对比决策参数。');
    const raw = readStyleCompareManifest();
    if (!raw.items[id]) throw errorWith(404, `对比清单中不存在 ${id}。`);
    const decisions = { ...raw.decisions };
    if (decision) decisions[id] = decision;
    else delete decisions[id];
    const next = { ...raw, decisions, updatedAt: new Date().toISOString() };
    writeJson(styleCompareManifestFile, next);
    return next;
  }

  async function handle(req, res, url, pathname) {
    const method = req.method;
    if (method === 'GET' && pathname === '/api/impact-review') return json(res, reviews.impact || { items: [] });

    if (skillsOnly && pathname.startsWith('/api/') && !pathname.startsWith('/api/skills/guide/')) refreshActors();
    if (method === 'GET' && pathname === '/api/state') return json(res, publicState());
    const source = () => skillSourceKind(url.searchParams.get('source'));
    if (method === 'GET' && pathname === '/api/spine-runtime.js') {
      const runtime = path.join(path.dirname(import.meta.dirname), 'node_modules/@esotericsoftware/spine-webgl/dist/esm/spine-webgl.min.mjs');
      return fileResponse(req, res, runtime, false, 'text/javascript; charset=utf-8');
    }
    if (method === 'GET' && pathname === '/api/skills') {
      const kind = source();
      return json(res, { version: kind ? 3 : 2, source: kind || undefined,
        skills: characters.map(character => exportSkill(character, currentSkill(character, kind))) });
    }
    if (method === 'GET' && pathname === '/api/skills.zip')
      return downloadSkills(res, source(), source() && url.searchParams.get('actors') === '1', url.searchParams.get('character'));
    const spine = /^\/api\/characters\/([a-z0-9_]+)\/skill\/spine$/.exec(pathname);
    if (method === 'GET' && spine) {
      const character = getCharacter(spine[1]), kind = source();
      if (!kind) throw errorWith(400, '请指定 Spine 来源。');
      const item = carrier(character, kind);
      if (!item.source.ready) throw errorWith(409, item.source.message);
      if (url.searchParams.has('key') && url.searchParams.get('key') !== item.source.key)
        throw errorWith(409, 'Spine 版本已变化，请重新加载。');
      if (url.searchParams.has('page')) {
        const i = Number(url.searchParams.get('page'));
        if (!Number.isInteger(i) || !item.pages[i]) throw errorWith(404, '图集页不存在。');
        return fileResponse(req, res, item.pages[i], true, 'image/png');
      }
      if (url.searchParams.get('download') === '1') return sendZip(res, spineFiles(character, item), character.id + '-' + kind);
      return json(res, { skeleton: item.packet.skeleton, atlas: item.packet.atlas, key: item.source.key });
    }
    const guide = /^\/api\/skills\/guide\/(?:(charge|launch|hit)\/)?([a-z]+)\/(\d{1,2})\.png$/.exec(pathname);
    if (method === 'GET' && guide && Object.hasOwn(guide[1] ? bursts[guide[1]] : motifs, guide[2])) {
      const count = Number(guide[3]);
      if (count < 1 || count > 16) throw errorWith(400, '参考帧数无效。');
      const png = await guidePng(guide[2], count, guide[1]);
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=600' });
      return res.end(png);
    }
    const skill = /^\/api\/characters\/([a-z0-9_]+)\/skill(?:\/(plan|generate|extract))?$/.exec(pathname);
    if (skill) {
      const character = getCharacter(skill[1]);
      if (!skill[2] && method === 'GET') return json(res, currentSkill(character, source()));
      if (!skill[2] && method === 'PUT') return json(res, changeSkill(character, 'save', await body(req), source()));
      if (skill[2] && method === 'POST') return json(res, changeSkill(character, skill[2], await body(req), source()), 202);
    }
    if (skillsOnly && !['GET', 'HEAD'].includes(method)) throw errorWith(403, '此工作台只允许编辑普攻技能。');
    if (method === 'GET' && pathname === '/api/workflows') {
      return json(res, buildWorkflowPayload(url.searchParams.get('includePool') === '1',
        url.searchParams.get('source') === 'auto' ? 'auto' : source()));
    }
    if (method === 'GET' && pathname === '/api/pool') return json(res, publicPoolState());
    if (method === 'PUT' && pathname === '/api/pool/curation') {
      return json(res, updatePoolCuration(await body(req)));
    }
    if (method === 'GET' && pathname === '/api/style-compare') {
      return json(res, { ...readStyleCompareManifest(), groups, references: visibleReferences, style: reviews.style });
    }
    if (method === 'PUT' && pathname === '/api/style-compare/decision') {
      return json(res, { ...updateStyleCompareDecision(await body(req)), groups, references: visibleReferences, style: reviews.style });
    }
    if (method === 'POST' && pathname === '/api/style-references') {
      await uploadStyles(req);
      return json(res, publicState());
    }
    if (method === 'DELETE' && pathname.startsWith('/api/style-references/')) {
      const id = pathname.slice('/api/style-references/'.length);
      const styleReferences = state.styleReferences.filter(reference => reference.id !== id);
      if (styleReferences.length === state.styleReferences.length) throw errorWith(404, '画风参考图不存在。');
      commit({ ...state, styleReferences });
      return json(res, publicState());
    }
    if (method === 'PUT' && pathname === '/api/config') {
      const config = cleanConfig(await body(req));
      storeSettings(config);
      runtime = detectRuntime(config);
      commit({ ...state, config });
      return json(res, publicState());
    }
    if (method === 'POST' && pathname === '/api/connection') {
      await body(req);
      if (state.jobs.some(job => job.type === 'connection' && active(job))) {
        throw errorWith(409, '已有 SSH 连接测试正在处理。');
      }
      const job = enqueue({ type: 'connection' }, async ({ config, update }) => {
        update(20, '正在测试 SSH 登录和远程任务目录');
        return { message: await testConnection(config) };
      });
      return json(res, job, 202);
    }

    const preview = /^\/api\/characters\/([a-z0-9_]+)\/export\/preview$/.exec(pathname);
    if (method === 'GET' && preview) return previewExport(getCharacter(preview[1]), url.searchParams, res);

    const route = /^\/api\/characters\/([a-z0-9_]+)(?:\/(art|animation|export)(?:\/(idle|move|attack|hit)(\/export|\/loop|\/edit|\/frame)?)?)?$/.exec(pathname);
    if (route) {
      const [, id, feature, actionId, operation] = route;
      const character = getCharacter(id);
      if (method === 'PUT' && !feature) {
        updateCharacter(character, await body(req));
        return json(res, publicState());
      }
      if (method === 'POST' && feature === 'art' && !actionId) {
        return json(res, startArt(character, await body(req)), 202);
      }
      if (method === 'POST' && feature === 'animation' && !actionId) {
        return json(res, startAnimation(character, await body(req)), 202);
      }
      if (method === 'POST' && feature === 'animation' && operation === '/export') {
        throw errorWith(409, '序列帧按角色统一导出，请确认所有动作视频后使用「合并导出」。');
      }
      if (method === 'POST' && feature === 'export' && !actionId) {
        return json(res, startExport(character, await body(req)), 202);
      }
      if (method === 'POST' && feature === 'animation' && actionId && operation === '/loop') {
        return json(res, startLoopRepair(character, getAction(character, actionId), await body(req)), 202);
      }
      if (method === 'POST' && feature === 'animation' && actionId && operation === '/edit') {
        return json(res, startFrameEdit(character, getAction(character, actionId), await body(req)), 202);
      }
      if (method === 'GET' && feature === 'animation' && actionId && operation === '/frame') {
        const result = state.project[id].animations[actionId];
        if (!result?.videoUrl || url.searchParams.get('id') !== result.id) {
          throw errorWith(409, '动作视频已更新，请重新打开逐帧编辑。');
        }
        const frame = url.searchParams.get('frame');
        if (!/^\d{1,3}$/.test(frame || '') || Number(frame) >= 240) throw errorWith(400, '视频帧编号无效。');
        const image = await readVideoFrame(state.config, mediaPath(result.videoUrl), Number(frame));
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': image.length, 'Cache-Control': 'private, max-age=300' });
        return res.end(image);
      }
      if (method === 'PUT' && feature === 'animation' && actionId && !operation) {
        const input = await body(req);
        const project = state.project[id];
        const result = project.animations[actionId];
        if (!result) throw errorWith(404, '请先生成动作视频。');
        if (input.id !== result.id) throw errorWith(409, '有新的视频版本，请重新预览后确认。');
        if (input.approved !== true) throw errorWith(400, '请确认当前视频版本。');
        if (state.jobs.some(job => job.characterId === id && job.action === actionId && job.type === 'animation' && active(job))) {
          throw errorWith(409, '正在生成新视频，请等待结束后进行确认。');
        }
        const animations = { ...project.animations, [actionId]: { ...result, approved: true } };
        applyProject(id, { ...project, animations });
        return json(res, publicState());
      }
    }

    if (method === 'GET' || method === 'HEAD') {
      const bonePreview = /^\/bone-preview\/([a-f0-9-]{36})$/.exec(pathname);
      if (bonePreview) {
        res.removeHeader('X-Frame-Options');
        res.setHeader('Content-Security-Policy', "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'");
        const file = inside(mediaDir, `${bonePreview[1]}/preview.b2d-player`);
        const type = 'text/html; charset=utf-8';
        if (url.searchParams.get('camera') === 'shared' && existsSync(file)) {
          const page = await renderReview(await readFile(file, 'utf8'));
          if (page) {
            res.writeHead(200, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(page), 'Cache-Control': 'private, no-store' });
            return res.end(method === 'HEAD' ? undefined : page);
          }
        }
        // Standalone files also work on a viewing machine without Bone-2D.
        return fileResponse(req, res, file, true, type);
      } else if (pathname.startsWith('/reference/')) {
        const file = referenceMap.get(pathname.slice('/reference/'.length));
        if (file) return fileResponse(req, res, file);
      } else if (pathname.startsWith('/style-reference/')) {
        const id = pathname.slice('/style-reference/'.length);
        const reference = state.styleReferences.find(reference => reference.id === id);
        if (reference) return fileResponse(req, res, stylePath(reference));
      } else if (pathname.startsWith('/media/')) {
        const relative = pathname.slice('/media/'.length);
        if (!/^[a-f0-9-]{36}\//.test(relative)) throw errorWith(404, '文件不存在。');
        return fileResponse(req, res, inside(mediaDir, relative), true);

      }
    }
    throw errorWith(404, '未找到请求的资源。');
  }

  // Read the same files as the initial page before committing a switch.
  buildWorkflowPayload();
  readStyleCompareManifest();
  return {
    handle,
    busy: () => queue.length > 0 || running.size > 0 || state.jobs.some(active)
      || characters.some(c => existsSync(path.join(dataDir,'agent',c.id+'.lock'))),
  };
}
