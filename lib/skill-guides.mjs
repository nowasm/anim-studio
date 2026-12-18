import sharp from 'sharp';
import { bursts, motifs } from '../public/skill-model.js';
import { burstShape } from './skill-bursts.mjs';

// Original cel-shaded silhouettes for H3 image conditioning. The same artwork is
// available as a labelled placement guide before the artist runs H3.
function shape(motif, t) {
  const cycle = Math.PI * 2 * t;
  const wave = Math.round(7 * Math.sin(cycle));
  const flick = Math.round(8 * Math.cos(cycle));
  if (motif === 'bomb') return `
    <g transform="rotate(-18,128,144)">
      <path d="M125 63 Q148 23 169 43 L189 49" fill="none" stroke="#2c1c20" stroke-width="18"/>
      <path d="M125 63 Q148 23 169 43 L189 49" fill="none" stroke="#f2ac60" stroke-width="10"/>
      <path d="M139 43l5 10m8-16 5 9m10-6 1 9" stroke="#965033" stroke-width="4"/>
      <path fill="#ffba67" stroke="#5d302b" stroke-width="4" d="m183 45 4-13 6 12 14 2-13 8-5 11-4-11-10-5z"/>
      <path fill="#79473e" d="M97 82V58l7-5h47l7 5v24h-13V69h-34v13z"/>
      <path fill="#aa7562" stroke="none" d="m102 60 6-4h38l-8 5z"/>
      <path fill="#54312e" d="M64 101 89 80 111 73H151L182 91 201 117 206 153 195 185 167 212 141 221H110L81 209 56 181 50 146 53 123Z"/>
      <path fill="#8a5041" stroke="none" d="M57 143 62 119 80 97 108 80H145L179 95 197 125 189 157 158 182 111 188 75 173Z"/>
      <path fill="#b56c4d" stroke="none" d="m70 128 9-22 25-18 32-6 26 10-22 2-6 9-24-1-19 16z"/>
      <path fill="#c74c27" stroke="none" d="M54 137Q115 105 199 130L202 160Q116 135 55 165Z"/>
      <path fill="#f47d32" stroke="none" d="M55 138Q103 110 176 126L167 150Q94 142 57 162Z"/>
      <path fill="#ffd695" stroke="none" d="m80 128 10-4 2 7-8 5zm24-20 24-12 12 3-19 5-7 8zm62 9 12 5-8 2z"/>
    </g>`;
  if (motif === 'shell') return `
    <path fill="#364050" d="M30 129 52 99 81 80H181L198 92 207 164 179 177H80L51 157Z"/>
    <path fill="#677678" stroke="none" d="M35 129 59 99 84 86H180V129Z"/>
    <path fill="#303037" stroke="none" d="M37 134 71 149 173 150 181 174H80L53 154Z"/>
    <path fill="#f1a332" d="M85 80H110L101 127 111 177H85L75 127ZM159 79H188V178H160L150 128Z"/>
    <path fill="#99502e" stroke="none" d="M81 140H100L107 174H89ZM155 138H184V174H164Z"/>
    <path fill="#625351" d="M187 85 207 77 225 77V177L209 180 187 171Z"/>
    <path fill="#ffe494" stroke="none" d="M91 86H105L102 99H85ZM164 86H183V97H161ZM58 107 64 98 79 92 75 105Z"/>
    <circle fill="#b69d73" cx="130" cy="128" r="8" stroke-width="4"/>`;
  if (motif === 'frost') return `
    <path stroke="#193952" fill="#458fab" d="M22 138 74 87 160 64 191 91 213 84 207 110 230 130 190 152 171 187 84 177Z"/>
    <g stroke="none">
      <path fill="#84d9ef" d="M30 136 78 91 158 70 132 119 81 144Z"/>
      <path fill="#4287ad" d="M29 141 132 122 168 181 85 172Z"/>
      <path fill="#dafcff" d="M31 135 81 91 153 72 93 101 76 123Z"/>
      <path fill="#a6e9fb" d="M133 119 161 74 185 99 207 91 184 118Z"/>
      <path fill="#285d87" d="M139 124 191 118 222 130 185 148 170 181Z"/>
      <path fill="#d8faff" d="M45 144 134 119 101 146 145 162Z"/>
      <path fill="#fff" opacity=".9" transform="translate(${wave*2} 0)" d="M86 132 104 102 129 93 113 105 113 116Z"/>
    </g>`;
  if (motif === 'volt') return `
    <g transform="translate(128 128) scale(${1+wave/270})">
      <path fill="#1465a0" stroke="#10264d" d="M-91-13-70-58-32-86 16-91 63-64 87-24 91 17 62 65 28 84-18 91-72 57-87 22Z"/>
      <path fill="#20c2eb" stroke="none" d="M-85-12-67-55-26-81 15-85 56-59 70-15 53 29 23 50-33 59-68 31Z"/>
      <path fill="#90f8ff" stroke="none" d="M-79-19-62-57-27-76 5-80-39-54-51-22Z"/>
      <path fill="#0b89c3" stroke="none" d="M-64 24-26 43 14 37 41 13 56-24 68-7 54 37 22 62-23 69Z"/>
      <path fill="#fff" stroke="#a3f5ff" stroke-width="3" d="M${14+wave}-79-23 ${flick}-3 2-32 71 35 ${wave-12} 9-9Z"/>
      <path stroke="#b3fbff" fill="none" stroke-width="5" d="M-74 33-54 9-33 19-10 0 M28 7 45 ${wave+15} 62-6 80-1"/>
    </g>`;
  if (motif === 'acid' || motif === 'wisp') {
    const wisp = motif === 'wisp';
    return `
    <path fill="#85971e" stroke="#313422" d="M27 127 38 91 67 72 102 70
      ${wisp ? `155 ${46+wave} 139 83 211 ${69-flick} 184 103 232 ${126+wave} 165 131 204 ${172-flick} 129 160` :
        `Q153 ${112+wave} 230 ${126+flick} Q158 ${138+wave} 129 164`}
      L97 184 61 182 35 159Z"/>
    <g stroke="none">
      <path fill="#c2e429" d="M32 127 44 96 67 78 99 75 140 ${101+wave} 204 ${125+flick} 139 137 99 160 59 161 38 145Z"/>
      <path fill="#f8fc6b" d="M46 135 46 105 68 89 89 86 121 ${108+wave} 154 ${122+flick} 111 118 99 137 71 148Z"/>
      <path fill="#fffbd1" d="M46 117 53 96 75 86 82 96 65 100 57 116Z"/>
      <circle cx="${90+wave}" cy="${102+flick}" r="6" fill="white"/>
      <path fill="#525925" d="M48 165 95 171 155 144 99 179 65 178Z"/>
    </g>`;
  }
  if (motif === 'ray') return `
    <path stroke="#226297" stroke-width="3" fill="#55daef" d="M15 128 39 119 187 ${120+wave/3} 216 114 241 125 241 131 223 141 180 135 42 136Z"/>
    <path stroke="none" fill="#f3ffff" d="M24 128 83 125 222 123 240 128 223 132 89 131Z"/>`;
  const heavy = motif === 'blaze';
  return `
    <path stroke="#782820" stroke-width="4" fill="#d6441b" d="M239 136 209 ${144+wave} 164 151 178 ${170-flick} 113 154
      ${heavy ? `52 ${183+wave} 71 152 14 ${145-flick} 62 121 24 ${77-wave} 99 93 82 68` :
        `45 ${166+wave} 79 145 15 ${119-flick} 62 114 41 ${92-wave} 102 106 82 79`}
      L147 104 135 ${83+flick} 192 105 214 119 239 122Z"/>
    <path fill="#ff8924" stroke="none" d="M238 133 203 139 151 139 157 ${154+wave} 113 141 72 ${157+wave} 85 136 36 ${127-flick} 98 120 76 ${107-wave} 130 114 107 ${95+wave} 175 113 159 101 211 122 238 124Z"/>
    <path fill="#ffdf53" stroke="none" d="M237 131 187 135 127 131 89 ${143+wave} 107 131 71 ${124-flick} 149 122 136 ${111+wave} 204 125 237 125Z"/>
    <path fill="#fff4ab" stroke="none" d="M237 130 180 132 145 ${127+wave/2} 203 126 237 126Z"/>`;
}

export function guideSvg(motif, t = 0, stage = 'main') {
  const options = stage === 'main' ? motifs : bursts[stage];
  if (!options || !Object.hasOwn(options, motif)) throw new Error('未知的特效造型。');
  const content = stage === 'main' ? shape(motif, t) : burstShape(stage, motif, t);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 256 256">
    <g stroke="#251c26" stroke-width="7" stroke-linecap="round" stroke-linejoin="round">${content}</g></svg>`);
}

export async function guidePng(motif, count = 1, stage = 'main') {
  const side = count === 1 ? 512 : 192;
  const layers = await Promise.all(Array.from({ length: count }, async (_, i) => ({
    input: await sharp(guideSvg(motif, i / count, stage)).resize(side).png().toBuffer(), left: i * side, top: 0,
  })));
  return sharp({ create: { width: side * count, height: side, channels: 4, background: '#0000' } })
    .composite(layers).png().toBuffer();
}
