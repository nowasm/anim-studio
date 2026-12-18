"use strict";

const groupBar = document.querySelector("#group-bar");
const roster = document.querySelector("#roster");
const characterName = document.querySelector("#character-name");
const characterMeta = document.querySelector("#character-meta");
const pair = document.querySelector("#pair");
const split = document.querySelector("#split");
const swipe = document.querySelector("#swipe");
const position = document.querySelector("#position");
const errorMessage = document.querySelector("#load-error");
const beforeImg = document.querySelector("#before");
const afterImg = document.querySelector("#after");
const beforeEmpty = document.querySelector("#before-empty");
const afterEmpty = document.querySelector("#after-empty");
const splitBefore = document.querySelector("#split-before");
const splitAfter = document.querySelector("#split-after");
const openBefore = document.querySelector("#open-before");
const openAfter = document.querySelector("#open-after");
const modeButtons = document.querySelectorAll("[data-mode]");

let activeGroup = "all";
let selectedId = location.hash.slice(1) || "";
let entries = [];

function buildGroups() {
  const seen = new Map();
  for (const item of entries) {
    if (item.groupId && !seen.has(item.groupId)) {
      seen.set(item.groupId, item.groupShort || item.groupName || item.groupId);
    }
  }
  const pills = [["all", `全部 (${entries.length})`], ...[...seen.entries()].map(([id, label]) => [id, label])];
  groupBar.replaceChildren(...pills.map(([id, label]) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.setAttribute("aria-pressed", String(activeGroup === id));
    btn.addEventListener("click", () => {
      activeGroup = id;
      render();
    });
    return btn;
  }));
}

function visibleEntries() {
  return activeGroup === "all" ? entries : entries.filter(item => item.groupId === activeGroup);
}

function setImg(img, emptyEl, linkEl, url, alt) {
  if (url) {
    img.hidden = false;
    emptyEl.hidden = true;
    img.alt = alt;
    if (img.getAttribute("src") !== url) img.src = url;
    linkEl.href = url;
    linkEl.hidden = false;
  } else {
    img.hidden = true;
    img.removeAttribute("src");
    emptyEl.hidden = false;
    linkEl.hidden = true;
  }
}

function render() {
  buildGroups();
  const list = visibleEntries();
  if (!list.length) return;
  let current = list.find(item => item.id === selectedId) || list[0];
  selectedId = current.id;

  roster.replaceChildren(...list.map(role => {
    const button = document.createElement("button");
    const thumbnail = document.createElement("img");
    const textWrap = document.createElement("span");
    const title = document.createElement("strong");
    const sub = document.createElement("small");
    button.className = "role";
    button.type = "button";
    button.setAttribute("aria-pressed", String(role.id === selectedId));
    thumbnail.alt = "";
    thumbnail.src = role.nano || role.codex || "";
    title.textContent = role.name;
    const tag = role.directRef ? "复用参考图" : `${role.nano ? "NB✓" : "NB…"} · ${role.codex ? "Codex✓" : "Codex…"}`;
    sub.textContent = `${role.role} · ${tag}`;
    textWrap.append(title, sub);
    button.append(thumbnail, textWrap);
    button.addEventListener("click", () => {
      selectedId = role.id;
      location.hash = role.id;
      render();
    });
    return button;
  }));

  characterName.textContent = current.name;
  characterMeta.textContent = [current.groupName, current.role, current.brief].filter(Boolean).join(" · ");
  setImg(beforeImg, beforeEmpty, openBefore, current.nano, `${current.name} · Nano Banana 3`);
  setImg(afterImg, afterEmpty, openAfter, current.codex, `${current.name} · Codex`);
  splitBefore.src = current.nano || "";
  splitAfter.src = current.codex || current.nano || "";
}

modeButtons.forEach(button => button.addEventListener("click", () => {
  pair.hidden = button.dataset.mode !== "pair";
  split.hidden = !pair.hidden;
  modeButtons.forEach(option => option.setAttribute("aria-pressed", String(option === button)));
}));

function updateDivider() {
  swipe.style.setProperty("--cut", `${position.value}%`);
}

function locatePointer(event) {
  const bounds = swipe.getBoundingClientRect();
  const fraction = (event.clientX - bounds.left) / bounds.width;
  position.value = String(Math.round(100 * Math.max(0, Math.min(1, fraction))));
  updateDivider();
}

position.addEventListener("input", updateDivider);
swipe.addEventListener("pointerdown", event => {
  if (event.button !== 0) return;
  swipe.setPointerCapture(event.pointerId);
  locatePointer(event);
});
swipe.addEventListener("pointermove", event => {
  if (swipe.hasPointerCapture(event.pointerId)) locatePointer(event);
});
window.addEventListener("hashchange", () => {
  if (location.hash) selectedId = location.hash.slice(1);
  render();
});

async function refresh() {
  try {
    const res = await window.animStudio.fetch("/api/workflows", { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    document.querySelector('.project-name').textContent = [window.animStudio.name, data.artSubtitle].filter(Boolean).join(' · ');
    entries = data.characters.map(c => {
      const bone = data.workflow.bone[c.id] || {};
      const project = data.project[c.id] || {};
      const codexUrl = project.selectedCandidate?.url || project.candidates?.at(-1)?.url || null;
      return {
        id: c.id,
        name: c.name,
        role: c.role,
        brief: c.brief,
        groupId: c.groupId,
        groupName: c.groupName,
        groupShort: c.groupShort,
        directRef: Boolean(c.directRefFile),
        nano: bone.concept?.url || null,
        codex: codexUrl,
      };
    });
    errorMessage.hidden = true;
    render();
  } catch (err) {
    errorMessage.hidden = false;
  } finally {
    setTimeout(refresh, 4000);
  }
}

refresh();
