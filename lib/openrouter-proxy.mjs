import { spawnSync } from 'node:child_process';

const settings = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
let dispatcher;

function windowsProxyValue(name) {
  const result = spawnSync('reg.exe', ['query', settings, '/v', name], {
    encoding: 'utf8', windowsHide: true, timeout: 2000,
  });
  return result.stdout?.match(new RegExp('(?:^|\\n)\\s*' + name + '\\s+REG_\\w+\\s+([^\\r\\n]+)'))?.[1].trim() ?? '';
}

function localWindowsProxy() {
  if (process.platform !== 'win32' || Number(windowsProxyValue('ProxyEnable')) !== 1) return '';
  const server = windowsProxyValue('ProxyServer');
  const target = server.includes('=') ? server.match(/(?:^|;)\s*https=([^;]+)/i)?.[1] : server;
  return /^(?:https?:\/\/)?(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/i.test(target ?? '') ? target : '';
}

export async function openRouterFetch(url, options) {
  const setting = process.env.ANIMSTUDIO_OPENROUTER_PROXY?.trim();
  if (setting === 'off') return fetch(url, options);
  const target = setting || localWindowsProxy();
  if (!target) return fetch(url, options);
  const proxy = new URL(target.includes('://') ? target : 'http://' + target);
  const { fetch: proxyFetch, ProxyAgent } = await import('undici');
  dispatcher ??= new ProxyAgent({ uri: proxy, connectTimeout: 15_000 });
  return proxyFetch(url, { ...options, dispatcher });
}
