import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const animationSpecVersion = 'actions-v1';
const defaults = [
  ['idle', '待机', 12, '原地轻缓呼吸，保持重心和轮廓稳定，首尾自然衔接。'],
  ['move', '移动', 12, '朝画面左侧原地循环移动，按角色体型安排推进节奏，位移由游戏驱动。'],
  ['attack', '攻击', 12, '短暂蓄力后向左前方出手一次，在接触点短停，再平稳收回待机姿势。'],
  ['hit', '受击', 10, '上身向右短促后仰，再稳住重心回到原姿势。'],
];

export function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT' && arguments.length > 1) return fallback;
    throw Object.assign(new Error('无法读取 ' + path.basename(file) + '，请检查文件和 JSON 格式。'), {
      status: 400,
    });
  }
}

export const identifier = (id) =>
  typeof id === 'string' &&
  /^[a-z][a-z0-9_]{0,79}$/.test(id) &&
  !Object.hasOwn(Object.prototype, id) &&
  !/^(?:aux|prn|nul|con|lpt\d|com\d)$/.test(id);

export function label(value, field, size = 100) {
  check(
    typeof value === 'string' && value.trim() && value.length <= size && !/[\x00-\x1f]/.test(value),
    field + '须为 1 至 ' + size + ' 个可见字符。'
  );
  return value.trim();
}

function unique(items, field) {
  check(Array.isArray(items), field + '必须为数组。');
  const keys = new Set();
  for (const item of items) {
    check(item && identifier(item.id) && !keys.has(item.id), field + '包含无效或重复的 ID。');
    keys.add(item.id);
  }
  return keys;
}

export function blankCatalog() {
  return {
    animationSpecVersion,
    groups: [{ id: 'main', name: '默认分组', short: '默认分组' }],
    references: [],
    characters: [],
  };
}

export function characterDraft(input, catalog) {
  const name = label(input?.name, '角色名称');
  const ids = new Set(catalog.characters.map((c) => c.id));
  let index = catalog.characters.length + 1;
  while (ids.has('actor_' + String(index).padStart(3, '0'))) index++;
  const id = input.id || 'actor_' + String(index).padStart(3, '0');
  check(identifier(id), '角色 ID 须以小写字母开头，仅使用小写字母、数字和下划线。');
  check(!ids.has(id), '这个项目已有相同的角色 ID。', 409);
  const groupId = input.groupId || catalog.groups[0]?.id;
  check(
    catalog.groups.some((g) => g.id === groupId),
    '请选择项目中的分组。'
  );
  const brief = String(input.brief ?? '').trim();
  check(brief.length <= 2000, '请将角色描述控制在 2000 字以内。');
  return { id, name, groupId, role: label(input.role || '普通角色', '定位'), brief };
}

function actionsFor(entry, style) {
  const specified = entry.actions ?? [];
  const ids = unique(specified, '动作');
  check(
    [...ids].every((id) => defaults.some((d) => d[0] === id)),
    '动作 ID 不在工作台支持的四个动作中。'
  );
  return defaults.map(([id, title, frames, cue]) => {
    const given = specified.find((a) => a.id === id) || {};
    const description = given.description ?? cue;
    const action = {
      id,
      label: given.label ?? title,
      frames: given.frames ?? frames,
      fps: given.fps ?? 10,
      loop: given.loop ?? true,
      description,
      prompt: given.prompt ?? [description, style].filter(Boolean).join('\n\n'),
    };
    check(
      Number.isInteger(action.frames) &&
        action.frames > 0 &&
        Number.isFinite(action.fps) &&
        action.fps > 0 &&
        typeof description === 'string' &&
        typeof action.prompt === 'string',
      '请核对 ' + entry.id + ' 的动作参数。'
    );
    return action;
  });
}

// Projects are data. Never import or execute JavaScript from a selected folder.
export function catalogFor(root, catalog, presets = {}) {
  check(catalog && typeof catalog === 'object', '缺少角色清单。');
  const version = label(catalog.animationSpecVersion ?? animationSpecVersion, '动作版本');
  const groups = catalog.groups;
  const groupIds = unique(groups, '分组');
  check(
    groups.length && !['all', 'available', 'approved', 'drop', 'new'].some((id) => groupIds.has(id)),
    '请检查项目分组。'
  );
  const byGroup = new Map(
    groups.map((g) => [
      g.id,
      { ...g, name: label(g.name, '分组名称'), short: label(g.short ?? g.name, '分组简称') },
    ])
  );
  const refs = catalog.references ?? [];
  const referenceIds = unique(refs, '参考图');
  const names = new Map();
  const references = refs.map(({ id, label: title, file }) => {
    check(
      typeof file === 'string' &&
        /^[^<>:"/\\|?*\x00-\x1f]+\.png$/i.test(file) &&
        !names.has(file.toLowerCase()),
      '参考图须为 references 目录中的独立 PNG 文件。'
    );
    const filename = path.join(root, 'references', file);
    check(existsSync(filename) && lstatSync(filename).isFile(), '找不到参考图 ' + file);
    names.set(file.toLowerCase(), filename);
    return { id, label: label(title, '参考图说明'), file, path: filename, url: '/reference/' + id };
  });
  const ids = unique(catalog.characters, '角色');
  check(
    presets &&
      !Array.isArray(presets) &&
      typeof presets === 'object' &&
      Object.keys(presets).every((id) => ids.has(id)),
    '技能预设对应的角色不存在。'
  );
  const characters = catalog.characters.map((c) => {
    const name = label(c.name, '角色名称');
    const group = byGroup.get(c.groupId ?? groups[0].id);
    check(group, '角色 ' + c.id + ' 的分组不存在。');
    const sourceTag = c.sourceTag || 'actor:' + c.id;
    check(typeof sourceTag === 'string', '角色来源无效。');
    const directRefFile = sourceTag.startsWith('ref:') ? sourceTag.slice(4) : null;
    const demoImagePath = directRefFile ? names.get(directRefFile.toLowerCase()) : undefined;
    check(!directRefFile || demoImagePath, '未登记参考图 ' + directRefFile);
    const refIds = c.referenceIds ?? [...referenceIds];
    check(
      Array.isArray(refIds) && refIds.every((id) => referenceIds.has(id)),
      '角色 ' + c.id + ' 引用了不存在的参考图。'
    );
    const role = label(c.role ?? '普通角色', '角色定位');
    const { brief = '', detail = '', videoOffsetX = 0 } = c;
    check(
      typeof brief === 'string' && typeof detail === 'string' && Number.isFinite(videoOffsetX),
      '角色描述或视频偏移无效。'
    );
    return {
      id: c.id,
      hover: Boolean(c.hover),
      code: c.code ?? group.id,
      groupId: group.id,
      videoOffsetX,
      groupName: group.name,
      groupShort: group.short,
      shieldType: group.shield ?? '',
      scaleKey: c.scaleKey ?? 'normal',
      sourceTag,
      artApproved: Boolean(c.artApproved),
      directRefFile,
      name,
      role,
      brief,
      detail,
      referenceIds: refIds,
      prompt: c.prompt ?? `${name}（${group.name} · ${role}）：${brief}\n${detail}`,
      demoImagePath,
      demoImagePaths: demoImagePath ? [demoImagePath] : [],
      actions: actionsFor(
        c,
        catalog.animationStyle || '保持原画造型、视角和比例，全身完整入画。纯绿背景，角色原地完成动作。'
      ),
      skillPreset: presets[c.id],
    };
  });
  return { animationSpecVersion: version, groups: [...byGroup.values()], references, characters };
}
