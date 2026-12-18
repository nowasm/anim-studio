(() => {
  const studio = window.animStudio;
  const $ = (selector) => document.querySelector(selector);
  const dialog = $('#project-dialog');
  const panel = $('#project-manager');
  const folderForm = $('#folder-form');
  const actorForm = $('#actor-form');
  const folder = $('#project-folder');
  const projectName = folderForm.elements.name;
  const error = $('.project-error');
  const start = $('#project-start');
  let info,
    operation,
    saving = false;
  const paths = { open: '', create: '' };

  async function api(action = '', values) {
    const response = await studio.fetch(
      '/api/projects' + action,
      values
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(values),
          }
        : { cache: 'no-store' }
    );
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '无法读取项目信息。');
    return data;
  }

  function alertUser(message = '') {
    error.hidden = !message;
    error.textContent = message;
  }

  function updatePlaceholder() {
    if (operation !== 'create') {
      folder.placeholder = '粘贴项目文件夹路径或选择文件夹';
      return;
    }
    const separator = info.defaultParent.includes('\\') ? '\\' : '/';
    folder.placeholder = info.defaultParent + separator + (projectName.value.trim() || '项目名称');
  }

  function choose(op) {
    if (!info || saving) return;
    if (operation in paths) paths[operation] = folder.value;
    operation = op;
    const create = op === 'create';
    const actor = op === 'add-character';
    alertUser();
    document
      .querySelectorAll('#project-tools button')
      .forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.op === op)));
    $('#recent-projects').hidden = op !== 'open' || !$('#recent-projects div').childElementCount;
    folderForm.hidden = actor;
    actorForm.hidden = !actor;
    $('#project-name-field').hidden = !create;
    projectName.required = create;
    folder.required = !create;
    folder.value = paths[op] || '';
    updatePlaceholder();
    $('#folder-label').textContent = create ? '保存位置（可选）' : '项目文件夹';
    $('#folder-hint').textContent = create
      ? '留空使用默认路径。自选路径请指向新文件夹或空文件夹。'
      : '选择包含 animstudio.project.json 的文件夹。';
    $('#folder-form .project-primary').textContent = create ? '创建并打开' : '打开项目';
    if (dialog.open || start.contains(panel)) {
      (actor ? actorForm.elements.name : create ? projectName : folder).focus({ preventScroll: true });
    }
  }

  function fill() {
    const { current, recent, canBrowse, groups, busy, skillsOnly, startupMessage } = info;
    $('#project-current').hidden = !current;
    if (current) {
      $('#project-name').textContent = current.name;
      $('#project-count').textContent = current.count
        ? current.count + ' 个角色'
        : '还没有角色，添加第一个角色开始制作';
      $('#project-location').textContent = current.root;
    }
    const warning = $('.project-warning');
    warning.textContent =
      startupMessage ||
      (skillsOnly
        ? '技能专用服务，请在主工作台管理项目。'
        : busy
          ? '项目正在执行任务，完成后才能切换或添加角色。'
          : '');
    warning.hidden = !warning.textContent;
    $('#switch-note').hidden = !studio.count;
    $('#browse-project').hidden = !canBrowse;
    $('[data-op="add-character"]').hidden = !current;
    actorForm.elements.groupId.replaceChildren(...groups.map((g) => new Option(g.name, g.id)));
    const list = $('#recent-projects div');
    list.replaceChildren();
    for (const item of recent) {
      if (item.root === current?.root) continue;
      const button = document.createElement('button');
      button.type = 'button';
      const name = document.createElement('strong');
      const path = document.createElement('span');
      name.textContent = item.name;
      path.textContent = item.root;
      button.title = item.root;
      button.append(name, path);
      button.addEventListener('click', () => submit('open', { folder: item.root }));
      list.append(button);
    }
    setPending(false);
  }

  function setPending(value) {
    saving = value;
    for (const btn of panel.querySelectorAll('button:not(#close-project)')) {
      btn.disabled = saving || info.skillsOnly;
    }
    panel.setAttribute('aria-busy', String(saving));
  }

  async function submit(action, data) {
    if (saving || !info || info.skillsOnly) return;
    setPending(true);
    alertUser();
    try {
      const result = await api('/' + action, data);
      if (action === 'browse') {
        if (result.folder) folder.value = result.folder;
        setPending(false);
      } else {
        studio.changed(result.actor ? '/?character=' + encodeURIComponent(result.actor) : '/');
      }
    } catch (e) {
      alertUser(e.message);
      setPending(false);
    }
  }

  async function show(op) {
    if (saving) return;
    panel.hidden = false;
    panel.setAttribute('aria-busy', 'true');
    folderForm.hidden = true;
    actorForm.hidden = true;
    $('#project-tools').hidden = true;
    if (studio.count) {
      dialog.append(panel);
      if (!dialog.open) dialog.showModal();
    } else {
      start.append(panel);
      start.hidden = false;
      $('#close-project').hidden = true;
    }
    $('#project-title').textContent = !studio.id ? '打开或创建项目' : '项目管理';
    try {
      info = await api();
      fill();
      $('#project-tools').hidden = false;
      choose(op);
    } catch (e) {
      alertUser(e.message);
    }
  }

  $('#switch-project').addEventListener('click', () => show('open'));
  $('#add-actor').addEventListener('click', () => show('add-character'));
  $('#project-tools').addEventListener('click', (e) => {
    if (e.target.dataset.op) choose(e.target.dataset.op);
  });
  $('#unload-project').addEventListener('click', () => submit('close', {}));
  $('#close-project').addEventListener('click', () => dialog.close());
  $('#browse-project').addEventListener('click', () => submit('browse', {}));
  projectName.addEventListener('input', updatePlaceholder);
  folderForm.addEventListener('submit', (e) => {
    e.preventDefault();
    submit(operation, { folder: folder.value.trim(), name: projectName.value.trim() });
  });
  actorForm.addEventListener('submit', (e) => {
    e.preventDefault();
    submit('add-character', Object.fromEntries(new FormData(actorForm)));
  });
  if (!studio.count) show(studio.id ? 'add-character' : 'open');
})();
