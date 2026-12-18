import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { readAtlas, registerTile } from './cloud-atlas.mjs';
import { perform, geometry } from './perform.mjs';

const digest = (b) => createHash('sha256').update(b).digest('hex');
const encode = (v) => JSON.stringify(v, null, 2) + '\n';

// A recipe addresses the original cloud sheet by cell number, starting at 0.
// An independent replacement is named by its sheet basename instead.
// "parts" order is back to front, so the first repeated cell owns the texture.
export async function build(dir) {
  const load = (f) => readFile(path.join(dir, f));
  const save = (f, bytes) => writeFile(path.join(dir, f), bytes);
  const recipe = JSON.parse((await load('recipe.json')).toString().replace(/^\uFEFF/, ''));
  const entries = new Map();
  const manifest = [],
    images = new Map(),
    metrics = {};
  const sources = {};
  for (const [name, key, rect] of recipe.parts) {
    if (!/^[a-z][a-z0-9_]*$/.test(name) || images.has(name)) throw Error('Invalid slot ' + name);
    const [sheet, index] = Number.isInteger(key) ? ['kit', key] : typeof key === 'string' ? [key, 0] : key;
    if (typeof sheet !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(sheet)) throw Error('Invalid sheet name');
    if (!entries.has(sheet)) {
      const file = sheet + '.png';
      const grid = recipe.grids?.[sheet] ?? (sheet === 'kit' ? [3, 2] : [1, 1]);
      const atlas = await readAtlas(path.join(dir, file), grid);
      entries.set(sheet, atlas);
      sources[sheet] = {
        grid,
        file,
        width: atlas.width,
        height: atlas.height,
        sha256: digest(await load(file)),
      };
    }
    const region = entries.get(sheet).region(index);
    images.set(name, region);
    const [l, t, r, b] = rect;
    const { image, bounds } = await registerTile(region, [(l + r) / 2, (t + b) / 2]);
    const file = 'cloud/' + name + '.png';
    const description = recipe.labels?.[name] ?? name;
    manifest.push({ name, file, description });
    metrics[name] = {
      file,
      w: 1024,
      h: 1024,
      ext: bounds,
      sha256: digest(image),
      atlas: sheet,
      index,
      pixels: region.count,
      rect: region.rect,
      rgba: region.digest,
    };
    images.get(name).image = image;
  }
  const plan = perform(recipe, images);
  await mkdir(path.join(dir, 'cloud'), { recursive: true });
  await Promise.all(manifest.map(({ file, name }) => save(file, images.get(name).image)));
  for (const [name, data] of Object.entries({
    sources,
    measurements: metrics,
    parts: manifest,
    rig: plan,
    stride: geometry(recipe),
  }))
    await save(name + '.json', encode(data));
  return { id: recipe.id, slots: manifest.length, bones: plan.bones.length, impact: plan.impactTime };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length < 3) throw Error('node scripts/spine/build.mjs <角色素材目录> [...]');
  for (const dir of process.argv.slice(2)) console.log(await build(path.resolve(dir)));
}
