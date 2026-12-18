(() => {
  'use strict';

  const $ = selector => document.querySelector(selector);
  const query = new URLSearchParams(location.search);

  let route = (query.get('path') || window.animStudio.sessionStorage.getItem('workflow.path')) === 'sequence' ? 'sequence' : 'bone';
  let groupFilter = query.get('group') || window.animStudio.sessionStorage.getItem('gallery.group') || 'all';
  let statusFilter = query.get('status') || window.animStudio.sessionStorage.getItem('gallery.status') || 'all';
  if (!['all', 'active', 'approved', 'new', 'rejected'].includes(statusFilter)) statusFilter = 'all';
  let cols = Number(query.get('cols') || window.animStudio.localStorage.getItem('gallery.cols')) || 4;
  if (![3, 4, 5, 7].includes(cols)) cols = 4;
  let bgMode = window.animStudio.localStorage.getItem('gallery.bg') || 'checker';
  if (!['checker', 'dark', 'light'].includes(bgMode)) bgMode = 'checker';
  let showBaseline = window.animStudio.localStorage.getItem('gallery.baseline') === 'true';

  let data = null;
  let initialPreview = query.get('preview') || '';
  let lastGridSignature = '';
  let lastFilterSignature = '';
  let visibleCards = [];
  let activeDialogId = null;
  let savingRejection = false;

  const html = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
  const asset = url => typeof url === 'string' && /^\/(?:media|bone-preview)\//.test(url) ? html(url) : '';
  const activeJob = job => ['running', 'queued'].includes(job?.status);

  function sourceKey(character) {
    return character.sourceTag || `char:${character.id}`;
  }

  function isRejected(character) {
    return Boolean(data?.rejectedSources?.[sourceKey(character)]);
  }

  function getConcept(character) {
    const project = data.project[character.id] || { candidates: [] };
    const bone = data.workflow.bone[character.id] || {};
    if (route === 'bone') {
      return {
        concept: bone.concept || null,
        status: bone.concept ? '已发布' : '',
        isLocked: false,
        working: activeJob(bone.job) && bone.job?.stage === 'concept',
        detail: bone.concept
          ? [character.sourceTag, bone.concept.width && bone.concept.height ? `${bone.concept.width}×${bone.concept.height}` : null].filter(Boolean).join(' · ')
          : '',
      };
    }
    const locked = project.selectedCandidate;
    const concept = locked || project.candidates?.at(-1) || null;
    const isLocked = Boolean(concept && locked && concept.id === locked.id);
    const working = data.jobs.some(job => job.characterId === character.id && job.type === 'art' && activeJob(job));
    const versionIdx = concept ? project.candidates.findIndex(item => item.id === concept.id) + 1 : 0;
    return {
      concept,
      status: concept ? (isLocked ? '已锁定' : '待锁定') : '',
      isLocked,
      working,
      detail: concept
        ? [versionIdx ? `V${versionIdx}` : null, concept.revisionLabel, concept.demo ? '演示' : null].filter(Boolean).join(' · ')
        : '',
    };
  }

  function accent(group) {
    const color = data.galleryColors?.[group.id];
    return /^#[0-9a-f]{6}$/i.test(color) ? `style="--group-accent:${color}"` : '';
  }

  function extractGroups(characters) {
    const map = new Map();
    for (const character of characters) {
      const id = character.groupId || 'ungrouped';
      if (!map.has(id)) {
        map.set(id, {
          id,
          name: character.groupName || '默认分组',
          short: character.groupShort || character.groupName || '默认',
          shield: character.shieldType || '',
          characters: [],
        });
      }
      const list = map.get(id).characters;
      list.push({ ...character, slotIndex: list.length + 1 });
    }
    return [...map.values()];
  }

  function syncUrl() {
    const url = new URL(location.href);
    url.searchParams.set('path', route);
    if (groupFilter === 'all') url.searchParams.delete('group');
    else url.searchParams.set('group', groupFilter);
    if (statusFilter === 'all') url.searchParams.delete('status');
    else url.searchParams.set('status', statusFilter);
    if (cols === 4) url.searchParams.delete('cols');
    else url.searchParams.set('cols', String(cols));
    history.replaceState(null, '', url);
  }

  function applyViewSettings() {
    const root = $('#gallery-root');
    root.style.setProperty('--cols', String(cols));
    root.dataset.cols = String(cols);
    root.dataset.bg = bgMode;
    root.dataset.baseline = String(showBaseline);

    const dialogStage = $('#dialog-stage');
    dialogStage.dataset.bg = bgMode;
    dialogStage.dataset.baseline = String(showBaseline);

    document.querySelectorAll('[data-path]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.path === route));
    });
    document.querySelectorAll('[data-status]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.status === statusFilter));
    });
    document.querySelectorAll('[data-cols]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.cols) === cols));
    });
    document.querySelectorAll('[data-bg]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.bg === bgMode));
    });
    $('#baseline-toggle').setAttribute('aria-pressed', String(showBaseline));
  }

  function renderFilters(groups) {
    if (groupFilter !== 'all' && !groups.some(g => g.id === groupFilter)) {
      groupFilter = 'all';
    }
    const counts = groups.map(group => {
      const ready = group.characters.filter(c => Boolean(getConcept(c).concept)).length;
      const rejected = group.characters.filter(isRejected).length;
      const approved = group.characters.filter(c => !isRejected(c) && Boolean(c.artApproved)).length;
      const newPick = group.characters.filter(c => !isRejected(c) && !c.artApproved).length;
      return { id: group.id, ready, rejected, approved, newPick, total: group.characters.length };
    });
    const totalReady = counts.reduce((sum, item) => sum + item.ready, 0);
    const totalRejected = counts.reduce((sum, item) => sum + item.rejected, 0);
    const totalApproved = counts.reduce((sum, item) => sum + item.approved, 0);
    const totalNew = counts.reduce((sum, item) => sum + item.newPick, 0);
    const totalAll = counts.reduce((sum, item) => sum + item.total, 0);

    const copyBtn = $('#copy-rejected');
    copyBtn.hidden = totalRejected === 0;
    if (totalRejected > 0) copyBtn.textContent = `复制淘汰清单 (${totalRejected})`;

    const sig = JSON.stringify([groupFilter, statusFilter, route, counts]);
    if (sig === lastFilterSignature) return;
    lastFilterSignature = sig;

    $('#summary-count').textContent = `${totalReady} / ${totalAll} 原画 · 已通过 ${totalApproved} · 新补选 ${totalNew}`
      + (totalRejected ? ` · 已淘汰 ${totalRejected}` : '');

    const allBtn = `<button type="button" class="group-pill" data-group="all" aria-pressed="${groupFilter === 'all'}">`
      + `全部 <span class="pill-count">${totalAll}</span></button>`;

    const groupBtns = groups.map((group, idx) => {
      const stat = counts[idx];
      return `<button type="button" class="group-pill" data-group="${html(group.id)}" ${accent(group)} aria-pressed="${groupFilter === group.id}">`
        + `<span class="group-dot" aria-hidden="true"></span>`
        + `${html(group.short)}`
        + `<span class="pill-count">${stat.ready}/${stat.total}${stat.rejected ? ` · 淘${stat.rejected}` : ''}</span></button>`;
    }).join('');

    $('#group-filters').innerHTML = allBtn + groupBtns;
  }

  function renderCard(character) {
    const info = getConcept(character);
    const url = info.concept?.url;
    const isElite = (character.role || '').includes('精英');
    const isPoolPick = Boolean(character.poolPick);
    const rejected = isRejected(character);
    const workbenchUrl = isPoolPick
      ? `/pool.html?filter=${encodeURIComponent(character.groupId || 'selected')}`
      : `/?character=${encodeURIComponent(character.id)}&path=${encodeURIComponent(route)}`;

    const leftTag = `<span class="stage-tags-left">`
      + `<span class="badge slot-num">#${character.slotIndex}</span>`
      + (isElite ? '<span class="badge elite">精英</span>' : '')
      + (isPoolPick ? '<span class="badge new-pick">池选</span>' : '')
      + `</span>`;

    const rightTag = rejected
      ? '<span class="badge rejected">已淘汰</span>'
      : info.working
        ? '<span class="badge working">生成中</span>'
        : info.isLocked
          ? '<span class="badge locked">已锁定</span>'
          : character.artApproved
            ? '<span class="badge locked">已通过</span>'
            : '<span class="badge new-pick">新补选</span>';

    const stageContent = asset(url)
      ? `<button type="button" class="image-button" data-open-id="${html(character.id)}" aria-label="${html('放大查看 ' + character.name + ' 原画')}">`
        + `<img src="${asset(url)}" alt="${html(character.name + ' 原画')}" loading="lazy">`
        + `</button>`
      : `<div class="empty-stage"><strong>${info.working ? 'Agent 正在生成' : '暂无原画'}</strong><span>${route === 'bone' ? '骨骼原画' : '序列帧原画'}</span></div>`;

    const approveBtn = !rejected && !character.artApproved
      ? `<button type="button" class="mini-btn approve-btn" data-approve-id="${html(character.id)}" title="确认通过这张原画">通过</button>`
      : '';
    const unpickBtn = isPoolPick && !rejected
      ? `<button type="button" class="mini-btn unpick-btn" data-unpick-id="${html(character.id)}" title="移出该分组并退回候选池可用状态">移出</button>`
      : '';

    return `<article class="art-card${isElite ? ' is-elite' : ''}${rejected ? ' is-rejected' : ''}" data-character-id="${html(character.id)}">`
      + `<div class="art-stage">`
      + `<div class="stage-tags">${leftTag}${rightTag}</div>`
      + stageContent
      + `<div class="baseline-line" aria-hidden="true"><span>85%</span></div>`
      + `</div>`
      + `<div class="art-meta">`
      + `<div class="art-meta-top">`
      + `<a class="art-name" href="${html(workbenchUrl)}" title="${html(character.name)}">${html(character.name)}</a>`
      + `<span class="art-role">${html(character.role || '')}</span>`
      + `</div>`
      + `<p class="art-brief" title="${html(character.brief || '')}">${html(character.brief || '')}</p>`
      + `<div class="art-foot">`
      + `<span class="art-id" title="${html(info.detail || character.id)}">${html(info.detail || character.id)}</span>`
      + `<div class="art-links">`
      + approveBtn
      + unpickBtn
      + `<button type="button" class="mini-btn${rejected ? ' is-rejected' : ''}" data-toggle-reject="${html(character.id)}" title="${rejected ? '取消淘汰标记' : '标记这张原画为淘汰（同步到候选池）'}">${rejected ? '恢复' : '淘汰'}</button>`
      + (asset(url) ? `<a class="mini-link" download href="${asset(url)}" title="下载 PNG 原画">PNG ↓</a>` : '')
      + `<a class="mini-link" href="${html(workbenchUrl)}" title="${isPoolPick ? '在候选池查看' : '在工作台查看详情'}">${isPoolPick ? '候选池 →' : '工作台 →'}</a>`
      + `</div></div></div></article>`;
  }

  function matchesStatus(character) {
    if (statusFilter === 'all') return true;
    const rejected = isRejected(character);
    if (statusFilter === 'rejected') return rejected;
    if (rejected) return false;
    if (statusFilter === 'approved') return Boolean(character.artApproved);
    if (statusFilter === 'new') return !character.artApproved;
    return true;
  }

  function renderGallery() {
    if (!data) return;
    applyViewSettings();
    const groups = extractGroups(data.characters);
    renderFilters(groups);

    const shownGroups = (groupFilter === 'all'
      ? groups
      : groups.filter(group => group.id === groupFilter))
      .map(group => ({ ...group, visibleCharacters: group.characters.filter(matchesStatus) }))
      .filter(group => group.visibleCharacters.length > 0);

    visibleCards = shownGroups.flatMap(group =>
      group.visibleCharacters.map(character => ({ character, group, info: getConcept(character) })),
    );

    const gridSig = JSON.stringify([
      route,
      groupFilter,
      statusFilter,
      shownGroups.map(group => [
        group.id,
        group.visibleCharacters.map(c => {
          const info = getConcept(c);
          return [c.id, info.concept?.url || '', info.isLocked, info.working, info.detail, isRejected(c), Boolean(c.artApproved)];
        }),
      ]),
    ]);

    if (gridSig !== lastGridSignature) {
      lastGridSignature = gridSig;
      const sectionsMarkup = shownGroups.map(group => {
        const groupIdx = groups.findIndex(g => g.id === group.id) + 1;
        const readyCount = group.characters.filter(c => Boolean(getConcept(c).concept)).length;
        const rejectedCount = group.characters.filter(isRejected).length;
        return `<section class="group-section" data-group="${html(group.id)}" ${accent(group)} aria-labelledby="group-title-${html(group.id)}">`
          + `<header class="group-header">`
          + `<div class="group-title-block">`
          + `<span class="group-index">第 ${groupIdx} 组</span>`
          + `<h2 id="group-title-${html(group.id)}">${html(group.name)}</h2>`
          + (group.shield ? `<span class="group-shield">${html(group.shield)}</span>` : '')
          + `</div>`
          + `<div class="group-stats"><strong>${readyCount} / ${group.characters.length}</strong><span>${rejectedCount ? `已淘汰 ${rejectedCount}` : '已发布原画'}</span></div>`
          + `</header>`
          + `<div class="art-grid">${group.visibleCharacters.map(renderCard).join('')}</div>`
          + `</section>`;
      }).join('');

      $('#groups-container').innerHTML = sectionsMarkup || '<div class="loading-state">当前筛选下没有角色。</div>';
    }

    if (initialPreview) {
      const targetId = initialPreview;
      initialPreview = '';
      openDialog(targetId);
    } else if (activeDialogId && $('#asset-dialog').open) {
      updateDialog(activeDialogId);
    }
  }

  function navigableItems() {
    return visibleCards.filter(item => Boolean(asset(item.info.concept?.url)));
  }

  function updateDialog(characterId) {
    const items = navigableItems();
    const index = items.findIndex(item => item.character.id === characterId);
    if (index === -1) return false;

    activeDialogId = characterId;
    const { character, group, info } = items[index];
    const url = info.concept.url;
    const rejected = isRejected(character);
    const workbenchUrl = character.poolPick
      ? `/pool.html?filter=${encodeURIComponent(character.groupId || 'selected')}`
      : `/?character=${encodeURIComponent(character.id)}&path=${encodeURIComponent(route)}`;

    $('#dialog-group').textContent = `${group.name} · #${character.slotIndex} · ${character.role || ''}`;
    $('#dialog-title').textContent = character.name + (rejected ? '（已淘汰）' : '');
    $('#dialog-meta').textContent = [character.id, info.detail].filter(Boolean).join(' · ');
    $('#dialog-image').src = url;
    $('#dialog-image').alt = `${character.name} 原画`;
    $('#dialog-brief').textContent = character.brief || '';
    $('#dialog-index').textContent = `${index + 1} / ${items.length}`;
    $('#dialog-workbench').href = workbenchUrl;
    $('#dialog-workbench').textContent = character.poolPick ? '在候选池查看 ↗' : '在工作台打开 ↗';
    $('#dialog-download').href = url;
    $('#dialog-prev').disabled = items.length <= 1;
    $('#dialog-next').disabled = items.length <= 1;

    const rejectBtn = $('#dialog-reject');
    rejectBtn.textContent = rejected ? '取消淘汰' : '标记淘汰';
    rejectBtn.classList.toggle('is-rejected', rejected);
    return true;
  }

  function openDialog(characterId) {
    if (!updateDialog(characterId)) return;
    if (!$('#asset-dialog').open) $('#asset-dialog').showModal();
  }

  function stepDialog(delta) {
    const items = navigableItems();
    if (items.length <= 1 || !activeDialogId) return;
    const current = items.findIndex(item => item.character.id === activeDialogId);
    if (current === -1) return;
    const next = (current + delta + items.length) % items.length;
    updateDialog(items[next].character.id);
  }

  async function mutateGalleryCuration(characterId, payload) {
    if (!data || savingRejection) return;
    const character = data.characters.find(item => item.id === characterId);
    if (!character) return;
    savingRejection = true;
    try {
      const response = await window.animStudio.fetch('/api/pool/curation', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceTag: sourceKey(character), ...payload }),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${response.status}`);
      }
      const fresh = await window.animStudio.fetch('/api/workflows?includePool=1', { cache: 'no-store' });
      if (fresh.ok) data = await fresh.json();
      lastGridSignature = '';
      lastFilterSignature = '';
      renderGallery();
      if (activeDialogId && $('#asset-dialog').open) {
        if (!updateDialog(activeDialogId)) $('#asset-dialog').close();
      }
    } catch (error) {
      alert('保存状态失败：' + error.message);
    } finally {
      savingRejection = false;
    }
  }

  function toggleRejectByCharacterId(characterId) {
    const character = data?.characters?.find(item => item.id === characterId);
    if (!character) return;
    mutateGalleryCuration(characterId, { action: isRejected(character) ? 'restore' : 'drop' });
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;

    if (button.dataset.toggleReject) {
      toggleRejectByCharacterId(button.dataset.toggleReject);
      return;
    }
    if (button.dataset.approveId) {
      mutateGalleryCuration(button.dataset.approveId, { action: 'approve' });
      return;
    }
    if (button.dataset.unpickId) {
      mutateGalleryCuration(button.dataset.unpickId, { action: 'tag', tag: '' });
      return;
    }
    if (button.id === 'dialog-reject' && activeDialogId) {
      toggleRejectByCharacterId(activeDialogId);
      return;
    }
    if (button.id === 'copy-rejected' && data) {
      const groups = extractGroups(data.characters);
      const lines = groups.map((group, idx) => {
        const dropped = group.characters.filter(isRejected).map(c => `#${c.slotIndex} ${c.name} (${c.sourceTag || c.id})`);
        return `第 ${idx + 1} 组 · ${group.short}: ${dropped.length ? dropped.join('，') : '无淘汰'}`;
      });
      navigator.clipboard.writeText(lines.join('\n')).then(() => {
        alert('已复制淘汰清单到剪贴板：\n\n' + lines.join('\n'));
      });
      return;
    }
    if (button.dataset.group) {
      groupFilter = button.dataset.group;
      window.animStudio.sessionStorage.setItem('gallery.group', groupFilter);
      syncUrl();
      renderGallery();
      return;
    }
    if (button.dataset.status) {
      statusFilter = button.dataset.status;
      window.animStudio.sessionStorage.setItem('gallery.status', statusFilter);
      syncUrl();
      renderGallery();
      return;
    }
    if (button.dataset.path) {
      route = button.dataset.path;
      window.animStudio.sessionStorage.setItem('workflow.path', route);
      syncUrl();
      renderGallery();
      return;
    }
    if (button.dataset.cols) {
      cols = Number(button.dataset.cols);
      window.animStudio.localStorage.setItem('gallery.cols', String(cols));
      syncUrl();
      applyViewSettings();
      return;
    }
    if (button.dataset.bg) {
      bgMode = button.dataset.bg;
      window.animStudio.localStorage.setItem('gallery.bg', bgMode);
      applyViewSettings();
      return;
    }
    if (button.id === 'baseline-toggle') {
      showBaseline = !showBaseline;
      window.animStudio.localStorage.setItem('gallery.baseline', String(showBaseline));
      applyViewSettings();
      return;
    }
    if (button.dataset.openId) {
      openDialog(button.dataset.openId);
      return;
    }
    if (button.id === 'dialog-prev') {
      stepDialog(-1);
      return;
    }
    if (button.id === 'dialog-next') {
      stepDialog(1);
      return;
    }
    if (button.id === 'close-dialog') {
      $('#asset-dialog').close();
    }
  });

  $('#asset-dialog').addEventListener('click', event => {
    const dialog = $('#asset-dialog');
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const inside = event.clientX >= rect.left && event.clientX <= rect.right
      && event.clientY >= rect.top && event.clientY <= rect.bottom;
    if (!inside) dialog.close();
  });
  $('#asset-dialog').addEventListener('close', () => {
    activeDialogId = null;
  });

  document.addEventListener('keydown', event => {
    if (!$('#asset-dialog').open) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      stepDialog(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      stepDialog(1);
    }
  });

  async function refresh() {
    try {
      const response = await window.animStudio.fetch('/api/workflows?includePool=1', { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      if (!savingRejection) {
        data = await response.json();
        renderGallery();
      }
      $('#connection').textContent = '进度同步中';
      $('#connection').classList.add('online');
      $('#error').hidden = true;
    } catch (error) {
      $('#connection').textContent = '同步中断';
      $('#connection').classList.remove('online');
      $('#error').textContent = data ? '暂时无法更新。页面保留最近一次同步结果。' : '未能读取角色原画，正在重试。';
      $('#error').hidden = false;
      console.error(error);
    } finally {
      setTimeout(refresh, 3500);
    }
  }

  applyViewSettings();
  refresh();
})();
