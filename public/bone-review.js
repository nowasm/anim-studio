const $ = selector => document.querySelector(selector);
const params = new URLSearchParams(location.search);
const motions = [...document.querySelectorAll('[data-motion]')];
const playerFrames = new Map();
const wall = $('#wall');
const rail = $('#time');
const split = $('#split');
let selected = motions.some(button => button.dataset.motion === params.get('action')) ? params.get('action') : 'attack';
let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
let time = 0, end = 1, impact = 0, last = 0, tick = 0, cycleOffset = 0;
let payload;
let comparisonBox;
const stamp = s => s.toFixed(2) + ' s';
const continuous = () => selected === 'move' || selected === 'idle';
let comparing = params.get('compare') === '1';
let compareRole = params.get('character');
let sync = params.get('sync') !== '0';
let waist = params.get('focus') === 'waist';
const alignCycles = () => comparing && sync && continuous();

function frameWaist() {
  const available = comparing && selected === 'move';
  $('#waist').hidden = !available;
  $('#waist').setAttribute('aria-pressed', String(available && waist));
  wall.classList.toggle('waist', available && waist);
}

function positionWaist(setup) {
  // Reuse the same crop for both versions. Off-centre equipment can put a
  // character's waist quite far from the middle of the animation frame.
  const slots = setup?.slots ?? [];
  const torso = slots.find(s => s.part === 'core' || s.part === 'chassis');
  wall.style.removeProperty('--waist-left');
  wall.style.removeProperty('--waist-top');
  if (!torso) return;
  const [l, t, r, b] = torso.placement;
  function offset(axis, point, low, high) {
    const start = Math.min(...slots.map(s => s.placement[axis]));
    const end = Math.max(...slots.map(s => s.placement[axis+2]));
    const shift = ((point-start)/(end-start) - .5) * .8;
    const centre = .5 + Math.max(low, Math.min(high, shift));
    return (50 - 215*centre) + '%';
  }
  wall.style.setProperty('--waist-left', offset(0, (l+r)/2, -.16, .16));
  wall.style.setProperty('--waist-top', offset(1, t + .65*(b-t), .115, .226));
}

function changePlay(next) {
  playing = next;
  last = performance.now();
  $('#play-icon').setAttribute('d', playing ? 'M7 4v16M17 4v16' : 'M6 4l13 8-13 8Z');
  $('#play').setAttribute('aria-label', playing ? '暂停' : '播放');
}
// Both versions use the same root coordinates. A projectile or a longer
// weapon in just one revision should not shrink that side of the comparison.
function pairBounds(views) {
  if (!comparing || views.length !== 2 || !views.every(v => v.box)) return;
  const [a, b] = views.map(v => v.box);
  const left = Math.min(a.x - a.w / 2, b.x - b.w / 2);
  const right = Math.max(a.x + a.w / 2, b.x + b.w / 2);
  const bottom = Math.min(a.y - a.h / 2, b.y - b.h / 2);
  const top = Math.max(a.y + a.h / 2, b.y + b.h / 2);
  return { x: (left + right) / 2, y: (bottom + top) / 2, w: right - left, h: top - bottom };
}
function layoutTime() {
  const views = [...playerFrames.values()].filter(v => v.durations?.[selected]);
  comparisonBox = pairBounds([...playerFrames.values()]);
  impact = selected === 'attack' ? Math.max(0, ...views.map(v => v.at ?? 0)) : 0;
  for (const view of views) view.delay = selected === 'attack' && view.at != null ? impact - view.at : 0;
  end = views.length ? Math.max(...views.map(v => v.durations[selected] + v.delay)) : 1;
  time = Math.min(time, end);
  rail.max = Math.round(end * 1000);
  $('#marker').hidden = !impact;
  $('#marker').style.setProperty('--impact', (100 * impact / end) + '%');
  $('#impact').disabled = !impact;
  $('#impact').hidden = comparing && continuous();
  $('#phase').hidden = !comparing || !continuous();
  $('#phase').setAttribute('aria-pressed', String(sync));
  explainTime();
  const ready = views.length > 0 && views.length === wall.childElementCount;
  const fixed = views.every(v => v.fixedCamera);
  const status = ready ? (fixed ? ' · 固定取景' : ' · 原版预览') : '';
  $('#load').textContent = `${views.length} / ${wall.childElementCount} 就绪${status}`;
  $('#load').title = !ready ? '' : fixed ? '同一角色的所有动作共用镜头' : '部分播放器未确认固定取景，请检查本机 Bone-2D 安装';
  for (const view of playerFrames.values()) {
    if (!view.durations) continue;
    const duration = view.durations[selected];
    view.el.querySelector('.stamp').textContent = duration ? stamp(duration) : '';
    view.el.classList.toggle('ready', Boolean(duration));
    view.note.textContent = duration ? '' : '暂无此动作';
  }
  draw();
}
function draw() {
  rail.value = Math.round(time * 1000);
  $('#readout').value = time.toFixed(2) + ' / ' + stamp(end);
  if (wall.classList.contains('art')) return;
  for (const [frame, view] of playerFrames) {
    const duration = view.durations?.[selected];
    if (!duration) continue;
    const t = alignCycles() ? time * duration / end : continuous()
      ? (cycleOffset + time) % duration
      : Math.max(0, Math.min(duration, time - view.delay));
    // Only send the pose and optional comparison bounds to this sandbox.
    frame.postMessage({ type: 'bone-review-pose', action: selected, time: t, box: comparisonBox }, '*');
  }
}
function seek(next) {
  changePlay(false);
  if (continuous() && next > end) { cycleOffset += end; next -= end; }
  if (continuous() && next < 0 && cycleOffset >= end) { cycleOffset -= end; next += end; }
  time = Math.max(0, Math.min(end, next));
  draw();
}
function frame(now) {
  // At 60 Hz a hard 48 fps threshold skips every other display frame.
  // Follow the display cadence and keep any fractional time at higher rates.
  const interval = 1000 / 60;
  if (playing && !document.hidden && now - tick >= interval - .5) {
    const dt = Math.min(.10, (now - last) / 1000);
    tick = now - Math.max(0, now - tick - interval) % interval;
    last = now;
    if (!wall.classList.contains('art') && end) {
      const next = time + dt * Number($('#rate').value);
      // The common rail wraps at the longest clip. Retain elapsed time so a
      // shorter gait can cross that boundary without a pause or a reset.
      if (continuous()) cycleOffset += Math.floor(next / end) * end;
      time = next % end;
      draw();
    }
  }
  requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', () => { last = tick = performance.now(); });
function remember() {
  const url = new URL(location.href);
  url.searchParams.set('group', $('#group').value);
  url.searchParams.set('action', selected);
  if (wall.classList.contains('waist')) url.searchParams.set('focus', 'waist');
  else url.searchParams.delete('focus');
  if (comparing) {
    url.searchParams.set('compare', '1');
    url.searchParams.set('character', compareRole);
    url.searchParams.set('sync', sync ? '1' : '0');
  } else {
    url.searchParams.delete('compare');
    url.searchParams.delete('sync');
    if (compareRole) url.searchParams.set('character', compareRole);
    else url.searchParams.delete('character');
  }
  history.replaceState(null, '', url);
}
function explainTime() {
  $('#timing').textContent = !$('.split-controls').hidden
    ? '左侧是原画，右侧是拆件复原。拖动滑块对照，点两端文字查看整张。'
    : alignCycles() ? '两版按相同进度播放，关闭「同步进度」可比较各自的实际速度'
    : continuous() ? '各角色按自身节奏连续循环，时间轴以最长动作为一轮'
    : comparing && impact ? '按相同时间对照，金线标记当前版本的出手时间'
    : impact ? '按各角色的出手时间对齐，金线标记出手瞬间' : '所有动作从起点同步播放，短动作在末尾等待下一轮';
}
function updateSplit(percent) {
  split.value = percent;
  split.setAttribute('aria-valuetext', '原画 ' + percent + '%');
  wall.style.setProperty('--split', percent + '%');
  wall.classList.toggle('unsplit', percent === 0 || percent === 100);
}
let layerId = 0;
// Compare the source art and setup pose in artwork coordinates, independently
// of the extra camera space reserved for the full range of motion.
function registerLayers(view) {
  const { parts, rig, concept } = view.bone;
  const setup = rig.setup;
  if (!setup || !concept || rig.partsId !== parts?.id || parts.conceptId !== concept.id) return;
  const stage = view.el.querySelector('.stage');
  if (stage.querySelector('.registration')) return;
  const board = document.createElement('div');
  board.className = 'registration';
  board.setAttribute('aria-hidden', 'true');
  const ns = 'http://www.w3.org/2000/svg';
  const layers = document.createElementNS(ns, 'svg');
  const boxes = setup.slots.map(({ placement: [x,y,r,b], bands = [], columnOffsets }) => {
    if (columnOffsets) {
      const ys = columnOffsets.map(pair => pair[1]);
      return [x+columnOffsets[0][0], y+Math.min(...ys), r+columnOffsets.at(-1)[0], b+Math.max(...ys)];
    }
    const offsets = bands.map(row => row[1]);
    return [x + Math.min(0, ...offsets), y, r + Math.max(0, ...offsets), b];
  });
  const edge = (i, fn) => fn(...boxes.map(box => box[i]));
  const l = edge(0, Math.min), t = edge(1, Math.min);
  const w = edge(2, Math.max) - l, h = edge(3, Math.max) - t;
  const pad = Math.max(w, h) * .08;
  layers.setAttribute('viewBox', [l-pad, t-pad, w+2*pad, h+2*pad].join(' '));
  const art = layers.cloneNode(false);
  const element = (parent, tag, attrs) => {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    parent.append(node);
    return node;
  };
  const show = (target, url, x, y, width, height) => {
    if (!url.startsWith('/media/')) return;
    const image = element(target, 'image', { x, y, width, height, href: url, preserveAspectRatio: 'none' });
    image.addEventListener('error', () => {
      board.remove();
      view.note.textContent = '拆件对照未载入';
    }, { once: true });
    return image;
  };
  const defs = element(layers, 'defs', {});
  // A shared clip edge is antialiased twice in Chromium. Overlap by about
  // one preview pixel to avoid a dark grid on otherwise solid material.
  const overlap = Math.max(w, h) * .003;
  for (const { part, source = part, placement, bands, columnOffsets, tint } of setup.slots) {
    const piece = parts.pieces.find(p => p.name === source);
    if (!piece) return;
    const [x, y, r, b] = piece.bounds;
    const [left, top, right, bottom] = placement;
    const sx = (right-left)/(r-x), sy = (bottom-top)/(b-y);
    const id = 'layer-' + (++layerId);
    const group = element(layers, 'g', {});
    if (tint) {
      const filter = element(defs, 'filter', { id: id+'-color', 'color-interpolation-filters':'sRGB' });
      const transfer = element(filter, 'feComponentTransfer', {});
      ['R','G','B'].forEach((ch, k) => element(transfer, 'feFunc'+ch, {
        type:'linear', slope:parseInt(tint.slice(2*k, 2*k+2), 16) / 255,
      }));
      group.setAttribute('filter', 'url(#'+id+'-color)');
    }
    const image = show(bands || columnOffsets ? defs : group, piece.url, left-x*sx, top-y*sy, parts.width*sx, parts.height*sy);
    if ((!bands && !columnOffsets) || !image) continue;
    // In the setup pose all weights reconstruct the same rest vertex. Each
    // adjacent row pair is exactly one shear of the original full PNG.
    image.id = id;
    if (columnOffsets) {
      const step = (right-left)/(columnOffsets.length-1);
      for (let k = 1; k < columnOffsets.length; k++) {
        const [dx, dy] = columnOffsets[k-1], [nx, ny] = columnOffsets[k];
        const x0 = left+(k-1)*step, width = step+nx-dx;
        const a = width/step, b = (ny-dy)/step;
        const clip = element(defs, 'clipPath', { id: id+'-'+k });
        element(clip, 'rect', { x:x0+dx, y:t-pad, width:width+overlap, height:h+2*pad, 'shape-rendering':'crispEdges' });
        const strip = element(group, 'g', { 'clip-path':'url(#'+clip.id+')' });
        const matrix = [a, b, 0, 1, x0+dx-a*x0, dy-b*x0];
        element(strip, 'use', { href:'#'+id, transform:'matrix('+matrix.join(' ')+')' });
      }
      continue;
    }
    for (let k = 1; k < bands.length; k++) {
      const [v0, x0] = bands[k-1], [v1, x1] = bands[k];
      const y0 = top + (bottom-top)*v0, height = (v1-v0)*(bottom-top);
      const slope = (x1-x0)/height;
      const clip = element(defs, 'clipPath', { id: id+'-'+k });
      element(clip, 'rect', { x:l-pad, y:y0, width:w+2*pad, height:height+overlap, fill:'black', 'shape-rendering':'crispEdges' });
      const row = element(group, 'g', { 'clip-path':'url(#'+clip.id+')' });
      element(row, 'use', { href:'#'+id, transform:'matrix(1 0 '+slope+' 1 '+(x0-y0*slope)+' 0)' });
    }
  }
  show(art, concept.url, 0, 0, ...setup.canvas);
  board.append(layers, art);
  stage.append(board);
}
function toggleArt(next) {
  wall.classList.toggle('art', next);
  $('#art').setAttribute('aria-pressed', String(next));
  $('#art').textContent = next ? '返回动画' : '对照原画';
  if (next) {
    for (const view of playerFrames.values()) registerLayers(view);
    updateSplit(50);
  }
  const comparing = next && Boolean(wall.querySelector('.registration'));
  $('.timeline').hidden = comparing;
  $('.split-controls').hidden = !comparing;
  explainTime();
  if (!next) draw();
}
function choose(name) {
  selected = name;
  frameWaist();
  time = cycleOffset = 0;
  for (const button of motions) button.setAttribute('aria-pressed', String(button.dataset.motion === selected));
  // Send the first pose only once, after recomputing this action's timing.
  // draw() waits while the artwork comparison is visible.
  layoutTime();
  if (wall.classList.contains('art')) toggleArt(false);
  remember();
}
function chooseVersion(roleId) {
  compareRole = roleId;
  comparing = true;
  build();
}
function build() {
  for (const view of playerFrames.values()) clearTimeout(view.timeout);
  playerFrames.clear();
  wall.replaceChildren();
  const group = $('#group').value;
  const roles = payload.characters.filter(c => c.groupId === group);
  if (!roles.some(c => c.id === compareRole)) compareRole = null;
  const available = roles.filter(c => /^[0-9a-f-]{36}$/.test(payload.workflow.bone[c.id]?.rig?.baselineId));
  const focus = available.find(c => c.id === compareRole) || available[0];
  if (!focus) comparing = false;
  if (comparing) compareRole = focus.id;
  $('#versions').hidden = !focus;
  $('#versions').setAttribute('aria-pressed', String(comparing));
  $('#versions').textContent = comparing ? '返回同组' : '版本对照';
  $('#art').hidden = comparing;
  $('#roles').hidden = !comparing;
  $('#roles').replaceChildren();
  wall.classList.toggle('pair', comparing);
  if (comparing) positionWaist(payload.workflow.bone[compareRole].rig.setup);
  $('#hint').textContent = comparing ? '左侧为调整前，右侧为当前版本' : '点击角色打开工程与导出包';
  if (comparing) for (const role of available) {
    const button = document.createElement('button');
    button.textContent = role.name;
    button.setAttribute('aria-pressed', String(role.id === compareRole));
    button.onclick = () => chooseVersion(role.id);
    $('#roles').append(button);
  }
  let first;
  const cards = comparing ? [focus, focus] : roles;
  for (const [n, role] of cards.entries()) {
    const bone = payload.workflow.bone[role.id];
    const rig = bone?.rig;
    const baseline = comparing && n === 0;
    const preview = baseline ? '/bone-preview/' + rig.baselineId : rig?.playerUrl;
    const reviewUrl = baseline ? preview + '#review' : rig?.reviewUrl;
    const el = $('#actor').content.firstElementChild.cloneNode(true);
    const note = el.querySelector('.note');
    const title = role.name;
    const back = '/?path=bone&group=' + encodeURIComponent(group) + '&character=' + encodeURIComponent(role.id);
    if (!n || role.id === compareRole) first = back;
    el.querySelector('a').href = baseline ? preview : back + (rig ? '#delivery' : '');
    el.querySelector('.idx').textContent = comparing ? (baseline ? '调整前' : '当前') : String(n+1).padStart(2, '0');
    el.querySelector('strong').textContent = title;
    const art = bone?.concept?.url || payload.project[role.id]?.selectedCandidate?.url;
    if (art?.startsWith('/media/')) el.querySelector('img').src = art;
    wall.append(el);
    if (!/^\/bone-preview\/[a-f0-9-]{36}#review$/.test(reviewUrl)) {
      note.textContent = rig ? '打开单角色预览' : '等待骨骼工程';
      continue;
    }
    const child = document.createElement('iframe');
    child.setAttribute('sandbox', 'allow-scripts');
    child.setAttribute('tabindex', '-1');
    child.title = title + (comparing ? (baseline ? '调整前' : '当前') : '') + '动画';
    child.src = reviewUrl.replace('#review', '?camera=shared#review');
    note.textContent = '正在加载';
    el.querySelector('.stage').append(child);
    const view = { el, note, bone, delay: 0, at: baseline ? null : rig.impactTime };
    playerFrames.set(child.contentWindow, view);
    view.timeout = setTimeout(() => { if (!view.durations) note.textContent = '未能载入，打开单角色预览'; }, 20000);
  }
  $('#back').href = first || '/?path=bone';
  choose(selected);
}
window.addEventListener('message', event => {
  const view = playerFrames.get(event.source);
  if (!view || event.data?.type !== 'bone-review-ready') return;
  clearTimeout(view.timeout);
  if (event.data.failed || !event.data.durations) { view.note.textContent = '未能载入，打开单角色预览'; return; }
  view.fixedCamera = event.data.camera === 'shared';
  const box = event.data.box;
  if (box && [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w > 0 && box.h > 0)
    view.box = { x: box.x, y: box.y, w: box.w, h: box.h };
  view.durations = Object.fromEntries(Object.entries(event.data.durations).filter(([,v]) => Number.isFinite(v) && v>0));
  if (playing && (!continuous() || comparing)) time = cycleOffset = 0;
  layoutTime();
});
function step(direction) {
  toggleArt(false);
  seek(time + direction / 30);
}
for (const button of motions) button.onclick = () => choose(button.dataset.motion);
$('#group').onchange = build;
$('#versions').onclick = () => { comparing = !comparing; build(); };
$('#waist').onclick = () => {
  waist = !waist;
  frameWaist();
  remember();
  // Refresh the same pose, including when reviewing frame by frame.
  requestAnimationFrame(draw);
};
$('#phase').onclick = () => { sync = !sync; choose(selected); };
$('#play').onclick = () => { toggleArt(false); changePlay(!playing); };
$('#prev').onclick = () => step(-1);
$('#next').onclick = () => step(1);
$('#impact').onclick = () => { toggleArt(false); seek(impact); };
$('#art').onclick = () => toggleArt(!wall.classList.contains('art'));
$('#original').onclick = () => updateSplit(100);
$('#assembled').onclick = () => updateSplit(0);
split.oninput = () => updateSplit(split.valueAsNumber);
rail.oninput = () => { const t = rail.valueAsNumber / 1000; toggleArt(false); seek(t); };
document.addEventListener('keydown', event => {
  if (event.altKey || event.metaKey || event.ctrlKey || event.target.closest('select,input,button,a')) return;
  if (event.code === 'Space') $('#play').click();
  else if (event.key === 'ArrowLeft') step(-1);
  else if (event.key === 'ArrowRight') step(1);
  else return;
  event.preventDefault();
});
try {
  const response = await window.animStudio.fetch('/api/workflows', { cache:'no-store', signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw Error('无法读取工作台');
  payload = await response.json();
  const groups = new Map(payload.characters.map(c => [c.groupId, c.groupName]));
  for (const [id, name] of groups) $('#group').add(new Option(name, id));
  if (groups.has(params.get('group'))) $('#group').value = params.get('group');
  changePlay(playing);
  build();
  requestAnimationFrame(frame);
} catch {
  $('#load').textContent = '无法读取';
  $('#error').textContent = '未能读取骨骼工程。请确认工作台正在运行后刷新页面。';
  $('#error').hidden = false;
}
