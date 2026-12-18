"use strict";

const paths = {
  logo: '<path d="M8 7a4 4 0 0 1 8 0M5 8h14l2 13H3L5 8Z"/><path d="M9 13h.01M15 13h.01m-6 4 3 1 3-1"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m3 16 5-5 4 4 3-3 6 6M16 8h.01"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16m10-16v16M3 9h4m-4 6h4m10-6h4m-4 6h4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/><circle cx="12" cy="12" r="8"/>',
  jobs: '<path d="M8 4H5v16h14V4h-3"/><rect x="8" y="2" width="8" height="5" rx="1"/><path d="M8 12h8m-8 4h8"/>',
  left: '<path d="m14 6-6 6 6 6"/>',
  right: '<path d="m10 6 6 6-6 6"/>',
  expand: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  grid: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18m6-18v18M3 9h18M3 15h18"/>',
  spark: '<path d="M12 2c0 5-3 8-8 9 5 1 8 4 8 9 1-5 4-8 9-9-5-1-8-4-9-9ZM4 16v5m-2-2h5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  file: '<path d="M13 3H5v18h14V9l-6-6Z"/><path d="M13 3v6h6M8 13h8m-8 4h8"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M5 12h14m-7-7v14"/>',
  x: '<path d="m6 6 12 12M6 18 18 6"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M5 16v5h14v-5"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/>',
  play: '<path d="m8 5 12 7-12 7V5Z"/>',
};

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ""}</svg>`;
}

const app = document.querySelector("#app");
const jobsDialog = document.querySelector("#jobs-dialog");
const mediaDialog = document.querySelector("#media-dialog");
const regenerateDialog = document.querySelector("#regenerate-dialog");
const toast = document.querySelector("#toast");
const view = {
  data: null, tab: "art", characterId: "", candidateId: "", artPreviewJob: null, refIndex: -1, count: null,
  action: "move", checker: true, notes: new Map(), configDraft: {}, sshPasswordDraft: "",
  loading: false, signature: "", jobsSignature: "",
  toastTimer: 0, promptOpen: false, polling: false, regeneration: null, exportFpsDraft: new Map(), atlasDraft: new Map(),
};
const statusText = { queued: "排队中", running: "处理中", completed: "已完成", failed: "失败" };
const jobText = { art: "原画生成", animation: "视频生成", export: "合并导出", connection: "SSH 连接测试",
  "skill-plan": "AI 普攻规划", "skill-generate": "H3 特效生成", "skill-extract": "特效重新抽帧" };
const candidateLimit = () => view.data?.maxArtCandidates ?? 8;
const candidateCount = () => view.count ?? candidateLimit();

function escape(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function asset(value) {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")
    ? escape(value) : "";
}

function status(label, kind = "") {
  return `<span class="status ${kind}">${escape(label)}</span>`;
}

function button(label, command, options = {}) {
  const type = options.type || "button";
  const symbol = options.icon ? icon(options.icon) : "";
  return `<button type="${type}" class="button ${options.style || ""}" ${command ? `data-command="${command}"` : ""}${options.value !== undefined ? ` data-value="${escape(options.value)}"` : ""}${options.disabled ? " disabled" : ""}>${symbol}${escape(label)}</button>`;
}

function iconButton(label, command, symbol, disabled = false) {
  return `<button type="button" class="view-button" title="${escape(label)}" aria-label="${escape(label)}" data-command="${command}"${disabled ? " disabled" : ""}>${icon(symbol)}</button>`;
}

function heading(title, right = "", symbol = "") {
  return `<div class="panel-title"><h2${symbol ? ' class="title-symbol"' : ""}>${symbol ? icon(symbol) : ""}${escape(title)}</h2>${right}</div>`;
}

function listCharacters() {
  return view.data?.characters || [];
}

function character() {
  return listCharacters().find(item => item.id === view.characterId);
}

function project(id = view.characterId) {
  return view.data?.project?.[id] || {};
}

function actionSpec(item = character()) {
  return item?.actions?.find(action => action.id === view.action) || item?.actions?.[0];
}

function allJobs() {
  return view.data?.jobs || [];
}

function isActive(job) {
  return job?.status === "running" || job?.status === "queued";
}

function latestJob(type, action) {
  const matches = allJobs().filter(job => job.type === type && (type === "connection" || job.characterId === view.characterId)
    && (!action || job.action === action));
  return matches.sort((first, second) => Date.parse(second.createdAt || 0) - Date.parse(first.createdAt || 0))[0];
}

function showToast(message, isError = false) {
  clearTimeout(view.toastTimer);
  toast.hidden = false;
  toast.textContent = message;
  toast.classList.toggle("error", isError);
  view.toastTimer = setTimeout(() => { toast.hidden = true; }, isError ? 6500 : 3400);
}

async function request(url, method = "GET", data) {
  const options = { method, cache: "no-store" };
  if (data !== undefined) {
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(data);
  }
  const response = await window.animStudio.fetch(url, options);
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `请求失败（${response.status}）`);
  return payload;
}

async function refresh(force = false) {
  const data = await request("/api/state");
  // An older server stores each PNG before starting the next candidate, then publishes the batch at the end.
  for (const job of data.jobs || []) {
    if (job.type !== "art" || job.status !== "running") continue;
    const project = data.project[job.characterId];
    if (!project) continue;
    if (job.produced === undefined) {
      const next = /^Codex .+ 正在生成候选 (\d+)\/\d+/.exec(job.message)?.[1];
      const produced = next ? Number(next) - 1 : 0;
      if (produced < 1 || produced >= job.count) continue;
      job.produced = produced;
      const available = Array.from({ length: produced }, (_, index) => ({
        id: `${job.id}-${index + 1}`, url: `/media/${job.id}/candidate-${index + 1}.png`,
        demo: false, createdAt: job.createdAt,
      }));
      project.candidates = [...project.candidates, ...available];
    } else if (data.config.sshAuth === undefined && job.produced > 0) {
      const currentBatch = candidate => candidate.id.startsWith(`${job.id}-`);
      project.candidates = [...project.candidates.filter(candidate => !currentBatch(candidate)), ...project.candidates.filter(currentBatch)];
    }
  }
  view.data = data;
  if (!character()) selectCharacter(listCharacters()[0]?.id || "");
  render(force);
}

function renderHeader() {
  const live = view.data.config?.mode === "live";
  const activeJobs = allJobs().filter(isActive).length;
  return `<header class="topbar">
    <div class="brand">
      <div class="brand-icon">${icon("logo")}</div><strong>${escape(window.animStudio.name)}</strong>
      <span class="brand-divider" aria-hidden="true"></span><span class="brand-name">角色动画工作台</span>
    </div>
    <div class="top-controls">
      <span class="mode-label ${live ? "live" : ""}"><i></i>${live ? "正式模式" : "演示模式"}</span>
      <a class="top-button tower-link" href="/?path=skill&amp;character=${encodeURIComponent(view.characterId)}">${icon("spark")}技能配置</a>
      <a class="top-button tower-link" href="/tower-test.html">${icon("film")}塔防试场</a>
      <button class="top-button" type="button" data-command="jobs">${icon("jobs")}任务${activeJobs ? ` <span class="job-count">${activeJobs}</span>` : ""}</button>
      <button class="top-button ${view.tab === "settings" ? "active" : ""}" type="button" data-command="tab" data-value="settings"${view.tab === "settings" ? ' aria-current="page"' : ""}>${icon("settings")}连接设置</button>
    </div>
  </header>`;
}

function renderRoster() {
  const characters = listCharacters();
  const confirmed = characters.filter(item => project(item.id).selectedId).length;
  return `<aside class="roster" aria-label="角色列表">
    <div class="roster-head"><h2>角色清单</h2><span>${String(characters.length).padStart(2, "0")}</span></div>
    <nav class="roster-items">${characters.map(item => {
      const data = project(item.id);
      const active = item.id === view.characterId && view.tab !== "settings";
      const [step, state] = characterProgress(item, data);
      return `<button type="button" class="roster-item ${active ? "active" : ""}" data-command="character" data-value="${escape(item.id)}"
        title="${escape(state)}" aria-label="${escape(`${item.name}，${item.role}，制作进度 ${step}/3，${state}`)}"${active ? ' aria-current="page"' : ""}>
        <span class="roster-code">${escape(item.code || item.id.split("_")[0]).toUpperCase()}</span>
        <span><strong>${escape(item.name)}</strong><small>${escape(item.role)}</small></span>
        <span class="roster-progress" aria-hidden="true">
          <span class="roster-progress-count">${step}/3</span>
          <span class="roster-progress-track">${[1, 2, 3].map(stage => `<i class="${stage <= step ? "complete" : ""}"></i>`).join("")}</span>
        </span>
      </button>`;
    }).join("")}</nav>
    <div class="roster-footer"><p>原画定稿 <span>${confirmed} / ${characters.length}</span></p>
      <progress aria-label="原画定稿进度" max="${characters.length || 1}" value="${confirmed}"></progress></div>
  </aside>`;
}

function characterProgress(item, data) {
  if (!data.selectedId) return [0, data.planConfirmed ? "规划已确认，原画未锁定" : "原画未锁定"];
  const results = (item.actions || []).map(action => data.animations?.[action.id]);
  const videos = results.filter(result => result?.videoUrl).length;
  const exports = results.filter(result => result?.frames?.length).length;
  if (results.length && videos === results.length) {
    if (exports === results.length && (data.spriteAtlas || results.every(result => result.zipUrl))) {
      return [3, "全部动作已导出"];
    }
    return [2, `全部视频已生成，已导出 ${exports}/${results.length} 个动作`];
  }
  return [1, videos ? `原画已锁定，已生成 ${videos}/${results.length} 个视频` : "原画已锁定"];
}

function renderTitle(item) {
  const data = project();
  const actions = item.actions || [];
  const approvedActions = actions.filter(action => data.animations?.[action.id]?.approved).length;
  return `<div class="breadcrumbs"><span>${escape(window.animStudio.name)}</span>${icon("right")}<span>${escape(item.name)}</span></div>
    <div class="page-head">
      <div><div class="head-meta"><span class="eyebrow">${escape(item.code || item.id.split("_")[0]).toUpperCase()}</span><span class="head-role">${escape(item.role)}</span></div><h1>${escape(item.name)}</h1></div>
      <span class="page-id">${escape(item.id)}</span>
    </div>
    <nav class="tabs" aria-label="制作环节">
      <button class="tab ${view.tab === "art" ? "active" : ""}" type="button" data-command="tab" data-value="art" ${view.tab === "art" ? 'aria-current="page"' : ""}>${icon("image")}原画审阅 ${data.selectedId ? '<span class="tab-status">已定稿</span>' : ""}</button>
      <button class="tab ${view.tab === "animation" ? "active" : ""}" type="button" data-command="tab" data-value="animation" ${view.tab === "animation" ? 'aria-current="page"' : ""}>${icon("film")}动作与序列帧 <span class="tab-status">${approvedActions}/${actions.length}</span></button>
      <button class="tab ${view.tab === "export" ? "active" : ""}" type="button" data-command="tab" data-value="export" ${view.tab === "export" ? 'aria-current="page"' : ""}>${icon("download")}导出</button>
      <button class="tab ${view.tab === "styles" ? "active" : ""}" type="button" data-command="tab" data-value="styles" ${view.tab === "styles" ? 'aria-current="page"' : ""}>${icon("image")}画风参考图</button>
    </nav>`;
}

function references(item) {
  const refs = view.data.references || [];
  const ordered = item?.referenceIds?.length ? [
    ...item.referenceIds.map(id => refs.find(ref => ref.id === id)).filter(Boolean),
    ...refs.filter(ref => !item.referenceIds.includes(ref.id)),
  ] : refs;
  return [
    ...ordered.map(ref => ({
      ...ref, label: `参考原画 · ${ref.label}`,
    })),
    ...(view.data.styleReferences || []).map(ref => ({ ...ref, label: `画风参考 · ${ref.label}` })),
  ];
}

function focusedCandidate() {
  const data = project();
  const candidates = data.candidates || [];
  const locked = candidates.find(candidate => candidate.id === data.selectedId) || data.selectedCandidate;
  const previewJob = view.artPreviewJob || (!locked && latestJob("art"));
  return candidates.find(candidate => candidate.id === view.candidateId)
    || (previewJob?.id && candidates.find(candidate => candidate.id.startsWith(`${previewJob.id}-`)))
    || locked || candidates[0];
}

function stageImage(item) {
  const candidate = focusedCandidate();
  const refs = references(item);
  if (view.refIndex >= 0 && refs.length) return { ...refs[Math.min(view.refIndex, refs.length - 1)], reference: true };
  if (candidate) {
    const candidates = project().candidates || [];
    const index = candidates.indexOf(candidate) + 1;
    const label = candidate.id === project().selectedId ? "已定稿原画" : index ? `候选 ${String(index).padStart(2, "0")}` : "原画候选";
    return { ...candidate, label: [label, candidate.revisionLabel, candidate.demo && "演示素材"].filter(Boolean).join(" · ") };
  }
  return { ...refs[0], reference: true };
}

function stageGuides() {
  return '<div class="stage-guides" aria-hidden="true"><i></i><i></i><i></i><i></i></div>';
}

function stageTools(hasMedia, allowGrid = true) {
  return `<div class="stage-tools">
    ${allowGrid ? iconButton(view.checker ? "关闭透明网格" : "打开透明网格", "checker", "grid") : ""}
    ${iconButton("放大预览", "zoom", "expand", !hasMedia)}
  </div>`;
}

function renderArtStage(item) {
  const media = stageImage(item);
  const refs = references(item);
  const hasChoice = Boolean(focusedCandidate());
  const refIndex = Math.max(0, Math.min(view.refIndex, refs.length - 1));
  return `<section class="panel stage-panel">
    ${heading("预览画布", stageTools(Boolean(asset(media.url))))}
    <div class="stage ${view.checker ? "" : "screen-off"}">
      ${stageGuides()}
      ${asset(media.url)
        ? `<img class="stage-art ${media.reference ? "reference" : ""}" src="${asset(media.url)}" alt="${escape(media.label || item.name)}">`
        : `<div class="stage-empty">${icon("image")}<strong>等待原画候选</strong><p>确认角色规划后，用 Codex 生成多个版本。</p></div>`}
    </div>
    <div class="stage-footer">
      <span class="stage-caption">${icon(media.reference ? "image" : "file")}<span>${escape(media.label || "原画预览")}</span></span>
      ${refs.length ? `<div class="ref-buttons">
        ${hasChoice && view.refIndex >= 0 ? button("返回候选", "return-art", { style: "quiet" }) : ""}
        ${iconButton("上一张参考", "ref-prev", "left", refs.length === 1 && !hasChoice)}
        <b>${hasChoice && view.refIndex < 0 ? "参考图" : `${refIndex + 1} / ${refs.length}`}</b>
        ${iconButton("下一张参考", "ref-next", "right", refs.length === 1 && !hasChoice)}
      </div>` : ""}
    </div>
  </section>`;
}

function renderStyleReferences() {
  const custom = view.data.styleReferences || [];
  const defaults = view.data.references || [];
  const displayed = custom.length ? custom : defaults;
  const limit = view.data.styleLimit || 8;
  return `<section class="panel style-panel">
    ${heading("全项目画风参考图", status(custom.length ? `自定义 · ${custom.length} 张` : "V3 文档参考", "ok"), "image")}
    <div class="panel-content">
      <div class="style-toolbar">
        <p class="helper">正式生图会把已上传的图片作为画风参考。移除全部后恢复使用 V3 的角色参考原画。</p>
        <input id="style-upload" type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" multiple hidden>
        ${button(view.loading ? "处理中…" : "上传画风图", "choose-styles", {
          icon: "plus", style: "primary", disabled: view.loading || custom.length >= limit,
        })}
      </div>
      <p class="helper style-formats">支持多选 · PNG / JPG / WebP · 每张 ≤ 8 MB · 最多 ${limit} 张</p>
      ${displayed.length ? `<div class="style-gallery">${displayed.map(ref => `
        <div class="style-card">
          <button type="button" class="style-thumb" data-command="preview-style" data-value="${escape(ref.id)}" aria-label="${escape(`放大 ${ref.label}`)}">
            <img src="${asset(ref.url)}" alt="" loading="lazy">
          </button>
          <div class="style-card-label"><span title="${escape(ref.label)}">${escape(ref.label)}</span>
            ${custom.length ? `<button type="button" class="view-button" data-command="remove-style" data-value="${escape(ref.id)}" aria-label="${escape(`移出参考 ${ref.label}`)}" title="移出参考"${view.loading ? " disabled" : ""}>${icon("x")}</button>` : ""}
          </div>
        </div>`).join("")}</div>` : '<p class="helper">上传图片后可在这里预览。</p>'}
    </div>
  </section>`;
}

function renderCandidates() {
  const data = project();
  const candidates = data.candidates || [];
  const current = view.refIndex < 0 ? focusedCandidate() : null;
  const job = latestJob("art");
  const produced = job?.produced ?? 0;
  const pending = isActive(job) && produced < job.count;
  const running = job?.status === "running";
  const cards = candidates.map((candidate, index) => `<button class="candidate ${current?.id === candidate.id ? "active" : ""}" type="button" data-command="candidate" data-value="${escape(candidate.id)}" aria-pressed="${current?.id === candidate.id}">
        <img src="${asset(candidate.url)}" alt="候选 ${index + 1}" loading="lazy">
        <span>${candidate.id === data.selectedId ? "已定稿" : `版本 ${String(index + 1).padStart(2, "0")}`}${candidate.revisionLabel ? ` · ${escape(candidate.revisionLabel)}` : ""}${candidate.id === data.selectedId ? icon("lock") : candidate.demo ? "演示" : ""}</span></button>`);
  if (pending) cards.push(`<div class="candidate-placeholder" role="status">
    ${running ? '<i class="candidate-spinner" aria-hidden="true"></i>' : icon("jobs")}
    <span>${running ? "正在生成" : "等待生成"}第 ${produced + 1} / ${job.count} 张</span>
  </div>`);
  const count = isActive(job) ? `本批已生成 ${produced} / ${job.count}`
    : job?.status === "failed" && produced ? `本批已保留 ${produced} / ${job.count} 张` : `${candidates.length} 个版本`;
  return `<section class="panel" id="art-candidates" data-version="${escape(`${job?.id || ""}:${job?.status || ""}:${produced}:${candidates.length}`)}">
    ${heading("原画候选", `<span class="surface-name">${count}</span>`)}
    ${cards.length
      ? `<div class="candidate-list">${cards.join("")}</div>`
      : `<div class="candidates-empty">${icon("image")}<span>新生成的版本将在这里并列展示。</span></div>`}
  </section>`;
}

function renderBrief(item) {
  const data = project();
  const brief = [item.brief, item.detail].flat().filter(Boolean).join("\n").split(/\r?\n/).filter(Boolean);
  const readable = brief.map(line => {
    const text = String(line);
    const separator = text.search(/[：:]/);
    if (separator > 0 && separator < 12) {
      return `<p><strong>${escape(text.slice(0, separator + 1))}</strong>${escape(text.slice(separator + 1))}</p>`;
    }
    return `<p>${escape(text)}</p>`;
  }).join("");
  return `<section class="panel">
    ${heading("角色设计卡", status(data.planConfirmed ? "规划已确认" : "待确认", data.planConfirmed ? "ok" : "wait"), "file")}
    <div class="panel-content brief-content">
      ${readable || `<p>${escape(item.role)}</p>`}
      ${item.prompt ? `<details id="design-prompt" ${view.promptOpen ? "open" : ""}><summary>查看原画提示词</summary><pre class="prompt-copy">${escape(item.prompt)}</pre></details>` : ""}
      ${data.planConfirmed ? "" : `<div class="button-row">${button("确认角色规划", "confirm-plan", { icon: "check", disabled: view.loading })}</div>`}
    </div>
  </section>`;
}

function jobLabel(job) {
  return job.operation === "edit" ? "逐帧擦除" : job.operation === "loop" ? "循环对齐" : jobText[job.type];
}

function renderJob(job, title = "") {
  if (!job) return "";
  const percentage = Number(job.progress);
  return `<div class="job-indicator ${job.status === "failed" ? "failed" : ""}">
    <div><strong>${escape(title || jobLabel(job) || "任务")}</strong><span>${escape(statusText[job.status] || job.status)}</span></div>
    ${job.message ? `<p class="helper">${escape(job.message)}</p>` : ""}
    ${isActive(job) ? `<progress aria-label="任务进度" max="100"${Number.isFinite(percentage) && percentage > 0 ? ` value="${Math.max(0, Math.min(percentage, 100))}"` : ""}></progress>` : ""}
  </div>`;
}

function renderArtControls(item) {
  const data = project();
  const live = view.data.config?.mode === "live";
  const candidate = focusedCandidate();
  const revision = data.candidates?.findLast(entry => entry.revisionLabel);
  const canLock = view.refIndex < 0 && candidate && candidate.id !== data.selectedId;
  const notes = view.notes.get(item.id) ?? data.notes ?? "";
  const job = latestJob("art");
  const busy = allJobs().some(entry => entry.characterId === item.id && isActive(entry));
  const blocked = !data.planConfirmed ? "确认角色规划后可以生成。"
    : live && !view.data.runtime?.codex ? "请在连接设置中配置本机 Codex。" : "";
  return `<div class="controls-column">
    <section class="panel generator">
      ${heading("原画生成", `<span class="surface-name">${live ? "CODEX" : "DEMO"}</span>`, "spark")}
      <div class="panel-content">
        <div class="form-row"><label for="candidate-count">候选版本数</label><div class="stepper">
          <button type="button" data-command="decrease" aria-label="减少候选版本数">${icon("minus")}</button>
          <input id="candidate-count" type="number" min="1" max="${candidateLimit()}" value="${candidateCount()}" inputmode="numeric">
          <button type="button" data-command="increase" aria-label="增加候选版本数">${icon("plus")}</button>
        </div></div>
        <div class="form-row style-link"><span>画风参考</span><button type="button" class="button quiet" data-command="tab" data-value="styles">
          ${view.data.styleReferences?.length ? `自定义 · ${view.data.styleReferences.length} 张` : "V3 文档参考"}${icon("right")}</button></div>
        ${button(isActive(job) ? "正在生成候选…" : "生成原画候选", "generate-art", { icon: "spark", style: "primary stretch", disabled: view.loading || Boolean(blocked) || busy })}
        ${blocked ? `<p class="helper warn">${escape(blocked)}</p>` : ""}
        ${renderJob(job)}
        ${revision && revision.id !== candidate?.id ? `<button type="button" class="button quiet stretch" data-command="candidate" data-value="${escape(revision.id)}">查看${escape(revision.revisionLabel)}</button>` : ""}
        ${button(data.selectedId && !canLock ? "原画已锁定" : "锁定当前原画", "lock-art", { icon: "lock", style: "quiet stretch", disabled: view.loading || !canLock || busy })}
      </div>
    </section>
    ${renderBrief(item)}
    <section class="panel">
      ${heading("原画调整备注")}
      <form class="panel-content" id="notes-form">
        <textarea class="notes-box" id="art-notes" aria-label="原画调整备注" maxlength="2000" placeholder="示例　简化肩甲花纹，增强武器轮廓">${escape(notes)}</textarea>
        <div class="notes-footer"><p class="helper">保存后用于下一次生成</p>${button("保存", "", { type: "submit", style: "quiet", disabled: view.loading || busy })}</div>
      </form>
    </section>
  </div>`;
}

function renderExportStage(item) {
  const data = project();
  const action = actionSpec(item);
  const result = data.animations?.[action.id];
  const frames = result?.frames || [];
  const playbackFps = result?.exportFps || action.fps;
  const buttons = item.actions.map(entry => {
    const active = entry.id === action.id;
    const count = data.animations?.[entry.id]?.frames?.length;
    return `<button type="button" class="action-pill ${active ? "active" : ""}" data-command="action" data-value="${escape(entry.id)}" aria-pressed="${active}">
      <strong>${escape(entry.label)}</strong><small>${count ? `${count} 帧` : "待导出"}</small></button>`;
  }).join("");
  const content = frames.length
    ? `<sequence-player data-frames="${escape(JSON.stringify(frames))}" data-fps="${escape(playbackFps)}" data-loop="${action.loop}"
        data-autoplay="true" aria-label="${escape(action.label)}序列帧播放"></sequence-player>`
    : `<div class="stage-empty">${icon("grid")}<strong>等待导出序列帧</strong><p>合并导出后可预览每个动作的透明序列帧。</p></div>`;
  return `<section class="panel stage-panel">
    ${heading(`${action.label}序列帧预览`, stageTools(frames.length > 0))}
    <div class="action-grid export-actions" role="group" aria-label="选择预览动作">${buttons}</div>
    <div class="stage ${view.checker ? "" : "screen-off"}" data-kind="sequence">${stageGuides()}${content}</div>
  </section>`;
}

function download(label, url) {
  return asset(url) ? `<a class="button quiet" href="${asset(url)}" download>${icon("download")}${escape(label)}</a>` : "";
}

function renderFrames(action) {
  const result = project().animations?.[action.id];
  const frames = result?.frames || [];
  if (!frames.length) return "";
  return `<section class="panel">
    ${heading("透明序列帧", `<span class="surface-name">${frames.length} PNG</span>`)}
    <div class="frame-strip">${frames.map((frame, index) =>
      `<button type="button" data-command="frame" data-value="${index}" aria-label="预览第 ${index + 1} 帧"><img src="${asset(frame)}" alt="" loading="lazy"><span>${String(index + 1).padStart(2, "0")}</span></button>`).join("")}</div>
    <div class="panel-content button-row">
      ${button("播放序列帧", "play-exported-frames", { icon: "play", style: "quiet" })}
      ${download("GIF", result.gifUrl)}${download("MP4", result.videoUrl)}
    </div>
  </section>`;
}

function renderCombinedExport(item) {
  const data = project();
  const actions = item.actions || [];
  const result = data.spriteAtlas;
  const job = latestJob("export");
  const busy = allJobs().some(entry => entry.characterId === item.id && isActive(entry) && ["animation", "export"].includes(entry.type));
  const pending = actions.filter(action => !data.animations?.[action.id]?.approved);
  const resolutions = view.data.spriteAtlas?.resolutions || [1024, 2048, 4096];
  const resolution = view.atlasDraft.get(item.id) ?? result?.resolution ?? view.data.spriteAtlas?.defaultResolution ?? 1024;
  const previousRates = new Set(actions.map(action => result?.fps?.[action.id]));
  const savedFps = Number.isInteger(result?.fps) ? result.fps : previousRates.size === 1 ? [...previousRates][0] : null;
  const exportFps = view.exportFpsDraft.get(item.id) ?? savedFps ?? view.data.spriteAtlas?.defaultFps ?? 12;
  const slots = actions.flatMap(action => Array(action.frames).fill(action.id));
  const total = slots.length;
  const cols = Math.ceil(Math.sqrt(total));
  const rows = Math.ceil(total / cols);
  const tile = Math.floor(resolution / cols);
  const cells = Array.from({length: cols * rows}, (_, index) => `<i class="atlas-cell ${escape(slots[index] || "")}"></i>`).join("");
  const ready = pending.length === 0 && actions.length > 0 && view.data.runtime?.ffmpeg;
  const previewReady = actions.length > 0 && view.data.runtime?.ffmpeg && actions.every(({ id }) => {
    const video = data.animations?.[id];
    return video?.videoUrl && video.sourceId === data.selectedId;
  });
  return `<section class="panel generator">
    ${heading("合并导出", status(result ? "已导出" : "待导出", result ? "ok" : ""), "download")}
    <div class="panel-content">
      <div class="form-row"><label for="atlas-resolution">精灵图分辨率</label>
        <div class="fps-field"><select id="atlas-resolution"${isActive(job) ? " disabled" : ""}>
          ${resolutions.map(size => `<option value="${size}"${size === resolution ? " selected" : ""}>${size / 1024}K · ${size} × ${size}</option>`).join("")}
        </select></div>
      </div>
      <div class="form-row"><label for="export-fps">导出帧率</label>
        <div class="fps-field"><input id="export-fps" type="number" min="1" max="60" step="1" required
          value="${escape(exportFps)}" inputmode="numeric" aria-describedby="export-fps-help"${isActive(job) ? " disabled" : ""}><span>FPS</span></div>
      </div>
      <p class="helper" id="export-fps-help">所有动作共用此帧率，帧数按角色规划固定。</p>
      <div class="atlas-plan">
        <div class="atlas-grid" style="--atlas-cols:${cols}" aria-hidden="true">${cells}</div>
        <div>
          <strong>${total} 张透明序列帧</strong>
          <p class="helper">1 张合并精灵图 · ${cols} × ${rows} 格<br>每帧 ${tile} × ${tile} 像素</p>
          <div class="atlas-actions helper">${actions.map(action => `<span class="atlas-action">
            <i class="atlas-cell ${escape(action.id)}" aria-hidden="true"></i>${escape(action.label)} ${action.frames} 张</span>`).join("")}</div>
        </div>
      </div>
      <div class="button-row">
        ${button("预览贴图", "preview-export", { icon: "image", style: "quiet", disabled: view.loading || busy || !previewReady })}
        ${button(isActive(job) ? "正在合并导出…" : result ? "重新合并导出" : "合并导出", "export-animation", {
          icon: "download", style: ready ? "primary stretch" : "quiet stretch", disabled: view.loading || busy || !ready,
        })}
      </div>
      ${pending.length ? `<p class="helper warn">待确认视频 · ${pending.map(action => escape(action.label)).join("、")}</p>`
        : !view.data.runtime?.ffmpeg ? '<p class="helper warn">请先在连接设置中配置 FFmpeg。</p>' : ""}
      ${renderJob(job)}
      ${result ? `<div class="atlas-result">
        <button class="atlas-thumbnail" type="button" data-command="preview-atlas" aria-label="预览已导出贴图"><img src="${asset(result.atlasUrl)}" alt="合并精灵图"></button>
        <p class="helper">已导出 ${result.resolution} × ${result.resolution} · ${result.layout.totalFrames} 帧${savedFps ? ` · ${escape(savedFps)} FPS` : ""}</p>
        <div class="button-row">${download("精灵图 PNG", result.atlasUrl)}${download("完整 ZIP", result.zipUrl)}${download("帧坐标 JSON", result.manifestUrl)}</div>
      </div>` : ""}
    </div>
  </section>`;
}

function renderAnimationBoard(item) {
  const data = project();
  const exportJob = latestJob("export");
  const videoRates = view.data.videoFpsOptions || [24, 30];
  const savedVideoFps = Number(window.animStudio.localStorage.getItem("animstudio.videoFps"));
  const videoFps = videoRates.includes(savedVideoFps) ? savedVideoFps : view.data.defaultVideoFps || 24;
  const config = view.data.config;
  const live = config?.mode === "live";
  const connectionIssue = live && (
    !config.sshHost || !config.sshUser ? "请在连接设置填写 SSH 主机和登录用户名。"
      : config.sshAuth === "password" && !config.sshPasswordSaved ? "请先保存当前 SSH 主机的登录密码。"
      : !config.remoteCommand ? "SSH 登录信息已填写。还需要配置 H3 启动程序。"
      : !view.data.runtime?.ffmpeg ? "请在连接设置填写本机 FFmpeg 路径。" : ""
  );
  const blocked = !data.selectedId ? "请先在原画审阅中锁定一张原画。"
    : live && data.demo ? "请先锁定一张正式原画。"
    : connectionIssue;
  const cards = item.actions.map(action => {
    const result = data.animations?.[action.id];
    const job = latestJob("animation", action.id);
    const busy = isActive(job) || isActive(exportJob);
    const video = asset(result?.videoUrl);
    const loopStatus = result?.loop?.status;
    const indicator = isActive(job) ? status(statusText[job.status], "wait")
      : result?.approved ? status("已确认", "ok") : video ? status("待确认", "wait") : status("待生成");
    const content = video
      ? `<video class="stage-video" src="${video}" aria-label="${escape(action.label)}视频" autoplay muted loop playsinline controls preload="auto"></video>`
      : `<div class="stage-empty">${icon("film")}<strong>${isActive(job) ? "正在生成视频" : "等待生成"}</strong></div>`;
    const generateLabel = isActive(job) ? job.operation === "edit" ? "正在保存…" : job.operation === "loop" ? "正在对齐…" : "视频生成中…"
      : video ? "重新生成" : "生成视频";
    return `<section class="panel stage-panel motion-card" data-motion="${escape(action.id)}" aria-label="${escape(action.label)}">
      ${heading(action.label, indicator)}
      <div class="stage motion-stage" data-kind="animation">${content}</div>
      <div class="motion-footer">
        ${video ? `<p class="motion-meta">${result.demo ? "演示 · " : ""}${result.videoFps ? `${escape(result.videoFps)} FPS` : ""}</p>` : ""}
        <div class="button-row">
          ${button(generateLabel, "generate-animation", { value: action.id, icon: "spark", style: video ? "quiet" : "primary", disabled: view.loading || Boolean(blocked) || busy })}
          ${video && !result.approved ? button("确认视频", "approve", { value: action.id, icon: "check", style: "primary", disabled: view.loading || busy }) : ""}
          ${video ? button("逐帧编辑", "edit-frames", { value: action.id, style: "quiet", disabled: view.loading || busy || !view.data.runtime?.ffmpeg }) : ""}
          ${video && action.loop && !loopStatus ? button("对齐首尾", "repair-loop", { value: action.id, style: "quiet", disabled: view.loading || busy }) : ""}
        </div>
        ${loopStatus === "unmatched" ? '<p class="helper warn">首尾未找到可靠接缝，请循环复核。</p>' : ""}
        ${isActive(job) || job?.status === "failed" ? renderJob(job) : ""}
      </div>
    </section>`;
  }).join("");
  return `<div class="animation-board" data-character-id="${escape(item.id)}">
    <div class="animation-toolbar">
      <div class="form-row"><label for="video-fps">生成视频帧率</label>
        <div class="fps-field"><select id="video-fps"${isActive(exportJob) ? " disabled" : ""}>
          ${videoRates.map(rate => `<option value="${rate}"${rate === videoFps ? " selected" : ""}>${rate} FPS</option>`).join("")}
        </select></div>
      </div>
      ${blocked ? `<p class="helper warn">${escape(blocked)}</p>` : ""}
      ${connectionIssue && blocked === connectionIssue ? '<button type="button" class="button quiet" data-command="tab" data-value="settings">打开连接设置</button>' : ""}
    </div>
    <div class="animation-grid">${cards}</div>
  </div>`;
}

function field(config, key, label, options = {}) {
  const value = config[key] ?? "";
  return `<label class="field ${options.mono ? "monotext" : ""}">
    <span>${escape(label)}</span>
    <input name="${key}" type="${options.number ? "number" : "text"}" value="${escape(value)}"
      ${options.number ? 'min="1" max="65535"' : 'maxlength="2000"'} placeholder="${escape(options.placeholder)}" autocomplete="off" spellcheck="false"
      ${options.list ? `list="${escape(options.list)}"` : ""}${options.describedBy ? ` aria-describedby="${escape(options.describedBy)}"` : ""}>
  </label>`;
}

function runtimeStatus(value) {
  return value ? "已检测到" : "未检测到";
}

function renderSettings() {
  const config = { ...view.data.config, ...view.configDraft };
  const passwordAvailable = view.data.config.sshAuth !== undefined;
  const passwordMode = passwordAvailable && config.sshAuth === "password";
  const identityFiles = view.data.sshIdentityFiles || [];
  const runtime = view.data.runtime || {};
  const job = latestJob("connection");
  const docs = view.data.config?.mode === "live" ? "本机生成原画，再通过 SSH 调用远程 H3。" : "通过历史素材试用原画审阅和动作导出。";
  return `<div class="settings">
    <div class="breadcrumbs"><span>角色动画工作台</span>${icon("right")}<span>连接设置</span></div>
    <div class="page-head"><h1>连接设置</h1></div>
    <form id="settings-form" class="settings-form">
      <div class="settings-layout">
        <section class="panel">
          ${heading("本机生成环境", "", "settings")}
          <div class="panel-content">
            <label class="field"><span>运行模式</span>
              <select name="mode">
                <option value="demo"${config.mode === "demo" ? " selected" : ""}>演示模式 · 使用历史素材</option>
                <option value="live"${config.mode === "live" ? " selected" : ""}>正式模式 · Codex 与 H3</option>
              </select></label>
            <p class="helper">${escape(docs)}</p>
            ${field(config, "codexPath", "Codex CLI 路径", { mono: true, placeholder: "留空时从 PATH 检测" })}
            ${field(config, "codexModel", "Codex 生图模型", { mono: true, placeholder: "留空时自动选择兼容模型" })}
            ${field(config, "ffmpegPath", "FFmpeg 路径", { mono: true, placeholder: "留空时从 PATH 检测" })}
            <dl class="runtime-list">
              <div><dt>Codex</dt><dd>${runtimeStatus(runtime.codex)}</dd></div>
              <div><dt>FFmpeg</dt><dd>${runtimeStatus(runtime.ffmpeg)}</dd></div>
              <div><dt>SSH</dt><dd>${runtimeStatus(runtime.ssh)}</dd></div>
            </dl>
          </div>
        </section>
        <section class="panel">
          ${heading("远程 H3 · SSH", "", "terminal")}
          <div class="panel-content">
            <div class="split-fields">${field(config, "sshHost", "主机名或 IP", { mono: true, placeholder: "h3.example.com" })}
              ${field(config, "sshPort", "端口", { mono: true, number: true, placeholder: "22" })}</div>
            ${field(config, "sshUser", "登录用户名", { mono: true, placeholder: "animstudio" })}
            <label class="field"><span>认证方式</span>
              <select name="sshAuth">
                <option value="password"${passwordMode ? " selected" : ""}${passwordAvailable ? "" : " disabled"}>密码</option>
                <option value="key"${passwordMode ? "" : " selected"}>SSH 密钥或 Agent</option>
              </select></label>
            ${passwordMode ? `<label class="field"><span>SSH 登录密码</span>
              <input name="sshPassword" type="password" maxlength="768" autocomplete="new-password"
                placeholder="${config.sshPasswordSaved ? "已保存，留空沿用当前密码" : "填写远程登录密码"}">
            </label>` : `${field(config, "sshKeyPath", "SSH 私钥文件路径", {
              mono: true, placeholder: "~/.ssh/id_ed25519", list: identityFiles.length ? "ssh-identity-files" : "",
              describedBy: "ssh-key-path-help",
            })}
            ${identityFiles.length ? `<datalist id="ssh-identity-files">${identityFiles.map(file => `<option value="${escape(file)}"></option>`).join("")}</datalist>` : ""}
            <p id="ssh-key-path-help" class="helper${config.sshKeyPathNeedsCorrection ? " warn" : ""}">${config.sshKeyPathNeedsCorrection
              ? "已保存的内容无法识别为本机私钥文件路径。请填写或选择路径。如果之前填写的是登录密码，请切换为密码认证。"
              : "填写本机私钥文件路径，例如 ~/.ssh/id_ed25519。使用 SSH Agent 或默认密钥时可留空。"}</p>`}
            ${field(config, "remoteCommand", "H3 启动程序路径", { mono: true, placeholder: "/opt/h3/bin/animstudio-h3" })}
            <p class="helper">${passwordAvailable ? "SSH 登录测试可以单独进行。生成视频需要填写远程 H3 启动程序的绝对路径。任务目录由工作台自动管理。" : "工作台重启后可使用密码登录和自动任务目录。"}</p>
          </div>
        </section>
      </div>
      <div class="settings-footer">
        <button class="button quiet" type="submit" value="test"${view.loading || isActive(job) ? " disabled" : ""}>${icon("terminal")}保存并测试 SSH</button>
        <button class="button primary" type="submit" value="save"${view.loading ? " disabled" : ""}>${icon("check")}保存连接设置</button>
      </div>
      ${renderJob(job)}
    </form>
  </div>`;
}

function renderJobs() {
  if (!jobsDialog.open) return;
  const jobs = allJobs();
  const signature = JSON.stringify(jobs);
  if (signature === view.jobsSignature) return;
  view.jobsSignature = signature;
  jobsDialog.innerHTML = `<div class="dialog-head"><h2 id="jobs-title">生成任务</h2>${iconButton("关闭任务", "close-jobs", "x")}</div>
    <div class="dialog-list">${jobs.length ? jobs.map(job => {
      const item = listCharacters().find(entry => entry.id === job.characterId);
      const action = item?.actions?.find(entry => entry.id === job.action);
      const title = [item?.name, action?.label, jobLabel(job)].filter(Boolean).join(" · ");
      return renderJob(job, title);
    }).join("") : '<p class="helper">当前没有生成任务。</p>'}</div>`;
}

function updateAnimationBoard(current, incoming, markup) {
  for (const selector of [".topbar", ".roster", ".breadcrumbs", ".page-head", ".tabs", ".animation-toolbar"]) {
    app.querySelector(selector).replaceWith(markup.querySelector(selector));
  }
  for (const next of incoming.querySelectorAll(".motion-card")) {
    const card = current.querySelector(`[data-motion="${next.dataset.motion}"]`);
    const player = card.querySelector("video");
    if (!player || player.getAttribute("src") !== next.querySelector("video")?.getAttribute("src")) {
      card.querySelector(".motion-stage").replaceWith(next.querySelector(".motion-stage"));
    }
    card.querySelector(".panel-title").replaceWith(next.querySelector(".panel-title"));
    card.querySelector(".motion-footer").replaceWith(next.querySelector(".motion-footer"));
  }
}

function render(force = false) {
  if (!view.data) return;
  renderJobs();
  const signature = JSON.stringify(view.data);
  if (!force && signature === view.signature) return;
  const currentSequence = app.querySelector("sequence-player");
  if (!force && currentSequence && document.fullscreenElement === currentSequence) return;
  if (!force && app.contains(document.activeElement)
    && ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) {
    const gallery = app.querySelector("#art-candidates");
    if (gallery) {
      const template = document.createElement("template");
      template.innerHTML = renderCandidates();
      if (template.content.firstElementChild.dataset.version !== gallery.dataset.version) gallery.replaceWith(template.content);
    }
    return;
  }
  view.signature = signature;
  const item = character();
  const focus = app.contains(document.activeElement) ? document.activeElement.dataset : null;
  const activeCommand = focus?.command;
  const activeValue = focus?.value;
  const currentBoard = app.querySelector(".animation-board");
  const specific = view.tab === "settings" ? renderSettings()
    : !item ? '<div class="boot">暂无角色</div>'
      : renderTitle(item) + (view.tab === "styles" ? renderStyleReferences()
        : view.tab === "animation" ? renderAnimationBoard(item)
        : view.tab === "export" ? `<div class="workspace">
          <div class="studio-column">${renderExportStage(item)}${renderFrames(actionSpec(item))}</div>
          ${renderCombinedExport(item)}</div>`
        : `<div class="workspace"><div class="studio-column">${renderArtStage(item)}${renderCandidates()}</div>
          ${renderArtControls(item)}</div>`);
  const markup = `${renderHeader()}<div class="layout">${renderRoster()}<main class="main">${specific}</main></div>`;
  const template = document.createElement("template");
  template.innerHTML = markup;
  const nextBoard = template.content.querySelector(".animation-board");
  if (currentBoard && nextBoard?.dataset.characterId === currentBoard.dataset.characterId) {
    updateAnimationBoard(currentBoard, nextBoard, template.content);
  } else if (currentSequence) {
    const next = template.content.querySelector("sequence-player");
    const focused = currentSequence.contains(document.activeElement) ? document.activeElement : null;
    if (next && ["frames", "fps", "loop"].every(key => next.dataset[key] === currentSequence.dataset[key])) {
      next.replaceWith(currentSequence);
    }
    app.replaceChildren(template.content);
    if (focused?.isConnected) focused.focus({ preventScroll: true });
  } else {
    app.replaceChildren(template.content);
  }
  const passwordField = app.querySelector('input[name="sshPassword"]');
  if (passwordField) passwordField.value = view.sshPasswordDraft;
  if (activeCommand) {
    Array.from(app.querySelectorAll("[data-command]"))
      .find(node => node.dataset.command === activeCommand && node.dataset.value === activeValue)
      ?.focus({ preventScroll: true });
  }
}

function showMedia(url, label) {
  if (!asset(url)) return;
  mediaDialog.classList.remove("atlas-dialog");
  mediaDialog.setAttribute("aria-label", label || "大图预览");
  mediaDialog.innerHTML = `<div class="dialog-head"><h2>${escape(label || "大图预览")}</h2>${iconButton("关闭大图", "close-media", "x")}</div>
    <figure><img src="${asset(url)}" alt="${escape(label || "大图预览")}"></figure>`;
  if (!mediaDialog.open) mediaDialog.showModal();
}

function showAtlasPreview(url, label, resolution, frames, fps) {
  if (!asset(url)) return;
  const details = [`${resolution} × ${resolution}`, `${frames} 帧`, fps && `${fps} FPS`].filter(Boolean);
  mediaDialog.classList.add("atlas-dialog");
  mediaDialog.setAttribute("aria-label", label);
  mediaDialog.innerHTML = `<div class="dialog-head"><h2>${escape(label)}</h2>${iconButton("关闭预览", "close-media", "x")}</div>
    <div class="atlas-preview-toolbar">
      <span class="helper">${escape(details.join(" · "))}</span>
      ${button("查看原尺寸", "atlas-zoom", { icon: "expand", style: "quiet", disabled: true })}
    </div>
    <p class="atlas-preview-message helper" role="status">正在加载贴图预览…</p>
    <figure class="atlas-preview-image" aria-label="透明贴图预览" tabindex="0" hidden><img alt="${escape(label)}"></figure>`;
  const figure = mediaDialog.querySelector("figure");
  const image = figure.querySelector("img");
  const message = mediaDialog.querySelector('[role="status"]');
  const zoom = mediaDialog.querySelector('[data-command="atlas-zoom"]');
  image.addEventListener("load", () => {
    message.hidden = true;
    figure.hidden = false;
    zoom.disabled = false;
  }, { once: true });
  image.addEventListener("error", () => {
    message.textContent = "贴图预览加载失败，请关闭后重试。";
    message.classList.add("warn");
  }, { once: true });
  image.src = url;
  if (!mediaDialog.open) mediaDialog.showModal();
}

function characterUrl(suffix = "", id = view.characterId) {
  return `/api/characters/${encodeURIComponent(id)}${suffix}`;
}

async function mutate(work, message, completed, failed = error => showToast(error.message, true)) {
  if (view.loading) return;
  view.loading = true;
  render(true);
  try {
    await work();
    completed?.();
    await refresh(true);
    if (message) showToast(message);
  } catch (error) {
    failed(error);
  } finally {
    view.loading = false;
    render(true);
  }
}

function selectCharacter(id) {
  view.characterId = id;
  view.tab = project(id).selectedId ? "animation" : "art";
  view.refIndex = -1;
  view.candidateId = "";
  view.artPreviewJob = null;
  view.action = "move";
  view.promptOpen = false;
}

function openRegeneration(item, action, result, fps) {
  view.regeneration = { characterId: item.id, action, fps, replaceId: result.id };
  const lastAttempt = latestJob("animation", action.id);
  regenerateDialog.querySelector("#regenerate-title").textContent = `重新生成${action.label}视频`;
  regenerateDialog.querySelector("#regenerate-context").textContent = `${item.name} · ${fps} FPS`;
  regenerateDialog.querySelector("#animation-feedback").value =
    (lastAttempt?.replaceId === result.id ? lastAttempt.feedback : result.feedback) ?? "";
  regenerateDialog.querySelector("#regenerate-warning").hidden = !result.approved;
  regenerateDialog.querySelector("#regenerate-error").hidden = true;
  regenerateDialog.showModal();
}

function submitAnimation({ characterId, action, fps, ...revision }, completed, failed) {
  return mutate(() => request(characterUrl("/animation", characterId), "POST", { action: action.id, fps, ...revision }),
    `已提交 ${fps} FPS ${action.label}视频生成`, completed, failed);
}

function changeReference(step) {
  const length = references(character()).length;
  if (length === 0) return;
  if (view.refIndex < 0 && focusedCandidate()) view.refIndex = step > 0 ? 0 : length - 1;
  else view.refIndex = (Math.max(0, view.refIndex) + length + step) % length;
}

function changeCount(value) {
  const integer = Math.round(Number(value));
  view.count = Number.isFinite(integer) ? Math.min(candidateLimit(), Math.max(1, integer)) : null;
}

async function click(event) {
  const target = event.target.closest("[data-command]");
  if (!target || target.disabled) return;
  const value = target.dataset.value;
  const command = target.dataset.command;
  const item = character();
  const data = project();
  const action = actionSpec(item);
  if (command === "retry") return start();
  switch (command) {
    case "character":
      selectCharacter(value);
      break;
    case "tab":
      view.tab = value;
      if (value === "art") view.refIndex = -1;
      break;
    case "choose-styles":
      return document.querySelector("#style-upload").click();
    case "preview-style": {
      const reference = [...(view.data.styleReferences || []), ...view.data.references].find(ref => ref.id === value);
      if (reference) showMedia(reference.url, reference.label);
      return;
    }
    case "remove-style":
      return mutate(() => request(`/api/style-references/${encodeURIComponent(value)}`, "DELETE"), "已移出画风参考");
    case "jobs":
      view.jobsSignature = "";
      if (!jobsDialog.open) jobsDialog.showModal();
      renderJobs();
      jobsDialog.querySelector("button")?.focus();
      return;
    case "close-jobs":
      return jobsDialog.close();
    case "close-media":
      return mediaDialog.close();
    case "close-regenerate":
      return regenerateDialog.close();
    case "checker":
      view.checker = !view.checker;
      break;
    case "zoom": {
      if (view.tab === "art") {
        const media = stageImage(item);
        return showMedia(media.url, media.label);
      }
      const player = app.querySelector(".stage-video, sequence-player");
      if (player) {
        try { await player.requestFullscreen(); }
        catch { showToast("当前环境无法进入全屏。", true); }
        return;
      }
      return showMedia(data.selectedCandidate?.url, `${action.label}预览`);
    }
    case "ref-prev":
      changeReference(-1);
      break;
    case "ref-next":
      changeReference(1);
      break;
    case "return-art":
      view.refIndex = -1;
      break;
    case "candidate":
      view.candidateId = value;
      view.artPreviewJob = null;
      view.refIndex = -1;
      break;
    case "decrease":
      changeCount(candidateCount() - 1);
      break;
    case "increase":
      changeCount(candidateCount() + 1);
      break;
    case "confirm-plan":
      return mutate(() => request(characterUrl(), "PUT", { planConfirmed: true }), "角色规划已确认");
    case "generate-art":
      return mutate(async () => {
        const preview = {};
        view.artPreviewJob = preview;
        const job = await request(characterUrl("/art"), "POST", { count: candidateCount() });
        if (view.artPreviewJob !== preview) return;
        preview.id = job.id;
        view.candidateId = "";
        view.refIndex = -1;
      }, "已提交原画生成");
    case "lock-art": {
      const candidate = focusedCandidate();
      if (!candidate || view.refIndex >= 0) return;
      if (Object.keys(data.animations || {}).length && data.selectedId !== candidate.id
        && !window.confirm("更换锁定原画会清空该角色当前的动作验收及结果列表。已导出的文件会保留。继续更换吗？")) return;
      return mutate(() => request(characterUrl(), "PUT", { selectedId: candidate.id }), "原画已锁定，可生成动作");
    }
    case "action":
      view.action = value;
      break;
    case "play-exported-frames": {
      const player = app.querySelector("sequence-player");
      player?.play();
      player?.scrollIntoView({ block: "center" });
      return;
    }
    case "generate-animation": {
      const selected = item?.actions.find(entry => entry.id === value);
      if (!selected) return;
      const old = data.animations?.[value];
      const fps = Number(app.querySelector("#video-fps").value);
      if (old?.videoUrl) return openRegeneration(item, selected, old, fps);
      return submitAnimation({ characterId: item.id, action: selected, fps });
    }
    case "approve": {
      const selected = item?.actions.find(entry => entry.id === value);
      const result = data.animations?.[value];
      if (!selected || !result) return;
      return mutate(() => request(characterUrl(`/animation/${selected.id}`), "PUT", { approved: true, id: result.id }),
        `${selected.label}视频已确认`);
    }
    case "edit-frames": {
      const selected = item?.actions.find(entry => entry.id === value);
      const result = data.animations?.[value];
      if (!selected || !asset(result?.videoUrl)) return;
      frameEditor.open({ title: `${item.name} · ${selected.label}逐帧编辑`, url: result.videoUrl,
        fps: result.videoFps || view.data.defaultVideoFps || 24, anchored: result.loop?.status === "anchored",
        frameUrl: frame => `${characterUrl(`/animation/${selected.id}/frame`, item.id)}?id=${encodeURIComponent(result.id)}&frame=${frame}`,
        save: async edits => {
          await request(characterUrl(`/animation/${selected.id}/edit`, item.id), "POST", { id: result.id, edits });
          showToast("已提交逐帧擦除，处理后可确认新视频");
          await refresh(true).catch(() => {});
        }, });
      return;
    }
    case "repair-loop": {
      const selected = item?.actions.find(entry => entry.id === value);
      const result = data.animations?.[value];
      if (!selected || !result) return;
      if (result.approved && !window.confirm("如果产生新视频，需要重新确认并导出。继续对齐首尾吗？")) return;
      return mutate(() => request(characterUrl(`/animation/${selected.id}/loop`), "POST", { id: result.id }), `已提交${selected.label}循环对齐`);
    }
    case "preview-atlas": {
      const result = data.spriteAtlas;
      if (result) return showAtlasPreview(result.atlasUrl, "已导出贴图", result.resolution,
        result.layout.totalFrames, Number.isInteger(result.fps) ? result.fps : null);
      return;
    }
    case "atlas-zoom": {
      const figure = mediaDialog.querySelector("figure");
      const original = figure.classList.toggle("original-size");
      target.textContent = original ? "适应窗口" : "查看原尺寸";
      figure.scrollTo(0, 0);
      if (original) figure.focus();
      return;
    }
    case "preview-export":
    case "export-animation": {
      const resolution = Number(document.querySelector("#atlas-resolution").value);
      const field = document.querySelector("#export-fps");
      if (!field.reportValidity()) {
        return showToast("导出帧率请输入 1–60 的整数。", true);
      }
      const fps = field.valueAsNumber;
      const videos = Object.fromEntries(item.actions.map(entry => [entry.id, data.animations?.[entry.id]?.id]));
      if (command === "preview-export") {
        const frames = item.actions.reduce((total, entry) => total + entry.frames, 0);
        const query = new URLSearchParams({ resolution, fps, ...videos });
        return showAtlasPreview(`${characterUrl("/export/preview")}?${query}`, "导出贴图预览", resolution, frames, fps);
      }
      return mutate(() => request(characterUrl("/export"), "POST", { resolution, fps, videos }), "已提交合并导出");
    }
    case "frame": {
      const index = Number(value);
      const player = app.querySelector("sequence-player");
      if (player?.seek) return player.seek(index);
      return showMedia(data.animations?.[action.id]?.frames?.[index], `${action.label} · 第 ${index + 1} 帧`);
    }
    default:
      return;
  }
  render(true);
}

document.addEventListener("click", click);
mediaDialog.addEventListener("close", () => {
  if (mediaDialog.open) return;
  mediaDialog.querySelector("img")?.removeAttribute("src");
  mediaDialog.replaceChildren();
});
document.addEventListener("input", event => {
  const { target } = event;
  if (target.id === "art-notes") view.notes.set(view.characterId, target.value);
  if (target.id === "candidate-count" && target.value) changeCount(target.value);
  if (target.id === "export-fps") view.exportFpsDraft.set(view.characterId, target.value);
  if (target.form?.id === "settings-form") {
    if (target.name === "sshPassword") view.sshPasswordDraft = target.value;
    else view.configDraft[target.name] = target.value;
  }
});
document.addEventListener("change", event => {
  if (event.target.id === "candidate-count") event.target.value = candidateCount();
  if (event.target.id === "video-fps") window.animStudio.localStorage.setItem("animstudio.videoFps", event.target.value);
  if (event.target.id === "atlas-resolution") {
    view.atlasDraft.set(view.characterId, Number(event.target.value));
    render(true);
    document.querySelector("#atlas-resolution")?.focus();
  }
  if (event.target.name === "sshAuth" && event.target.form?.id === "settings-form") {
    view.configDraft.sshAuth = event.target.value;
    render(true);
    app.querySelector('select[name="sshAuth"]')?.focus();
  }
  if (event.target.id === "style-upload" && event.target.files.length) {
    const files = [...event.target.files];
    event.target.value = "";
    const remaining = (view.data.styleLimit || 8) - (view.data.styleReferences?.length || 0);
    const mib = 1024 * 1024;
    if (files.length > remaining) return showToast(`还可以上传 ${remaining} 张画风参考图。`, true);
    if (files.some(file => file.size > 8 * mib)) return showToast("每张画风参考图最多 8 MB。", true);
    if (files.reduce((size, file) => size + file.size, 0) > 31 * mib) return showToast("单次图片总大小请控制在 31 MB 内。", true);
    const form = new FormData();
    files.forEach(file => form.append("images", file));
    return mutate(async () => {
      const response = await window.animStudio.fetch("/api/style-references", { method: "POST", body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "上传画风参考图失败。");
    }, "画风参考图已保存");
  }
});
document.addEventListener("toggle", event => {
  if (event.target.id === "design-prompt") view.promptOpen = event.target.open;
}, true);
regenerateDialog.addEventListener("close", () => { view.regeneration = null; });
regenerateDialog.querySelector("form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!view.regeneration || view.loading) return;
  const submit = event.currentTarget.querySelector('button[type="submit"]');
  const field = regenerateDialog.querySelector("#animation-feedback");
  const errorText = regenerateDialog.querySelector("#regenerate-error");
  errorText.hidden = true;
  submit.disabled = true;
  try {
    await submitAnimation({ ...view.regeneration, feedback: field.value.trim() }, () => {
      regenerateDialog.close();
    }, error => {
      errorText.textContent = error.message;
      errorText.hidden = false;
    });
  } finally {
    submit.disabled = false;
  }
});
document.addEventListener("submit", event => {
  if (event.target.id === "notes-form") {
    event.preventDefault();
    const id = view.characterId;
    const notes = view.notes.get(id) ?? project().notes ?? "";
    mutate(() => request(characterUrl(), "PUT", { notes }), "调整备注已保存", () => view.notes.delete(id));
  }
  if (event.target.id === "settings-form") {
    event.preventDefault();
    const config = Object.fromEntries(new FormData(event.target));
    if (!config.sshPort) config.sshPort = 22;
    const test = event.submitter?.value === "test";
    mutate(async () => {
      await request("/api/config", "PUT", config);
      view.configDraft = {};
      view.sshPasswordDraft = "";
      if (test) await request("/api/connection", "POST", {});
    }, test ? "连接设置已保存，SSH 测试已提交" : "连接设置已保存");
  }
});

async function start() {
  try {
    await refresh(true);
  } catch (error) {
    app.innerHTML = `<div class="boot"><strong>${escape(window.animStudio.name)}</strong><span>${escape(error.message)}</span>${button("重新加载", "retry")}</div>`;
  }
}

start();
setInterval(async () => {
  if (!view.data || view.loading || view.polling) return;
  try {
    view.polling = true;
    await refresh();
  } catch {
    // Keep the last usable view open while the local server reconnects.
  } finally {
    view.polling = false;
  }
}, 1700);
