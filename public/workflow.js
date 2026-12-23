import { createSkillDesk } from './skill.js';
import { modes } from './skill-model.js';

(() => {
  'use strict';
  if (!window.animStudio.count) return;

  const $ = selector => document.querySelector(selector);
  const query = new URLSearchParams(location.search);
  let selection = query.get('character') || window.animStudio.sessionStorage.getItem('workflow.character');
  const initialPath = query.get('path') || window.animStudio.sessionStorage.getItem('workflow.path');
  let route = ['sequence', 'skill'].includes(initialPath) ? initialPath : 'bone';
  let groupFilter = query.get('group') || (!query.get('character') && window.animStudio.sessionStorage.getItem('workflow.group')) || 'all';
  let skillFilter = 'all';
  const sourceParam = query.get('source') || window.animStudio.sessionStorage.getItem('workflow.skillSource');
  let skillSource = ['sequence', 'bone'].includes(sourceParam) ? sourceParam : 'auto';
  let data;
  const lastMarkup = new Map();
  const html = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
  const asset = url => typeof url === 'string' && /^\/(?:media|bone-preview)\//.test(url) ? html(url) : '';
  const active = job => ['running', 'queued'].includes(job?.status);
  const states = { queued: '排队中', running: '进行中', completed: '已完成', failed: '失败' };
  const stageNames = { plan: '角色规划', art: '原画', animation: '生成视频', export: '合并导出', concept: '原画', parts: '拆图', rig: '骨骼动画', 'skill-plan': 'AI 普攻规划', 'skill-generate': 'H3 特效' };
  const actionNames = { idle: '待机', move: '跑步', attack: '攻击', hit: '受击', death: '死亡' };
  const shortDate = value => value ? new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai',
  }).format(new Date(value)) : '';

  function setMarkup(selector, value) {
    if (lastMarkup.get(selector) === value) return;
    lastMarkup.set(selector, value);
    const target = $(selector);
    // Keep an unchanged media panel mounted while queue/status fields are refreshed.
    const next = document.createElement('template');
    next.innerHTML = value;
    if (selector !== '#hero' && selector !== '#previews') {
      target.replaceChildren(next.content);
      return;
    }
    let current = target.firstElementChild;
    for (const child of [...next.content.children]) {
      if (current?.id === child.id) {
        const following = current.nextElementSibling;
        if (current.dataset.signature !== child.dataset.signature) current.replaceWith(child);
        current = following;
      } else {
        target.insertBefore(child, current);
      }
    }
    while (current) {
      const following = current.nextElementSibling;
      current.remove();
      current = following;
    }
  }

  function readiness(character, project, bone) {
    const videos = character.actions.map(({ id }) => project.animations[id]);
    return {
      sequence: [Boolean(project.selectedId), videos.every(item => item?.approved), Boolean(project.spriteAtlas)],
      bone: [Boolean(bone.concept), Boolean(bone.parts), Boolean(bone.rig)],
    };
  }

  function badge(text, tone = '') {
    return '<span class="badge ' + tone + '">' + html(text) + '</span>';
  }

  function showImage(url, label, extra = '') {
    if (!asset(url)) return '';
    return '<button class="image-button ' + extra + '" type="button" data-image="' + asset(url)
      + '" data-label="' + html(label) + '" aria-label="' + html('放大查看 ' + label) + '">'
      + '<img src="' + asset(url) + '" alt="' + html(label) + '" loading="lazy"></button>';
  }

  function download(url, label) {
    return asset(url) ? '<a class="download" download href="' + asset(url) + '">' + html(label) + ' ↓</a>' : '';
  }

  const desk = createSkillDesk($('#skill-workspace'), { refresh, html });
  const matches = c => route !== 'skill' || skillFilter === 'all' || data.skills[c.id].plan.mode === skillFilter;
  let lastSelection;
  function renderCharacters() {
    const groups = [];
    const seen = new Set();
    for (const character of data.characters) {
      if (character.groupId && !seen.has(character.groupId)) {
        seen.add(character.groupId);
        groups.push({ id: character.groupId, short: character.groupShort || character.groupName, name: character.groupName || character.groupId });
      }
    }
    const filtered = data.characters.filter(c => (groupFilter === 'all' || c.groupId === groupFilter) && matches(c));
    const doneConcept = filtered.filter(character => (route === 'bone'
      ? data.workflow.bone[character.id]?.concept
      : data.project[character.id]?.selectedId)).length;
    $('#character-count').textContent = route === 'skill' ? filtered.length + ' 个普攻' : doneConcept + '/' + filtered.length + ' 原画';
    const filterBar = groups.length > 1
      ? '<div class="group-filters" role="tablist" aria-label="角色分组筛选">'
        + ['all', ...groups.map(group => group.id)].map(id => {
          const label = id === 'all' ? '全部' : groups.find(group => group.id === id).short;
          return '<button type="button" class="group-pill" data-group="' + html(id) + '" aria-pressed="' + (groupFilter === id) + '">' + html(label) + '</button>';
        }).join('') + '</div>'
      : '';
    let lastGroup = null;
    const items = filtered.map(character => {
      const { id, name, role, groupId, groupName } = character;
      const project = data.project[id];
      const bone = data.workflow.bone[id];
      const ready = readiness(character, project, bone);
      const thumb = route === 'bone' ? bone.concept?.url || project.selectedCandidate?.url : project.selectedCandidate?.url;
      const status = active(bone.job) || data.jobs.some(job => job.characterId === id && active(job));
      const header = groupId && groupId !== lastGroup
        ? '<div class="group-heading">' + html(groupName || groupId) + '</div>'
        : '';
      lastGroup = groupId;
      return header
        + '<button type="button" class="character" data-character="' + html(id) + '" aria-current="' + (id === selection) + '">'
        + '<span class="portrait">' + (asset(thumb) ? '<img src="' + asset(thumb) + '" alt="">' : '') + '</span>'
        + '<span class="character-copy"><strong>' + html(name) + '</strong><small>' + html(role) + '</small>'
        + '<span class="character-progress">' + (route === 'skill'
          ? '<span class="side-skill ' + (data.skills[id].plan.mode === 'none' ? 'quiet' : '') + '">' + modes[data.skills[id].plan.mode] + '</span>'
            + (data.skills[id].asset && data.skills[id].ready ? '<span>已生成</span>' : data.skills[id].savedAt ? '<span>已保存</span>' : '')
          : '<span aria-label="视频序列帧进度">序列 ' + ready.sequence.filter(Boolean).length
            + '/3</span><span aria-label="骨骼动画进度">骨骼 ' + ready.bone.filter(Boolean).length + '/3</span>')
        + (status ? '<i title="Agent 正在处理"></i>' : '') + '</span></span></button>';
    }).join('');
    setMarkup('#characters', filterBar + items);
    const key = [selection, route, groupFilter, skillFilter].join('/');
    if (lastSelection !== key) {
      lastSelection = key;
      const current = $('#characters [aria-current=true]');
      if (!current) return;
      const mobile = matchMedia('(max-width: 730px)').matches;
      const scroller = mobile ? $('#characters') : $('.sidebar');
      const box = current.getBoundingClientRect(), viewport = scroller.getBoundingClientRect();
      if (mobile && (box.left < viewport.left || box.right > viewport.right)) {
        scroller.scrollLeft += box.left - viewport.left - (viewport.width - box.width) / 2;
      } else if (!mobile && (box.bottom > viewport.bottom || box.top < viewport.top + 86)) {
        scroller.scrollTop += box.top - viewport.top - (viewport.height - box.height) / 2;
      }
    }
  }

  function renderPipeline(project, bone, jobs, ready, character) {
    const steps = route === 'sequence'
      ? [
        ['concept', '原画', project.selectedId ? '已锁定' : project.candidates.length + ' 张候选', jobs.find(job => job.type === 'art')],
        ['motion', '动作视频', character.actions.filter(a => project.animations[a.id]?.approved).length
          + '/' + character.actions.length + ' 已确认', jobs.find(job => job.type === 'animation' && active(job)) ?? jobs.find(job => job.type === 'animation')],
        ['delivery', '序列帧', project.spriteAtlas ? project.spriteAtlas.layout.totalFrames + ' 帧' : '等待导出', jobs.find(job => job.type === 'export')],
      ]
      : [
        ['concept', '原画', bone.concept ? '透明原画已发布' : '等待原画', bone.job?.stage === 'concept' && bone.job],
        ['motion', '拆图', bone.parts ? bone.parts.pieces.length + ' 个部件' : '等待拆图', bone.job?.stage === 'parts' && bone.job],
        ['delivery', '骨骼动画', bone.rig ? bone.rig.animations.length + ' 个动作' : '等待绑定', bone.job?.stage === 'rig' && bone.job],
      ];
    setMarkup('#pipeline', '<ol class="pipeline">' + steps.map(([anchor, label, detail, job], index) =>
      '<li><a href="#' + anchor + '" class="' + (active(job) ? 'in-progress' : ready[index] ? 'done' : '') + '">'
      + '<span class="step-node">' + (active(job) ? '<i class="spinner"></i>' : ready[index] ? '✓' : String(index + 1)) + '</span>'
      + '<span><strong>' + label + '</strong><small>' + html(active(job) ? states[job.status] : detail) + '</small></span></a></li>',
    ).join('') + '</ol>');
  }

  function renderHero(character, project, bone) {
    const locked = project.selectedCandidate;
    const concept = route === 'bone' ? bone.concept : locked || project.candidates.at(-1);
    const isLocked = route === 'sequence' && concept && concept.id === locked?.id;
    const title = character.name + '原画';
    const artStatus = concept ? isLocked ? badge('已锁定', 'success') : badge(route === 'bone' ? '已发布' : '待锁定') : '';
    const candidateLabel = project.candidates.findIndex(candidate => candidate.id === concept?.id) + 1;
    const detail = route === 'bone'
      ? concept && [concept.source, concept.width + ' × ' + concept.height].join(' · ')
      : concept && [candidateLabel ? 'V' + candidateLabel : null, concept.revisionLabel, concept.demo ? '演示原画' : null].filter(Boolean).join(' · ');
    setMarkup('#hero', '<section id="concept" class="panel concept" data-signature="' + html(route + ':' + selection + ':' + concept?.id
        + ':' + Boolean(isLocked) + ':' + project.candidates.length) + '">'
      + '<div class="panel-head"><h2>原画预览</h2>' + artStatus + '</div>'
      + '<div class="concept-stage checker">' + (concept ? showImage(concept.url, title)
        : '<div class="empty"><strong>等待 Agent 发布原画</strong><span>' + (route === 'bone' ? 'Nano Banana 3' : 'Codex') + '</span></div>') + '</div>'
      + '<div class="panel-foot"><span>' + html(detail) + '</span>' + download(concept?.url, '原画 PNG') + '</div></section>');
  }

  function renderJobs(jobs, bone) {
    const list = route === 'sequence' ? jobs : [
      ...(active(bone.job) ? [bone.job] : []), ...(bone.history ?? []),
    ];
    const current = list.filter(active);
    $('#task-indicator').textContent = current.length ? current.length + ' 项进行中' : '空闲';
    $('#task-indicator').className = current.length ? 'working' : 'muted';
    const shown = [...current, ...list.filter(job => !active(job))].slice(0, 6);
    setMarkup('#activity', shown.length ? '<ul class="jobs">' + shown.map(job => {
      const progress = Number.isFinite(job.progress) ? Math.max(0, Math.min(100, job.progress)) : null;
      return '<li class="job"><div><strong>' + html(stageNames[job.type ?? job.stage] || '制作')
        + (job.action ? ' · ' + html(actionNames[job.action]) : '') + '</strong>'
        + badge(states[job.status] || job.status, job.status === 'failed' ? 'failed' : active(job) ? 'working' : 'success')
        + '</div><p>' + html(job.message) + '</p>'
        + (active(job) && progress !== null ? '<progress max="100" value="' + progress + '" aria-label="任务进度"></progress>' : '')
        + '<time>' + html(shortDate(job.finishedAt || job.createdAt)) + '</time></li>';
    }).join('') + '</ul>' : '<div class="empty job-empty"><strong>等待 Agent 开始</strong><span>新任务与结果会自动显示在这里。</span></div>');
  }

  function videoCard(action, result, job) {
    const label = actionNames[action.id] || action.label;
    const state = result?.approved ? badge('已确认', 'success') : result ? badge('待确认') : badge(active(job) ? '生成中' : '等待生成');
    return '<article class="video-card"><div class="card-stage">'
      + (asset(result?.videoUrl)
        ? '<video aria-label="' + html(label) + '视频" src="' + asset(result.videoUrl) + '" muted autoplay loop playsinline controls preload="metadata"></video>'
        : '<div class="empty"><span>' + (active(job) ? 'Agent 正在生成' : '暂无视频') + '</span></div>')
      + '</div><div class="card-caption"><div><strong>' + html(label) + '</strong>'
      + (result?.videoFps ? '<small>' + html(result.videoFps) + ' FPS' + (result.demo ? ' · 演示' : '') + '</small>' : '')
      + '</div>' + state + '</div></article>';
  }

  function sequencePreviews(character, project, jobs, ready) {
    const atlas = project.spriteAtlas;
    const candidates = project.candidates;
    const signature = html(JSON.stringify([selection, character.actions.map(({ id }) => {
      const video = project.animations[id];
      return [video?.videoUrl, video?.approved, video?.videoFps, jobs.some(job => job.action === id && active(job))];
    })]));
    const playback = character.actions.map(action => {
      const result = project.animations[action.id];
      if (!result?.frames?.length) return '';
      return '<article class="frame-card"><strong>' + html(action.label) + ' · ' + result.frames.length + ' 帧</strong>'
        + '<sequence-player data-frames="' + html(JSON.stringify(result.frames)) + '" data-fps="' + html(result.exportFps || atlas?.fps)
        + '" data-loop="true"></sequence-player></article>';
    }).join('');
    const candidateMarkup = candidates.length ? '<details id="candidates" class="panel candidate-panel" data-signature="'
      + html(selection + ':' + candidates.map(item => item.id).join(',') + ':' + project.selectedId) + '"><summary>原画候选 <span>'
      + candidates.length + ' 张</span></summary><div class="part-grid">'
      + candidates.map((item, index) => '<article class="part-card"><div class="checker">' + showImage(item.url, '原画 V' + (index + 1))
        + '</div><div class="card-caption"><strong>V' + (index + 1) + '</strong>'
        + (item.id === project.selectedId ? badge('已锁定', 'success') : item.demo ? badge('演示') : '') + '</div></article>').join('')
      + '</div></details>' : '';
    return '<section id="motion" class="panel preview-panel" data-signature="' + signature + '">'
      + '<div class="panel-head"><h2>动作视频</h2><span class="muted">四动作循环预览</span></div>'
      + '<div class="video-grid">' + character.actions.map(action => videoCard(action, project.animations[action.id], jobs.find(job => job.action === action.id && active(job)))).join('')
      + '</div></section>'
      + '<section id="delivery" class="panel preview-panel" data-signature="'
      + html(JSON.stringify([selection, atlas?.atlasUrl, Object.values(project.animations).map(item => item.frames?.[0]), ready[1]])) + '">'
      + '<div class="panel-head"><h2>序列帧交付</h2>' + (atlas ? skillButton('sequence') : '')
      + (atlas ? '<span class="muted">' + html(atlas.resolution + ' × ' + atlas.resolution + ' · ' + atlas.fps + ' FPS · ' + atlas.layout.totalFrames + ' 帧') + '</span>' : '')
      + '</div>'
      + (atlas ? '<div class="deliver-body"><div class="atlas checker">' + showImage(atlas.atlasUrl, '已导出精灵图') + '</div>'
        + '<div><div class="downloads">' + download(atlas.atlasUrl, '精灵图 PNG') + download(atlas.zipUrl, '完整 ZIP')
        + download(atlas.manifestUrl, '帧坐标 JSON') + '</div><div class="frame-grid">' + playback + '</div></div></div>'
        : '<div class="empty"><strong>' + (ready[1] ? '等待 Agent 导出' : '等待逐个确认动作视频') + '</strong></div>')
      + '</section>' + candidateMarkup;
  }

  function skillButton(kind) {
    return '<button class="download" data-path="skill" data-skill-source="' + kind + '">配置技能 ↗</button>';
  }

  function bonePreviews(bone) {
    const parts = bone.parts;
    const rig = bone.rig;
    const shared = new Map((rig?.setup?.slots || []).filter(s => s.source).map(s => [s.part, s.source]));
    return '<section id="motion" class="panel preview-panel" data-signature="parts-' + html(selection + ':' + parts?.id + ':' + rig?.id) + '">'
      + '<div class="panel-head"><h2>透明部件</h2>' + (parts ? '<span class="muted">' + html(parts.pieces.length + ' 个 · ' + parts.source) + '</span>' : '') + '</div>'
      + (parts ? '<div class="part-grid">' + parts.pieces.map(piece => {
        const source = parts.pieces.find(p => p.name === shared.get(piece.name));
        return '<article class="part-card"><div class="checker">' + showImage((source || piece).url, piece.name) + '</div>'
          + '<div class="card-caption"><div><strong>' + html(piece.name) + '</strong><small>'
          + html(source ? '绑定复用 ' + source.name + '，独立控制' : piece.description) + '</small></div>'
          + download(piece.url, source ? '原拆件' : 'PNG') + '</div></article>';
      }).join('') + '</div>' : '<div class="empty"><strong>等待 Agent 拆图</strong><span>部件发布后可逐张检查轮廓和透明区域。</span></div>')
      + '</section><section id="delivery" class="panel preview-panel" data-signature="rig-' + html(selection + ':' + rig?.id + ':' + data.workflow.bone2dAvailable) + '">'
      + '<div class="panel-head"><h2>骨骼动画预览与交付</h2>' + (rig ? skillButton('bone') : '')
      + (rig ? '<span class="muted">' + html(rig.bones + ' 根骨骼 · Spine ' + rig.spineVersion) + '</span>' : '') + '</div>'
      + (rig ? '<iframe class="bone-player" sandbox="allow-scripts" src="' + asset(rig.playerUrl) + '" title="Bone-2D 动画播放器"></iframe>'
        + '<div class="panel-foot"><span>' + html(rig.animations.map(name => actionNames[name] || name).join(' · ')) + '</span>'
        + '<div class="downloads">' + download(rig.projectUrl, 'Bone-2D 工程') + download(rig.spineUrl, 'Spine 图集与骨骼 ZIP') + '</div></div>'
        : '<div class="empty"><strong>等待 Agent 发布 Bone-2D 工程</strong><span>' + (data.workflow.bone2dAvailable
          ? '本机 Bone-2D 已就绪' : '本机未找到 Bone-2D 命令行') + '</span></div>') + '</section>';
  }

  function render() {
    if (!data) return;
    // A previously started service can still serve the new static files.
    // Keep existing animation sessions in place when the skill service is separate.
    const needsSkillService = !data.skillTools?.stages && ['4317', '4318', '4319'].includes(location.port);
    if (route === 'skill' && needsSkillService) {
      const url = new URL(location.href);
      url.port = '4320';
      url.searchParams.set('path', 'skill');
      if (selection) url.searchParams.set('character', selection);
      location.assign(url);
      return;
    }
    if (data.skillsOnly) document.querySelectorAll('.topbar-end a, .sidebar-gallery-link').forEach(link => { link.port = '4317'; });
    if (route === 'skill' && skillFilter !== 'all' && !data.characters.some(c => c.id === selection && matches(c))) skillFilter = 'all';
    if (!data.characters.some(c => c.groupId === groupFilter)) groupFilter = 'all';
    const character = data.characters.find(item => item.id === selection) ?? data.characters[0];
    if (!character) return;
    selection = character.id;
    if (groupFilter !== 'all' && groupFilter !== character.groupId) groupFilter = 'all';
    const project = data.project[selection];
    const bone = data.workflow.bone[selection];
    const jobs = data.jobs.filter(job => job.characterId === selection && (route === 'skill') === !!job.type?.startsWith('skill-'));
    const ready = readiness(character, project, bone)[route];
    $('#workspace').dataset.path = route;
    $('#role-id').textContent = [character.groupName, selection].filter(Boolean).join(' · ');
    $('#role-name').textContent = character.name;
    $('#role-type').textContent = [character.role, character.brief].filter(Boolean).join(' · ');
    const groupReview = route === 'bone' && data.characters.some(c => c.groupId === character.groupId && data.workflow.bone[c.id]?.rig?.reviewUrl);
    const skillLabel = '普通攻击 · 每个角色 1 个技能';
    setMarkup('#review-mode', groupReview
      ? '<a href="/bone-review.html?group=' + encodeURIComponent(character.groupId) + '&amp;character=' + encodeURIComponent(selection) + '">同组动作验收 ↗</a>'
      : route === 'skill' ? skillLabel : data.mode === 'demo' && route === 'sequence' ? '演示模式 · 只读预览' : '只读预览');
    document.querySelectorAll('.path-switch button').forEach(button => button.setAttribute('aria-pressed', button.dataset.path === route));
    renderCharacters();
    $('#skill-workspace').hidden = route !== 'skill';
    if (route === 'skill') {
      setMarkup('#hero', '');
      setMarkup('#previews', '');
      desk.show({ character, project, data, jobs, skillFilter });
      return;
    }
    desk.hide();
    renderPipeline(project, bone, jobs, ready, character);
    renderHero(character, project, bone);
    renderJobs(jobs, bone);
    setMarkup('#previews', route === 'sequence' ? sequencePreviews(character, project, jobs, ready) : bonePreviews(bone));
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (!data && (button.dataset.group || button.dataset.skillFilter || button.dataset.path)) return;
    if (button.dataset.group || button.dataset.skillFilter) {
      groupFilter = button.dataset.group || 'all';
      skillFilter = button.dataset.skillFilter || 'all';
      window.animStudio.sessionStorage.setItem('workflow.group', groupFilter);
      const visible = data.characters.filter(item => (groupFilter === 'all' || item.groupId === groupFilter) && matches(item));
      if (visible.length && !visible.some(item => item.id === selection)) selection = visible[0].id;
      if (selection) window.animStudio.sessionStorage.setItem('workflow.character', selection);
      const url = new URL(location.href);
      if (groupFilter === 'all') url.searchParams.delete('group');
      else url.searchParams.set('group', groupFilter);
      if (selection) url.searchParams.set('character', selection);
      history.replaceState(null, '', url);
      render();
      return;
    }
    if (button.dataset.character || button.dataset.path || button.dataset.skillSource) {
      const toSkill = button.dataset.path === 'skill' || !!button.dataset.skillSource;
      if (button.dataset.character) {
        selection = button.dataset.character;
        if (button.closest('.fx-gallery')) {
          groupFilter = skillFilter = 'all';
          window.animStudio.sessionStorage.setItem('workflow.group', 'all');
        }
      }
      if (toSkill) {
        skillSource = button.dataset.skillSource || (route === 'skill' ? skillSource : route);
        window.animStudio.sessionStorage.setItem('workflow.skillSource', skillSource);
        skillFilter = 'all';
      }
      if (button.dataset.path) route = button.dataset.path;
      if (selection) window.animStudio.sessionStorage.setItem('workflow.character', selection);
      window.animStudio.sessionStorage.setItem('workflow.path', route);
      const url = new URL(location.href);
      if (selection) url.searchParams.set('character', selection);
      if (groupFilter === 'all') url.searchParams.delete('group');
      url.searchParams.set('path', route);
      if (route === 'skill') url.searchParams.set('source', skillSource);
      else url.searchParams.delete('source');
      if (toSkill) { url.searchParams.delete('stage'); url.searchParams.delete('gallery'); }
      url.hash = '';
      if (data?.skillsOnly && route !== 'skill') {
        url.port = '4317';
        location.assign(url);
        return;
      }
      history.replaceState(null, '', url);
      if (toSkill && data.skillSource !== skillSource) { refresh(); return; }
      render();
      if (button.dataset.character) document.querySelector('[data-character="' + selection + '"]')?.focus({ preventScroll: true });
    }
    if (button.dataset.image) {
      $('#dialog-title').textContent = button.dataset.label;
      $('#dialog-image').src = button.dataset.image;
      $('#dialog-image').alt = button.dataset.label;
      $('#asset-dialog').showModal();
    }
  });
  $('#close-dialog').addEventListener('click', () => $('#asset-dialog').close());
  $('#asset-dialog').addEventListener('click', event => {
    if (event.target === $('#asset-dialog')) $('#asset-dialog').close();
  });

  let timer, requestId = 0;
  async function refresh() {
    clearTimeout(timer);
    const request = ++requestId;
    try {
      const endpoint = '/api/workflows' + (route === 'skill' ? '?source=' + skillSource : '');
      const response = await window.animStudio.fetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const next = await response.json();
      if (request !== requestId) return;
      const initial = !data;
      data = next;
      if (route === 'skill' && next.skillSource) skillSource = next.skillSource;
      render();
      if (initial && route === 'bone' && location.hash === '#delivery') {
        requestAnimationFrame(() => $('#delivery')?.scrollIntoView({ block: 'start' }));
      }
      $('#connection').textContent = '进度同步中';
      $('#connection').classList.add('online');
      $('#error').hidden = true;
    } catch (error) {
      $('#connection').textContent = '同步中断';
      $('#connection').classList.remove('online');
      $('#error').textContent = data ? '暂时无法更新。页面保留最近一次同步结果。' : '未能读取角色进度，正在重试。';
      $('#error').hidden = false;
      console.error(error);
    } finally {
      if (request === requestId) timer = setTimeout(refresh, route === 'skill' && data?.jobs?.some(active) ? 1250 : 3500);
    }
  }
  refresh();
})();
