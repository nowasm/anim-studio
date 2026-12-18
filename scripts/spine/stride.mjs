// Coordinates are artwork pixels, positive Y down. Spine rotation is in
// degrees, positive counter-clockwise. Feet have independent root-space
// targets, hips stay attached to the torso, shins interpolate the knee.
const rad = Math.PI / 180;
// JSON has only one zero. Stabilize exact loop comparisons before serialization.
const round = (x) => {
  const v = Math.round(x * 1e5) / 1e5;
  return v === 0 ? 0 : v;
};
const clamp = (x, l = 0, h = 1) => Math.max(l, Math.min(x, h));
const lerp = (x, y, a) => x + (y - x) * a;
const wrap = (p) => p - Math.floor(p);
const smooth = (x) => (3 - 2 * x) * x * x;
const plus = ([x, y], [u, v]) => [x + u, y + v];
const sub = ([x, y], [u, v]) => [x - u, y - v];
const times = ([x, y], k) => [x * k, y * k];
const rotate = ([x, y], deg) => [
  x * Math.cos(rad * deg) + y * Math.sin(rad * deg),
  y * Math.cos(rad * deg) - x * Math.sin(rad * deg),
];
// Hermite with monotone tangents at the interior samples, optional fixed endpoint velocities.
function spline(keys, x, dim = 1) {
  function tangent(j) {
    const [a, b, c] = [keys[j - 1], keys[j], keys[j + 1]];
    if (b[dim + 1] !== undefined && dim === 1) return b[2];
    if (!a || !c) return 0;
    const s = (b[dim] - a[dim]) / (b[0] - a[0]),
      t = (c[dim] - b[dim]) / (c[0] - b[0]);
    return s * t > 0 ? (2 * s * t) / (s + t) : 0;
  }
  const j = keys.findIndex((k) => k[0] >= x);
  if (j <= 0) return keys.at(j)[dim];
  const a = keys[j - 1],
    b = keys[j],
    dt = b[0] - a[0],
    u = (x - a[0]) / dt;
  return (
    lerp(a[dim], b[dim], smooth(u)) + dt * (u * (u - 1) ** 2 * tangent(j - 1) + u * u * (u - 1) * tangent(j))
  );
}
function cycle(keys, phase) {
  const a = keys.at(-1),
    [b, c] = keys;
  return spline([[a[0] - 1, a[1]], ...keys, [b[0] + 1, b[1]], [c[0] + 1, c[1]]], wrap(phase));
}
function sample(keys, t, c, zero = 0) {
  if (!keys || t < (keys[0].time ?? 0)) return zero;
  const j = keys.findIndex((k) => (k.time ?? 0) >= t);
  if (j <= 0) return keys.at(j)[c] ?? zero;
  const a = keys[j - 1],
    b = keys[j],
    u = (t - (a.time ?? 0)) / (b.time - (a.time ?? 0));
  return lerp(a[c] ?? zero, b[c] ?? zero, u);
}
function pose(track, t) {
  return {
    r: sample(track.rotate, t, 'value'),
    d: [sample(track.translate, t, 'x'), -sample(track.translate, t, 'y')],
    s: [sample(track.scale, t, 'x', 1), sample(track.scale, t, 'y', 1)],
  };
}
function keys(times, fn) {
  const rows = times.map((t) => {
    const [a = 0, x = 0, y = 0] = fn(t);
    if (![a, x, y].every(Number.isFinite)) throw Error('bad key');
    return [t, round(a), round(x), round(-y)];
  });
  const out = {};
  const stamp = (t) => (t ? { time: round(t) } : {});
  if (rows.some((k) => k[1])) out.rotate = rows.map(([t, value]) => ({ ...stamp(t), value }));
  if (rows.some((k) => k[2] || k[3])) out.translate = rows.map(([t, r, x, y]) => ({ ...stamp(t), x, y }));
  return out;
}
const range = (len, T) => Array.from({ length: len + 1 }, (_, j) => round((T * j) / len));
function bands(leg) {
  const {
    n,
    rows: [hip, knee, ankle],
    dx = 0,
  } = leg;
  const results = [];
  for (const [v, a, b, c, d] of [
    [0, 0, 1, 0, 0],
    [hip * 0.65, 0, 1, 0, 0],
    [hip, 0, 1, 0, 0],
    [lerp(hip, knee, 0.5), 0, 0.51, 0.49, 0],
    [knee, 0, 0.1, 0.8, 0.1],
    [lerp(knee, ankle, 0.5), 0, 0, 0.49, 0.51],
    [ankle, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
  ]) {
    const weights = Object.fromEntries(
      [
        ['body', a],
        [n + '_thigh', b],
        [n + '_shin', c],
        [n, d],
      ].filter((pair) => pair[1])
    );
    const f = clamp((v - hip * 0.45) / (ankle - hip * 0.45));
    const offset = round(dx * (1 - 0.6 * f - 0.4 * smooth(f)));
    results.push({ v: round(v), ...(offset ? { offset } : {}), weights });
  }
  return { columns: 8, rows: results };
}
function sole(leg, slot, image) {
  const [l, t, r, b] = slot.placement,
    { rgba, w, h } = image;
  const A = leg.A,
    pts = [];
  for (let u = 0; u < w; u++) {
    for (let v = h - 1; v >= Math.floor(h * leg.rows[2]); v--)
      if (rgba[4 * (v * w + u) + 3] >= 120) {
        pts.push([((u + 0.5) * (r - l)) / w + l - A[0], ((v + 1) * (b - t)) / h + t - A[1]]);
        break;
      }
  }
  if (pts.length < 10) throw Error('Empty boot ' + leg.n);
  const maxY = (angle) =>
    Math.max(...pts.map(([x, y]) => y * Math.cos(rad * angle) - x * Math.sin(rad * angle)));
  const flat = maxY(0);
  return (angle) => {
    // Arc-length correction around the actual heel or toe, from the loaded
    // sole contour, rather than changing the foot scale to fake compression.
    const dx = (-rad * angle * (flat + 4 * maxY(angle * 0.5) + maxY(angle))) / 6;
    return [dx, flat - maxY(angle)];
  };
}
function stride(leg, p, phase) {
  const q = wrap(phase),
    { duty: D, dist: L, clearance: height, tip } = p,
    u = clamp((q - D) / (1 - D));
  const v = (2 * (1 - D)) / D;
  const stroke =
    q < D
      ? (2 * q) / D - 1
      : spline(
          [
            [0, 1, v],
            [0.11, 1 + 0.059 * v],
            [0.34, 0.68],
            [0.6, -0.51],
            [0.875, -1 - 0.057 * v],
            [1, -1, v],
          ],
          u
        );
  const theta =
    tip *
    cycle(
      [
        [0, -0.38],
        [0.065, 0],
        [D * 0.738, 0],
        [D, 0.7],
        [D + (1 - D) * 0.22, 1],
        [D + (1 - D) * 0.52, 0.48],
        [D + (1 - D) * 0.84, -0.59],
      ],
      q
    );
  const lift =
    height *
    spline(
      [
        [0, 0],
        [0.18, 0.35],
        [0.445, 1],
        [0.694, 0.77],
        [0.89, 0.34],
        [1, 0],
      ],
      u
    );
  const bend = spline(
    [
      [0, 0],
      [0.2, 0.26],
      [0.48, 1],
      [0.67, 0.88],
      [0.89, 0.15],
      [1, 0],
    ],
    u
  );
  return { theta, lift, dx: leg.center - leg.A[0] + L * stroke, bend };
}
function orient(base, target, scale, limit) {
  const change = Math.atan2(target[0], Math.max(5, target[1])) - Math.atan2(base[0], base[1]);
  return limit * Math.tanh(((change / rad) * scale) / limit);
}
function solve(leg, p, pivot, b, step, contact) {
  const { H, K, A } = leg,
    { d, r, s } = b;
  const apply = ([x, y]) => rotate([x * s[0], y * s[1]], r);
  const invert = (v) => rotate(v, -r).map((k, j) => k / s[j]);
  const hip = plus(plus(pivot, d), apply(sub(H, pivot)));
  const { theta, lift, dx, bend } = step;
  const offset = plus([dx, -lift], contact(theta));
  // Keep clearance for the upper joint in the ankle frame, easing into the
  // limit over the last part of the arc. Stance poses are never moved.
  if (lift > 0) {
    const projection = rotate(sub(plus(A, offset), hip), -theta)[1];
    const limit = (A[1] - H[1]) * 0.365;
    const spare = projection - limit;
    const ease = 5;
    const lower = spare >= ease ? 0 : spare <= -ease ? -spare : (ease - spare) ** 2 / (4 * ease);
    offset[1] += Math.min(lift, lower / Math.cos(rad * theta));
  }
  const foot = plus(A, offset);
  const mix = clamp((K[1] - H[1]) / (A[1] - H[1]), 0.28, 0.72);
  const restKnee = sub(K, plus(times(H, 1 - mix), times(A, mix)));
  const knee = plus(
    plus(times(hip, 1 - mix), times(foot, mix)),
    rotate(plus(restKnee, [-bend * p.dist * (leg.kneeDrive ?? 0.29), 0]), theta)
  );
  const thighRest = sub(K, H),
    shinRest = sub(A, K);
  const compression = rotate(sub(foot, hip), -theta)[1] / (A[1] - H[1]);
  const follow = smooth(clamp((compression - 0.3) / 0.73));
  const thighRot = theta + follow * (orient(thighRest, sub(knee, hip), 0.22, 14) + r * 0.15 - theta * 0.45) - r;
  const shinRot = theta + follow * (orient(shinRest, sub(foot, knee), 0.15, 9) + r * 0.05 - theta * 0.25) - r;
  const shinDelta = sub(rotate(invert(sub(knee, hip)), -thighRot), thighRest);
  return [[thighRot], [shinRot - thighRot, ...shinDelta], [theta, ...offset]];
}

// phase is measured in cycles. Two-beat gaits use half a cycle of offset.
// The velocity at lift-off and before contact matches the planted foot.
export { cycle, spline, wrap, pose, range, stride, bands, rotate, round, smooth, clamp, lerp };
export function legRig(plan, p, leg, region, anchored = {}) {
  const { n, H, K, A, phase } = leg;
  const slot = plan.slots.find((s) => s.part === n);
  const pivot = plan.bones.find((b) => b.name === 'body').at;
  const names = [n + '_thigh', n + '_shin', n];
  const parents = ['body', names[0], 'root'];
  const index = plan.bones.findIndex((b) => b.name === n);
  if (!slot || index < 2) throw Error('Missing leg ' + n);
  slot.mesh = bands(leg);
  plan.bones.splice(index, 1, ...[H, K, A].map((at, j) => ({ name: names[j], parent: parents[j], at })));
  const contact = sole(leg, slot, region);
  for (const [name, { bones }] of Object.entries(plan.animations)) {
    const moving = name === 'move';
    const T = bones.body.translate.at(-1).time;
    const times = [
      ...new Set([
        ...range(moving ? 64 : Math.ceil(T * 38), T),
        ...Object.values(bones.body).flatMap((k) => k.map((f) => f.time || 0)),
        ...(moving ? [round(T * wrap(p.duty - phase)), round(T * wrap(-phase))] : []),
      ]),
    ]
      .sort((a, b) => a - b)
      .filter((t, j, a) => t === T || !j || t - a[j - 1] > 0.00015);
    const rows = times.map((t) => {
      const b = pose(bones.body, t);
      const fixed = anchored[name]?.(t, n) || {};
      const step = moving ? stride(leg, p, t / T + phase) : { dx: 0, theta: 0, lift: 0, bend: 0, ...fixed };
      return solve(leg, p, pivot, b, step, contact);
    });
    for (let j = 0; j < 3; j++) {
      const timeline = keys(times, (t) => rows[times.indexOf(t)][j]);
      if (Object.keys(timeline).length) bones[names[j]] = timeline;
    }
  }
}
