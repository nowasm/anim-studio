import { isBullet, canTarget, primaryStage, sampleSkill, timing, originAt, inFlight, stages, stagePlan, effectUrl, mountFor, frameTime, frameAt, burstMs } from './skill-model.js';
import { loadSpine, actorBox, screenPoint, castOrigin, opponentPose, contactPoint } from './skill-spine.js';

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
      <button data-view="actor" aria-pressed="false">仅看动作</button>
      <button data-view="isolated" aria-pressed="false">仅看特效</button>
    </div>
    <div class="fx-segments fx-isolate" role="group" aria-label="单独预览阶段" hidden>
      <button data-layer="charge">蓄力</button><button data-layer="launch">发射</button><button data-layer="main">飞行</button><button data-layer="hit">命中</button>
    </div>
    <label class="fx-victim" hidden>受击目标
      <select data-opponent aria-label="受击目标" title="用目标的 body 骨骼预览命中，选择只影响预览">
        <option value="">靶点</option>
      </select>
    </label>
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
      <button data-player="bones" aria-pressed="false">显示挂点</button>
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

const actorLeft = plan => ['none', 'hit'].includes(plan.mode) ? (W - tile) / 2 : 314;
const position = (left, origin) => ({ x: left + origin.x * tile / 100, y: top + origin.y * tile / 100 });

function paintTile(ctx, image, index, point, size, angle = 0, pivot = .5, pivotY = .5) {
  if (!ok(image) || index === undefined) return;
  const unit = image.naturalHeight;
  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.rotate(angle);
  ctx.drawImage(image, index * unit, 0, unit, unit, -size * pivot, -size * pivotY, size, size);
  ctx.restore();
}

function drawBones(ctx, actor, source, plan, time, box, clip = 'attack') {
  ctx.save();
  ctx.font = 'bold 12px monospace';
  const bones = ['root', 'body'];
  if (plan) bones.push(plan.mount?.bone || source.socket);
  for (const bone of new Set(bones)) {
    const { x, y } = screenPoint(source, box, actor.point(bone, time, clip));
    ctx.fillStyle = bone === 'root' ? '#86c9ff' : bone === 'body' ? '#8affc7' : '#ffd17e';
    ctx.strokeStyle = '#08131e'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.stroke(); ctx.fill();
    ctx.strokeText(bone, x + 8, y - 3); ctx.fillText(bone, x + 8, y - 3);
  }
  ctx.restore();
}

function shadow(ctx, x, y, radius) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, .105);
  const fill = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
  fill.addColorStop(0, '#060b14ba'); fill.addColorStop(1, '#080e1700');
  ctx.fillStyle = fill;
  ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
  ctx.restore();
}

export function paintSkill(ctx, { plan, source, actor, poses, spine, opponent, assets, effectImage, launchImage, hitImage, chargeImage }, time,
  { isolated = false, actorOnly = false, pins = false, layer = primaryStage(plan), edit = false, studio = true, landed = true } = {}) {
  const { attackFrame, effect, launch, hit, charge } = sampleSkill(plan, source, time, { landed });
  const individual = stagePlan(plan, layer);
  const fxIndex = isolated ? Math.min(individual.frames - 1, Math.floor(time * individual.fps / 1000 + 1e-6)) : effect?.frame;
  const hasFx = plan.mode !== 'none' && !actorOnly;
  const direct = plan.mode === 'direct';
  const actorX = actorLeft(plan);
  const contact = plan.mode === 'hit';
  const box = spine && actorBox(source, plan.mode, opponent?.ready);
  const unit = spine?.point ? box.size * source.space.unit / source.space.size : tile;
  const origin = hasFx && (spine?.point ? castOrigin(spine, source, plan, time, box, direct)
    : position(actorX, originAt(plan, source, attackFrame)));
  const showOpponent = !isolated && hasFx && canTarget(plan.mode) && opponent?.ready && spine?.point;
  const ground = showOpponent && screenPoint(source, box, spine.point('root', 0)).y;
  const victim = showOpponent && opponentPose(opponent, ground, time, timing(plan, source).hitMs, landed,
    contact ? origin.x : undefined);
  const target = victim ? (landed ? victim.contact : { x: 38, y: 36 })
    : contact ? origin : hasFx && { x: 86, y: plan.trajectory === 'arc' ? 256 : origin.y };
  const images = { main: effectImage, launch: launchImage, hit: hitImage, charge: chargeImage };
  function paint(stage, index, point, angle = 0, scale = 1) {
    const data = assets?.[stage], stageSpec = stagePlan(plan, stage);
    const size = unit * stageSpec.size / 100 / (data?.contentRatio || .875);
    const pivot = data?.pivot || [stage === 'launch' || stageSpec.mode === 'direct' ? .9375 : .5, .5];
    paintTile(ctx, images[stage], index, point, size * scale, angle, ...pivot);
  }
  ctx.clearRect(0, 0, W, H);
  if (source.kind && !spine?.point && !isolated) return { attackFrame };
  if (!isolated) {
    if (studio) {
      const foot = spine && screenPoint(source, box, spine.point('root', time));
      shadow(ctx, foot?.x ?? actorX + tile * .5, foot?.y ?? top + tile * .817, 150);
      if (victim) {
        const p = screenPoint(opponent.source, victim.box, opponent.actor.point('root', victim.ms, victim.clip));
        shadow(ctx, p.x, p.y, 120);
      } else if (hasFx && isBullet(plan.mode) && !hit && landed) drawTarget(ctx, target.x, target.y, false);
    }
    if (victim) opponent.actor.draw(ctx, victim.ms, victim.box, victim.clip);
    if (spine) spine.draw(ctx, time, box);
    else drawPose(ctx, actor, poses?.[attackFrame], actorX, top, tile);
    if (actorOnly) {
      if (pins && spine) drawBones(ctx, spine, source, plan, time, box);
      return { attackFrame };
    }
    if (charge && spine) paint('charge', charge.frame, castOrigin(spine, source, plan, time, box, true));
    if (launch) paint('launch', launch.frame, origin, inFlight(plan, origin, target, 0, unit).angle);
    if (effect && direct) paint('main', fxIndex, origin, origin.angle * Math.PI / 180);
    if (effect && !direct) {
      const pos = inFlight(plan, origin, target, effect.progress, unit);
      const growth = assets?.main?.growth;
      const scale = growth ? growth.from + (1 - growth.from) * Math.min(1, effect.progress / growth.until) : 1;
      paint('main', fxIndex, pos, pos.angle, scale);
    }
    if (hit) paint('hit', hit.frame, contact ? contactPoint(origin, victim) : victim?.body || target);
    if (pins && victim) drawBones(ctx, opponent.actor, opponent.source, null, victim.ms, victim.box, victim.clip);
    if (pins && spine) drawBones(ctx, spine, source, plan, time, box);
  } else {
    paintTile(ctx, images[layer], fxIndex, { x: W / 2, y: H / 2 }, direct ? 506 : 276);
  }
  if (edit && hasFx) {
    ctx.save();
    ctx.setLineDash([5, 5]); ctx.lineWidth = 1.5; ctx.strokeStyle = '#ffd17e99';
    const rect = box || { left: actorX, top, size: tile };
    ctx.strokeRect(rect.left, rect.top, rect.size, rect.size);
    ctx.beginPath(); ctx.moveTo(rect.left, origin.y); ctx.lineTo(rect.left + rect.size, origin.y);
    ctx.moveTo(origin.x, rect.top); ctx.lineTo(origin.x, rect.top + rect.size); ctx.stroke();
    ctx.restore();
    drawTarget(ctx, origin.x, origin.y, true);
  }
  return { attackFrame, fxIndex, launch, hit, charge };
}

export function mountSkillPlayer(root, project, source, onPick, targets = []) {
  const $ = selector => root.querySelector(selector);
  const canvas = $('.fx-canvas'), ctx = canvas.getContext('2d');
  const stage = $('.fx-stage'), range = $('.fx-timeline input'), strip = $('.fx-frames');
  const poses = project.spriteAtlas?.layout?.actions.find(a => a.id === 'attack')?.frames;
  const actor = new Image();
  const spine = source.kind && source.ready ? loadSpine(source) : null;
  const opponentSelect = $('[data-opponent]');
  for (const item of targets) opponentSelect.add(new Option(item.name, item.id));
  const requested = new URL(location.href).searchParams.get('target');
  if (targets.some(c => c.id === requested)) opponentSelect.value = requested;
  let opponent;
  const thumbs = new Map();
  let spineError, pins = false, actorOnly = false;
  const images = {}, urls = {};
  let plan, assets, layer = 'main', isolated = false, edit = false, speed = 1, landed = true;
  let time = 0, last = 0, raf, destroyed = false, initialized = false, frameIndex = -1;
  let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  ctx.scale(2, 2);
  ctx.imageSmoothingQuality = 'high';
  const spec = () => stagePlan(plan, layer);
  function duration() {
    if (isolated) return burstMs(spec());
    if (actorOnly && source.durationMs) return source.durationMs;
    const { endMs, hitMs } = timing(plan, source);
    return opponent?.ready && canTarget(plan.mode) && landed
      ? Math.max(endMs, hitMs + opponent.actor.duration('hit')) : endMs;
  }
  const marker = () => ['none', 'hit'].includes(plan.mode) ? '命中' : '出手';

  function loadStatus() {
    const failure = !source.ready ? source.message || '请先导出已确认的攻击图集。'
      : spine && !spine.draw && !isolated ? spineError || '正在载入 Spine…'
      : opponent && !opponent.ready && !$('.fx-victim').hidden ? opponent.error || '正在载入受击目标…'
      : !spine && actor.complete && !ok(actor) ? '无法读取攻击图集。'
      : Object.values(images).some(img => img?.complete && !ok(img)) ? '特效素材加载失败，请检查素材文件。' : '';
    $('.fx-load').textContent = failure;
    $('.fx-load').hidden = !failure;
  }

  function thumbnails() {
    const count = isolated ? spec().frames : source.frameCount;
    const effectImage = images[layer];
    const trigger = timing(plan, source).triggerFrame;
    strip.style.setProperty('--count', Math.min(16, count));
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
      if (!isolated && spine?.draw) {
        const ms = frameTime(source, i);
        if (thumbs.has(ms)) tc.drawImage(thumbs.get(ms), 0, 0);
        else {
          spine.draw(tc, ms, { left: 0, top: 0, size: 112 });
          thumbs.set(ms, thumb);
        }
      } else if (!isolated) drawPose(tc, actor, poses?.[i], 0, 0, 112);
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
    const { attackFrame, fxIndex, launch, hit, charge } = paintSkill(ctx, { plan, source, actor, poses, spine, opponent, assets,
      effectImage: images.main, launchImage: images.launch, hitImage: images.hit, chargeImage: images.charge }, time,
      { isolated, actorOnly, pins, edit, layer, landed, studio: stage.dataset.bgMode === 'studio' });
    const index = isolated ? fxIndex : attackFrame;
    const total = isolated ? spec().frames : source.frameCount;
    if (index !== frameIndex) {
      strip.children[frameIndex]?.removeAttribute('aria-current');
      strip.children[index]?.setAttribute('aria-current', 'true');
      const active = strip.children[index];
      if (active && strip.scrollWidth > strip.clientWidth) {
        const dx = active.getBoundingClientRect().left - strip.getBoundingClientRect().left;
        if (dx < 0 || dx + active.offsetWidth > strip.clientWidth) strip.scrollLeft += dx - strip.clientWidth / 2;
      }
      frameIndex = index;
      $('[data-label="counter"]').textContent = `${num(index + 1)} / ${num(total)}`;
    }
    range.value = Math.round(time);
    range.style.setProperty('--played', `${time / duration() * 100}%`);
    const live = $('[data-label="live"]');
    const step = hit || (opponent?.ready && landed && time >= info.hitMs && !actorOnly && canTarget(plan.mode)) ? '命中'
      : charge ? '蓄力' : launch ? '发射' : fxIndex !== undefined ? '飞行' : '';
    const liveText = isolated ? (spec().mode === 'single' ? '单帧 PNG' : `${spec().frames} 帧 · ${spec().fps} FPS`)
      : canTarget(plan.mode) ? `${step ? step + ' · ' : ''}${Math.round(time)} ms`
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
    const hasTarget = !!spine && canTarget(plan.mode) && targets.length > 0;
    $('.fx-victim').hidden = !hasTarget || isolated || actorOnly;
    if (hasTarget && !opponent && opponentSelect.value) loadOpponent();
    const canHit = stagePlan(plan, 'hit') || (hasTarget && opponentSelect.value);
    if (!canHit) landed = true;
    $('[data-view="isolated"]').disabled = !hasFx || !spec();
    $('.fx-isolate').hidden = !isolated || !isBullet(plan.mode);
    root.querySelectorAll('[data-layer]').forEach(btn => {
      btn.hidden = !stagePlan(plan, btn.dataset.layer);
      btn.setAttribute('aria-pressed', String(btn.dataset.layer === layer));
    });
    $('[data-view="isolated"]').setAttribute('aria-pressed', String(isolated));
    $('[data-view="composite"]').setAttribute('aria-pressed', String(!isolated && !actorOnly));
    $('[data-view="actor"]').setAttribute('aria-pressed', String(actorOnly));
    $('[data-player="target"]').hidden = !hasFx || isolated || actorOnly;
    $('[data-player="bones"]').hidden = !spine || isolated;
    $('[data-player="target"]').innerHTML = icon('target') + (plan.mode === 'hit' ? '接触点' : plan.delivery === 'throw' ? '离手点' : '发射点');
    $('[data-player="miss"]').hidden = isolated || actorOnly || !canHit;
    $('[data-player="miss"]').setAttribute('aria-pressed', String(!landed));
    $('[data-player="hit"]').hidden = isolated || actorOnly || !canHit || plan.mode === 'hit';
    $('[data-player="hit"]').disabled = !landed;
    const label = $('[data-label="source"]');
    const ready = hasFx && (isolated ? assets[layer] : Object.keys(stages).every(k => !stagePlan(plan, k) || assets[k]));
    label.textContent = !hasFx || actorOnly ? '原动作' : ready ? '独立素材' : '方案预演';
    label.className = ready ? 'generated' : '';
    const info = timing(plan, source);
    const jump = $('[data-player="trigger"]');
    jump.hidden = isolated;
    jump.textContent = `${marker()} · ${num(info.triggerFrame + 1)}`;
    $('[data-player="hit"]').title = `跳到命中 · ${Math.round(info.hitMs)} ms`;
    for (const cue of root.querySelectorAll('[data-cue]')) {
      const hit = cue.dataset.cue === 'hit';
      cue.hidden = isolated || (hit && (actorOnly || !canHit || !landed || plan.mode === 'hit'));
      cue.style.left = ((hit ? info.hitMs : info.startMs) / duration() * 100) + '%';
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
  if (spine) spine.ready.then(loaded).catch(error => {
    if (destroyed) return;
    spineError = 'Spine 加载失败。' + error.message;
    loadStatus();
  });
  else if (source.ready) actor.src = project.spriteAtlas.atlasUrl;

  const listeners = new AbortController();
  const { signal } = listeners;
  function loadOpponent() {
    opponent?.actor.destroy();
    opponent = null;
    const target = targets.find(c => c.id === opponentSelect.value);
    if (!target) return;
    const enemy = opponent = { source: target.source, actor: loadSpine(target.source) };
    enemy.actor.ready.then(() => {
      if (destroyed || opponent !== enemy) return;
      if (!enemy.actor.duration('idle') || !enemy.actor.duration('hit')) throw Error('目标缺少 idle 或 hit 动作。');
      enemy.ready = true;
      setup();
    }).catch(error => {
      if (destroyed || opponent !== enemy) return;
      enemy.error = '受击目标加载失败。' + error.message;
      loadStatus();
    });
  }
  opponentSelect.addEventListener('change', () => {
    const url = new URL(location.href);
    if (opponentSelect.value) url.searchParams.set('target', opponentSelect.value);
    else url.searchParams.delete('target');
    history.replaceState(null, '', url);
    loadOpponent();
    setup();
  }, { signal });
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
      actorOnly = view === 'actor';
      time = isolated ? 0 : timing(plan, source).startMs;
      setup();
    }
    if (frame !== undefined) seek(frameTime(isolated ? spec() : source, Number(frame)));
    if (player === 'bones') { pins = !pins; button.setAttribute('aria-pressed', String(pins)); }
    if (player === 'trigger') seek(timing(plan, source).startMs);
    if (player === 'hit') seek(timing(plan, source).hitMs);
    if (player === 'miss') { landed = !landed; setup(); }
    if (player === 'target') setEdit(!edit);
    if (player === 'play') play(!playing);
    if (player === 'replay') { time = 0; play(true); }
    if (player === 'previous' || player === 'next') {
      const clock = isolated ? spec() : source;
      const n = frameAt(clock, time) + (player === 'next' ? 1 : -1);
      const next = frameTime(clock, n < 0 ? frameAt(clock, duration() - .01) : n);
      seek(next >= duration() - .001 ? 0 : next);
    }
    render();
  }, { signal });
  range.addEventListener('input', () => seek(Number(range.value)), { signal });
  $('[data-speed]').addEventListener('change', event => { speed = Number(event.target.value); }, { signal });

  function pick(e) {
    const rect = canvas.getBoundingClientRect();
    const origin = { x: (e.clientX - rect.left) / rect.width * W, y: (e.clientY - rect.top) / rect.height * H };
    if (source.kind) {
      if (!spine?.point) return;
      const box = actorBox(source, plan.mode, opponent?.ready);
      const mount = mountFor(plan, source);
      const bone = spine.point(mount.bone, timing(plan, source).startMs);
      const p = screenPoint(source, box, bone);
      const delta = v => +(v * source.space.size / box.size).toFixed(1);
      onPick({ mount: { ...mount, x: delta(origin.x - p.x), y: delta(p.y - origin.y) } });
      return;
    }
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
    update(next, nextAssets, selected = primaryStage(next)) {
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
        time = isolated ? 0 : layer === 'hit' && landed ? info.hitMs
          : layer === 'charge' && plan.charge ? Math.max(0, info.startMs - burstMs(plan.charge) / 2) : info.startMs;
      }
      if (changed || !old || old.mode !== plan.mode || old.offset !== plan.offset ||
          old.frames !== plan.frames || old.fps !== plan.fps || old.flightMs !== plan.flightMs ||
          old.hit?.fps !== plan.hit?.fps || old.launch?.fps !== plan.launch?.fps) setup();
      else render();
      if (!initialized) { initialized = true; play(playing); }
    },
    destroy() { destroyed = true; cancelAnimationFrame(raf); listeners.abort(); spine?.destroy(); opponent?.actor.destroy(); thumbs.clear(); },
  };
}
