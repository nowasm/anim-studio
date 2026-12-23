// Separate, original H3 key poses. In local coordinates the emitter is at (0, 0)
// and +X goes outwards. Fragments are deliberately disconnected from the core.
const pigments = {
  bomb:  ['#802637', '#e74a26', '#ff9730', '#ffdc64', '#fff9cc'],
  shell: ['#92291e', '#ea5623', '#ff9d26', '#ffe463', '#ffffdb'],
  frost: ['#204874', '#3e91c9', '#78d5fa', '#bcf8ff', '#fff'],
  acid:  ['#48591a', '#87991a', '#c8e828', '#f5ff68', '#ffffcf'],
  wisp:  ['#3c571c', '#77a628', '#c9e620', '#fffc66', '#fffddc'],
  volt:  ['#183476', '#117ace', '#33cdff', '#8ef9ff', '#fff'],
};

function path(d, fill, stroke = 'none', width = 4) {
  return `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
}

function shard(motif) {
  const [ink, low, mid, high, white] = pigments[motif];
  if (motif === 'frost') return [
    path('M0 0 15-14 50-11 81 2 49 14 21 10Z', low, ink),
    path('M4-1 16-12 49-9 75 1 40 4Z', high),
    path('M4 1 39 4 47 12 20 8Z', mid),
    path('M17-11 47-8 40-3 11-5Z', white),
    path('M44 5 73 2 49 12Z', mid),
  ].join('');
  if (motif === 'acid') return [
    path('M0 1Q21-4 35-14C67-34 93-8 74 13Q60 27 38 15Q23 5 0 1Z', low, ink, 5),
    path('M5 0Q23-2 38-12C60-27 86-10 70 4Q57 17 38 9Z', mid),
    path('M32-5Q56-26 71-8Q55-11 49-2L34 1Z', high),
    path('M54-13Q63-15 68-6L59-6Z', white),
  ].join('');
  if (motif === 'wisp') return [
    path('M0 1Q12-24 37-11Q34-22 29-24Q57-24 57-6Q73-7 81-23Q82 6 50 11L57 17Q34 25 19 16Z', low, ink),
    path('M5 0Q15-16 43-6L38-17Q51-14 54-1L72-9Q61 3 39 10L48 15Q22 18 5 0Z', mid),
    path('M6 1Q18-10 38 0L48-3Q27 22 6 1Z', high),
    path('M9 0Q19-5 28 4L20 6Z', white),
  ].join('');
  if (motif === 'volt') return [
    path('M-2 4 24-17 35-8 49-24 82-17 54-12 38 8 27-1Z', mid, ink, 5),
    path('M0 3 24-14 35-5 50-21 77-17 53-15 37 4 26-5Z', white),
    path('M46-15 65 7 49 0Z', high, low, 2),
  ].join('');
  return [
    path('M0 0 29-11 81-2 39 9Z', low, ink),
    path('M4 0 31-8 74-2 34 4Z', high),
    path('M6 0 35-5 49-1 26 2Z', white),
  ].join('');
}

function center(motif) {
  const [ink, low, mid, high, white] = pigments[motif];
  if (motif === 'bomb') return [
    path('M-57 9Q-89-27-54-40Q-53-68-25-59Q-7-86 16-58Q53-67 51-33Q86-24 64 5Q89 36 49 42Q40 76 12 58Q-16 83-34 56Q-74 52-57 21Z', low, ink, 6),
    path('M-49 10Q-77-16-41-34L-45-50Q-22-47-19-35Q-21-68 8-54L18-36Q47-53 38-22Q76-18 45 6Q72 23 33 32Q45 56 11 42Q-4 63-24 40Q-58 52-49 10Z', mid),
    path('M-57-17-30-17-28-39-7-28 3-51 13-25 35-35 28-11 56-9 25 6 45 21 13 20 11 43-6 27-29 39-25 15-50 10-32 0Z', high),
    path('M-41-13-14-13-8-28 6-15 20-26 18-5 36 1 12 8 5 28-6 12-26 16-16 0Z', white),
  ].join('');
  if (motif === 'acid') return [
    path('M-40 4Q-52-20-23-20Q-8-38 14-24Q49-27 41-3Q63 16 26 23Q3 40-13 27Q-49 31-40 4Z', mid, ink),
    path('M-39 10Q-20 24 39 7Q21 29 4 24Q-22 26-39 10Z', low),
    path('M-30-7Q-13-29 23-14L3-5Z', high),
    path('M-25-11-13-17 1-15-10-9Z', white),
  ].join('');
  const spark = 'M-46-15-16-17-16-44 0-20 20-37 16-11 50-5 19 5 36 25 7 19 2 45-12 18-39 31-24 4Z';
  return path(spark, mid, low, 5) + `<g transform="scale(.75)">${path(spark, high)}</g><g transform="scale(.46)">${path(spark, white)}</g>`;
}

// Leave room for the actual projectile between the outer details. A solid
// emitter would read as a second acid droplet or disappear behind the orb.
function mouthFlash(motif, t) {
  if (motif === 'acid') {
    const drops = [[0,0,-26,1.1,.86],[37,-48,-21,.71,.63],[5,8,29,1.29,.84],[101,6,6,.71,.65],[128,68,9,.38,.38]];
    return drops.map(([x,y,a,s,h]) =>
      `<g transform="translate(${x + (202 - x) * .52 * t} ${y + (y < 0 ? -8 : 12) * t}) rotate(${a}) scale(${s * (1-.48*t)} ${h * (1-.5*t)})">${shard('acid')}</g>`
    ).join('');
  }
  const [ink, low, mid, high, white] = pigments.volt;
  return [
    path('M0 0 41-31 59-18 103-77 129-53 190-79 123-30 106-47 62 4 42-12Z', mid, ink, 5),
    path('M0 0 42-27 59-14 103-71 128-49 178-72 124-36 105-54 62-2 43-18Z', white),
    path('M103-70 124-87 115-61Z', high, low, 3),
    path('M21 9 57 15 83 52 100 31 137 74 173 77 130 94 101 57 78 79 48 34Z', mid, ink, 5),
    path('M24 11 55 18 82 58 99 37 135 79 165 78 131 88 101 50 80 72 52 29Z', white),
    path('M82 73 54 84 66 56Z', high, low, 3),
    path('M61 11 122-9 136 10 204-17 132 33 117 12Z', mid, ink, 5),
    path('M68 11 121-5 135 15 195-12 134 26 118 6Z', white),
  ].join('');
}

// Local guides for strikes. Keep the contact fixed as the short arcs, sparks
// and chunks separate, so the first pose also works as the H3 reference.
const strikeShapes = {
  pierce: ['M-108 0 -14-11 42 0 -15 11Z', [-58,-30,32,58,138]],
  guard: ['M-26-72Q-72 0-26 72L-24 36Q-47 0-24-36Z', [-157,145,192,74,-85]],
  crush: ['M-92 8 -19-3 -34-34 -6-12 2-54 17-8 48-19 33 0 91 8Z', [-170,-145,-108,-76,-41,-15]],
  slash: ['M-78 76Q-38 12 69-83L15-8 22 2 -2 7Z', [-35,-65,124,160,21]],
  ember: ['M-12 23Q-51 4-20-38L-18-15Q4-30-1-70Q43-17 14 13L5 26Z', [-155,-117,-81,-45,-14]],
};

function strikeGuide([d, angles], t) {
  const sparks = angles.map((a, i) => {
    const radius = 23 + 50*t + (i % 3)*6;
    return `<g transform="rotate(${a}) translate(${radius} 0) scale(${1-.75*t})">
      ${path('M0 0 21-5 29 0 17 5Z', '#ffcc56', '#c4561b', 3)}</g>`;
  }).join('');
  return `<g transform="translate(128 128)" opacity="${1-t*t}">${sparks}
    <g transform="scale(${Math.max(0,1-t*1.5)})">
      ${path(d, '#ffbd48', '#df5925', 5)}
      <g transform="scale(.74)">${path(d, '#fffece')}</g>
    </g></g>`;
}

export function burstShape(stage, motif, t) {
  if (stage === 'hit' && Object.hasOwn(strikeShapes, motif)) return strikeGuide(strikeShapes[motif], t);
  if (stage === 'charge') return burstShape('hit', motif, .55 * (1 - t));
  const launch = stage === 'launch';
  const [ink, low, mid, high] = pigments[motif];
  if (launch && ['acid', 'volt'].includes(motif)) {
    return `<g transform="translate(229 128) rotate(180) scale(${1 - .14*t} ${1 + .1*t})" opacity="${1 - t ** 2}">${mouthFlash(motif,t)}</g>`;
  }
  const angles = launch
    ? { shell: [-38,-16,2,23,46], frost: [-29,0,31], wisp: [-28,0,41] }[motif]
    : { bomb: [-2,39,81,127,165,204,250,309], shell: [-8,49,105,152,190,225,282,316],
      frost: [-12,48,119,179,233,283], acid: [-15,39,95,162,210,270], wisp: [-38,6,70,146,199,259], volt: [-21,48,118,184,253,301] }[motif];
  const origin = launch ? 'translate(229 128) rotate(180)' : 'translate(128 128)';
  const core = launch
    ? path('M-3 0 19-20 59-7 51 7 18 19Z', mid, low, 4) + path('M-3 0 29-9 70 0 28 10Z', high)
    : center(motif);
  const rays = angles.map((deg, i) => {
    const k = launch ? Math.abs(deg) / 55 : [0,.42,.18,.58,.04,.23,.6,.16][i];
    const length = (launch ? 199 - k * 115 : 90 - k * 43) * (1 - .7 * t);
    const x = (launch ? 8 : 12) + (launch ? 128 : 57) * t;
    const y = (motif === 'acid' ? (launch ? -1 : 1) * t * t * 19 : 0);
    const thick = (launch ? 1.6 : .98) * (1 - k * .6) * (1 - .5 * t);
    const satellite = i % 2 === 0 ? `<g transform="translate(${length * .68} ${(i % 3 === 0 ? -1 : 1) * (launch ? 42 : 26)}) scale(.21 .38)">${shard(motif)}</g>` : '';
    return `<g transform="translate(0 ${y}) rotate(${deg}) translate(${x} 0)">
      ${satellite}<g transform="scale(${length / 82} ${thick})">${shard(motif)}</g></g>`;
  }).join('');
  return `<g transform="${origin}" opacity="${1 - .96 * t * t}" stroke="${ink}">${rays}
    <g transform="scale(${Math.max(0,1 - t * 1.6)})">${core}</g></g>`;
}
