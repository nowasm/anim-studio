import path from 'node:path';
import { pathToFileURL } from 'node:url';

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
    let current;
    player.show(0);
    window.addEventListener('message', event => {
      if (event.source !== parent || event.origin !== target) return;
      const data = event.data;
      if (data?.type !== 'bone-review-pose' || !Number.isFinite(data.time)) return;
      if (!Object.hasOwn(durations, data.action)) return;
      if (current !== data.action) {
        current = data.action;
        select.selectedIndex = player.animations.indexOf(current);
        select.dispatchEvent(new Event('change'));
      }
      player.show(Math.max(0, Math.min(data.time, durations[current])));
    });
    notify({ durations });
  }
  // Offscreen players may not receive animation frames until scrolled into view.
  const observer = new MutationObserver(ready);
  observer.observe(document.body, { attributes: true, attributeFilter: ['data-ready', 'data-error'] });
  ready();
}

export async function makeBonePlayer(bone2dDir, project) {
  // Build the installed editor's offline renderer and HTML template in memory.
  const { build } = await import(pathToFileURL(path.join(bone2dDir, 'node_modules/vite/dist/node/index.js')));
  const src = path.join(bone2dDir, 'src');
  const bundle = async (relative, format) => {
    const result = await build({
      root: bone2dDir, configFile: false, publicDir: false, logLevel: 'silent',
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
    bundle('player/main.ts', 'iife'),
    bundle('core/export/playerPage.ts', 'es'),
  ]);
  const { playerPageHtml } = await import('data:text/javascript;base64,' + Buffer.from(template).toString('base64'));
  return playerPageHtml({
    title: project.project.skeleton.name,
    skeleton: project.project.skeleton,
    images: project.images,
    smooth: true,
  }, script + '\n;(' + connectReview.toString() + ')();');
}
