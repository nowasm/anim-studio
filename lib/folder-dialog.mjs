import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { check } from './catalog.mjs';

const execute = promisify(execFile);
// No request data is interpolated into PowerShell. Only an explicit click in
// the local workbench launches the native picker. Paths can also be pasted.
const script = [
  '$ErrorActionPreference = "Stop"',
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()',
  'Add-Type -AssemblyName System.Windows.Forms',
  '$picker = New-Object System.Windows.Forms.FolderBrowserDialog',
  '$picker.Description = "AnimStudio"',
  '$owner = New-Object System.Windows.Forms.Form',
  '$owner.TopMost = $true',
  'try { if ($picker.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Write($picker.SelectedPath) } }',
  'finally { $picker.Dispose(); $owner.Dispose() }',
].join('\r\n');
let picking = false;
export async function chooseFolder() {
  check(process.platform === 'win32', '请粘贴项目文件夹的完整路径。');
  check(!picking, '选择窗口已经打开。', 409);
  picking = true;
  try {
    const shell = path.join(
      process.env.SystemRoot || 'C:/Windows',
      'System32/WindowsPowerShell/v1.0/powershell.exe'
    );
    const { stdout } = await execute(shell, ['-STA', '-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 180000,
      encoding: 'utf8',
    });
    return stdout.trim();
  } catch {
    check(false, '未能选择文件夹，请直接粘贴路径。');
  } finally {
    picking = false;
  }
}
