import { isBullet, sampleSkill, timing, originAt, inFlight, stages, stagePlan, effectUrl } from './skill-model.js';

const paths = {
  play: 'M6 4 19 12 6 20Z', pause: 'M8 5v14M16 5v14', replay: 'M4 10a8 8 0 1 1 2 8M4 4v6h6',
  previous: 'M5 5v14M19 5 9 12l10 7z', next: 'M19 5v14M5 5l10 7-10 7z',
  target: 'M12 2v5m0 10v5M2 12h5m10 0h5M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0',
  sparkle: 'M10 3C9 9 8 10 2 11c6 1 7 2 8 8 1-6 2-7 8-8-6-1-7-2-8-8Zm9-1v6m-3-3h6m-3 11v6m-3-3h6',
  save: 'M4 3h13l4 4v14H4zM8 3v6h8V3M8 21v-8h9v8',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
};
export const icon = key => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
const control = (key, label) => `<button type="button" data-player="${key}" aria-label="${label}" title="${label}">${icon(key)}</button>`;

export const playerMarkup = `
  <div class="fx-player-head">
    <div class="fx-segments" role="group" aria-label="预览内容">
      <button data-view="composite" aria-pressed="true">合成预览</button>
      <button data-view="isolated" aria-pressed="false">仅看特效</button>
    </div>
    <div class="fx-segments fx-isolate" role="group" aria-label="单独预览阶段" hidden>
      <button data-layer="launch">发射</button><button data-layer="main">飞行</button><button data-layer="hit">命中</button>
    </div>
    <div class="fx-backgrounds" role="group" aria-label="预览背景">
      <button data-bg="studio" aria-pressed="true" aria-label="暗色场景" title="暗色场景"></button>
      <button data-bg="checker" aria-pressed="false" aria-label="透明棋盘" title="透明棋盘"></button>
      <button data-bg="light" aria-pressed="false" aria-label="亮色背景" title="亮色背景"></button>
    </div>
  </div>
  <div class="fx-stage" data-bg-mode="studio">
    <canvas class="fx-canvas" width="1520" height="800" aria-label="普攻与独立素材合成画面"></canvas>
    <div class="fx-stage-info"><span data-label="source"></span><span data-label="live"></span></div>
    <div class="fx-stage-tools">
      <button data-player="target" aria-pressed="false">${icon('target')}发射点</button>
      <span data-label="hint"></span>
      <button data-player="miss" aria-pressed="false" title="仅预览未命中，不改变普攻配置">模拟未命中</button>
    </div>
    <p class="fx-load" role="status" hidden></p>
  </div>
  <div class="fx-playbar">
    ${control('replay','从头播放')}${control('previous','上一帧')}
    <button type="button" data-player="play" aria-label="暂停">${icon('pause')}</button>
    ${control('next','下一帧')}
    <output data-label="counter"></output>
    <button data-player="trigger" class="fx-jump"></button>
    <button data-player="hit" class="fx-jump" title="跳到子弹命中的第一帧">命中</button>
    <select aria-label="播放速度" data-speed>
      <option value=".25">0.25×</option><option value=".5">0.5×</option>
      <option value="1" selected>1×</option><option value="1.5">1.5×</option>
    </select>
  </div>
  <div class="fx-timeline">
    <div class="fx-track"><input type="range" min="0" value="0" step="1" aria-label="播放进度">
      <i data-cue="release"></i><i data-cue="hit"></i>
    </div>
    <div class="fx-frames" aria-label="逐帧预览"></div>
  </div>`;

const W = 760, H = 400, tile = 408, top = 8;
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
const num = n => String(n).padStart(2, '0');
const ok = image => image?.complete && image.naturalWidth > 0;

function drawPose(ctx, img, rect, x, y, size) {
  if (ok(img) && rect) ctx.drawImage(img, rect.x, rect.y, rect.width, rect.height, x, y, size, size);
}

function drawTarget(ctx, x, y, edit) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = edit ? '#ffeab5' : 'rgba(147,187,196,.65)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const radius = edit ? 15 : 24;
    ctx.moveTo(radius - 7, 0); ctx.lineTo(radius + 7, 0);
    ctx.moveTo(radius * Math.cos(.22), radius * Math.sin(.22));
    ctx.arc(0, 0, radius, .22, Math.PI / 2 - .22);
    ctx.rotate(Math.PI / 2);
  }
  ctx.stroke();
  ctx.fillStyle = edit ? '#ffd17e' : '#8fbcc3';
  ctx.fillRect(-2.5, -2.5, 5, 5);
  ctx.restore();
}

const actorLeft = plan => plan.mode === 'none' ? (W - tile) / 2 : 314;
const position = (left, origin) => ({ x: left + origin.x * tile / 100, y: top + origin.y * tile / 100 });

function paintTile(ctx, image, index, point, size, angle = 0, pivot = .5) {
  if (!ok(image) || index === undefined) return;
  const unit = image.naturalHeight;
  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.rotate(angle);
  ctx.drawImage(image, index * unit, 0, unit, unit, -size * pivot, -size / 2, size, size);
  ctx.restore();
}

export function paintSkill(ctx, { plan, source, actor, poses, effectImage, launchImage, hitImage }, time,
  { isolated = false, layer = 'main', edit = false, studio = true, landed = true } = {}) {
  const { attackFrame, effect, launch, hit } = sampleSkill(plan, source, time, { landed });
  const individual = stagePlan(plan, layer);
  const fxIndex = isolated ? Math.min(individual.frames - 1, Math.floor(time * individual.fps / 1000 + 1e-6)) : effect?.frame;
  const hasFx = plan.mode !== 'none';
  const direct = plan.mode === 'direct';
  const actorX = actorLeft(plan);
  const origin = hasFx && position(actorX, originAt(plan, source, attackFrame));
  const target = hasFx && { x: 86, y: plan.trajectory === 'arc' ? 256 : origin.y };
  const width = spec => tile * spec.size / 100 / .875;
  ctx.clearRect(0, 0, W, H);
  if (!isolated) {
    if (studio) {
      ctx.save();
      ctx.translate(actorX + tile * .5, top + tile * .817);
      ctx.scale(1, .105);
      const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 150);
      shadow.addColorStop(0, '#060b14ba'); shadow.addColorStop(1, '#080e1700');
      ctx.fillStyle = shadow;
      ctx.fillRect(-150, -150, 300, 300);
      ctx.restore();
      if (isBullet(plan.mode) && !hit && landed) drawTarget(ctx, target.x, target.y, false);
    }
    drawPose(ctx, actor, poses?.[attackFrame], actorX, top, tile);
    if (launch) paintTile(ctx, launchImage, launch.frame, origin, width(plan.launch),
      inFlight(plan, origin, target, 0, tile).angle, .9375);
    if (effect && direct) paintTile(ctx, effectImage, fxIndex, origin, width(plan), effect.angle * Math.PI / 180, .9375);
    if (effect && !direct) {
      const pos = inFlight(plan, origin, target, effect.progress, tile);
      paintTile(ctx, effectImage, fxIndex, pos, width(plan), pos.angle);
    }
    if (hit) paintTile(ctx, hitImage, hit.frame, target, width(plan.hit));
  } else {
    const image = { main: effectImage, launch: launchImage, hit: hitImage }[layer];
    paintTile(ctx, image, fxIndex, { x: W / 2, y: H / 2 }, direct ? 506 : 276);
  }
  if (edit && hasFx) {
    ctx.save();
    ctx.setLineDash([5, 5]); ctx.lineWidth = 1.5; ctx.strokeStyle = '#ffd17e99';
    ctx.strokeRect(actorX, top, tile, tile);
    ctx.beginPath(); ctx.moveTo(actorX, origin.y); ctx.lineTo(actorX + tile, origin.y);
    ctx.moveTo(origin.x, top); ctx.lineTo(origin.x, top + tile); ctx.stroke();
    ctx.restore();
    drawTarget(ctx, origin.x, origin.y, true);
  }
  return { attackFrame, fxIndex, launch, hit };
}

export function mountSkillPlayer(root, project, source, onPick) {
  const $ = selector => root.querySelector(selector);
  const canvas = $('.fx-canvas'), ctx = canvas.getContext('2d');
  const stage = $('.fx-stage'), range = $('.fx-timeline input'), strip = $('.fx-frames');
  const poses = project.spriteAtlas?.layout?.actions.find(a => a.id === 'attack')?.frames;
  const actor = new Image();
  const images = {}, urls = {};
  let plan, assets, layer = 'main', isolated = false, edit = false, speed = 1, landed = true;
  let time = 0, last = 0, raf, destroyed = false, initialized = false, frameIndex = -1;
  let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  ctx.scale(2, 2);
  ctx.imageSmoothingQuality = 'high';
  const spec = () => stagePlan(plan, layer);
  const duration = () => isolated ? spec().frames * 1000 / spec().fps : timing(plan, source).endMs;
  const marker = () => plan.mode === 'none' ? '命中' : '出手';

  function loadStatus() {
    const failure = !source.ready ? '请先导出已确认的攻击图集。'
      : actor.complete && !ok(actor) ? '无法读取攻击图集。'
      : Object.values(images).some(img => img?.complete && !ok(img)) ? '特效素材加载失败，请检查素材文件。' : '';
    $('.fx-load').textContent = failure;
    $('.fx-load').hidden = !failure;
  }

  function thumbnails() {
    const count = isolated ? spec().frames : source.frameCount;
    const effectImage = images[layer];
    const trigger = timing(plan, source).triggerFrame;
    strip.style.setProperty('--count', count);
    strip.replaceChildren();
    for (let i = 0; i < count; i++) {
      const btn = document.createElement('button');
      const flag = !isolated && i === trigger;
      btn.type = 'button';
      btn.dataset.frame = i;
      btn.classList.toggle('fx-key', flag);
      btn.setAttribute('aria-label', `第 ${i + 1} 帧${flag ? ' · ' + marker() : ''}`);
      const thumb = document.createElement('canvas');
      thumb.width = thumb.height = 112;
      const tc = thumb.getContext('2d');
      tc.imageSmoothingQuality = 'high';
      if (!isolated) drawPose(tc, actor, poses?.[i], 0, 0, 112);
      else if (ok(effectImage)) {
        const unit = effectImage.naturalHeight;
        tc.drawImage(effectImage, unit * i, 0, unit, unit, 0, 0, 112, 112);
      }
      const label = document.createElement('span');
      label.textContent = num(i + 1);
      btn.append(thumb, label);
      strip.appendChild(btn);
    }
    frameIndex = -1;
  }

  function render() {
    if (!plan || destroyed) return;
    const info = timing(plan, source);
    const { attackFrame, fxIndex, launch, hit } = paintSkill(ctx, { plan, source, actor, poses,
      effectImage: images.main, launchImage: images.launch, hitImage: images.hit }, time,
      { isolated, edit, layer, landed, studio: stage.dataset.bgMode === 'studio' });
    const index = isolated ? fxIndex : attackFrame;
    const total = isolated ? spec().frames : source.frameCount;
    if (index !== frameIndex) {
      strip.children[frameIndex]?.removeAttribute('aria-current');
      strip.children[index]?.setAttribute('aria-current', 'true');
      frameIndex = index;
      $('[data-label="counter"]').textContent = `${num(index + 1)} / ${num(total)}`;
    }
    range.value = Math.round(time);
    range.style.setProperty('--played', `${time / duration() * 100}%`);
    const live = $('[data-label="live"]');
    const step = hit ? '命中' : launch ? '发射' : fxIndex !== undefined ? '飞行' : '';
    const liveText = isolated ? (spec().mode === 'single' ? '单帧 PNG' : `${spec().frames} 帧 · ${spec().fps} FPS`)
      : isBullet(plan.mode) ? `${step ? step + ' · ' : ''}${Math.round(time)} ms`
        : `${Math.round(info.startMs)} ms · ${marker()}帧 ${num(info.triggerFrame + 1)}`;
    if (live.textContent !== liveText) live.textContent = liveText;
  }

  function tick(now) {
    if (!playing || destroyed) return;
    if (last && !document.hidden) {
      time = (time + Math.min(90, now - last) * speed) % duration();
      render();
    }
    last = now;
    raf = requestAnimationFrame(tick);
  }

  function play(value) {
    playing = value;
    cancelAnimationFrame(raf);
    const button = $('[data-player="play"]');
    button.innerHTML = icon(playing ? 'pause' : 'play');
    button.title = playing ? '暂停' : '播放';
    button.setAttribute('aria-label', button.title);
    if (playing) { setEdit(false); last = 0; raf = requestAnimationFrame(tick); }
  }

  function setEdit(next) {
    edit = next;
    if (edit) { play(false); time = timing(plan, source).startMs; }
    stage.classList.toggle('is-picking', edit);
    $('[data-player="target"]').setAttribute('aria-pressed', String(edit));
    $('[data-label="hint"]').textContent = edit ? '在角色画面点击或拖动来定位' : '';
    render();
  }

  function seek(ms) {
    play(false);
    setEdit(false);
    time = clamp(ms, 0, duration() - .01);
    render();
  }

  function setup() {
    const hasFx = plan.mode !== 'none';
    if (!hasFx || !spec()) { isolated = false; edit = false; }
    if (!plan.hit) landed = true;
    $('[data-view="isolated"]').disabled = !hasFx || !spec();
    $('.fx-isolate').hidden = !isolated || !isBullet(plan.mode);
    root.querySelectorAll('[data-layer]').forEach(btn => {
      btn.hidden = !stagePlan(plan, btn.dataset.layer);
      btn.setAttribute('aria-pressed', String(btn.dataset.layer === layer));
    });
    $('[data-view="isolated"]').setAttribute('aria-pressed', String(isolated));
    $('[data-view="composite"]').setAttribute('aria-pressed', String(!isolated));
    $('[data-player="target"]').hidden = !hasFx || isolated;
    $('[data-player="target"]').innerHTML = icon('target') + (plan.delivery === 'throw' ? '离手点' : '发射点');
    $('[data-player="miss"]').hidden = isolated || !plan.hit;
    $('[data-player="miss"]').setAttribute('aria-pressed', String(!landed));
    $('[data-player="hit"]').hidden = isolated || !plan.hit;
    $('[data-player="hit"]').disabled = !landed;
    const label = $('[data-label="source"]');
    const ready = hasFx && (isolated ? assets[layer] : Object.keys(stages).every(k => !stagePlan(plan, k) || assets[k]));
    label.textContent = !hasFx ? '原动作' : ready ? 'H3 成片' : '方案预演';
    label.className = ready ? 'generated' : '';
    const info = timing(plan, source);
    const jump = $('[data-player="trigger"]');
    jump.hidden = isolated;
    jump.textContent = `${marker()} · ${num(info.triggerFrame + 1)}`;
    $('[data-player="hit"]').title = `跳到命中 · ${Math.round(info.hitMs)} ms`;
    for (const cue of root.querySelectorAll('[data-cue]')) {
      const hit = cue.dataset.cue === 'hit';
      cue.hidden = isolated || (hit && (!plan.hit || !landed));
      cue.style.left = ((hit ? info.hitMs : info.startMs) / info.endMs * 100) + '%';
    }
    range.max = Math.ceil(duration()) - 1;
    time = Math.min(time, duration() - .1);
    thumbnails();
    loadStatus();
    render();
  }

  function loaded() {
    if (!destroyed && plan) { loadStatus(); thumbnails(); render(); }
  }
  actor.onload = actor.onerror = loaded;
  if (source.ready) actor.src = project.spriteAtlas.atlasUrl;

  const listeners = new AbortController();
  const { signal } = listeners;
  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const { view, bg, player, frame } = button.dataset;
    if (bg) {
      root.querySelectorAll('[data-bg]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
      stage.dataset.bgMode = bg;
    }
    if (view) {
      setEdit(false);
      isolated = view === 'isolated';
      time = isolated ? 0 : timing(plan, source).startMs;
      setup();
    }
    if (frame !== undefined) seek(Number(frame) * 1000 / (isolated ? spec().fps : source.fps));
    if (player === 'trigger') seek(timing(plan, source).startMs);
    if (player === 'hit') seek(timing(plan, source).hitMs);
    if (player === 'miss') { landed = !landed; setup(); }
    if (player === 'target') setEdit(!edit);
    if (player === 'play') play(!playing);
    if (player === 'replay') { time = 0; play(true); }
    if (player === 'previous' || player === 'next') {
      const dt = 1000 / (isolated ? spec().fps : source.fps);
      const n = Math.floor(time / dt + 1e-6) + (player === 'next' ? 1 : -1);
      seek((n < 0 ? (Math.ceil(duration() / dt) - 1) * dt : n * dt) % duration());
    }
    render();
  }, { signal });
  range.addEventListener('input', () => seek(Number(range.value)), { signal });
  $('[data-speed]').addEventListener('change', event => { speed = Number(event.target.value); }, { signal });

  function pick(e) {
    const rect = canvas.getBoundingClientRect();
    const origin = { x: (e.clientX - rect.left) / rect.width * W, y: (e.clientY - rect.top) / rect.height * H };
    const base = originAt({ ...plan, x: 0, y: 0 }, source, timing(plan, source).triggerFrame);
    const x = Math.round((origin.x - actorLeft(plan)) * 100 / tile - base.x);
    const y = Math.round((origin.y - top) * 100 / tile - base.y);
    onPick({ x: clamp(x, 0, 100), y: clamp(y, 0, 100) });
  }
  canvas.addEventListener('pointerdown', e => {
    if (!edit) return;
    canvas.setPointerCapture(e.pointerId);
    pick(e);
  }, { signal });
  canvas.addEventListener('pointermove', e => { if (edit && canvas.hasPointerCapture(e.pointerId)) pick(e); }, { signal });

  return {
    update(next, nextAssets, selected = 'main') {
      const old = plan;
      const switched = layer !== selected;
      plan = next;
      layer = selected;
      assets = nextAssets;
      let changed = switched;
      for (const key of Object.keys(stages)) {
        const url = effectUrl(plan, key, assets[key]);
        if (urls[key] === url) continue;
        changed = true;
        urls[key] = url;
        images[key] = null;
        if (url) {
          const img = images[key] = new Image();
          img.onload = img.onerror = loaded;
          img.src = url;
        }
      }
      if (old && old.mode !== plan.mode) setEdit(false);
      if (!initialized || switched || (old && old.offset !== plan.offset)) {
        const info = timing(plan, source);
        time = isolated ? 0 : (layer === 'hit' && plan.hit && landed ? info.hitMs : info.startMs);
      }
      if (changed || !old || old.mode !== plan.mode || old.offset !== plan.offset ||
          old.frames !== plan.frames || old.fps !== plan.fps || old.flightMs !== plan.flightMs ||
          old.hit?.fps !== plan.hit?.fps || old.launch?.fps !== plan.launch?.fps) setup();
      else render();
      if (!initialized) { initialized = true; play(playing); }
    },
    destroy() { destroyed = true; cancelAnimationFrame(raf); listeners.abort(); },
  };
}
