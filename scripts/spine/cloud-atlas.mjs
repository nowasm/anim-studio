import { createHash } from 'node:crypto';
import sharp from 'sharp';

// Input is a finished cloud-authored atlas with one pre-separated part
// per tile. Only rectangular atlas addressing is supported here. Never
// segment a portrait, repaint pixels or infer a missing joint from its edge.
export async function readAtlas(file, grid) {
  const {
    data: pixels,
    info: { width, height, channels },
  } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  if (channels !== 4) throw Error(file + ' 需要带透明通道的 PNG');
  if (
    !Array.isArray(grid) ||
    grid.length !== 2 ||
    !grid.every((v, i) => Number.isInteger(v) && v > 0 && v <= (i ? height : width) / 3)
  )
    throw Error('图集的列数和行数需要有效正整数');
  const [cols, rows] = grid;
  const alpha = (x, y) => pixels[(y * width + x) * 4 + 3];

  // Find an empty gutter near a nominal cell boundary. Different rows can
  // have different x origins. Reject occupied borders, never cut through ink.
  function boundary(axis, center, radius, from, to) {
    for (let j = 0; j <= radius; j++)
      for (const p of new Set([center - j, center + j])) {
        let empty = true;
        for (let n = from; n < to && empty; n++) {
          empty =
            axis === 'y' ? alpha(n, p) < 16 && alpha(n, p - 1) < 16 : alpha(p, n) < 16 && alpha(p - 1, n) < 16;
        }
        if (empty) return p;
      }
    return null;
  }
  const range = (count, size, fn) => [
    0,
    ...Array.from({ length: count - 1 }, (_, i) =>
      fn(Math.round((size * (i + 1)) / count), Math.floor((size * 0.31) / count))
    ),
    size,
  ];
  function cells(byRow) {
    const firstDim = byRow ? height : width;
    const secondDim = byRow ? width : height;
    const first = range(byRow ? rows : cols, firstDim, (p, r) =>
      boundary(byRow ? 'y' : 'x', p, r, 0, secondDim)
    );
    if (first.includes(null)) return;
    const list = [];
    for (let i = 1; i < first.length; i++) {
      const [a, b] = first.slice(i - 1, i + 1);
      const second = range(byRow ? cols : rows, secondDim, (p, r) => boundary(byRow ? 'x' : 'y', p, r, a, b));
      if (second.includes(null)) return;
      for (let j = 1; j < second.length; j++) {
        const [c, d] = second.slice(j - 1, j + 1);
        if (byRow) list.push([c, a, d, b]);
        else list[(j - 1) * cols + i - 1] = [a, c, b, d];
      }
    }
    return list;
  }
  const tiles = cells(true) ?? cells(false);
  if (!tiles) throw Error(file + ' 图集缺少透明格间距，需复核云端图集');
  function region(index) {
    if (!Number.isInteger(index) || !tiles[index]) throw Error('无效的图集编号 ' + index);
    const [x0, y0, x1, y1] = tiles[index];
    let l = x1,
      t = y1,
      r = x0,
      b = y0,
      count = 0;
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        if (alpha(x, y) < 16) continue;
        count++;
        l = Math.min(l, x);
        t = Math.min(t, y);
        r = Math.max(r, x + 1);
        b = Math.max(b, y + 1);
      }
    const w = r - l,
      h = b - t;
    if (w <= 0 || h <= 0 || count < 0.05 * w * h) throw Error(file + ' 空格或异常透明区域 ' + index);
    if (l === 0 || t === 0 || r === width || b === height) throw Error(file + ' 部件触边 ' + index);
    // Copy RGBA exactly, with no resampling. The binding plan defines the
    // final artwork scale. Keep alignment and shading editable in Spine.
    const rgba = Buffer.alloc(4 * w * h);
    for (let y = 0; y < h; y++) {
      const start = 4 * ((t + y) * width + l);
      pixels.copy(rgba, 4 * y * w, start, start + 4 * w);
    }
    return { rect: [l, t, r, b], w, h, rgba, count, digest: createHash('sha256').update(rgba).digest('hex') };
  }
  return { width, height, tiles, region };
}

// AnimStudio needs equal full canvases at import. Their transparent margins
// are discarded again when the underlying Spine atlas is built.
export async function registerTile(region, center, size = 1024) {
  const { w, h, rgba } = region;
  if (w > size || h > size) throw Error('图集区域大于登记画布');
  const l = Math.min(size - w, Math.max(0, Math.round(center[0] - w / 2)));
  const t = Math.min(size - h, Math.max(0, Math.round(center[1] - h / 2)));
  const data = Buffer.alloc(4 * size * size);
  for (let j = 0; j < h; j++) rgba.copy(data, 4 * ((j + t) * size + l), 4 * j * w, 4 * (j + 1) * w);
  return {
    image: await sharp(data, { raw: { width: size, height: size, channels: 4 } })
      .png()
      .toBuffer(),
    bounds: [l, t, l + w, t + h],
  };
}
