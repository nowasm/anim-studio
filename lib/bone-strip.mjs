// A full attachment, skinned by row or by vertex. All positions in the
// binding plan are in artwork space, with y positive down. Spine weights use
// each influencing bone's local coordinates, with y positive up.
export function skinStrip(slot, bones, placement, width, height) {
  const rows = slot.mesh?.rows;
  const columns = slot.mesh?.columns ?? 6;
  function check(ok, detail) {
    if (!ok) throw new Error(slot.part + ' 的 mesh ' + detail);
  }
  check(Array.isArray(rows) && rows.length >= 2 && rows.length <= 64, '需要 2–64 行权重。');
  check(Number.isInteger(columns) && columns >= 1 && columns <= 24, '列数需要在 1–24 之间。');
  check(rows[0]?.v === 0 && rows.at(-1)?.v === 1, '须覆盖从 0 到 1 的完整贴图。');
  const indices = new Map([...bones.keys()].map((name, index) => [name, index]));
  const [left, top, right, bottom] = placement;
  const shifts = slot.mesh.columnOffsets;
  if (shifts !== undefined) {
    check(Array.isArray(shifts) && shifts.length === columns + 1 &&
      shifts.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite)),
      '的 columnOffsets 必须为每一列提供 [dx, dy]。');
    check(!rows.some(row => row.offset), '不能同时指定行偏移和列偏移。');
    check(shifts.every(([dx], i) => !i || dx - shifts[i-1][0] + (right-left)/columns > 0),
      '的列偏移不能折叠或翻转网格。');
  }
  const influences = (weights, label) => {
    const entries = Object.entries(weights ?? {});
    check(entries.length > 0 && entries.length <= 4
      && entries.every(([name, weight]) => indices.has(name) && Number.isFinite(weight) && weight > 0)
      && Math.abs(entries.reduce((n, [, w]) => n + w, 0) - 1) < 1e-6,
      label + '需要 1–4 个有效的骨骼权重，且和为 1。');
    return entries;
  };
  const weights = rows.map((row, index) => {
    check(Number.isFinite(row?.v) && (!index || row.v > rows[index-1].v)
      && Number.isFinite(row.offset ?? 0), '的 v 须递增，offset 须为有限数值。');
    // Array order is left to right in artwork space, independent of the
    // perimeter-first vertex order required by the Spine file format.
    const label = '第 ' + (index+1) + ' 行';
    if (!Array.isArray(row.weights)) {
      return Array(columns+1).fill(influences(row.weights, label));
    }
    check(row.weights.length === columns+1, label + '应包含 ' + (columns+1) + ' 个顶点的权重。');
    return row.weights.map((w, i) => influences(w, label + '第 ' + (i+1) + ' 个顶点'));
  });
  const uvs = [], vertices = [], triangles = [];
  const grid = rows.map(() => []);
  const append = (i, j) => {
    const { v, offset = 0 } = rows[j];
    const [dx, dy] = shifts?.[i] ?? [0, 0];
    const u = i / columns, x = left + u * (right-left) + offset + dx, y = top + v * (bottom-top) + dy;
    grid[j][i] = uvs.length / 2;
    uvs.push(u, v);
    vertices.push(weights[j][i].length);
    for (const [name, weight] of weights[j][i]) {
      const [bx, by] = bones.get(name).at;
      vertices.push(indices.get(name), x-bx, by-y, weight);
    }
  };
  // Spine requires the outline vertices first, in perimeter order.
  const last = rows.length - 1;
  for (let j = 0; j < last; j++) append(0, j);
  for (let i = 0; i < columns; i++) append(i, last);
  for (let j = last; j > 0; j--) append(columns, j);
  for (let i = columns; i > 0; i--) append(i, 0);
  const hull = uvs.length / 2;
  for (let j = 1; j < last; j++) for (let i = 1; i < columns; i++) append(i, j);
  for (let j = 0; j < last; j++) {
    for (let i = 0; i < columns; i++) {
      const a = grid[j][i], b = grid[j+1][i], c = grid[j+1][i+1], d = grid[j][i+1];
      triangles.push(a, b, c, a, c, d);
    }
  }
  return { type: 'mesh', width, height, hull, uvs, triangles, vertices };
}
