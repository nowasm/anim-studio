'use strict';

const POOL_API = '/api/pool';
const CURATION_API = '/api/pool/curation';
let TAGS = [];

const query = new URLSearchParams(location.search);
let activeFilter = query.get('filter') || window.animStudio.sessionStorage.getItem('pool.filter') || 'available';
if (activeFilter === 'selected') activeFilter = 'approved';
let activeBatch = query.get('batch') || window.animStudio.sessionStorage.getItem('pool.batch') || 'all';
let poolData = { total: 0, items: {}, refs: [], rejectedSources: {}, rosterBySource: {} };
let activeDialogPoolId = null;
let saving = false;

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[ch]);

function itemBatch(item) {
  return Number(item.batch) || (poolData.batchSize > 0 ? Math.ceil(item.index / poolData.batchSize) : 1);
}

function isAvailable(item) {
  return item.effectiveState === 'available';
}

function isApproved(item) {
  return item.effectiveState === 'approved';
}

function isNewPick(item) {
  return item.effectiveState === 'new';
}

function isDropped(item) {
  return item.effectiveState === 'drop';
}

function effectiveGroup(item) {
  if (isDropped(item)) return 'drop';
  if (item.poolSelection?.groupId) return item.poolSelection.groupId;
  if (item.roster?.groupId) return item.roster.groupId;
  return item.curation || '';
}

function renderRefs() {
  const refs = poolData.refs || [];
  const title = document.getElementById('reference-title');
  title.style.display = refs.length ? 'flex' : 'none';
  title.hidden = !refs.length;
  title.querySelector('h2').textContent = `原画风基准（${refs.length} 张参考图，可直接复用）`;
  const strip = document.querySelector('.refs');
  if (strip.dataset.refs !== JSON.stringify(refs)) {
    strip.dataset.refs = JSON.stringify(refs);
    strip.innerHTML = refs.map((r, i) =>
      `<article class="ref-card" data-ref-source="${escapeHtml(r.sourceTag)}"><div class="thumb checker" data-zoom="${escapeHtml(r.url)}" data-title="${escapeHtml(r.label)}"><img src="${escapeHtml(r.url)}" alt="${escapeHtml(r.label)}"></div><div class="cap"><strong>参考 ${i + 1} (${escapeHtml(r.file)})</strong><span class="ref-status"></span></div></article>`
    ).join('');
  }
  const refMap = new Map((poolData.refs || []).map(r => [r.sourceTag, r]));
  document.querySelectorAll('[data-ref-source]').forEach(card => {
    const src = card.dataset.refSource;
    const info = refMap.get(src);
    const statusEl = card.querySelector('.ref-status');
    if (!info || !statusEl) return;
    card.style.opacity = info.deprecated ? '0.45' : '1';
    card.style.borderColor = info.deprecated ? '#7d3a41' : info.artApproved ? '#446057' : '#313947';
    if (info.deprecated) {
      statusEl.textContent = '已淘汰';
      statusEl.style.color = '#ffb4b4';
    } else if (info.artApproved && info.roster) {
      statusEl.textContent = `已通过 · ${info.roster.groupShort}`;
      statusEl.style.color = '#9ee1c0';
    } else {
      statusEl.textContent = '未编入';
      statusEl.style.color = '#9fb0c8';
    }
  });
}

function renderFilters() {
  const allItems = Object.values(poolData.items);
  const batches = [...new Set(allItems.map(itemBatch))].sort((a, b) => a - b);
  const batchDefs = [['all', `全部批次 (${allItems.length})`], ...batches.map(n => {
    const count = allItems.filter(i => itemBatch(i) === n).length;
    const label = poolData.batches?.[n - 1];
    return [String(n), `第 ${n} 批${label ? ' · ' + label : ''} (${count})`];
  })];
  if (!batchDefs.some(([id]) => id === activeBatch)) activeBatch = 'all';
  const scoped = activeBatch === 'all' ? allItems : allItems.filter(i => String(itemBatch(i)) === activeBatch);
  const counts = {
    available: 0, all: 0, approved: 0, new: 0, drop: 0,
    ...Object.fromEntries(TAGS.map(([id]) => [id, 0])),
  };
  for (const item of scoped) {
    counts.all++;
    if (isAvailable(item)) counts.available++;
    else if (isApproved(item)) counts.approved++;
    else if (isNewPick(item)) counts.new++;
    else if (isDropped(item)) counts.drop++;
    const g = effectiveGroup(item);
    if (counts[g] !== undefined && g !== 'drop') counts[g]++;
  }

  const stateDefs = [
    ['available', `可用候选 (${counts.available})`],
    ['approved', `已通过 (${counts.approved})`],
    ['new', `新补选待审 (${counts.new})`],
    ['drop', `已淘汰 (${counts.drop})`],
    ['all', `全部 (${counts.all})`],
  ];
  const groupDefs = TAGS.filter(([id]) => id !== 'drop').map(([id, label]) => [id, `${label} (${counts[id]})`]);

  const box = document.getElementById('filters');
  box.innerHTML =
    `<div class="filters"><span class="filter-label">批次</span>`
    + batchDefs.map(([id, label]) =>
      `<button type="button" class="pill" data-batch="${id}" aria-pressed="${activeBatch === id}">${escapeHtml(label)}</button>`
    ).join('')
    + `</div>`
    + `<div class="filters"><span class="filter-label">筛选</span>`
    + stateDefs.map(([id, label]) =>
      `<button type="button" class="pill ${id === 'drop' ? 'pill-drop' : ''}" data-filter="${id}" aria-pressed="${activeFilter === id}">${escapeHtml(label)}</button>`
    ).join('')
    + '<span style="width:1px;height:18px;background:#313947;margin:0 4px;"></span>'
    + groupDefs.map(([id, label]) =>
      `<button type="button" class="pill" data-filter="${id}" aria-pressed="${activeFilter === id}">${escapeHtml(label)}</button>`
    ).join('')
    + `</div>`;

  const totalAvail = allItems.filter(isAvailable).length;
  const totalApproved = allItems.filter(isApproved).length;
  const totalNew = allItems.filter(isNewPick).length;
  const totalDrop = allItems.filter(isDropped).length;
  const refApproved = (poolData.refs || []).filter(r => r.artApproved).length;
  document.getElementById('summary-counts').textContent =
    `可用候选 ${totalAvail} · 已通过 ${totalApproved}（+ 参考图 ${refApproved} = 共 ${totalApproved + refApproved}，与原画总览一致） · 新补选待审 ${totalNew} · 已淘汰 ${totalDrop}`;
}

function updateDialogControls() {
  const dropBtn = document.getElementById('dlg-drop');
  if (!activeDialogPoolId || !poolData.items[activeDialogPoolId]) {
    dropBtn.hidden = true;
    return;
  }
  const item = poolData.items[activeDialogPoolId];
  const dropped = isDropped(item);
  dropBtn.hidden = false;
  dropBtn.textContent = dropped ? '恢复可用' : '标记淘汰';
  dropBtn.classList.toggle('danger', !dropped);
  dropBtn.classList.toggle('primary', dropped);
}

function renderGrid() {
  TAGS = [...poolData.groups.map(g => [g.id, g.short || g.name]), ['drop', '淘汰']];
  document.querySelector('header h1').textContent = poolData.title || '原画候选池';
  renderRefs();
  renderFilters();
  const items = Object.values(poolData.items).sort((a, b) => a.index - b.index);
  const done = items.filter(i => i.status === 'completed').length;
  const avail = items.filter(isAvailable).length;
  const approved = items.filter(isApproved).length;
  const newPick = items.filter(isNewPick).length;
  const drop = items.filter(isDropped).length;
  const refApproved = (poolData.refs || []).filter(r => r.artApproved).length;
  document.getElementById('status-line').textContent =
    `共 ${done} / ${poolData.total} 张 · 可用候选 ${avail} · 已通过 ${approved}（含参考图共 ${approved + refApproved}） · 新补选 ${newPick} · 已淘汰 ${drop}`;

  const visible = items.filter(item => {
    if (activeBatch !== 'all' && String(itemBatch(item)) !== activeBatch) return false;
    if (activeFilter === 'all') return true;
    if (activeFilter === 'available') return isAvailable(item);
    if (activeFilter === 'approved') return isApproved(item);
    if (activeFilter === 'new') return isNewPick(item);
    if (activeFilter === 'drop') return isDropped(item);
    return effectiveGroup(item) === activeFilter;
  });

  const grid = document.getElementById('grid');
  if (!visible.length) {
    grid.innerHTML = '<div class="empty-box" style="grid-column:1/-1;">当前筛选条件下暂无原画。</div>';
    return;
  }

  grid.innerHTML = visible.map(item => {
    const dropped = isDropped(item);
    const approved = isApproved(item);
    const newPick = isNewPick(item);
    const groupTag = effectiveGroup(item);
    const batchLabel = 'B' + itemBatch(item);

    let badgeClass = 'avail';
    let badgeText = '可用候选';
    if (dropped) {
      badgeClass = 'drop';
      badgeText = item.roster ? '已淘汰·待替' : '已淘汰';
    } else if (item.roster) {
      badgeClass = approved ? 'approved' : 'selected';
      badgeText = approved
        ? `已通过 · ${item.roster.groupShort}#${item.roster.slotIndex}`
        : `新补选 · ${item.roster.groupShort}#${item.roster.slotIndex}`;
    } else if (item.poolSelection) {
      badgeClass = 'approved';
      badgeText = `已通过 · ${item.poolSelection.groupShort}`;
    }

    const rosterLine = item.roster
      ? `<div class="card-roster" title="${escapeHtml(`${item.roster.groupShort} #${item.roster.slotIndex} · ${item.roster.name} (${item.roster.role})`)}">${escapeHtml(`${item.roster.groupShort} #${item.roster.slotIndex} · ${item.roster.name} · ${item.roster.role}`)}</div>`
      : item.poolSelection
        ? `<div class="card-roster" title="${escapeHtml(`已同步至原画总览「已通过」· ${item.poolSelection.groupShort}`)}">${escapeHtml(`已同步至总览「已通过」· ${item.poolSelection.groupShort}`)}</div>`
        : '';

    const imgHtml = item.status === 'completed'
      ? `<img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.id)}" loading="lazy">`
      : `<div class="empty-box">${item.status === 'failed' ? '生成失败' : 'Codex 生成中…'}</div>`;

    const zoomAttr = item.status === 'completed'
      ? `data-zoom="${escapeHtml(item.url)}" data-pool-id="${escapeHtml(item.id)}" data-title="#${String(item.index).padStart(2, '0')} (${escapeHtml(item.id)} · ${batchLabel}) · ${escapeHtml(item.seed || '')}"`
      : '';

    const color = poolData.tagColors?.[poolData.groups.findIndex(g => g.id === groupTag)];
    const groupColor = /^#[0-9a-f]{6}$/i.test(color) ? color : '';
    const cardClasses = [
      'card',
      groupColor ? 'has-group' : groupTag === 'drop' ? 'tag-drop' : '',
      approved || newPick ? 'is-selected' : '',
    ].filter(Boolean).join(' ');

    return `<article class="${cardClasses}" style="--group-color:${groupColor}">
      <div class="card-head">
        <strong>#${String(item.index).padStart(2, '0')} (${escapeHtml(item.id)}) · ${batchLabel}</strong>
        <span class="card-badge ${badgeClass}" title="${escapeHtml(badgeText)}">${escapeHtml(badgeText)}</span>
      </div>
      ${rosterLine}
      <div class="thumb checker" ${zoomAttr}>${imgHtml}</div>
      <div class="card-seed">${escapeHtml(item.seed || '')}</div>
      <div class="tag-row">${TAGS.map(([tid, label]) => {
        const isActive = tid === 'drop' ? dropped : (!dropped && groupTag === tid);
        const btnLabel = tid === 'drop' ? (dropped ? '恢复' : '淘汰') : label;
        return `<button type="button" class="tag-btn ${tid === 'drop' ? 'drop-btn ' : ''}${isActive ? 'active' : ''}" data-item="${escapeHtml(item.id)}" data-tag="${tid}">${escapeHtml(btnLabel)}</button>`;
      }).join('')}</div>
    </article>`;
  }).join('');

  if (document.getElementById('dlg').open) updateDialogControls();
}

async function mutateCuration(payload) {
  if (saving) return;
  saving = true;
  try {
    const res = await window.animStudio.fetch(CURATION_API, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `HTTP ${res.status}`);
    }
    poolData = await res.json();
    renderGrid();
  } catch (err) {
    alert('保存状态失败：' + err.message);
  } finally {
    saving = false;
  }
}

document.addEventListener('click', event => {
  const batchBtn = event.target.closest('[data-batch]');
  if (batchBtn) {
    activeBatch = batchBtn.dataset.batch;
    window.animStudio.sessionStorage.setItem('pool.batch', activeBatch);
    renderGrid();
    return;
  }
  const filterBtn = event.target.closest('[data-filter]');
  if (filterBtn) {
    activeFilter = filterBtn.dataset.filter;
    window.animStudio.sessionStorage.setItem('pool.filter', activeFilter);
    renderGrid();
    return;
  }
  const tagBtn = event.target.closest('[data-tag]');
  if (tagBtn) {
    const id = tagBtn.dataset.item;
    const tid = tagBtn.dataset.tag;
    const item = poolData.items[id];
    if (!item) return;
    if (tid === 'drop') {
      mutateCuration({ poolId: id, action: isDropped(item) ? 'restore' : 'drop' });
    } else {
      const nextTag = item.curation === tid ? '' : tid;
      mutateCuration({ poolId: id, action: 'tag', tag: nextTag });
    }
    return;
  }
  const zoomBox = event.target.closest('[data-zoom]');
  if (zoomBox) {
    activeDialogPoolId = zoomBox.dataset.poolId || null;
    document.getElementById('dlg-title').textContent = zoomBox.dataset.title || '';
    document.getElementById('dlg-img').src = zoomBox.dataset.zoom;
    updateDialogControls();
    document.getElementById('dlg').showModal();
  }
});

document.getElementById('dlg-drop').addEventListener('click', () => {
  if (!activeDialogPoolId) return;
  const item = poolData.items[activeDialogPoolId];
  if (!item) return;
  mutateCuration({ poolId: activeDialogPoolId, action: isDropped(item) ? 'restore' : 'drop' });
});

document.getElementById('dlg-close').addEventListener('click', () => document.getElementById('dlg').close());
document.getElementById('dlg').addEventListener('click', event => {
  if (event.target.id === 'dlg') event.target.close();
});
document.getElementById('dlg').addEventListener('close', () => {
  activeDialogPoolId = null;
});

document.getElementById('copy-plan').addEventListener('click', async () => {
  const items = Object.values(poolData.items).sort((a, b) => a.index - b.index);
  const avail = items.filter(isAvailable).map(i => i.id);
  const dropped = items.filter(isDropped).map(i => i.id);
  const approvedRefs = (poolData.refs || []).filter(r => r.artApproved);
  const lines = [
    ...TAGS.filter(([id]) => id !== 'drop').map(([id, label]) => {
      const refList = approvedRefs.filter(r => r.roster?.groupId === id).map(r => r.sourceTag);
      const list = items.filter(i => isApproved(i) && effectiveGroup(i) === id).map(i => i.id);
      const all = [...refList, ...list];
      return `${label} · 已通过 (${all.length}): ${all.join(', ') || '无'}`;
    }),
    `新补选待审 (${items.filter(isNewPick).length}): ${items.filter(isNewPick).map(i => i.id).join(', ') || '无'}`,
    `已淘汰 (${dropped.length}): ${dropped.join(', ') || '无'}`,
    `可用候选 (${avail.length}): ${avail.join(', ') || '无'}`,
  ];
  await navigator.clipboard.writeText(lines.join('\n'));
  alert('已复制当前池状态到剪贴板：\n\n' + lines.join('\n'));
});

async function poll() {
  try {
    const res = await window.animStudio.fetch(POOL_API + '?t=' + Date.now(), { cache: 'no-store' });
    if (res.ok && !saving) {
      poolData = await res.json();
      renderGrid();
    }
  } catch (err) {
    console.error(err);
  }
  setTimeout(poll, 4000);
}

poll();
