import { assetFor, burstPlan, bursts, compatible, effectUrl, isBullet, makePlan, materialReady, modes,
  motifs, motifOptions, primaryStage, samePixels, stages, stagePlan, versions, withStages, boundPlan, frameTime } from './skill-model.js';
import { icon, mountSkillPlayer, playerMarkup } from './skill-player.js';
import { openSkillGallery } from './skill-gallery.js';

const option = (value, title, active) => `<option value="${value}" ${value === active ? 'selected' : ''}>${title}</option>`;
const entries = (items, value) => Object.entries(items).map(([key, title]) => option(key, title, value)).join('');
const identical = (a, b) => a === b || Boolean(a && b && typeof a === 'object' && typeof b === 'object'
  && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => identical(a[k], b[k])));
const running = job => ['queued', 'running'].includes(job?.status);
const fmtTime = value => new Date(value).toLocaleString('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});
const numeric = (key, title, value, min, max, unit = '', step = 1) => `
  <label>${title}<span class="fx-number"><input type="number" name="${key}" required min="${min}" max="${max}" step="${step}" value="${value}"><small>${unit}</small></span></label>`;
const sourceLabel = plan => plan.mode === 'none' ? '原动作' : (bursts[plan.mode] || motifs)[plan.motif][0];

function deskMarkup(view, id, html) {
  const { source } = view;
  const selector = source.kind ? `
    <div class="fx-carrier">
      <strong>Spine 来源</strong>
      <div class="fx-segments" role="group" aria-label="Spine 来源">
        <button data-skill-source="sequence" aria-pressed="${source.kind === 'sequence'}">序列帧转 Spine</button>
        <button data-skill-source="bone" aria-pressed="${source.kind === 'bone'}">拆图骨骼</button>
      </div>
      ${source.ready ? `<span class="fx-rig-info">Spine ${html(source.version)}　·　root / body</span>
        <div class="fx-carrier-links">
          <a class="download" href="${html(source.url)}&amp;download=1" download>角色 Spine</a>
          <a data-skill-download class="download" href="/api/skills.zip?source=${source.kind}&amp;character=${encodeURIComponent(id)}" download>当前技能</a>
          <a data-package-all class="download" href="/api/skills.zip?source=${source.kind}&amp;actors=1" title="按所选来源打包所有已保存的角色 Spine、独立技能和透明特效" download hidden>全套角色与技能</a>
        </div>` : '<span class="fx-rig-info">等待角色工程</span>'}
    </div>` : '';
  return selector + `<div class="fx-overview"></div>
    <div class="fx-layout">
      <section class="panel fx-player" aria-label="普攻预览">${playerMarkup}</section>
      <section class="panel fx-inspector">
        <div class="fx-panel-head"><h2>${html(view.title || '普通攻击')}</h2><button data-cmd="focus-plan">${icon('sparkle')}AI 规划</button><span class="fx-status"></span></div>
        <form class="fx-form"></form>
        <div class="fx-actions">
          <button data-cmd="save" class="fx-primary">${icon('save')}保存方案</button>
          <button data-cmd="generate"></button>
        </div>
        <div class="fx-notice" role="status" hidden></div>
        <div class="fx-job" role="status" hidden></div>
      </section>
      <section class="panel fx-ai">
        <div class="fx-panel-head"><h2>${icon('sparkle')}AI 规划</h2><span>Codex · 出手前后 5 帧</span></div>
        <div class="fx-ask">
          <input aria-label="AI 调整要求" maxlength="400" placeholder="补充要求（可选），如让子弹小一点，去掉拖尾">
          <button data-cmd="plan">${icon('sparkle')}生成建议</button>
        </div>
        <div class="fx-proposal" hidden></div>
      </section>
      <section class="panel fx-files" aria-label="特效素材"></section>
    </div>`;
}

function promptFields(spec, html) {
  return `<details class="fx-prompt"><summary>H3 特效提示词</summary>
    <textarea name="prompt" aria-label="H3 特效提示词" maxlength="600" rows="4" required>${html(spec.prompt)}</textarea>
    <p>只生成当前素材。位置、大小和播放速度可在本地调整。</p>
  </details>`;
}

function burstFields(plan, layer, html) {
  const spec = plan[layer], launch = layer === 'launch';
  const label = bursts[layer][plan.motif][0];
  return `<div class="fx-burst-title">
    <strong>${label}</strong>
    <label><input type="checkbox" name="enabled" ${spec ? 'checked' : ''}>启用${stages[layer]}特效</label>
    </div>
    ${spec ? `<div class="fx-row">
      ${numeric('size', '显示宽度', spec.size, 4, 40, '%')}
      <label>播放时长<output class="fx-length">${Math.round(spec.frames / spec.fps * 1000)} ms</output></label>
    </div>
    <div class="fx-row">
      ${numeric('frames','素材帧数',spec.frames,3,12,'帧')}
      ${numeric('fps','播放帧率',spec.fps,8,36,'FPS')}
    </div>
    <p class="fx-tip">${launch ? '出手时在发射点播放一次，朝向跟随子弹初始方向。' : layer === 'charge'
      ? '跟随挂点聚拢，在出手前播完一轮。' : '子弹击中目标时在接触点播放一次，未命中时跳过。'}</p>
    ${promptFields(spec, html)}` : `<p class="fx-tip">已关闭${stages[layer]}特效，保留历史版本。</p>`}`;
}

function fields(plan, view, html, layer) {
  const { source } = view;
  const frames = Array.from({ length: source.frameCount }, (_, i) =>
    option(i - source.impactFrame, `第 ${i + 1} 帧 · ${Math.round(frameTime(source, i))} ms${i === source.impactFrame ? ' · 原定' : ''}`, plan.offset)).join('');
  const contact = plan.mode === 'hit';
  const choices = Object.entries(motifOptions(plan.mode)).filter(([k]) => compatible(plan.mode, k))
    .map(([key, [title]]) => option(key, title, plan.motif)).join('');
  const bullet = isBullet(plan.mode);
  const thrown = plan.delivery === 'throw';
  const origin = contact ? '接触点' : thrown ? '离手点' : '发射点';
  const withCharge = source.kind && !thrown && bursts.charge[plan.motif];
  const limit = (source.space?.unit || 0) * 2;
  const mount = plan.mount && source.ready ? `
    <div class="fx-row">
      <label>${contact ? '命中' : thrown ? '离手' : '发射'}挂点<select name="bone">${source.bones.map(b => option(html(b), html(b), plan.mount.bone)).join('')}</select></label>
      ${plan.mode === 'direct' ? numeric('mount.angle', '方向偏移', plan.mount.angle, -180, 180, '°', 'any')
        : '<label>目标受击点<output>body</output></label>'}
    </div>
    <div class="fx-row">
      ${numeric('mount.x', '水平偏移', plan.mount.x, -limit, limit, 'X', 'any')}
      ${numeric('mount.y', '垂直偏移', plan.mount.y, -limit, limit, 'Y', 'any')}
    </div>` : '';
  const tabs = !bullet ? '' : `<div class="fx-segments fx-layers" role="group" aria-label="素材阶段">
    ${[...(withCharge ? ['charge'] : []),'launch','main','hit'].map(key => key === 'launch' && thrown
      ? '<span title="投掷类离手时保持干净">投掷 · 无发射</span>'
      : `<button type="button" data-layer="${key}" aria-pressed="${key === layer}">${stages[key]}<i></i></button>`).join('')}
    </div>`;
  return `<fieldset>
    <div class="fx-row">
      <label>普攻表现<select name="mode">${entries(modes, plan.mode)}</select></label>
      <label>${contact || plan.mode === 'none' ? '命中帧' : '出手帧'}<select name="offset">${frames}</select></label>
    </div>
    <label>规划说明<textarea name="reason" rows="2" maxlength="240" required>${html(plan.reason)}</textarea></label>
    ${plan.mode === 'none' ? `<div class="fx-plain">
      <strong>仅播放原攻击动作</strong>
      <p>按命中帧结算，不生成额外素材。</p>
    </div>` : `
    ${bullet ? tabs : '<div class="fx-divider"></div>'}
    ${bullet && layer !== 'main' ? burstFields(plan, layer, html) : `
    <div class="fx-row">
      <label>素材造型<select name="motif">${choices}</select></label>
      ${numeric('size', '显示宽度', plan.size, 4, 100, '%')}
    </div>
    ${mount || `<div class="fx-row">
      ${numeric('x', origin + ' X', plan.x, 0, 100, '%')}
      ${numeric('y', origin + ' Y', plan.y, 0, 100, '%')}
    </div>`}
    ${bullet ? `<div class="fx-row fx-three">
      <label>出手方式<select name="delivery" ${plan.motif === 'bomb' || source.throwOnly ? 'disabled' : ''}>${entries({fire:'发射', throw:'投掷'}, plan.delivery)}</select></label>
      <label>飞行轨迹<select name="trajectory">${entries({straight:'直线', arc:'抛物线'}, plan.trajectory)}</select></label>
      ${numeric('flightMs','飞行时间', plan.flightMs, 100, 1500, 'ms')}
    </div>` : ''}
    ${plan.mode === 'single' ? '' : `<div class="fx-row">
      ${numeric('frames', '素材帧数', plan.frames, 3, contact ? 12 : 16, '帧')}
      ${numeric('fps', '播放帧率', plan.fps, contact ? 8 : 6, contact ? 36 : 24, 'FPS')}
    </div>`}
    ${contact ? '<p class="fx-tip">命中时从武器接触点播放一次，跟随目标 body 移动。挥空时跳过。</p>' : ''}
    ${promptFields(plan, html)}`}`}
    <div class="fx-restore">
      <button type="button" data-cmd="reset">恢复初始规划</button>
      <button type="button" data-cmd="undo">撤销更改</button>
    </div>
  </fieldset>`;
}

export function createSkillDesk(root, { html, refresh }) {
  const $ = selector => root.querySelector(selector);
  const command = key => $(`[data-cmd="${key}"]`);
  const drafts = new Map(), notes = new Map(), messages = new Map(), busy = new Set();
  const gallery = new URL(location.href).searchParams.get('gallery');
  let showGallery = gallery === '1' || (gallery !== 'none' && Object.hasOwn(modes, gallery));
  let context, id, editKey, view, plan, player, filesKey, summaryKey, proposalKey;
  let layer = 'main', picks = {}, disabledSpecs = {};
  const spec = () => stagePlan(plan, layer);
  const asset = (stage = layer) => assetFor(view, stage, plan, picks[stage]);
  const preview = () => player.update(plan, Object.fromEntries(Object.keys(stages).map(k => [k, asset(k)])), layer);
  const reusable = () => asset()?.videoUrl ? asset() : versions(view, layer).find(item => item.videoUrl && spec()
    && item.plan.motif === spec().motif && item.plan.prompt === spec().prompt);
  const changed = () => !identical(plan, view.plan)
    || Object.keys(stages).some(k => asset(k)?.id !== assetFor(view, k)?.id);
  const conflict = () => drafts.get(editKey) && (drafts.get(editKey).revision !== view.revision || drafts.get(editKey).source !== view.source.key);
  const fetching = () => busy.has(editKey) || context.jobs.some(running);

  function overview() {
    const all = Object.values(context.data.skills);
    const counts = Object.keys(modes).map(mode => all.filter(item => item.plan.mode === mode).length);
    const ready = all.filter(materialReady).length;
    const bundle = $('[data-package-all]');
    if (bundle) bundle.hidden = ready !== all.length;
    const { skillFilter } = context;
    const key = JSON.stringify([counts, ready, skillFilter]);
    if (key === summaryKey) return;
    summaryKey = key;
    const suffix = view.source.kind ? '?source=' + view.source.kind : '';
    $('.fx-overview').innerHTML = `<div class="fx-filters" aria-label="按普攻表现筛选">
      ${['all', ...Object.keys(modes)].map((mode,i) => `
        <button type="button" data-skill-filter="${mode}" aria-pressed="${skillFilter === mode}">${modes[mode] || '全部'} <b>${i === 0 ? all.length : counts[i-1]}</b></button>`).join('')}
      </div><div class="fx-export">
        <button data-cmd="gallery" ${counts[0] === all.length || skillFilter === 'none' ? 'disabled' : ''}>特效总览</button>
        <a href="/api/skills${suffix}" download="skills-${view.source.kind || 'video'}.json" title="下载全部普攻配置">配置 JSON</a>
        ${ready === all.length ? `<a href="/api/skills.zip${suffix}" download="normal-attacks-${view.source.kind || 'video'}.zip" class="fx-zip" title="全部已保存的普攻配置及透明素材">${icon('download')}导出全部</a>` : `<span>${ready}/${all.length} 就绪</span>`}
      </div>`;
  }

  function files() {
    const current = asset();
    const item = spec();
    const history = versions(view, layer).filter(a => layer === 'main' || a.plan.motif === plan.motif);
    const canExtract = context.data.skillTools.extract && reusable();
    const key = [layer, current?.id, item?.mode, item?.motif, item?.frames, item?.fps, !!canExtract,
      view.revision, fetching(), changed()].join('/');
    if (filesKey === key) return;
    filesKey = key;
    const files = $('.fx-files');
    files.hidden = !item || (plan.mode === 'none' && !history.length);
    if (files.hidden) return;
    const source = effectUrl(plan, layer, current);
    const basename = context.character.id + (layer === 'main' ? '' : '-' + layer);
    const preview = current ? `<div class="fx-download">
      <a class="download" href="${html(current.atlasUrl)}" download="${basename}.png">${item.frames === 1 ? '单帧 PNG' : '图集 PNG'}</a>
      <a class="download" href="${html(current.zipUrl)}" title="生成时的原始素材和帧率。当前播放参数保存在普攻配置中。" download="${basename}.zip">素材 ZIP</a>
      ${current.videoUrl ? `<a class="download" href="${html(current.videoUrl)}" target="_blank" rel="noopener">源视频 ↗</a>` : ''}
    </div>` : '<span>参考造型 · 尚未生成</span>';
    files.innerHTML = `<div class="fx-panel-head"><h2>${isBullet(plan.mode) ? stages[layer] : '独立'}素材</h2>${source ? preview : ''}</div>
      ${source ? `<div class="fx-sprites">
        <div><strong>${sourceLabel(item)}</strong><span>${item.frames === 1 ? '单帧' : `${item.frames} 帧 · ${item.fps} FPS`}</span></div>
        <div class="fx-sheet" data-single="${item.frames === 1}"><img src="${html(source)}" alt="${sourceLabel(item)}透明素材"></div>
      </div>` : ''}
      ${history.length ? `<div class="fx-versions">
        <label>历史版本<select data-version aria-label="预演素材版本">
        ${!current ? '<option value="">选择历史素材</option>' : ''}
        ${history.map(a => option(a.id, `${fmtTime(a.createdAt)} · ${sourceLabel(a.plan)} · ${!a.videoUrl ? '导入' : a.sourceId ? '抽帧' : 'H3'}${a.id === assetFor(view, layer)?.id ? ' · 当前' : ''}`, current?.id)).join('')}
        </select></label>
        ${canExtract ? `<button data-cmd="extract" ${fetching() || changed() ? 'disabled' : ''} title="从现有 H3 视频重新取帧，不调用远程机器">重新抽帧</button>` : ''}
      </div>` : ''}`;
  }

  function notices() {
    const message = messages.get(editKey);
    const notice = $('.fx-notice');
    const hint = conflict() ? '其他窗口已更新此方案，撤销更改后可载入新版。' : view.stale ? '攻击来源已改变，请核对挂点和时间后重新保存。'
      : !view.source.ready ? view.source.message || '等待攻击图集导出。'
      : message?.text || (view.inherited && !changed() ? '已沿用序列帧的技能素材，保存后独立管理。' : '') || (changed() && plan.mode !== 'none' ? '当前为预演，保存后可生成。' : '');
    notice.hidden = !hint;
    notice.classList.toggle('fx-warning', !!(conflict() || view.stale || message?.error));
    notice.textContent = hint;
    const job = context.jobs.find(item => running(item) || (item.skillSource || 'sequence') === (view.source.kind || 'sequence'));
    const status = $('.fx-job');
    status.hidden = !job || (!running(job) && job.status !== 'failed');
    if (!status.hidden) {
      status.classList.toggle('fx-warning', job.status === 'failed');
      const prefix = (job.skillSource || 'sequence') === (view.source.kind || 'sequence') ? ''
        : job.skillSource === 'bone' ? '拆图骨骼 · ' : '序列帧 · ';
      status.textContent = `${prefix}${running(job) ? job.progress + '% · ' : ''}${job.message}`;
    }
    const proposal = view.suggestion;
    const key = proposal?.id ?? '';
    if (proposalKey !== key) {
      proposalKey = key;
      const section = $('.fx-proposal');
      section.hidden = !proposal;
      section.innerHTML = proposal ? `<div><strong>${modes[proposal.plan.mode]} · ${sourceLabel(proposal.plan)}</strong>
        <p>${html(proposal.plan.reason)}</p></div>
        <button data-cmd="apply">载入预演</button>` : '';
    }
    if (command('apply')) command('apply').disabled = fetching();
  }

  function update() {
    const pending = fetching(), dirty = changed(), current = asset();
    const locked = pending || !view.source.ready || conflict();
    const download = $('[data-skill-download]');
    if (download) download.hidden = dirty || !materialReady(view);
    const tools = context.data.skillTools;
    root.dataset.mode = plan.mode;
    const enabled = Object.keys(stages).filter(k => stagePlan(plan, k));
    const done = enabled.filter(k => asset(k)).length;
    $('.fx-status').textContent = dirty ? '未保存' : view.stale ? '待核对'
      : plan.mode !== 'none' ? `${done}/${enabled.length} 素材就绪` : view.savedAt ? '已保存' : '初始规划';
    $('.fx-status').classList.toggle('is-saved', !dirty && materialReady(view) && !!view.savedAt);
    root.querySelectorAll('.fx-layers [data-layer]').forEach(btn => {
      const k = btn.dataset.layer;
      const state = !stagePlan(plan, k) ? 'off' : asset(k) ? 'ready' : 'waiting';
      btn.dataset.state = state;
      btn.title = stages[k] + ' · ' + { off:'已关闭', ready:'素材就绪', waiting:'待生成' }[state];
    });
    if ($('.fx-length')) $('.fx-length').textContent = Math.round(spec().frames / spec().fps * 1000) + ' ms';
    $('.fx-form fieldset').disabled = pending || !view.source.ready;
    command('undo').disabled = !dirty && !conflict();
    command('save').disabled = locked || (!dirty && view.savedAt && !view.stale);
    command('generate').hidden = plan.mode === 'none' || !spec();
    command('generate').disabled = locked || dirty || view.stale || !tools.h3;
    const stageLabel = isBullet(plan.mode) ? stages[layer] : '特效';
    command('generate').textContent = 'H3 ' + (current ? '重做' : '生成') + stageLabel;
    command('generate').title = !tools.h3 ? '请在原工具页配置 H3' : dirty ? '请先保存方案' : '提交一条独立素材生成任务';
    command('plan').disabled = locked || !tools.codex;
    command('plan').title = tools.codex ? '结合出手动作提出新方案，不自动替换' : '请检查本机 Codex';
    $('.fx-ask input').disabled = pending;
    const target = $('[data-player="target"]');
    target.disabled = !!locked;
    files();
    notices();
  }

  function setPlan(next, { rebuild = false, pickId, reset = false } = {}) {
    messages.delete(editKey);
    if (reset || plan.motif !== next.motif) { picks = {}; disabledSpecs = {}; }
    if (pickId !== undefined) picks = { ...picks, [layer]: pickId };
    plan = boundPlan(withStages({ ...next, ...(isBullet(next.mode) && view.source.throwOnly ? { delivery: 'throw' } : {}) }), view.source);
    if (plan.delivery === 'throw' || !bursts.charge[plan.motif]) delete plan.charge;
    if (!isBullet(plan.mode) || (layer === 'launch' && plan.delivery === 'throw')
        || (layer === 'charge' && (plan.delivery === 'throw' || !bursts.charge[plan.motif]))) layer = primaryStage(plan);
    if (changed()) {
      const existing = drafts.get(editKey);
      drafts.set(editKey, { plan, picks, disabledSpecs, layer, revision: existing?.revision ?? view.revision, source: existing?.source ?? view.source.key });
    } else drafts.delete(editKey);
    if (rebuild) $('.fx-form').innerHTML = fields(plan, view, html, layer);
    preview();
    update();
  }

  function newMode(mode) {
    const initial = view.recommended;
    const previous = view.plan;
    if (mode === previous.mode) return { ...previous, offset: plan.offset };
    if (mode === initial.mode) return { ...initial, offset: plan.offset };
    if (mode === 'none') return makePlan('none', null, '仅保留原动作，按命中帧结算。', {offset: plan.offset});
    if (mode === 'hit') {
      const hit = plan.hit || burstPlan('hit', 'shell');
      return makePlan(mode, hit.motif, '命中时在接触点播放一次短促的打击特效。', { ...hit, offset: plan.offset });
    }
    const sample = [plan, initial, previous].find(p => p.mode !== 'hit' && compatible(mode, p.motif));
    const motif = sample?.motif || (mode === 'direct' ? 'flame' : mode === 'single' ? 'shell' : 'volt');
    return makePlan(mode, motif, sample?.reason || `出手时${mode === 'direct' ? '播放' : '发出'}${motifs[motif][0]}，保持动作清晰。`,
      { ...sample, mode, offset: plan.offset, frames: mode === 'single' ? 1 : sample?.frames > 1 ? sample.frames : 6 });
  }

  function show(next) {
    context = next;
    const before = view;
    const nextId = next.character.id;
    view = context.data.skills[nextId];
    const switched = id !== nextId || !player || view.source.key !== before?.source.key;
    id = nextId;
    editKey = (view.source.kind || 'sequence') + ':' + id;
    if (switched) {
      root.querySelector('.fx-gallery')?.close();
      player?.destroy();
      filesKey = summaryKey = proposalKey = undefined;
      root.innerHTML = deskMarkup(view, id, html);
      $('.fx-ask input').value = notes.get(editKey) || '';
      const targets = context.data.characters.map(({ id, name }) => ({ id, name, source: context.data.skills[id]?.source }))
        .filter(item => item.source?.ready && item.source.kind);
      player = mountSkillPlayer($('.fx-player'), context.project, view.source, coords => {
        if (fetching() || conflict()) return;
        if (coords.mount && $('[name="mount.x"]')) {
          $('[name="mount.x"]').value = coords.mount.x;
          $('[name="mount.y"]').value = coords.mount.y;
        }
        for (const [key, value] of Object.entries(coords)) {
          const input = $(`[name="${key}"]`);
          if (input) input.value = value;
        }
        setPlan({ ...plan, ...coords });
      }, targets);
    }
    if (switched || before?.revision !== view.revision) {
      const draft = drafts.get(editKey);
      plan = withStages({ ...draft?.plan || view.plan });
      picks = draft?.picks || {};
      disabledSpecs = draft?.disabledSpecs || {};
      if (switched) {
        const requested = new URL(location.href).searchParams.get('stage');
        layer = draft?.layer || (['charge','launch','hit'].includes(requested) && plan[requested] ? requested : 'main');
      }
      if (!isBullet(plan.mode) || (layer === 'launch' && plan.delivery === 'throw')
        || (layer === 'charge' && (plan.delivery === 'throw' || !bursts.charge[plan.motif]))) layer = primaryStage(plan);
      $('.fx-form').innerHTML = fields(plan, view, html, layer);
      preview();
    }
    overview();
    update();
    if (showGallery) { showGallery = false; openSkillGallery(root, context.data, html, gallery === '1' ? 'all' : gallery); }
  }

  async function submit(action) {
    if (fetching() || conflict()) return;
    const role = editKey;
    const suffix = view.source.kind ? '?source=' + view.source.kind : '';
    const form = $('.fx-form');
    const invalid = form.querySelector(':invalid');
    if (invalid) {
      const details = $('.fx-prompt');
      if (details) details.open = true;
      form.reportValidity();
      return;
    }
    const payload = { revision: view.revision, sourceKey: view.source.key };
    if (action === 'save') Object.assign(payload, { plan, assetId: asset('main')?.id,
      stageIds: { charge: asset('charge')?.id, launch: asset('launch')?.id, hit: asset('hit')?.id } });
    if (action === 'plan') Object.assign(payload, { plan, feedback: notes.get(role) || '' });
    if (action === 'generate' || action === 'extract') payload.stage = layer;
    if (action === 'extract') payload.assetId = reusable()?.id;
    busy.add(role);
    messages.set(role, { text: action === 'save' ? '正在保存…' : '正在提交任务…' });
    update();
    try {
      const response = await window.animStudio.fetch(`/api/characters/${id}/skill${action === 'save' ? '' : '/' + action}${suffix}`, {
        method: action === 'save' ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15000),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '提交失败。');
      if (action === 'save') {
        drafts.delete(role);
        messages.set(role, { text: '方案已保存。' });
      } else messages.delete(role);
    } catch (error) {
      messages.set(role, { text: error.message, error: true });
    } finally {
      busy.delete(role);
      await refresh();
      if (player && editKey === role) update();
    }
  }

  root.addEventListener('submit', event => event.preventDefault());
  root.addEventListener('input', event => {
    const el = event.target;
    if (el.matches('.fx-ask input')) { notes.set(editKey, el.value); return; }
    if (!el.name || el.tagName === 'SELECT' || el.type === 'checkbox') return;
    if (el.type === 'number' && !el.validity.valid) return;
    const value = el.type === 'number' ? el.valueAsNumber : el.value;
    if (el.name.startsWith('mount.')) setPlan({ ...plan, mount: { ...plan.mount, [el.name.slice(6)]: value } });
    else if (layer !== primaryStage(plan) && el.name !== 'reason') setPlan({ ...plan, [layer]: { ...spec(), [el.name]: value } });
    else setPlan({ ...plan, [el.name]: value });
  });
  root.addEventListener('change', event => {
    const el = event.target;
    if (el.matches('[data-version]')) {
      const previous = versions(view, layer).find(a => a.id === el.value);
      if (!previous) return;
      // Switching one version must never overwrite the other stages or the calibrated origin.
      const p = previous.plan;
      const next = samePixels(spec(), p) ? plan : plan.mode === 'hit' ? { ...plan, frames: p.frames, prompt: p.prompt }
        : layer !== 'main' ? { ...plan, [layer]: p }
        : (isBullet(plan.mode) && isBullet(p.mode) && p.motif === plan.motif)
          ? { ...plan, mode: p.mode, frames: p.frames, prompt: p.prompt } : p;
      setPlan(next, { rebuild: true, pickId: previous.id });
    } else if (el.name === 'bone') {
      setPlan({ ...plan, mount: { bone: el.value, x: 0, y: 0, angle: 0 } }, { rebuild: true });
    } else if (el.name === 'enabled') {
      if (!el.checked) disabledSpecs[layer] = spec();
      const restore = disabledSpecs[layer] || view.plan[layer] || burstPlan(layer, plan.motif);
      setPlan({ ...plan, [layer]: el.checked ? (restore.motif === plan.motif ? restore : burstPlan(layer, plan.motif)) : null }, { rebuild: true });
    } else if (el.name === 'delivery') {
      if (plan.launch) disabledSpecs.launch = plan.launch;
      const launch = el.value === 'throw' ? null : disabledSpecs.launch || burstPlan('launch', plan.motif);
      setPlan({ ...plan, delivery: el.value, launch }, { rebuild: true });
    } else if (el.name === 'mode') setPlan(newMode(el.value), { rebuild: true, reset: true });
    else if (el.name === 'motif') {
      const [title, prompt] = motifOptions(plan.mode)[el.value];
      const next = { ...plan, motif: el.value, prompt,
        reason: el.value === view.recommended.motif && plan.mode === view.recommended.mode ? view.recommended.reason
          : plan.mode === 'hit' ? `命中时短暂显示${title}。` : `出手时${isBullet(plan.mode) ? '发出' : '播放'}${title}，保持动作清晰。` };
      if (isBullet(plan.mode)) {
        delete next.delivery;
        delete next.charge;
        delete next.launch;
        delete next.hit;
      }
      setPlan(next, { rebuild: true, reset: true });
    } else if (el.name === 'offset') setPlan({ ...plan, offset: Number(el.value) });
    else if (el.name === 'trajectory') setPlan({ ...plan, trajectory: el.value });
  });
  root.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target.matches('.fx-ask input') && !event.isComposing) command('plan').click();
  });
  root.addEventListener('click', event => {
    const tab = event.target.closest('[data-layer]');
    if (tab && !fetching()) {
      if (layer === tab.dataset.layer) return;
      const form = $('.fx-form');
      if (!form.checkValidity()) { form.querySelector('.fx-prompt')?.setAttribute('open',''); form.reportValidity(); return; }
      layer = tab.dataset.layer;
      setPlan(plan, { rebuild: true });
      return;
    }
    const action = event.target.closest('[data-cmd]')?.dataset.cmd;
    if (!action) return;
    if (action === 'gallery') openSkillGallery(root, context.data, html, context.skillFilter);
    else if (action === 'focus-plan') {
      $('.fx-ask input').focus({ preventScroll: true });
      $('.fx-ai').scrollIntoView({ block: 'nearest' });
    } else if (action === 'undo') {
      drafts.delete(editKey);
      setPlan(view.plan, { rebuild: true, reset: true });
    } else if (action === 'reset') setPlan(view.recommended, { rebuild: true, reset: true });
    else if (action === 'apply') setPlan(view.suggestion.plan, { rebuild: true, reset: true });
    else submit(action);
  });
  window.addEventListener('beforeunload', event => {
    if (!drafts.size) return;
    event.preventDefault();
    event.returnValue = true;
  });
  return {
    show,
    hide() {
      if (player) {
        root.querySelector('.fx-gallery')?.close();
        player.destroy();
        player = null;
        root.replaceChildren();
      }
    },
  };
}
