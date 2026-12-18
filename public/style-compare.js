(() => {
  'use strict';

  const $ = sel => document.querySelector(sel);
  let data = { total: 0, items: {}, decisions: {}, groups: [] };
  let activeGroup = window.animStudio.sessionStorage.getItem('sc.group') || 'all';
  let activeMode = window.animStudio.localStorage.getItem('sc.mode') || 'side';
  let activeBg = window.animStudio.localStorage.getItem('sc.bg') || 'checker';
  let activeDecFilter = window.animStudio.sessionStorage.getItem('sc.dec') || 'all';
  let blinkState = {};
  let dialogId = null;
  let dialogSliderMode = false;
  let lastRenderSig = '';
  let saving = false;

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const groupLabel = gid => (data.groups || []).find(g => g.id === gid)?.short || gid;

  function badgeStyle(id) {
    const colors = data.style?.badgeColors?.[id];
    return Array.isArray(colors) && colors.length === 2 && colors.every(c => /^#[0-9a-f]{6}$/i.test(c))
      ? `style="border-color:${colors[0]};color:${colors[1]}"` : '';
  }

  function sortedItems() {
    const order = Object.fromEntries(data.groups.map((g, i) => [g.id, i + 1]));
    return Object.values(data.items || {}).sort((a, b) =>
      (order[a.groupId] || 9) - (order[b.groupId] || 9) || Number(a.id.slice(1)) - Number(b.id.slice(1))
    );
  }

  function filteredItems() {
    return sortedItems().filter(item => {
      if (activeGroup !== 'all' && item.groupId !== activeGroup) return false;
      const dec = data.decisions?.[item.id] || '';
      if (activeDecFilter === 'pending') return !dec;
      if (activeDecFilter !== 'all') return dec === activeDecFilter;
      return true;
    });
  }

  function applySettings() {
    const root = $('#compare-root');
    root.dataset.mode = activeMode;
    root.dataset.bg = activeBg;
    $('#dlg-body').dataset.bg = activeBg;
    document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === activeMode)));
    document.querySelectorAll('[data-bg]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.bg === activeBg)));
    document.querySelectorAll('[data-dec-filter]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.decFilter === activeDecFilter)));
  }

  function renderFilters(all) {
    const counts = { all: all.length, ...Object.fromEntries(data.groups.map(g => [g.id, 0])) };
    for (const item of all) if (counts[item.groupId] !== undefined) counts[item.groupId]++;
    const defs = [
      ['all', `全部 (${counts.all})`],
      ...data.groups.map(({ id: gid }) => [gid, `${groupLabel(gid)} (${counts[gid]})`]),
    ];
    $('#group-filters').innerHTML = defs.map(([id, label]) =>
      `<button type="button" class="pill" data-group="${id}" aria-pressed="${activeGroup === id}">${esc(label)}</button>`
    ).join('');
  }

  function versionedAfterUrl(item) {
    return item.afterUrl + (item.updatedAt ? `?t=${encodeURIComponent(item.updatedAt)}` : '');
  }

  function renderStage(item) {
    const ready = item.status === 'completed';
    const afterSrc = versionedAfterUrl(item);
    if (activeMode === 'slider') {
      if (!ready) {
        return `<div class="side-stage"><div class="side-pane stage-bg"><span class="pane-tag">优化前</span><img src="${esc(item.beforeUrl)}" alt="${esc(item.id)} 原图" loading="lazy"></div><div class="side-pane stage-bg"><span class="pane-tag after">优化后</span><div class="pending-box">${item.status === 'running' ? 'Codex 优化重绘中…' : item.status === 'failed' ? '生成失败' : '排队等待中…'}</div></div></div>`;
      }
      return `<div class="slider-stage stage-bg" data-slider="${esc(item.id)}" style="--pos:50%;">
        <span class="pane-tag">优化前</span>
        <span class="pane-tag after right">优化后</span>
        <img src="${esc(afterSrc)}" alt="${esc(item.id)} 优化后" loading="lazy">
        <div class="slider-before-wrap"><img src="${esc(item.beforeUrl)}" alt="${esc(item.id)} 原图" loading="lazy"></div>
        <div class="slider-handle"></div>
      </div>`;
    }
    if (activeMode === 'blink') {
      const showBefore = Boolean(blinkState[item.id]);
      const src = (!ready || showBefore) ? item.beforeUrl : afterSrc;
      const tag = (!ready || showBefore) ? '<span class="pane-tag">优化前（点击切新版）</span>' : '<span class="pane-tag after">优化后（点击切原版）</span>';
      return `<div class="blink-stage stage-bg" data-blink="${esc(item.id)}">
        ${tag}
        <img src="${esc(src)}" alt="${esc(item.id)}" loading="lazy">
        <span class="blink-hint">${ready ? '点击画面瞬间切换前后' : (item.status === 'running' ? '优化重绘中…' : '等待中…')}</span>
      </div>`;
    }
    const rightContent = ready
      ? `<img src="${esc(afterSrc)}" alt="${esc(item.id)} 优化后" loading="lazy">`
      : `<div class="pending-box">${item.status === 'running' ? 'Codex 正在重绘优化…' : item.status === 'failed' ? '生成失败，待重试' : '排队等待中…'}</div>`;
    return `<div class="side-stage">
      <div class="side-pane stage-bg" data-zoom="${esc(item.id)}">
        <span class="pane-tag">优化前 · 原图</span>
        <img src="${esc(item.beforeUrl)}" alt="${esc(item.id)} 原图" loading="lazy">
      </div>
      <div class="side-pane stage-bg" data-zoom="${esc(item.id)}">
        <span class="pane-tag after">优化后 · 画风统一+简化</span>
        ${rightContent}
      </div>
    </div>`;
  }

  function renderReferences() {
    const refs = data.references || [];
    const list = data.style?.references || refs.map(r => [r.id, r.label]);
    const strip = $('.ref-strip');
    $('.ref-strip-wrap').hidden = !list.length;
    $('.ref-strip-head strong').textContent = data.style?.label || '画风参考图';
    $('.ref-strip-head span').textContent = data.style?.description || '';
    const markup = list.map(([id, label, muted]) => {
      const ref = refs.find(r => r.id === id);
      return !ref ? '' : `<figure class="ref-mini${muted ? ' muted' : ''}"><div class="checker"><img src="${esc(ref.url)}" alt="${esc(label)}"></div><figcaption>${esc(label)}</figcaption></figure>`;
    }).join('');
    if (strip.innerHTML !== markup) strip.innerHTML = markup;
  }

  function render(force = false) {
    renderReferences();
    applySettings();
    const all = sortedItems();
    renderFilters(all);
    const done = all.filter(i => i.status === 'completed').length;
    const running = all.filter(i => i.status === 'running').length;
    const decs = data.decisions || {};
    const cAfter = all.filter(i => decs[i.id] === 'after').length;
    const cBefore = all.filter(i => decs[i.id] === 'before').length;
    const cRedo = all.filter(i => decs[i.id] === 'redo').length;
    $('#status-line').textContent =
      `已完成 ${done} / ${all.length} 张${running ? ` · 进行中 ${running} 张` : ''} ｜ 审阅：用新版 ${cAfter} · 留原版 ${cBefore} · 需重修 ${cRedo}`;

    const visible = filteredItems();
    const sig = JSON.stringify([activeGroup, activeMode, activeDecFilter, blinkState, visible.map(i => [i.id, i.status, i.updatedAt, decs[i.id] || ''])]);
    if (!force && sig === lastRenderSig) return;
    lastRenderSig = sig;

    const grid = $('#compare-grid');
    if (!visible.length) {
      grid.innerHTML = '<div class="pending-box" style="grid-column:1/-1;padding:36px;">当前筛选下暂无对比项。</div>';
      return;
    }

    grid.innerHTML = visible.map(item => {
      const dec = decs[item.id] || '';
      const statusBadge = item.status === 'running'
        ? '<span class="badge running">重绘中…</span>'
        : `<span class="badge lvl">${esc(item.level)}</span>`;
      return `<article class="cmp-card ${dec ? 'dec-' + dec : ''}" data-card="${esc(item.id)}">
        <div class="cmp-head">
          <div class="cmp-title">
            <span class="badge" ${badgeStyle(item.groupId)}>${esc(groupLabel(item.groupId))}</span>
            <strong>${esc(item.name)}</strong>
            <span class="cmp-id">${esc(item.id)} · B${item.batch}</span>
          </div>
          ${statusBadge}
        </div>
        ${renderStage(item)}
        <div class="cmp-notes">
          <div class="issue"><strong>审查问题：</strong>${esc(item.issues)}</div>
          <div class="change"><strong>优化方向：</strong>${esc(item.changes)}</div>
        </div>
        <div class="cmp-foot">
          <div class="dec-btns">
            <button type="button" class="btn ${dec === 'after' ? 'active-after' : ''}" data-set-dec="${esc(item.id)}" data-val="after">采用新版</button>
            <button type="button" class="btn ${dec === 'before' ? 'active-before' : ''}" data-set-dec="${esc(item.id)}" data-val="before">保留原版</button>
            <button type="button" class="btn ${dec === 'redo' ? 'active-redo' : ''}" data-set-dec="${esc(item.id)}" data-val="redo">需重修</button>
          </div>
          <button type="button" class="btn" data-zoom="${esc(item.id)}">大图精对比 ↗</button>
        </div>
      </article>`;
    }).join('');

    if (dialogId && $('#zoom-dlg').open) updateDialog(dialogId);
  }

  function updateDialog(id) {
    const list = filteredItems();
    const idx = list.findIndex(i => i.id === id);
    if (idx === -1) return false;
    dialogId = id;
    const item = list[idx];
    const dec = data.decisions?.[item.id] || '';
    const ready = item.status === 'completed';
    const afterSrc = versionedAfterUrl(item);

    $('#dlg-title').textContent = `${groupLabel(item.groupId)} · ${item.name} (${item.id})`;
    $('#dlg-sub').textContent = `${item.level} ｜ 批次 B${item.batch}`;
    $('#dlg-notes').innerHTML = `<span style="color:#d6b696;">问题：${esc(item.issues)}</span> &nbsp;｜&nbsp; <span style="color:#b8dfcb;">优化：${esc(item.changes)}</span>`;
    $('#dlg-index').textContent = `${idx + 1} / ${list.length}`;
    $('#dlg-mode-toggle').textContent = dialogSliderMode ? '切换为左右并排' : '切换为滑块拉帘';

    document.querySelectorAll('[data-dlg-dec]').forEach(btn => {
      const v = btn.dataset.dlgDec;
      btn.classList.toggle('active-after', v === 'after' && dec === 'after');
      btn.classList.toggle('active-before', v === 'before' && dec === 'before');
      btn.classList.toggle('active-redo', v === 'redo' && dec === 'redo');
    });

    const body = $('#dlg-body');
    body.dataset.bg = activeBg;
    if (dialogSliderMode && ready) {
      body.innerHTML = `<div class="slider-stage stage-bg dlg-slider-box" data-slider="${esc(item.id)}" style="--pos:50%;">
        <span class="pane-tag">优化前 · 原图</span>
        <span class="pane-tag after right">优化后 · 新版</span>
        <img src="${esc(afterSrc)}" alt="优化后">
        <div class="slider-before-wrap"><img src="${esc(item.beforeUrl)}" alt="优化前"></div>
        <div class="slider-handle"></div>
      </div>`;
    } else {
      body.innerHTML = `<div class="dlg-side">
        <div class="dlg-pane stage-bg"><span class="pane-tag">优化前 · 原图</span><img src="${esc(item.beforeUrl)}" alt="优化前"></div>
        <div class="dlg-pane stage-bg"><span class="pane-tag after">优化后 · 画风统一+简化</span>${ready ? `<img src="${esc(afterSrc)}" alt="优化后">` : '<div class="pending-box">尚未生成完成</div>'}</div>
      </div>`;
    }
    return true;
  }

  function openDialog(id) {
    if (!updateDialog(id)) return;
    if (!$('#zoom-dlg').open) $('#zoom-dlg').showModal();
  }

  function stepDialog(delta) {
    const list = filteredItems();
    if (list.length <= 1 || !dialogId) return;
    const idx = list.findIndex(i => i.id === dialogId);
    if (idx === -1) return;
    updateDialog(list[(idx + delta + list.length) % list.length].id);
  }

  async function setDecision(id, val) {
    if (saving) return;
    const next = (data.decisions?.[id] === val) ? '' : val;
    saving = true;
    try {
      const res = await window.animStudio.fetch('/api/style-compare/decision', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, decision: next }),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      data = await res.json();
      render(true);
    } catch (err) {
      alert('保存审阅结果失败：' + err.message);
    } finally {
      saving = false;
    }
  }

  // Interactive split-slider drag
  let draggingSlider = null;
  function updateSliderPos(el, clientX) {
    const rect = el.getBoundingClientRect();
    const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
    el.style.setProperty('--pos', pct.toFixed(2) + '%');
  }
  document.addEventListener('pointerdown', e => {
    const sl = e.target.closest('[data-slider]');
    if (!sl) return;
    draggingSlider = sl;
    sl.setPointerCapture?.(e.pointerId);
    updateSliderPos(sl, e.clientX);
  });
  document.addEventListener('pointermove', e => {
    if (draggingSlider) updateSliderPos(draggingSlider, e.clientX);
  });
  document.addEventListener('pointerup', () => { draggingSlider = null; });

  document.addEventListener('click', e => {
    const gBtn = e.target.closest('[data-group]');
    if (gBtn) { activeGroup = gBtn.dataset.group; window.animStudio.sessionStorage.setItem('sc.group', activeGroup); render(true); return; }
    const mBtn = e.target.closest('[data-mode]');
    if (mBtn) { activeMode = mBtn.dataset.mode; window.animStudio.localStorage.setItem('sc.mode', activeMode); render(true); return; }
    const bgBtn = e.target.closest('[data-bg]');
    if (bgBtn) { activeBg = bgBtn.dataset.bg; window.animStudio.localStorage.setItem('sc.bg', activeBg); applySettings(); return; }
    const dfBtn = e.target.closest('[data-dec-filter]');
    if (dfBtn) { activeDecFilter = dfBtn.dataset.decFilter; window.animStudio.sessionStorage.setItem('sc.dec', activeDecFilter); render(true); return; }

    const blinkBox = e.target.closest('[data-blink]');
    if (blinkBox) {
      const id = blinkBox.dataset.blink;
      blinkState[id] = !blinkState[id];
      render(true);
      return;
    }
    const decBtn = e.target.closest('[data-set-dec]');
    if (decBtn) { setDecision(decBtn.dataset.setDec, decBtn.dataset.val); return; }
    const dlgDecBtn = e.target.closest('[data-dlg-dec]');
    if (dlgDecBtn && dialogId) { setDecision(dialogId, dlgDecBtn.dataset.dlgDec); return; }
    const zoomEl = e.target.closest('[data-zoom]');
    if (zoomEl) { openDialog(zoomEl.dataset.zoom); return; }
  });

  $('#dlg-prev').addEventListener('click', () => stepDialog(-1));
  $('#dlg-next').addEventListener('click', () => stepDialog(1));
  $('#dlg-mode-toggle').addEventListener('click', () => {
    dialogSliderMode = !dialogSliderMode;
    if (dialogId) updateDialog(dialogId);
  });
  $('#dlg-close').addEventListener('click', () => $('#zoom-dlg').close());
  $('#zoom-dlg').addEventListener('click', e => { if (e.target.id === 'zoom-dlg') e.target.close(); });
  $('#zoom-dlg').addEventListener('close', () => { dialogId = null; });
  document.addEventListener('keydown', e => {
    if (!$('#zoom-dlg').open) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); stepDialog(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); stepDialog(1); }
  });

  $('#copy-decisions').addEventListener('click', async () => {
    const all = sortedItems();
    const decs = data.decisions || {};
    const byDec = key => all.filter(i => decs[i.id] === key).map(i => `${i.id}(${i.name})`);
    const lines = [
      `采用新版 (${byDec('after').length}): ${byDec('after').join(', ') || '无'}`,
      `保留原版 (${byDec('before').length}): ${byDec('before').join(', ') || '无'}`,
      `需重修 (${byDec('redo').length}): ${byDec('redo').join(', ') || '无'}`,
      `未标记 (${all.filter(i => !decs[i.id]).length}): ${all.filter(i => !decs[i.id]).map(i => i.id).join(', ') || '无'}`,
    ];
    await navigator.clipboard.writeText(lines.join('\n'));
    alert('已复制审阅结果：\n\n' + lines.join('\n'));
  });

  async function poll() {
    try {
      const res = await window.animStudio.fetch('/api/style-compare?t=' + Date.now(), { cache: 'no-store' });
      if (res.ok && !saving) {
        data = await res.json();
        render(false);
      }
    } catch (err) {
      console.error(err);
    }
    setTimeout(poll, 4000);
  }

  poll();
})();
