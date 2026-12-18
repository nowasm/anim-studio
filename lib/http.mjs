import { createReadStream, realpathSync, statSync } from 'node:fs';

import path from 'node:path';

export const errorWith = (status, message) => Object.assign(new Error(message), { status });

export function json(res, value, status = 200) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

export async function body(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
    throw errorWith(415, '请求必须使用 JSON。');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 40_000) throw errorWith(413, '请求内容过长。');
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw errorWith(400, 'JSON 格式有误。');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw errorWith(400, '请求格式有误。');
  return data;
}

const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.gif', 'image/gif'],
  ['.mp4', 'video/mp4'],
  ['.zip', 'application/zip'],
  ['.json', 'application/json; charset=utf-8'],
  ['.jpg', 'image/jpeg'],
  ['.webp', 'image/webp'],
]);

export function fileResponse(req, res, file, projectMedia = false, contentType) {
  let stat;
  try {
    stat = statSync(file);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw errorWith(404, '文件不存在。');
    throw error;
  }
  if (!stat.isFile()) throw errorWith(404, '文件不存在。');
  const headers = {
    'Content-Type': contentType ?? contentTypes.get(path.extname(file)) ?? 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': projectMedia ? 'private, no-store' : 'no-cache',
    'Accept-Ranges': 'bytes',
  };
  let range;
  if (req.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    const suffix = match && !match[1];
    const start = !match ? -1 : suffix ? Math.max(0, stat.size - Number(match[2])) : Number(match[1]);
    const end = match && match[2] && !suffix ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    if (start < 0 || start > end || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      return res.end();
    }
    range = { start, end };
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    headers['Content-Length'] = end - start + 1;
  }
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === 'HEAD') return res.end();
  const stream = createReadStream(file, range);
  res.on('close', () => stream.destroy());
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

export function inside(dir, relative) {
  const target = path.resolve(dir, relative);
  if (!target.startsWith(dir + path.sep)) throw errorWith(404, '文件不存在。');
  try {
    const resolved = realpathSync(target);
    if (!resolved.startsWith(realpathSync(dir) + path.sep)) throw errorWith(404, '文件不存在。');
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
  }
  return target;
}
