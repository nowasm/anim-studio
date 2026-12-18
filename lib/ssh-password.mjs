import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { home } from './projects.mjs';

const source = fileURLToPath(new URL('./ssh-askpass.cs', import.meta.url));


function askpassProgram() {
  if (process.platform !== 'win32') throw new Error('当前工作台的 SSH 密码登录需要 Windows。');
  const hash = createHash('sha256').update(readFileSync(source)).digest('hex').slice(0, 12);
  const runtimeDir = path.resolve(home, 'runtime');
  const executable = path.join(runtimeDir, `ssh-askpass-${hash}.exe`);
  if (existsSync(executable)) return executable;
  const framework = path.join(process.env.SystemRoot || 'C:/Windows', 'Microsoft.NET');
  const compiler = ['Framework64', 'Framework'].map(directory =>
    path.join(framework, directory, 'v4.0.30319', 'csc.exe')).find(existsSync);
  if (!compiler) throw new Error('SSH 密码登录需要 Windows 的 .NET Framework 4.x。');
  mkdirSync(runtimeDir, { recursive: true });
  const result = spawnSync(compiler, ['/nologo', '/reference:System.Security.dll', `/out:${executable}`, source], {
    timeout: 15_000, windowsHide: true, encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error('无法初始化本机 SSH 密码助手。');
  return executable;
}

function endpoint(config) {
  return JSON.stringify([config.sshHost.toLowerCase(), config.sshPort, config.sshUser]);
}

export function hasSshPassword(config) {
  return Boolean(config.sshPasswordBox?.ciphertext && config.sshPasswordBox.endpoint === endpoint(config));
}

export function protectSshPassword(config, password) {
  const input = Buffer.from(password, 'utf8');
  try {
    const result = spawnSync(askpassProgram(), ['--protect'], {
      input, encoding: 'utf8', timeout: 10_000, windowsHide: true,
    });
    const ciphertext = result.stdout?.trim();
    if (result.status !== 0 || !ciphertext || !/^[a-z0-9+/]+=*$/i.test(ciphertext)) {
      throw new Error('Windows 无法加密 SSH 密码，请检查当前 Windows 用户配置。');
    }
    return { endpoint: endpoint(config), ciphertext };
  } finally {
    input.fill(0);
  }
}

export function sshPasswordEnv(config) {
  if (!hasSshPassword(config)) throw new Error('请先为当前 SSH 主机、端口和用户名保存密码。');
  return {
    ...process.env,
    SSH_ASKPASS: askpassProgram(),
    SSH_ASKPASS_REQUIRE: 'force',
    ANIMSTUDIO_SSH_ENTROPY: config.sshPasswordBox.entropy || '',
    ANIMSTUDIO_SSH_SECRET: config.sshPasswordBox.ciphertext,
  };
}
