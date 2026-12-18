// Included before every page script, including the legacy tools.
(() => {
  const { session, id, name, count } = document.currentScript.dataset;
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('animstudio:projects') : null;
  let leaving = false;

  function scoped(storage) {
    const key = (name) => `animstudio:${id}:${name}`;
    return {
      getItem: (name) => storage.getItem(key(name)),
      setItem: (name, value) => storage.setItem(key(name), value),
      removeItem: (name) => storage.removeItem(key(name)),
    };
  }

  function navigate(url = '/') {
    if (leaving) return;
    leaving = true;
    location.replace(url);
  }

  // A project migrated from the former single-project installation may
  // adopt only known UI preferences. Fresh projects never see these keys.
  if (id && document.currentScript.dataset.import === '1') {
    for (const [store, fields] of [
      [
        sessionStorage,
        [
          'workflow.character',
          'workflow.path',
          'workflow.group',
          'pool.filter',
          'pool.batch',
          'gallery.group',
          'gallery.status',
          'sc.group',
          'sc.dec',
        ],
      ],
      [
        localStorage,
        ['animstudio.videoFps', 'gallery.cols', 'gallery.bg', 'gallery.baseline', 'sc.mode', 'sc.bg'],
      ],
    ]) {
      const target = scoped(store);
      if (!target.getItem('migrated')) {
        for (const field of fields) {
          const previous = store.getItem(field);
          if (previous !== null && target.getItem(field) === null) target.setItem(field, previous);
        }
        target.setItem('migrated', '1');
      }
    }
  }

  async function request(url, options = {}) {
    const headers = new Headers(options.headers);
    headers.set('X-AnimStudio-Project', session);
    const response = await fetch(url, { ...options, headers, mode: 'same-origin' });
    if (response.headers.get('X-AnimStudio-Stale') === '1') {
      navigate();
      throw new Error('项目已切换，正在重新载入工作台。');
    }
    return response;
  }

  window.animStudio = Object.freeze({
    id,
    name,
    count: Number(count),
    fetch: request,
    sessionStorage: scoped(sessionStorage),
    localStorage: scoped(localStorage),
    changed(url) {
      channel?.postMessage(session);
      navigate(url);
    },
  });
  if (channel)
    channel.onmessage = (e) => {
      if (e.data === session) navigate();
    };

  // A tab restored from history or reactivated after a CLI switch must not
  // keep using media URLs that now belong to another project.
  async function recheck() {
    if (leaving || document.hidden) return;
    try {
      const response = await fetch('/api/projects', { cache: 'no-store' });
      if (response.ok && (await response.json()).session !== session) navigate();
    } catch {
      /* Keep previews available during a service interruption. */
    }
  }
  addEventListener('pageshow', (e) => {
    if (e.persisted) recheck();
  });
  document.addEventListener('visibilitychange', recheck);
})();
