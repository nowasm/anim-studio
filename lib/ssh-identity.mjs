import { accessSync, constants, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sshDir = path.join(homedir(), '.ssh');

function stripQuotes(value) {
  const input = value.trim();
  return /^(["']).*\1$/s.test(input) ? input.slice(1, -1) : input;
}

function expandPath(input) {
  const home = homedir();
  if (/^file:/i.test(input)) return fileURLToPath(input);
  return input
    .replace(/^~(?=[\\/]|$)/, () => home)
    .replace(/^(?:%USERPROFILE%|%HOME%|\$env:USERPROFILE|\$\{env:USERPROFILE\}|\$HOME|\$\{HOME\})(?=[\\/]|$)/i, () => home);
}

function isReadableFile(file) {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function resemblesPath(input) {
  return /[\\/]|^file:|^id_[a-z0-9_-]+$|\.(?:pem|key|ppk|pub)$/i.test(input);
}

function resemblesKeyText(input) {
  return /[\r\n\0]|(?:PRIVATE|PUBLIC) KEY-----|^ssh-(?:ed25519|rsa)\s/i.test(input);
}

export function resolveSshIdentity(value = '') {
  const input = stripQuotes(value);
  if (!input) return '';
  const invalid = '请填写本机 SSH 私钥文件路径（例如 ~/.ssh/id_ed25519）。如果输入的是登录密码，请把认证方式切换为「密码」。';
  if (resemblesKeyText(input)) throw new Error(invalid);
  let expanded;
  try { expanded = expandPath(input); }
  catch { throw new Error('SSH 私钥的文件路径格式有误。'); }
  if (/\.pub$/i.test(expanded)) throw new Error('请选择对应的私钥文件。公钥文件名通常以 .pub 结尾。');
  const paths = path.isAbsolute(expanded) ? [path.resolve(expanded)]
    : path.basename(expanded) === expanded ? [path.join(sshDir, expanded), path.resolve(expanded)]
    : [path.resolve(expanded), path.resolve(homedir(), expanded)];
  const file = paths.find(isReadableFile);
  if (file) return file;
  if (resemblesPath(input)) throw new Error('本机找不到指定的 SSH 私钥文件。请检查文件位置，或留空使用默认密钥和 SSH Agent。');
  throw new Error(invalid);
}

export function hideInvalidIdentityValue(value = '') {
  const input = stripQuotes(value);
  if (!input) return false;
  if (resemblesKeyText(input)) return true;
  if (resemblesPath(input)) return false;
  try {
    resolveSshIdentity(input);
    return false;
  } catch {
    return true;
  }
}

export function localSshIdentityFiles() {
  try {
    return readdirSync(sshDir, { withFileTypes: true })
      .filter(entry => entry.isFile() && !entry.name.endsWith('.pub') && /^(?:id_[\w.-]+|.+\.(?:pem|key))$/i.test(entry.name))
      .map(entry => `~/.ssh/${entry.name}`);
  } catch {
    return [];
  }
}
