import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { home } from './projects.mjs';

export const nanoBananaModel = 'gemini-nano-banana-3';
const endpoint = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const aspectRatios = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];

function readKeyBox(filename, provider) {
  if (process.platform !== 'win32') return '';
  let ciphertext;
  try {
    ciphertext = readFileSync(path.join(home, filename), 'utf8').trim();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return '';
  }
  if (!ciphertext) return '';
  const decrypt = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    '$secret = ConvertTo-SecureString -String ([Console]::In.ReadToEnd().Trim())',
    '$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)',
    'try { [Console]::Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)) }',
    'finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer); $secret.Dispose() }',
  ].join('\r\n');
  const shell = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
  const command = Buffer.from(decrypt, 'utf16le').toString('base64');
  const result = spawnSync(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', command], {
    input: ciphertext, encoding: 'utf8', timeout: 10_000, windowsHide: true, env,
  });
  if (result.status !== 0) throw new Error('无法读取本机 ' + provider + ' 密钥，请用当前 Windows 用户重新保存。');
  return result.stdout.trim();
}

export function readGeminiKey() {
  const key = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim() || readKeyBox('gemini-key.dpapi', 'Gemini');
  if (key.startsWith('sk-or-v1-')) throw new Error('需要 Google AI Studio 的 Gemini API 密钥。当前密钥属于 OpenRouter。');
  if (!key) throw new Error('未配置 Google Gemini 密钥。可运行 scripts/set-gemini-key.ps1 或设置 GEMINI_API_KEY。');
  return key;
}

export function readOpenRouterKey() {
  const key = (process.env.OPENROUTER_API_KEY || '').trim() || readKeyBox('openrouter-key.dpapi', 'OpenRouter');
  if (!key) throw new Error('未配置 OpenRouter 密钥。可运行 scripts/set-gemini-key.ps1 -Provider OpenRouter。');
  if (!key.startsWith('sk-or-v1-')) throw new Error('OpenRouter 密钥格式不匹配。');
  return key;
}

async function geminiError(response) {
  const { error } = await response.json().catch(() => ({}));
  const details = Array.isArray(error?.details) ? error.details : [];
  const reasons = details.map(detail => detail?.reason);
  const violations = details.filter(detail => detail?.['@type'] === 'type.googleapis.com/google.rpc.QuotaFailure')
    .flatMap(detail => detail.violations ?? []);
  const quotaIds = violations.map(violation => violation.quotaId).filter(id => /^[\w-]{1,120}$/.test(id ?? ''));
  const retry = details.find(detail => detail?.['@type'] === 'type.googleapis.com/google.rpc.RetryInfo')?.retryDelay;
  const delay = /^(\d+(?:\.\d+)?)s$/.exec(retry ?? '')?.[1];
  const status = /^[A-Z_]{1,60}$/.test(error?.status ?? '') ? '（' + error.status + '）' : '';
  const prefix = 'Gemini API 返回 HTTP ' + response.status + status + '。';
  if (reasons.includes('API_KEY_INVALID')) return prefix + 'Google 未接受当前 API 密钥。';
  if (reasons.includes('BILLING_DISABLED')) return prefix + '当前 Google 项目尚未开通 API 结算。';
  if (response.status !== 429) return prefix;
  const summary = quotaIds.length ? '配额项 ' + [...new Set(quotaIds)].slice(0, 3).join('、') + '。' : '';
  const zeroQuota = violations.some(violation => String(violation.quotaValue) === '0') || /\blimit:\s*0(?=\s|,|$)/i.test(error?.message ?? '');
  if (zeroQuota) return prefix + '当前项目的模型配额上限为 0。' + summary;
  return prefix + summary + (delay ? 'Google 建议等待 ' + delay + ' 秒再试。' : '请核对 Google 项目的模型配额或结算状态。');
}

export async function nanoBanana({ input, aspect = '1:1', size = '2K', decompose = false, request = fetch }) {
  const key = readGeminiKey();
  if (!aspectRatios.includes(aspect) || !['1K', '2K', '4K'].includes(size)) {
    throw new Error('请使用受支持的 Gemini 画幅和 1K、2K、4K 分辨率。');
  }
  let response;
  try {
    response = await request(endpoint, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20' },
      body: JSON.stringify({
        model: nanoBananaModel,
        input,
        ...(decompose ? { generation_config: { thinking_level: 'high' } } : {}),
        response_format: {
          type: 'image', mime_type: 'image/png', aspect_ratio: aspect, image_size: size,
          ...(decompose ? {} : { background: 'transparent' }),
        },
      }),
      signal: AbortSignal.timeout(600_000),
    });
  } catch (error) {
    throw new Error(error.name === 'TimeoutError' ? 'Gemini 请求超时。' : '无法连接 Gemini API。');
  }
  if (!response.ok) throw new Error(await geminiError(response));
  let value;
  try {
    value = await response.json();
  } catch (error) {
    throw new Error(error.name === 'TimeoutError' ? 'Gemini 响应超时。' : 'Gemini 响应无法读取。');
  }
  const images = (value.steps ?? [])
    .filter(step => step.type === 'model_output')
    .flatMap(step => step.content ?? [])
    .filter(block => block.type === 'image' && block.data)
    .map(block => Buffer.from(block.data, 'base64'));
  if (!images.length) throw new Error('Gemini 未返回图像。');
  return images;
}
