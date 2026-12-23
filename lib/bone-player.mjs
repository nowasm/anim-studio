import path from 'node:path';
import { pathToFileURL } from 'node:url';

// The editor normally fits the selected clip. In the workbench a change of
// action must keep both the pixel scale and the root's position on screen.
// This function also runs inside the generated, self-contained player.
export function createCameraMeasure(doc, applyAnimation, extra) {
  let measured, fit;
  return skeleton => {
    // Bone-2D creates a new skeleton on a skin change, but reuses it on seek
    // and clip changes. Measure each skin once, before drawing its first pose.
    if (measured === skeleton) return fit;
    let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
    const extend = (x, y, w, h) => {
      left = Math.min(left, x);
      bottom = Math.min(bottom, y);
      right = Math.max(right, x + w);
      top = Math.max(top, y + h);
    };
    const include = (clip, time) => {
      applyAnimation(skeleton, clip, time);
      skeleton.updateWorldTransform('none');
      const bounds = skeleton.getBounds();
      if (bounds) extend(...bounds);
      if (extra && extra.action === clip?.name) extra.measure(skeleton, time, extend);
    };
    if (!doc.animations.length) include(null, 0);
    for (const clip of doc.animations) {
      const duration = clip.duration;
      const frames = Math.min(600, Math.max(1, Math.ceil(duration * Math.max(60, doc.fps || 0))));
      const times = new Set([0, duration]);
      if (extra && extra.action === clip.name) for (const t of extra.samples) times.add(t);
      for (let i = 1; i < frames; i++) times.add(duration * i / frames);
      // Catch short weapon extensions and attachment changes between samples.
      for (const timeline of [...Object.values(clip.bones ?? {}), ...Object.values(clip.slots ?? {})]) {
        for (const keys of Object.values(timeline)) {
          if (!Array.isArray(keys)) continue;
          for (const key of keys) if (key.time > 0 && key.time < duration) times.add(key.time);
        }
      }
      for (const t of times) include(clip, t);
    }
    fit = left === Infinity
      ? { x: 0, y: 0, w: 100, h: 100 }
      : { x: (left + right) / 2, y: (bottom + top) / 2, w: Math.max(1, right - left), h: Math.max(1, top - bottom) };
    measured = skeleton;
    return fit;
  };
}

// Bone-2D has no public camera hook. Adapt the bundled player only, leaving
// the installed editor and its files alone.
function sharedCamera(entry) {
  let applied = false;
  return {
    name: 'animstudio-shared-camera',
    enforce: 'pre',
    transform(code, id) {
      if (path.relative(entry, id)) return;
      const block = /^([ \t]+)const measure = \(\) => \{[\s\S]*?^\1\};/m;
      const original = code.match(block)?.[0];
      if (!original?.includes('skeleton.getBounds()') || !original.includes('fit ='))
        throw Error('无法识别 Bone-2D 播放器的取景逻辑，请检查编辑器版本。');
      const show = /\bshow\(t: number\)\s*\{(?=\s*playing = false;)/;
      if (!show.test(code)) throw Error('无法识别 Bone-2D 的定帧接口，请检查编辑器版本。');
      applied = true;
      // Switching via the editor's dropdown runs choose(), which re-frames
      // and poses at zero before the requested frame. On the wall only send
      // the clip index and time to the same draw call. show(t) still works.
      return code.replace(show, `get camera() { return fit; },
    show(t: number, clipIndex?: number, camera?: typeof fit) {
      if (camera) fit = camera;
      if (clipIndex !== undefined) anim = doc.animations[clipIndex] ?? null;`).replace(block, () => `
  const cameraFor = (${createCameraMeasure.toString()})(doc, applyAnimation);
  const measure = () => {
    fit = cameraFor(skeleton);
  };`);
    },
    buildEnd(error) {
      if (!error && !applied) throw Error('未找到 Bone-2D 播放器入口，无法启用固定取景。');
    },
  };
}

// This small adapter runs inside Bone-2D's existing sandbox. The ordinary
// standalone player and the workbench editor keep their own controls.
function connectReview() {
  if (location.hash !== '#review' || window.parent === window) return;
  const field = id => document.getElementById(id);
  field('bar').style.display = 'none';
  for (const id of ['stage', 'over']) Object.assign(field(id).style, { height: '100%', bottom: '0' });
  const target = new URL(location.href).origin;
  const notify = payload => parent.postMessage({ type: 'bone-review-ready', ...payload }, target);
  function ready() {
    if (!window.bone2d && !document.body.dataset.error) return;
    observer.disconnect();
    if (document.body.dataset.error) return notify({ failed: true });
    const player = window.bone2d;
    const select = field('anim');
    const { animations } = JSON.parse(field('b2d-data').textContent).skeleton;
    const durations = Object.fromEntries(animations.map(a => [a.name, a.duration]));
    const indices = new Map(player.animations.map((name, i) => [name, i]));
    player.show(0);
    window.addEventListener('message', event => {
      if (event.source !== parent || event.origin !== target) return;
      const data = event.data;
      if (data?.type !== 'bone-review-pose' || !Number.isFinite(data.time)) return;
      const index = indices.get(data.action);
      if (index === undefined) return;
      if (select.selectedIndex !== index) select.selectedIndex = index;
      const box = data.box;
      const valid = box && [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w > 0 && box.h > 0;
      player.show(Math.max(0, Math.min(data.time, durations[data.action])), index, valid ? box : undefined);
    });
    notify({ durations, camera: 'shared', box: player.camera });
  }
  // Offscreen players may not receive animation frames until scrolled into view.
  const observer = new MutationObserver(ready);
  observer.observe(document.body, { attributes: true, attributeFilter: ['data-ready', 'data-error'] });
  ready();
}

async function buildPlayer(bone2dDir) {
  // Build the installed editor's offline renderer and HTML template in memory.
  const { build } = await import(pathToFileURL(path.join(bone2dDir, 'node_modules/vite/dist/node/index.js')));
  const src = path.join(bone2dDir, 'src');
  const bundle = async (relative, format, plugins = []) => {
    const result = await build({
      root: bone2dDir, configFile: false, publicDir: false, logLevel: 'silent', plugins,
      resolve: { alias: { '@': src } },
      build: {
        write: false, minify: true, target: 'es2022',
        lib: { entry: path.join(src, relative), formats: [format], name: 'Bone2DPlayer' },
      },
    });
    const files = (Array.isArray(result) ? result : [result]).flatMap(item => item.output);
    return files.find(item => item.type === 'chunk' && item.isEntry).code;
  };
  const [script, template] = await Promise.all([
    bundle('player/main.ts', 'iife', [sharedCamera(path.join(src, 'player/main.ts'))]),
    bundle('core/export/playerPage.ts', 'es'),
  ]);
  const { playerPageHtml, readPlayerPayload } = await import('data:text/javascript;base64,' + Buffer.from(template).toString('base64'));
  const player = script + '\n;(' + connectReview.toString() + ')();';
  return { render: payload => playerPageHtml(payload, player), readPlayerPayload };
}

export async function buildBonePlayerRenderer(bone2dDir) {
  return (await buildPlayer(bone2dDir)).render;
}

// A published player embeds the editor code from its publication date. Keep
// that file intact, but use the installed renderer for the entire review wall.
// Cache only the build, never a character's images, skeleton or rendered page.
export function createReviewRenderer(bone2dDir) {
  let build;
  return async page => {
    build ??= buildPlayer(bone2dDir).catch(error => {
      if (error.code !== 'ERR_MODULE_NOT_FOUND') console.warn('固定取景播放器构建失败，将沿用工程预览。', error.message);
      return null;
    });
    const player = await build;
    const payload = player?.readPlayerPayload?.(page);
    if (!payload || typeof payload.title !== 'string' || !Array.isArray(payload.skeleton?.animations) || !payload.images) return null;
    // Legacy publications carried an overlay. Review only the actor.
    const { skill, ...actor } = payload;
    return player.render(actor);
  };
}

export async function makeBonePlayer(bone2dDir, project) {
  const render = await buildBonePlayerRenderer(bone2dDir);
  return render({
    title: project.project.skeleton.name,
    skeleton: project.project.skeleton,
    images: project.images,
    smooth: true,
  });
}
