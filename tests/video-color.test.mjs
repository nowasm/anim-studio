import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { bt709VideoOptions, eraseVideoFrames, frameVideoReference, restoreVideoColor } from '../lib/video.mjs';
import { characters } from './fixtures.mjs';

const ffmpegPath = process.env.ANIMSTUDIO_FFMPEG || 'ffmpeg';
const available = spawnSync(ffmpegPath, ['-version'], { windowsHide: true }).status === 0;
const config = { ffmpegPath };
function ffmpeg(args, input) {
  return execFileSync(ffmpegPath, ['-hide_banner', '-y', '-loglevel', 'error', ...args], { input, windowsHide: true });
}

test('only the actor configured with an offset has room reserved on the left, without resizing the locked art', {
  skip: available ? false : 'Set ANIMSTUDIO_FFMPEG to run the video integration test',
}, async () => {
  const framed = characters.filter(c => c.videoOffsetX);
  assert.deepEqual(framed.map(c => c.id), ['long_reach']);
  const shift = framed[0].videoOffsetX;
  assert.equal(Math.round(shift * 576), 64);
  const pixels = Buffer.alloc(90 * 72 * 4);
  for (let y = 12; y < 63; y++) {
    for (let x = 16; x < 80; x++) pixels.writeUInt32BE(0x4193fbff, (90 * y + x) * 4);
  }
  const encode = () => ffmpeg(['-f', 'rawvideo', '-s', '90x72', '-pix_fmt', 'rgba', '-i', '-',
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', '-'], pixels);
  const reference = encode();
  assert.equal(await frameVideoReference(config, reference, 0), reference);
  const result = await frameVideoReference(config, reference, shift);
  const rgba = ffmpeg(['-i', '-', '-pix_fmt', 'rgba', '-f', 'rawvideo', '-'], result);
  assert.equal(rgba.length, pixels.length);
  for (let y = 0; y < 72; y++) {
    const start = y * 90 * 4;
    assert.deepEqual(rgba.subarray(start, start + 40), Buffer.alloc(40));
    assert.deepEqual(rgba.subarray(start + 40, start + 360), pixels.subarray(start, start + 320));
  }
  assert.deepEqual(reference, encode());
  pixels[(90 * 25 + 80) * 4 + 3] = 1;
  await assert.rejects(frameVideoReference(config, encode(), shift), /裁切/);
});

test('re-cut H3 videos keep the source colour matrix without changing YUV frames', {
  skip: available ? false : 'Set ANIMSTUDIO_FFMPEG to run the video integration test',
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'animstudio-color-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const originalVideoPath = join(dir, 'source.mp4');
  const videoPath = join(dir, 'untagged.mp4');
  const decode = (file, format) => ffmpeg(['-i', file, '-pix_fmt', format, '-f', 'rawvideo', '-']);
  // Use the same planes in both files. The bare rawvideo stream loses the VUI.
  const raw = Buffer.concat([Buffer.alloc(96 * 96, 166), Buffer.alloc(48 * 48, 46), Buffer.alloc(48 * 48, 33)]);
  const encode = (file, opts) => ffmpeg([
    '-f', 'rawvideo', '-s', '96x96', '-pix_fmt', 'yuv420p', '-framerate', '24', '-i', '-',
    '-c:v', 'libx264', '-qp', '9', '-g', '1', ...opts, file,
  ], Buffer.concat(Array(12).fill(raw)));
  encode(originalVideoPath, bt709VideoOptions);
  encode(videoPath, []);
  const opts = { config, originalVideoPath, videoPath, outputDir: join(dir, 'graded') };
  const result = await restoreVideoColor(opts);
  assert.equal(result.changed, true);
  assert.deepEqual(decode(result.videoPath, 'yuv420p'), decode(videoPath, 'yuv420p'));
  assert.deepEqual(decode(result.videoPath, 'rgb24'), decode(originalVideoPath, 'rgb24'));
  assert.equal((await restoreVideoColor({ ...opts, videoPath: result.videoPath })).changed, false);
  await assert.rejects(restoreVideoColor(opts), /新目录/);
  const conflict = join(dir, 'other-matrix.mp4');
  encode(conflict, ['-colorspace', 'smpte170m']);
  await assert.rejects(restoreVideoColor({ ...opts, videoPath: conflict }), /不兼容/);
  await assert.rejects(restoreVideoColor({ ...opts, originalVideoPath: videoPath }), /不兼容/);

  const edited = await eraseVideoFrames({
    config, videoPath: result.videoPath, outputDir: join(dir, 'erased'),
    anchored: false, edits: [{ frame: 2, strokes: [[4, 30, 30, 32, 32]] }],
  });
  assert.equal((await restoreVideoColor({ ...opts, videoPath: edited.videoPath })).changed, false);
  const rgb = decode(edited.videoPath, 'rgb24');
  const reference = decode(originalVideoPath, 'rgb24');
  for (const i of [0, 1, 2]) assert.ok(Math.abs(rgb[i] - reference[i]) < 5);
});
