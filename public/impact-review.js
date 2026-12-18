'use strict';
const el = id => document.getElementById(id);
const role = el('role'), tabs = el('tabs'), track = el('timeline');
const offsets = { idle: 0, move: 12, attack: 24, hit: 36 };
const names = { idle: '待机', move: '移动', attack: '攻击', hit: '受击', art:'原画', color:'四动作对色' };
let mode = 'attack', images, frame = 0, count = 12, playing = true, token = 0, mark, tick = 0;
let alignFeet = true;
const align = el('align');
function draw(canvas, image, i, action = mode) {
  const ctx = canvas.getContext('2d'), side = canvas.width;
  ctx.clearRect(0, 0, side, side);
  if (action === 'art') return ctx.drawImage(image, 0, 0, side, side);
  const at = offsets[action] + i;
  const d = role.selectedOptions[0].dataset;
  const compare = action === 'attack' && mode === 'attack' && d.align && alignFeet &&
    (canvas.id === 'before' || canvas.id === 'after');
  const before = canvas.id === 'before';
  const scale = side / 292;
  // The original atlas has enough clear pixels on the right to translate the preview.
  const offset = compare && before ? Number(d.align) * scale : 0;
  ctx.drawImage(image, at % 7 * 292, Math.floor(at / 7) * 292, 292, 292, offset, 0, side, side);
  if (compare && i === mark) {
    const toe = Number(d.toe), reach = Number(before ? d.oldreach : d.reach);
    ctx.fillStyle = before ? '#d5e6f7' : '#ffc360';
    ctx.fillRect((toe - reach) * scale, 256 * scale, reach * scale, 1.5 * scale);
    for (const x of [toe - reach, toe]) ctx.fillRect(x * scale, 252 * scale, 1.5 * scale, 10 * scale);
  }
}
function display() {
  if (!images) return;
  if (mode === 'color') {
    images.forEach((image, version) => {
      for (const action of Object.keys(offsets)) {
        draw(el('color'+version+action), image, action==='hit' ? Math.min(frame, 9) : frame, action);
      }
    });
  } else {
    draw(el('before'), images[0], frame);
    draw(el('after'), images[1], frame);
  }
  el('frame').textContent = String(frame+1).padStart(2,'0') + ' / ' + count + '   ' + Math.round(frame / 12 * 1000) + ' ms';
  el('marker').hidden = mode !== 'attack' || frame !== mark;
  [...track.children].forEach((b,i) => b.classList.toggle('current',i===frame));
}
function play(active) {
  playing = active;
  el('play').textContent = playing ? '暂停' : '播放';
  tick = performance.now();
}
function seek(i) {
  if (mode === 'art') return;
  play(false);
  frame = (i + count) % count;
  display();
}
function picture(path) {
  const image = new Image();
  if (!/^\/media\//.test(path)) throw new Error('图片地址无效。');
  image.src = path;
  return image.decode().then(()=>image);
}
async function load() {
  const mine = ++token, row = role.selectedOptions[0], d = row.dataset;
  const atImpact = !playing && mode === 'attack' && frame === mark;
  images = null;
  mark = Number(d.impact);
  count = mode === 'hit' ? 10 : 12;
  frame = atImpact ? mark : playing ? 0 : Math.min(frame, count - 1);
  {
    const url = new URL(location.href);
    url.searchParams.set('character', row.value);
    url.searchParams.set('action', mode);
    history.replaceState(null, '', url);
  }
  el('marker').hidden = true;
  for (const canvas of [el('before'), el('after')]) {
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  }
  el('controls').hidden = mode === 'art';
  el('single').hidden = mode === 'color';
  el('colors').hidden = mode !== 'color';
  track.classList.toggle('steps', mode === 'color');
  if (mode === 'color') {
    for (const image of el('colors').querySelectorAll('canvas')) {
      image.getContext('2d').clearRect(0, 0, image.width, image.height);
    }
  }
  el('peak').hidden = mode !== 'attack';
  align.hidden = mode !== 'attack' || !d.align;
  align.setAttribute('aria-pressed', String(alignFeet));
  el('marker').textContent = d.event;
  el('peak').textContent = '定位' + d.event + ' · 第 ' + (mark+1) + ' 帧';
  el('zip').href = /^\/media\//.test(d.zip) ? d.zip : '';
  el('zip').download = row.value + '.zip';
  el('studio').href = '/?path=sequence&character=' + encodeURIComponent(row.value);
  el('kind').textContent = '载入中';
  el('note').textContent = '';
  track.replaceChildren();
  for (const b of tabs.children) b.setAttribute('aria-pressed',String(b.dataset.id === mode));
  try {
    const pair = await Promise.all((mode==='art' ? [d.oldart,d.art] : [d.old,d.atlas]).map(picture));
    if(mine!==token) return;
    images = pair;
    const changed = d.changes.split(',').includes(mode);
    const edited = d.edited.split(',').includes(mode);
    let kind = names[mode] + (edited ? '已更新' : changed ? '已校色' : '沿用原版');
    let note = d.note;
    if (mode === 'art') {
      note = '两版使用同一张锁定原画。';
    } else if (mode === 'color') {
      kind = '四动作对色';
      note = '上下两排使用同一底色。点击列名可放大单个动作。受击共 10 帧，最后两格停在收势。';
    } else if (d.align && mode !== 'attack') {
      kind = names[mode] + '已右移';
      note = '与攻击一起向右平移约 ' + d.align + ' 像素。保留原动作的尺寸、帧数和节奏。';
    } else if (mode === 'hit' && edited) {
      note = d.hitNote || d.note;
    } else if (mode === 'attack') {
      kind = d.edit;
    } else if (mode !== 'move' || !d.moveNote) {
      note = changed ? '已恢复原片的 BT.709 色彩标记，保留原动作时序和视频像素。'
        : '视频沿用原版。两侧可同步逐帧查看。';
    }
    el('kind').textContent = kind;
    el('note').textContent = note;
    if(mode!=='art'){
      for(let i=0;i<count;i++) {
        const b = document.createElement('button'), tile = document.createElement('canvas');
        tile.width = tile.height = 146;
        if (mode !== 'color') {
          draw(tile,images[1],i);
          b.append(tile);
        }
        b.append(String(i+1).padStart(2,'0'));
        b.setAttribute('aria-label','第 '+(i+1)+' 帧');
        if(mode==='attack' && i===mark) b.className='contact';
        b.onclick=()=>seek(i);
        track.append(b);
      }
    }
    tick=performance.now();
    display();
  } catch(error) {
    if(mine===token) el('kind').textContent='素材载入失败，请检查本地文件或工作台服务。';
  }
}
function swap(n) {
  role.selectedIndex = (role.selectedIndex + n + role.length) % role.length;
  load();
}
el('next').onclick=()=>swap(1);
el('prev').onclick=()=>swap(-1);
el('left').onclick=()=>seek(frame-1);
el('right').onclick=()=>seek(frame+1);
el('peak').onclick=()=>seek(mark);
align.onclick=()=>{
  alignFeet = !alignFeet;
  align.setAttribute('aria-pressed', String(alignFeet));
  display();
};
el('play').onclick=()=>play(!playing);
el('speed').onchange=()=>{tick=performance.now();};
role.onchange=load;
el('backdrop').onchange=()=>document.documentElement.style.setProperty('--compare-bg',el('backdrop').value);
el('colors').onclick=e=>{ if (Object.hasOwn(offsets,e.target.dataset.view)) { mode=e.target.dataset.view;load(); } };
tabs.onclick=e=>{ if(e.target.dataset.id){mode=e.target.dataset.id;load();} };
window.addEventListener('keydown',e=>{
  if(!role.length || e.target.tagName==='SELECT'||e.altKey||e.metaKey||e.ctrlKey||(mode==='art'&&e.key===' ')) return;
  const keys={ArrowLeft:()=>seek(frame-1),ArrowRight:()=>seek(frame+1),ArrowUp:()=>swap(-1),ArrowDown:()=>swap(1),' ':()=>play(!playing)};
  if(keys[e.key]){ e.preventDefault();keys[e.key](); }
});
function update(t) {
  if (images && playing && mode!=='art') {
    const interval=1000 / (12 * Number(el('speed').value));
    const steps=Math.floor((t-tick)/interval);
    if(steps>0){ frame=(frame+steps)%count; tick+=steps*interval; display(); }
  }
  requestAnimationFrame(update);
}
async function init() {
  const response = await window.animStudio.fetch('/api/impact-review');
  const review = await response.json();
  if (!response.ok) throw new Error(review.error);
  for (const { id, title, ...details } of review.items || []) {
    const option = new Option(title, id);
    Object.assign(option.dataset, details);
    role.append(option);
  }
  if (!role.length) throw new Error('当前项目还没有动作对比记录。');
  el('review-count').textContent = role.length;
  const params = new URLSearchParams(location.search);
  role.value = params.get('character') || review.initial;
  if (Object.hasOwn(names, params.get('action'))) mode = params.get('action');
  if (role.selectedIndex < 0) role.selectedIndex = 0;
  load();
  requestAnimationFrame(update);
}

init().catch(error => {
  el('studio').href = '/';
  el('zip').hidden = true;
  el('kind').textContent = error.message;
  for (const item of document.querySelectorAll('.bar,#single,#controls,footer')) item.hidden = true;
});
