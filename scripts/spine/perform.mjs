import { round, cycle, clamp, pose, rotate, spline, smooth, legRig } from './stride.mjs';

const rest = [0, 0, 0, 1, 1];
const delta = (value, factor) =>
  (Array.isArray(value) ? value : [value]).map((v, j) => rest[j] + (v - rest[j]) * factor);
function channels(samples, requireTranslation = false) {
  const key = (time) => (time ? { time } : {});
  const out = {};
  for (const [type, start, size] of [
    ['rotate', 0, 1],
    ['translate', 1, 2],
    ['scale', 3, 2],
  ]) {
    if (
      !(requireTranslation && type === 'translate') &&
      !samples.some(([, pose]) => rest.slice(start, start + size).some((r, j) => (pose[start + j] ?? r) !== r))
    )
      continue;
    out[type] = samples.map(([t, pose]) => {
      const value = round(pose[start] ?? rest[start]);
      if (size === 1) return { ...key(t), value };
      const y = round((pose[start + 1] ?? rest[start + 1]) * (type === 'translate' ? -1 : 1));
      return { ...key(t), x: value, y };
    });
  }
  return out;
}

// Pose keys use [turn in degrees, dx, dy, scaleX, scaleY] in drawing space.
// A number alone denotes the turn. Include all authored times in the bake.
function keyTrack(T, keys, body) {
  const poses = [[0, rest], ...keys, [T, rest]].map(([t, a]) => [round(t), Array.isArray(a) ? a : [a]]);
  for (let j = 1; j < poses.length; j++) {
    if (poses[j][0] <= poses[j - 1][0]) throw Error('Unordered keys ' + JSON.stringify(poses));
  }
  const tracks = rest.map((v, j) => poses.map(([t, a]) => [t, a[j] ?? v]));
  const times = new Set(poses.map((p) => p[0]));
  for (let j = 1; j < poses.length; j++) {
    const from = poses[j - 1][0],
      to = poses[j][0];
    const n = Math.max(
      3,
      Math.ceil((to - from) * 42),
      Math.ceil(Math.abs((poses[j][1][0] || 0) - (poses[j - 1][1][0] || 0)) / 12)
    );
    for (let k = 1; k < n; k++) times.add(round(from + ((to - from) * k) / n));
  }
  return channels(
    [...times].sort((a, b) => a - b).map((t) => [t, tracks.map((track) => spline(track, t))]),
    body
  );
}

function gesture(action, T, at, poses, style, custom) {
  const bones = {};
  for (const [name, values] of Object.entries(poses)) {
    if (custom?.[name]) continue;
    const [pre, hit, follow, midway, settle] = values;
    let track;
    if (action === 'hit') {
      track = [
        [T * 0.071, delta(hit, 0.53)],
        [T * 0.176, hit],
        [T * 0.266, follow ?? delta(hit, 0.88)],
        [T * 0.535, pre],
        [T * 0.775, settle ?? delta(hit, 0.058)],
      ];
    } else if (style === 'recoil') {
      track = [
        [at * 0.49, delta(pre, 0.57)],
        [at - 0.045, pre],
        [at, hit],
        [at + 0.074, follow ?? hit],
        [at + 0.16, midway ?? delta(hit, 0.72)],
        [at + (T - at) * 0.64, settle ?? delta(hit, 0.16)],
      ];
    } else if (style === 'spray') {
      track = [
        [at * 0.65, pre],
        [at, hit],
        [at + 0.086, follow ?? hit],
        [at + 0.295, midway ?? hit],
        [at + (T - at) * 0.735, settle ?? delta(hit, 0.37)],
      ];
    } else {
      track = [
        [at * 0.3, delta(pre, 0.39)],
        [at * 0.66, pre],
        [at * 0.766, delta(pre, 0.97)],
      ];
      if (midway !== undefined) track.push([at * 0.898, midway]);
      track.push(
        [at, hit],
        [at + 0.054, follow ?? hit],
        [at + 0.117, delta(follow ?? hit, 0.936)],
        [at + (T - at) * 0.62, settle ?? delta(hit, 0.33)]
      );
    }
    bones[name] = keyTrack(T, track, name === 'body');
  }
  for (const [name, track] of Object.entries(custom ?? {})) bones[name] = keyTrack(T, track, name === 'body');
  return { bones };
}

function harmonic([a = 0, x = 0, y = 0, offset = 0, frequency = 1, pa = 0, px = 0, py = 0], q) {
  const f = Math.cos(2 * Math.PI * (q * frequency - offset));
  return [pa + a * f, px + x * f, py + y * f];
}
function looping(recipe, p, action) {
  const { idle, hover, walk, layers } = recipe;
  const waiting = action === 'idle';
  const T = waiting ? idle[0] : p.period;
  // Keep fast wingbeats smooth even during a slow breathing cycle.
  const oscillations = Object.values(layers?.[action] ?? {}).flatMap((h) => (Array.isArray(h[0]) ? h : [h]));
  const samples = Math.max(waiting ? 36 : 56, ...oscillations.map((h) => Math.ceil(Math.abs(h[4] ?? 1) * 12)));
  const curves = {};
  function bake(name, fn) {
    const track = channels(
      Array.from({ length: samples + 1 }, (_, j) => [
        round((j * T) / samples),
        fn(j === samples ? 0 : j / samples),
      ]),
      name === 'body'
    );
    if (Object.keys(track).length) curves[name] = track;
  }
  bake('body', (q) => {
    const cos = (v) => Math.cos(Math.PI * 2 * v);
    if (waiting) {
      const breath = (1 - cos(q)) / 2;
      return [
        idle[2] * breath,
        idle[3] * breath,
        -idle[1] * breath,
        1 + breath * (idle[4] || 0),
        1 + breath * (idle[5] || 0),
      ];
    }
    if (!walk) {
      const [, rise, lean, nod, travel, hold = 0] = hover;
      return [lean + nod * cos(q - 0.18), travel * cos(q + 0.115), hold + rise * cos(q)];
    }
    const { duty, rise, sink, lean, pitch, sway } = p;
    const support =
      duty < 0.5
        ? [
            [0, -0.34 * rise],
            [0.21, sink],
            [0.45, 0.05 * sink],
            [0.81, -rise],
          ]
        : [
            [0, -0.15 * rise],
            [0.135, sink],
            [0.235, 0.84 * sink],
            [0.48, 0],
            [0.73, -rise],
            [0.92, -0.68 * rise],
          ];
    const lift = cycle(support, 2 * q);
    return [
      lean + pitch * (0.78 * cos(q - 0.07) + 0.22 * cos(2 * q - 0.14)),
      -sway * (0.76 * cos(q - 0.085) + 0.24 * cos(2 * q - 0.08)),
      lift + (walk[10] ?? 0),
    ];
  });
  for (const [name, h] of Object.entries(layers?.[action] ?? {})) {
    bake(name, (q) => {
      const pose = harmonic(Array.isArray(h[0]) ? h[0] : h, q);
      for (const extra of Array.isArray(h[0]) ? h.slice(1) : []) {
        harmonic(extra, q).forEach((n, i) => {
          pose[i] += n;
        });
      }
      return pose;
    });
  }
  return { bones: curves };
}

export function geometry(recipe) {
  const [period, duty, dist, clearance, tip, sink, rise, lean, pitch, sway] = recipe.walk || recipe.hover;
  const p = { period, legs: [] };
  if (!recipe.walk) return p;
  Object.assign(p, { duty, dist, clearance, tip, sink, rise, lean, pitch, sway });
  for (const [n, params] of Object.entries(recipe.legs)) {
    // H, K, A are artist-selected horizontal hip, knee, ankle coordinates.
    const [hx, kx, ax, center, rows, dx = 0, phase = p.legs.length / 2] = params;
    const [, , [, top, , bottom]] = recipe.parts.find((part) => part[0] === n);
    const pt = (x, j) => [x, round(top + rows[j] * (bottom - top))];
    p.legs.push({
      n,
      H: pt(hx, 0),
      K: pt(kx, 1),
      A: pt(ax, 2),
      center,
      rows,
      dx,
      phase,
      kneeDrive: recipe.kneeDrive ?? (Object.keys(recipe.legs).length > 2 ? 0.15 : 0.285),
    });
  }
  return p;
}

// Use a lower torso panel with matched weights on buckles and stiffer plates.
// Near each hip a small contribution from that same shin carries the cloth.
function waistMesh(recipe, p, rect) {
  const [start, power, pull, width = 0.1, bias = 0.55, end = 0.96] = recipe.waist;
  const [l, , r] = rect;
  const targets = p.legs
    .map((leg) => ({ leg, x: clamp((leg.H[0] - l) / (r - l), 0.04, 0.96) }))
    .sort((a, b) => a.x - b.x);
  const ease = (x) => smooth(clamp(x));
  const columns = 12,
    rows = [];
  for (const v of [0, start, ...[0.14, 0.31, 0.49, 0.685, 0.82, 1].map((x) => start + (1 - start) * x)]) {
    if (v <= start) {
      rows.push({ v, weights: { body: 1 } });
      continue;
    }
    const q = ease((v - start) / (end - start));
    const weights = Array.from({ length: columns + 1 }, (_, j) => {
      const u = j / columns;
      let k = targets.findIndex((a) => a.x >= u);
      k = k < 0 ? targets.length - 1 : Math.max(1, k);
      const a = targets[k - 1],
        b = targets[k];
      const f = ease((u - a.x) / Math.max(0.001, b.x - a.x));
      const center = (a.x + b.x) * 0.5;
      const locked = targets.length === 2 ? ease((width + 0.18 - Math.abs(u - center)) / 0.18) : 0;
      const blend = f * (1 - locked) + bias * locked;
      const shin = targets.length === 2 ? b : f <= 0.5 ? a : b;
      const pullWeight =
        pull *
        ease((q - 0.16) / 0.84) *
        (targets.length === 2 ? 0.76 + 0.44 * blend : ease(Math.abs(2 * f - 1)));
      const w = {};
      for (const [name, m] of [
        [a.leg.n + '_thigh', power * q * (1 - blend)],
        [b.leg.n + '_thigh', power * q * blend],
        [shin.leg.n + '_shin', pullWeight],
      ]) {
        if (round(m) > 0) w[name] = round(m);
      }
      return { body: round(1 - Object.values(w).reduce((s, n) => s + n, 0)), ...w };
    });
    rows.push({ v: round(v), weights });
  }
  return { actions: ['move'], columns, rows };
}

// Secondary joint along any painted limb. The transition is a soft strip
// through the elbow or wing hinge, away from the rigid blade or boot.
function hingeMesh(slot, [name, x, y, ux, uy, radius, actions], shifts, columnOffsets) {
  const [l, t, r, b] = slot.placement;
  const columns = 12;
  const rows = Array.from({ length: 15 }, (_, i) => {
    const v = i / 14;
    const offset = shifts ? round(spline(shifts, v)) : 0;
    const weights = Array.from({ length: columns + 1 }, (_, j) => {
      const [ox, oy] = columnOffsets?.[j] ?? [0, 0];
      const dx = l + ((r - l) * j) / columns + offset + ox - x,
        dy = t + (b - t) * v + oy - y;
      const mix = round(smooth(clamp(0.5 + (0.5 * (dx * ux + dy * uy)) / radius)));
      return mix === 1
        ? { [name]: 1 }
        : mix === 0
          ? { [slot.bone]: 1 }
          : { [slot.bone]: round(1 - mix), [name]: mix };
    });
    return { v, ...(offset ? { offset } : {}), weights };
  });
  return { rows, columns, ...(columnOffsets ? { columnOffsets } : {}), ...(actions ? { actions } : {}) };
}

// A two-handed weapon is one rigid attachment. Follow the two grips in
// body space regardless of torso motion, using a rotation at the shoulder
// and an axial offset at the cuff. The mesh absorbs the length change
// between them. No image warping or constraints are needed at runtime.
function gripRig(plan, arm, [weapon, x, y]) {
  const slot = plan.slots.find((s) => s.part === arm);
  const shoulder = plan.bones.find((b) => b.name === arm);
  const handle = plan.bones.find((b) => b.name === weapon);
  if (
    !slot ||
    slot.mesh ||
    !shoulder ||
    shoulder.parent !== 'body' ||
    !handle ||
    handle.parent !== 'body' ||
    arm === weapon
  ) {
    throw Error('Invalid grip ' + arm);
  }
  const [sx, sy] = shoulder.at;
  const [wx, wy] = handle.at;
  const length = Math.hypot(x - sx, y - sy);
  if (!(length > 0)) throw Error('Zero length arm ' + arm);
  const ux = (x - sx) / length,
    uy = (y - sy) / length;
  const wrist = arm + '_grip';
  plan.bones.push({ name: wrist, parent: arm, at: [x, y] });
  // Interpolate along the arm axis. The area outside the shoulder and
  // wrist is rigid, so shoulder plates and cuffs keep their silhouette.
  const [l, t, r, b] = slot.placement;
  const columns = 12;
  const rows = Array.from({ length: 15 }, (_, i) => {
    const v = i / 14;
    const weights = Array.from({ length: columns + 1 }, (_, j) => {
      const px = l + ((r - l) * j) / columns - sx,
        py = t + (b - t) * v - sy;
      const f = round(clamp((px * ux + py * uy) / length));
      return f === 1 ? { [wrist]: 1 } : f === 0 ? { [arm]: 1 } : { [arm]: round(1 - f), [wrist]: f };
    });
    return { v, weights };
  });
  slot.mesh = { columns, rows };
  for (const { bones } of Object.values(plan.animations)) {
    if (bones[arm] || bones[wrist]) throw Error('Grip overrides arm keys ' + arm);
    const track = bones[weapon];
    if (!track) continue;
    const keys = [...new Set(Object.values(track).flatMap((a) => a.map((k) => k.time ?? 0)))].sort(
      (a, b) => a - b
    );
    const times = [0];
    for (let j = 1; j < keys.length; j++) {
      const from = keys[j - 1],
        to = keys[j];
      const n = Math.max(1, Math.ceil((to - from) * 120));
      for (let k = 1; k <= n; k++) times.push(round(from + ((to - from) * k) / n));
    }
    const turns = [],
      offsets = [];
    let last = 0;
    for (const time of times) {
      const p = pose(track, time);
      const [a, b] = rotate([(x - wx) * p.s[0], (y - wy) * p.s[1]], p.r);
      const dx = wx + p.d[0] + a - sx,
        dy = wy + p.d[1] + b - sy;
      const offset = Math.hypot(dx, dy) - length;
      if (Math.hypot(dx, dy) < 1e-6) throw Error('Grip coincides with shoulder ' + arm);
      const angle = (Math.atan2(uy * dx - ux * dy, ux * dx + uy * dy) * 180) / Math.PI;
      last = angle + 360 * Math.round((last - angle) / 360);
      turns.push([time, [last]]);
      offsets.push([time, [0, offset * ux, offset * uy]]);
    }
    bones[arm] = channels(turns);
    bones[wrist] = channels(offsets);
  }
}

export function perform(recipe, images) {
  const { body, root, marker, attack, hit } = recipe;
  if (Boolean(recipe.walk) === Boolean(recipe.hover)) throw Error('选择一种移动方式');
  if (recipe.walk && (!recipe.legs || Object.keys(recipe.legs).length < 2)) throw Error('步态至少需要两条腿');
  if (!recipe.parts.some(([part]) => part === 'core')) throw Error('缺少躯干 core');
  const p = geometry(recipe);
  const bones = [
    { name: 'root', at: root },
    { name: 'body', parent: 'root', at: body },
  ];
  const slots = [];
  const names = new Set(['body', 'root']);
  const refs = new Map();
  const plan = { canvas: recipe.canvas ?? [1024, 1024], bones, slots, impactTime: recipe.impactTime };
  for (const [part, key, placement, anchor, tint] of recipe.parts) {
    if (
      placement?.length !== 4 ||
      !placement.every(Number.isFinite) ||
      placement[0] >= placement[2] ||
      placement[1] >= placement[3]
    )
      throw Error('无效的部件位置 ' + part);
    const [x, y, parent = 'body'] = anchor ?? body;
    const bone = part === 'core' ? 'body' : part;
    if (part !== 'core') bones.push({ name: bone, parent, at: [x, y] });
    const slot = { part, bone, placement };
    if (recipe.sequences?.[part]) slot.sequence = recipe.sequences[part];
    const sourceKey = JSON.stringify(
      Array.isArray(key) ? key : typeof key === 'string' ? [key, 0] : ['kit', key]
    );
    if (refs.has(sourceKey)) slot.source = refs.get(sourceKey);
    else refs.set(sourceKey, part);
    if (tint) slot.tint = tint;
    slots.push(slot);
    const hinge = recipe.hinges?.[part];
    if (hinge) {
      const [name, x, y] = hinge;
      bones.push({ name, at: [x, y], parent: bone });
      slot.mesh = hingeMesh(slot, hinge, recipe.rowShifts?.[part], recipe.columnOffsets?.[part]);
    }
    if (part === 'core' && recipe.waist) slot.mesh = waistMesh(recipe, p, placement);
  }
  bones.push({ name: marker[0], parent: marker[1], at: marker.slice(2) });
  plan.animations = {
    idle: looping(recipe, p, 'idle'),
    move: looping(recipe, p, 'move'),
    attack: gesture('attack', attack.duration, recipe.impactTime, attack.poses, attack.kind, attack.exact),
    hit: gesture('hit', hit.duration, 0, hit.poses, 'hit', hit.exact),
  };
  // Some portraits show an open jaw or a raised hand. Keep the assembled
  // portrait as the setup pose and offset the playing poses together.
  for (const [name, degrees] of Object.entries(recipe.restTurns ?? {})) {
    for (const { bones } of Object.values(plan.animations)) {
      const track = (bones[name] ??= {});
      const end = bones.body.translate.at(-1).time;
      const keys = track.rotate ?? [{}, { time: end }];
      track.rotate = keys.map((key) => ({ ...key, value: round((key.value ?? 0) + degrees) }));
    }
  }
  for (const [arm, grip] of Object.entries(recipe.grips ?? {})) gripRig(plan, arm, grip);
  const anchored = {};
  // Quadrupeds can release a forepaw to strike while the other feet stay planted.
  for (const [action, paws] of Object.entries(recipe.paws ?? {})) {
    anchored[action] = (t, n) => {
      if (!paws[n]) return {};
      const T = plan.animations[action].bones.body.translate.at(-1).time;
      const keys = [[0], ...paws[n], [T]];
      return Object.fromEntries(
        ['dx', 'lift', 'theta', 'bend'].map((key, j) => [
          key,
          spline(
            keys.map((row) => [row[0], row[j + 1] ?? 0]),
            t
          ),
        ])
      );
    };
  }
  for (const leg of p.legs) legRig(plan, p, leg, images.get(leg.n), anchored);
  // A hand may be in front of a weapon in draw order while driving it
  // in bone order. Sort only the hierarchy, never reorder the slots.
  const pending = bones.splice(2);
  while (pending.length) {
    const index = pending.findIndex((bone) => names.has(bone.parent));
    if (index < 0) throw Error('Unresolved or cyclic parent for ' + pending[0].name);
    const [next] = pending.splice(index, 1);
    if (names.has(next.name)) throw Error('Duplicate bone ' + next.name);
    bones.push(next);
    names.add(next.name);
  }
  for (const { bones: tracks } of Object.values(plan.animations))
    for (const n of Object.keys(tracks)) {
      if (!names.has(n)) throw Error('Missing bone ' + n);
    }
  return plan;
}
