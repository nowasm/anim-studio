import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readJson } from './catalog.mjs';
import { settingsFile, studioDir } from './projects.mjs';

// A standalone bone command pins its directory before importing bone-workflow.
// The HTTP server always passes its project's own data folder when reading.
export const agentDataDir = process.env.ANIMSTUDIO_DATA_DIR && path.resolve(process.env.ANIMSTUDIO_DATA_DIR);
export const bone2dDir = path.resolve(
  process.env.ANIMSTUDIO_BONE2D_DIR ||
    readJson(settingsFile, {}).bone2dDir ||
    path.join(studioDir, '..', 'Bone-2D')
);
export const bone2dCli = path.join(bone2dDir, 'dist-cli', 'bone2d.js');
export const agentMediaDir = agentDataDir && path.join(agentDataDir, 'media');
export const agentStateDir = agentDataDir && path.join(agentDataDir, 'agent');

export function readBoneWorkflow(id, dataDir = agentDataDir) {
  if (!dataDir) throw new Error('请先打开项目。');
  try {
    return JSON.parse(readFileSync(path.join(dataDir, 'agent', id + '.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { history: [] };
    throw error;
  }
}

export function workflowStatus(characters, dataDir) {
  return {
    bone2dAvailable: existsSync(bone2dCli),
    bone: Object.fromEntries(characters.map(({ id }) => [id, readBoneWorkflow(id, dataDir)])),
  };
}

export function agentMediaUrl(run, name) {
  return '/media/' + run + '/' + encodeURIComponent(name);
}
