const find = selector => document.querySelector(selector);
const ui = Object.fromEntries([
  'actor', 'actor-label', 'arena', 'clip-count', 'clock', 'cooldown', 'events', 'fps', 'frame', 'health', 'health-value',
  'hit', 'monster', 'phase', 'play', 'repeat', 'restart', 'roster', 'scene-notice', 'speed', 'auto-hit', 'show-guide',
].map(id => [id, find(`#${id}`)]));
const phases = [...document.querySelectorAll('[data-phase]')];
const phaseNames = { move: '跑步入场', attack: '普通攻击', idle: '冷却待机', hit: '受击反应' };
let roles = {};
const entryX = 0.87;
const cooldownSeconds = 2.4;
const referenceActorWidth = 0.24;
const context = ui.monster.getContext('2d', { willReadFrequently: true });
const scene = {};
let selection;

function clipUrl(result, selectedId) {
  return selectedId && result?.sourceId === selectedId && result.videoFps > 0 &&
    /^\/media\/[a-z0-9-]+\/[a-z0-9_.-]+\.mp4$/i.test(result.videoUrl) ? result.videoUrl : null;
}

async function loadLoopPreview(preview) {
  if (!preview || !/^\/media\/[a-z0-9-]+\/move-frames\.webp$/i.test(preview.url) ||
    !Number.isInteger(preview.size) || preview.size < 1 || preview.size > 512 ||
    !Number.isInteger(preview.columns) || preview.columns < 1 || preview.columns > 12 ||
    !Number.isInteger(preview.count) || preview.count < 2 || preview.count > 60) return null;
  const image = new Image();
  image.src = preview.url;
  try {
    await image.decode();
    if (image.naturalWidth !== preview.size * preview.columns ||
        image.naturalHeight !== preview.size * Math.ceil(preview.count / preview.columns)) return null;
    const { count, distances } = preview;
    // Cumulative travel is measured at the same poses as the run frames, in sprite widths.
    const hasStride = Array.isArray(distances) && distances.length === count + 1 && distances[0] === 0 &&
      distances.at(-1) >= 0.03 && distances.at(-1) <= 3 &&
      distances.every((value, index) => Number.isFinite(value) && (index === 0 || value >= distances[index - 1]));
    return { ...preview, image, distances: hasStride ? distances : null };
  } catch {
    return null;
  }
}

function label(control, value) {
  const element = ui[control];
  if (element.textContent !== value) element.textContent = value;
}

function notice(message) {
  label('scene-notice', message);
  ui['scene-notice'].hidden = !message;
}

function syncButtons() {
  const ready = Boolean(scene.clips);
  ui.play.disabled = !ready;
  ui.restart.disabled = !ready;
  ui.hit.disabled = !ready || !scene.running || scene.action === 'hit' || scene.health === 0;
  label('play', scene.running ? 'Ⅱ 暂停' : scene.complete ? '▶ 再演示一次' : scene.started ? '▶ 继续' : '▶ 开始演示');
}

function loadVideo(url, signal) {
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  const ready = new Promise((resolve, reject) => {
    const listeners = new AbortController();
    function finish(error) {
      clearTimeout(timeout);
      listeners.abort();
      if (error) reject(error);
      else resolve();
    }
    const timeout = setTimeout(() => finish(new Error('视频加载超时')), 15000);
    const options = { once: true, signal: listeners.signal };
    video.addEventListener('loadeddata', () => finish(), options);
    video.addEventListener('error', () => finish(new Error('视频读取失败')), options);
    signal.addEventListener('abort', () => {
      finish(new DOMException('已切换角色', 'AbortError'));
      video.pause();
      video.removeAttribute('src');
      video.load();
    }, { once: true });
    video.src = url;
  });
  return { video, ready };
}

function renderRoster(data) {
  let available = 0;
  const entries = data.characters.map(character => {
    const project = data.project[character.id];
    const assets = Object.fromEntries(Object.keys(phaseNames).map(action => {
      const result = project?.animations[action];
      const url = clipUrl(result, project?.selectedId);
      if (url) available++;
      return [action, url && { url, fps: result.videoFps, impactFrame: result.impactFrame,
        loopPreview: action === 'move' ? result.loopPreview : null }];
    }));
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'role-card';
    button.setAttribute('aria-pressed', 'false');
    const name = document.createElement('strong');
    const role = document.createElement('small');
    const info = document.createElement('span');
    const portrait = project?.selectedCandidate?.url;
    if (portrait?.startsWith('/media/')) {
      const image = document.createElement('img');
      image.alt = '';
      image.src = portrait;
      button.append(image);
    }
    name.textContent = character.name;
    role.textContent = character.role;
    info.append(name, role);
    button.append(info);
    const footAnchor = project?.animations?.idle?.footAnchor ?? project?.animations?.attack?.footAnchor;
    const entry = { character, assets, button, footAnchor };
    button.addEventListener('click', () => selectRole(entry));
    return entry;
  });
  ui.roster.replaceChildren(...entries.map(entry => entry.button));
  label('clip-count', `${entries.length} 个怪物 · ${available} 段动作`);
  return entries;
}

async function selectRole(entry) {
  if (selection?.entry === entry && (scene.clips || selection.loading)) return;
  const prior = selection;
  const controller = new AbortController();
  selection = { entry, controller, loading: true };
  pause();
  prior?.controller.abort();
  Object.assign(scene, { clips: null, action: null, started: false, complete: false });
  prior?.entry.button.setAttribute('aria-pressed', 'false');
  entry.button.setAttribute('aria-pressed', 'true');
  ui.actor.hidden = true;
  resetMeters();
  label('phase', '载入中');
  phases.forEach(element => element.classList.remove('active'));
  ['fps', 'frame', 'cooldown'].forEach(control => label(control, '—'));
  notice(`正在载入${entry.character.name}的动作…`);
  syncButtons();

  const missing = Object.keys(phaseNames).filter(action => !entry.assets[action]);
  try {
    if (missing.length) throw new Error(`缺少当前锁定原画的${missing.map(action => phaseNames[action]).join('、')}视频`);
    const clips = Object.fromEntries(Object.entries(entry.assets).map(([action, asset]) => {
      const clip = { ...asset, ...loadVideo(asset.url, controller.signal) };
      clip.video.loop = action === 'move' || action === 'idle';
      clip.video.playbackRate = Number(ui.speed.value);
      clip.video.addEventListener('error', () => {
        if (scene.clips === clips) mediaError();
      });
      return [action, clip];
    }));
    await Promise.all([...Object.values(clips).map(clip => clip.ready),
      loadLoopPreview(clips.move.loopPreview).then(preview => { clips.move.loopFrames = preview; })]);
    if (controller.signal.aborted) return;
    const ranged = entry.character.role.includes('远程');
    scene.role = { speed: 0.19, impact: 0.33, ...roles[entry.character.id], stopX: ranged ? 0.51 : 0.325 };
    scene.clips = clips;
    const { x: anchorX = 0.5, y: anchorY = 0.88 } = entry.footAnchor || {};
    ui.actor.style.setProperty('--foot-x', `${-anchorX * 100}%`);
    ui.actor.style.setProperty('--foot-y', `${-anchorY * 100}%`);
    ui['actor-label'].textContent = entry.character.name;
    ui.actor.hidden = false;
    restart(false);
  } catch (error) {
    if (controller.signal.aborted) return;
    controller.abort();
    notice(error.message);
    label('phase', '动作未就绪');
    syncButtons();
  } finally {
    if (selection.controller === controller) selection.loading = false;
  }
}

function log(message, kind = '') {
  const row = document.createElement('li');
  const time = document.createElement('time');
  const text = document.createElement('span');
  row.dataset.event = kind;
  time.textContent = `${scene.time.toFixed(1)}s`;
  text.textContent = message;
  row.append(time, text);
  ui.events.prepend(row);
  if (ui.events.children.length > 6) ui.events.lastElementChild.remove();
}

function setAction(action, message) {
  scene.clips[scene.action]?.video.pause();
  scene.action = action;
  const { video, fps } = scene.clips[action];
  if (video.currentTime !== 0) video.currentTime = 0;
  if (action === 'attack') scene.impactApplied = false;
  ui.actor.dataset.action = action;
  label('phase', phaseNames[action]);
  label('fps', `${fps} FPS`);
  phases.forEach(element => element.classList.toggle('active', element.dataset.phase === action));
  drawFrame();
  syncButtons();
  if (message) log(message, action);
  if (scene.running) playClip();
}

function updateHealth(health) {
  scene.health = health;
  ui.health.value = health;
  label('health-value', String(health));
}

function resetMeters() {
  ui.events.replaceChildren();
  label('clock', '0.0 s');
  updateHealth(100);
}

function placeActor() {
  ui.actor.style.setProperty('--x', `${scene.x * 100}%`);
}

function restart(start = true) {
  pause();
  Object.assign(scene, {
    time: 0, x: entryX, loopElapsed: 0, cooldownUntil: 0, towerHitAt: Infinity, approachHit: false,
    complete: false, started: false, paintedClip: null, paintedFrame: -1,
  });
  resetMeters();
  placeActor();
  setAction('move');
  syncReadouts();
  if (start) run();
  else notice('点击「开始演示」让怪物进场');
}

function mediaError() {
  pause();
  scene.clips = null;
  notice('视频播放失败，请重新选择当前怪物');
  label('phase', '播放失败');
  syncButtons();
}

function playClip() {
  const { video, loopFrames } = scene.clips[scene.action];
  if (document.hidden || loopFrames) return;
  video.play().catch(error => {
    if (error.name !== 'AbortError' && scene.running && scene.clips?.[scene.action]?.video === video) mediaError();
  });
}

function run() {
  scene.running = true;
  scene.lastTick = null;
  notice('');
  if (!scene.started) log('怪物从右侧入场', 'move');
  scene.started = true;
  playClip();
  scene.raf = requestAnimationFrame(tick);
  syncButtons();
}

function pause() {
  scene.running = false;
  cancelAnimationFrame(scene.raf);
  scene.clips?.[scene.action]?.video.pause();
  syncButtons();
}

function receiveHit(source) {
  if (!scene.running || scene.health === 0 || scene.action === 'hit') return;
  if (scene.action === 'attack') {
    scene.cooldownUntil = scene.time + cooldownSeconds;
    log(scene.impactApplied ? '普攻收招被打断' : '普攻出手被打断，塔未扣血', 'attack');
  }
  scene.towerHitAt = Infinity;
  setAction('hit', `${source}，怪物后仰受击`);
}

function attack() {
  setAction('attack', '到达攻击距离，开始普攻');
}

function finishAttack() {
  if (scene.health === 0) {
    log('防御塔生命归零', 'attack');
    if (ui.repeat.checked) {
      scene.repeatAt = scene.time + 1.5;
      setAction('idle', '待机，准备下一轮');
    } else {
      scene.complete = true;
      setAction('idle');
      pause();
      notice('演示结束 · 防御塔生命归零');
    }
    return;
  }
  scene.cooldownUntil = scene.time + cooldownSeconds;
  scene.towerHitAt = scene.time + 0.7;
  setAction('idle', '普攻冷却，原地待机');
}

function advanceRun(clip, delta) {
  const { loopFrames, fps } = clip;
  const distances = loopFrames?.distances;
  if (!distances) {
    if (loopFrames) scene.loopElapsed += delta;
    return scene.role.speed * delta;
  }
  const { count } = loopFrames;
  const cycleDistance = distances[count];
  const authoredSpeed = cycleDistance * fps / count;
  const rate = scene.role.speed / (referenceActorWidth * authoredSpeed);
  const before = Math.floor(scene.loopElapsed * fps);
  scene.loopElapsed += delta * rate;
  const next = Math.floor(scene.loopElapsed * fps);
  if (next === before) return 0;
  const distance = frame => Math.floor(frame / count) * cycleDistance + distances[frame % count];
  const actorRatio = ui.actor.offsetWidth / Math.max(1, ui.arena.clientWidth);
  return (distance(next) - distance(before)) * actorRatio;
}

function tick(now) {
  if (!scene.running) return;
  const { video, fps, impactFrame, loopFrames } = scene.clips[scene.action];
  const delta = Math.min(0.08, (now - (scene.lastTick ?? now)) / 1000) * Number(ui.speed.value);
  scene.lastTick = now;
  if (loopFrames || (!video.seeking && (video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA || video.ended))) {
    scene.time += delta;
    const inRange = scene.x <= scene.role.stopX;
    switch (scene.action) {
      case 'move': {
        const travel = advanceRun(scene.clips.move, delta);
        if (travel > 0) {
          scene.x = Math.max(scene.role.stopX, scene.x - travel);
          placeActor();
        }
        if (ui['auto-hit'].checked && !scene.approachHit && scene.x < 0.70) {
          scene.approachHit = true;
          receiveHit('塔攻击命中');
        } else if (scene.x <= scene.role.stopX) attack();
        break;
      }
      case 'attack': {
        const impactTime = Number.isInteger(impactFrame) ? impactFrame / fps : video.duration * scene.role.impact;
        if (!scene.impactApplied && video.currentTime >= impactTime) {
          scene.impactApplied = true;
          updateHealth(Math.max(0, scene.health - 25));
          log('普攻命中，防御塔 −25', 'attack');
        }
        if (video.ended) finishAttack();
        break;
      }
      case 'idle':
        if (scene.health === 0) {
          if (ui.repeat.checked && scene.time >= scene.repeatAt) {
            restart();
            return;
          }
          if (!ui.repeat.checked) {
            scene.complete = true;
            pause();
            notice('演示结束 · 防御塔生命归零');
          }
        } else if (ui['auto-hit'].checked && scene.time >= scene.towerHitAt) receiveHit('塔攻击命中');
        else if (scene.time >= scene.cooldownUntil) attack();
        break;
      case 'hit':
        if (video.ended) {
          if (!inRange) setAction('move', '受击结束，继续入场');
          else if (scene.time >= scene.cooldownUntil) attack();
          else setAction('idle', '受击结束，继续冷却待机');
        }
        break;
    }
  }
  drawFrame();
  syncReadouts();
  if (scene.running) scene.raf = requestAnimationFrame(tick);
}

function frameNumber({ video, fps, loopFrames }) {
  // Keep a complete stride in memory so video decoder seeking cannot stall the loop seam.
  if (loopFrames) return [Math.floor(scene.loopElapsed * fps) % loopFrames.count, loopFrames.count];
  const total = Math.max(1, Math.round(video.duration * fps));
  return [Math.min(total - 1, Math.floor(video.currentTime * fps)), total];
}

function syncReadouts() {
  const [frame, total] = frameNumber(scene.clips[scene.action]);
  label('frame', `${frame + 1} / ${total}`);
  label('clock', `${scene.time.toFixed(1)} s`);
  const cooldown = Math.max(0, scene.cooldownUntil - scene.time);
  label('cooldown', scene.health === 0 || scene.action === 'move' ? '—' : `${cooldown.toFixed(1)} s`);
}

function drawFrame() {
  const clip = scene.clips[scene.action];
  const preview = clip.loopFrames;
  if (!preview && (clip.video.seeking || clip.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA)) return;
  const [frame] = frameNumber(clip);
  if (scene.paintedClip === clip && scene.paintedFrame === frame) return;
  const { width, height } = ui.monster;
  context.clearRect(0, 0, width, height);
  if (preview) {
    const { image, size, columns } = preview;
    context.drawImage(image, (frame % columns) * size, Math.floor(frame / columns) * size, size, size, 0, 0, width, height);
  } else {
    context.drawImage(clip.video, 0, 0, width, height);
  }
  const image = context.getImageData(0, 0, width, height);
  const pixels = image.data;
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const r = pixels[offset];
    const g = pixels[offset + 1];
    const b = pixels[offset + 2];
    if (g < 117 || g - Math.max(r, b) < 46) continue;
    const distanceSquared = r * r + (255 - g) ** 2 + b * b;
    if (distanceSquared > 14500) continue;
    const alpha = Math.max(0, (distanceSquared - 3900) / 10600);
    pixels[offset + 3] = alpha * 255;
    if (alpha > 0) pixels[offset + 1] = Math.min(g, Math.max(r, b) + 40);
  }
  const stride = width * 4;
  for (let alpha = stride + 7; alpha < pixels.length - stride - 4; alpha += 4) {
    if (!pixels[alpha]) continue;
    const limit = Math.max(pixels[alpha - 3], pixels[alpha - 1]) + 10;
    if (pixels[alpha - 2] <= limit) continue;
    if (Math.min(pixels[alpha - stride], pixels[alpha + stride], pixels[alpha - 4], pixels[alpha + 4]) < 128) {
      pixels[alpha - 2] = limit;
    }
  }
  context.putImageData(image, 0, 0);
  scene.paintedClip = clip;
  scene.paintedFrame = frame;
}

ui.play.addEventListener('click', () => {
  if (scene.running) pause();
  else if (scene.complete) restart();
  else run();
});
ui.restart.addEventListener('click', () => restart());
ui.hit.addEventListener('click', () => receiveHit('手动命中'));
ui.speed.addEventListener('change', () => {
  for (const clip of Object.values(scene.clips || {})) clip.video.playbackRate = Number(ui.speed.value);
});
ui['show-guide'].addEventListener('change', () => { find('.guide').hidden = !ui['show-guide'].checked; });
document.addEventListener('visibilitychange', () => {
  if (!scene.running) return;
  if (document.hidden) {
    cancelAnimationFrame(scene.raf);
    scene.clips[scene.action].video.pause();
  } else {
    scene.lastTick = null;
    playClip();
    scene.raf = requestAnimationFrame(tick);
  }
});

try {
  const response = await window.animStudio.fetch('/api/state');
  if (!response.ok) throw new Error('工作台接口不可用');
  const data = await response.json();
  roles = data.tower?.roles || {};
  const backdrop = data.references?.find(ref => ref.id === data.tower?.background);
  if (backdrop) document.documentElement.style.setProperty('--arena-image', `url("${backdrop.url}")`);
  const entries = renderRoster(data);
  const first = entries.find(entry => Object.values(entry.assets).every(Boolean)) || entries[0];
  if (first) await selectRole(first);
  else notice('没有可测试的角色');
} catch {
  notice('载入工作台失败，请刷新页面重试');
  label('phase', '载入失败');
}
