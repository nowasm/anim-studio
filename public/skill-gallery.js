import { assetFor, effectUrl, isBullet, materialReady, modes, stagePlan, timing } from './skill-model.js';
import { icon, paintSkill } from './skill-player.js';
import { loadSpine } from './skill-spine.js';

// This comparison is a snapshot of the saved plans. All cells share one clock,
// with zero at the configured release, independent of the original attack fps.
export function openSkillGallery(root, data, html, filter = 'all') {
  if (root.querySelector('.fx-gallery')) return;
  const roles = data.characters.filter(c => {
    const mode = data.skills[c.id]?.plan.mode;
    return mode && mode !== 'none' && (filter === 'all' || mode === filter);
  });
  if (!roles.length) return;
  const hasHit = roles.some(c => stagePlan(data.skills[c.id].plan, 'hit'));
  const dialog = document.createElement('dialog');
  dialog.className = 'fx-gallery';
  dialog.setAttribute('aria-labelledby', 'fx-gallery-title');
  dialog.innerHTML = `<header>
    <div><h2 id="fx-gallery-title">${modes[filter] || '特效总览'} <span>${roles.length} 个普攻</span></h2>
      <p>按出手时刻对齐 · 点击角色调整配置</p></div>
    <div class="fx-gallery-tools">
      <button data-sync="play"></button>
      <button data-sync="release">定位出手</button>
      <button data-sync="hit" ${hasHit ? '' : 'hidden'}>定位命中</button>
      <select aria-label="总览播放速度"><option value="1">1×</option><option value="0.5" selected>0.5×</option><option value="0.25">0.25×</option></select>
      <button data-sync="close">关闭</button>
    </div>
    <input type="range" step="1" value="0" aria-label="总览进度">
  </header><div class="fx-gallery-grid">${roles.map(({ id, name }) => {
    const { plan, stale } = data.skills[id];
    const text = stale ? '待核对' : !materialReady(data.skills[id]) ? '方案预演'
      : !isBullet(plan.mode) ? modes[plan.mode] : [plan.charge ? '蓄力' : '', plan.launch ? '发射' : '', plan.delivery === 'throw' ? '投掷' : '飞行', plan.hit ? '命中' : ''].filter(Boolean).join(' · ');
    return `<button type="button" class="fx-stage" data-bg-mode="studio" data-character="${html(id)}">
      <canvas width="760" height="400"></canvas>
      <span class="fx-gallery-caption"><strong>${html(name)}</strong><span>${text}</span></span></button>`;
  }).join('')}</div>`;
  root.appendChild(dialog);
  const range = dialog.querySelector('input'), toggle = dialog.querySelector('[data-sync=play]');
  let time = 0, last = 0, raf = 0, speed = .5, playing = false, closed = false;
  const scenes = roles.map(({ id }, i) => {
    const view = data.skills[id];
    const { source, plan } = view;
    const atlas = data.project[id].spriteAtlas;
    const button = dialog.querySelectorAll('[data-character]')[i];
    const ctx = button.querySelector('canvas').getContext('2d');
    const scene = { plan, source, poses: atlas?.layout?.actions.find(action => action.id === 'attack')?.frames,
      actor: source.kind ? null : new Image(), assets: {} };
    const { startMs, endMs, hitMs } = timing(plan, source);
    const error = () => { button.querySelector('.fx-gallery-caption span').textContent = '素材未就绪'; };
    if (source.ready) {
      if (source.kind) scene.spine = loadSpine(source);
      else scene.actor.src = atlas.atlasUrl;
      for (const [key, field] of Object.entries({ main:'effectImage', launch:'launchImage', hit:'hitImage', charge:'chargeImage' })) {
        scene.assets[key] = assetFor(view, key);
        const url = effectUrl(plan, key, scene.assets[key]);
        if (!url) continue;
        scene[field] = new Image();
        scene[field].src = url;
      }
    } else error();
    return { ctx, scene, startMs, endMs, hitMs, error, anchor: startMs, button };
  });
  let min, max;
  function align(hit) {
    for (const item of scenes) {
      item.button.hidden = hit && !stagePlan(item.scene.plan, 'hit');
      item.anchor = hit ? item.hitMs : item.startMs;
    }
    const shown = scenes.filter(item => !item.button.hidden);
    min = -Math.max(...shown.map(item => item.anchor));
    max = Math.max(...shown.map(item => item.endMs - item.anchor));
    range.min = Math.floor(min);
    range.max = Math.ceil(max);
    time = 0;
    dialog.querySelector('header p').textContent = hit ? '按命中时刻对齐 · 显示带命中特效的普攻' : '按出手时刻对齐 · 点击角色调整配置';
    dialog.querySelector('h2 span').textContent = shown.length + ' 个普攻';
    dialog.querySelector('[data-sync="release"]').setAttribute('aria-pressed', String(!hit));
    dialog.querySelector('[data-sync="hit"]').setAttribute('aria-pressed', String(hit));
  }
  align(hasHit && (filter === 'hit' || new URL(location.href).searchParams.get('stage') === 'hit'));
  function draw() {
    if (closed) return;
    for (const { ctx, scene, anchor, endMs, button } of scenes) {
      if (!button.hidden) paintSkill(ctx, scene, Math.max(0, Math.min(endMs, anchor + time)));
    }
    range.value = Math.round(time);
  }
  function step(now) {
    if (closed || !playing) return;
    if (!document.hidden && last && now - last >= 1000 / 48) {
      time += Math.min(now - last, 90) * speed;
      if (time >= max) time = min;
      draw();
      last = now;
    }
    if (!last) last = now;
    raf = requestAnimationFrame(step);
  }
  function play(next) {
    playing = next;
    toggle.innerHTML = playing ? icon('pause') + '暂停' : icon('play') + '播放';
    cancelAnimationFrame(raf);
    if (next && !closed) { last = 0; raf = requestAnimationFrame(step); }
  }
  dialog.addEventListener('click', event => {
    const btn = event.target.closest('button');
    if (!btn) return;
    const cmd = btn.dataset.sync;
    if (cmd === 'close' || btn.dataset.character) dialog.close();
    if (cmd === 'play') play(!playing);
    if (cmd === 'release' || cmd === 'hit') { align(cmd === 'hit'); play(false); draw(); }
  });
  dialog.addEventListener('close', () => {
    closed = true;
    cancelAnimationFrame(raf);
    for (const { scene } of scenes) scene.spine?.destroy();
    dialog.remove();
    const url = new URL(location.href);
    if (url.searchParams.has('gallery')) {
      url.searchParams.delete('gallery');
      url.searchParams.delete('stage');
      history.replaceState(null, '', url);
    }
  }, { once: true });
  range.addEventListener('input', () => { play(false); time = range.valueAsNumber; draw(); });
  dialog.querySelector('select').addEventListener('change', e => { speed = Number(e.target.value); });
  dialog.showModal();
  play(false);
  let touched = false;
  dialog.addEventListener('pointerdown', () => { touched = true; }, { once: true });
  Promise.all(scenes.map(({ scene, error }) => Promise.all([scene.spine?.ready, ...[scene.actor,
    scene.effectImage, scene.launchImage, scene.hitImage, scene.chargeImage].filter(Boolean).map(image => image.decode())]).catch(error)))
    .then(() => {
      draw();
      if (!closed && !touched) play(!matchMedia('(prefers-reduced-motion: reduce)').matches);
    });
}
