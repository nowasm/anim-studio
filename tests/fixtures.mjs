import { makePlan } from '../public/skill-model.js';
import { blankCatalog, catalogFor } from '../lib/catalog.mjs';

const arc = { trajectory: 'arc' };
const fixtures = [
  ['plain'],
  ['basic'],
  ['light'],
  ['hover'],
  ['long_reach'],
  ['thrower', 'single', 'bomb', { ...arc, size: 16, x: 50, y: 50 }],
  ['launcher', 'single', 'shell', arc],
  ['spray', 'direct', 'flame'],
  ['ray', 'direct', 'ray', { frames: 3, fps: 18 }],
  ['pulse', 'direct', 'blaze'],
  ['acid', 'sequence', 'acid', arc],
  ['spark', 'sequence', 'volt'],
  ['frost', 'sequence', 'frost', arc],
  ['wisp', 'sequence', 'wisp'],
];

const catalog = blankCatalog();
const presets = {};
for (const [id, mode, motif, settings] of fixtures) {
  catalog.characters.push({
    id,
    name: 'Fixture ' + id,
    groupId: 'main',
    ...(id === 'long_reach' && { videoOffsetX: 1 / 9 }),
  });
  if (mode)
    presets[id] = {
      recommended: makePlan(mode, motif, '样例', settings),
      throwOnly: id === 'thrower',
      ...(id === 'spray' && { track: Array.from({ length: 12 }, (_, i) => [i, 0, 0]) }),
    };
}
export const { characters } = catalogFor('.', catalog, presets);
