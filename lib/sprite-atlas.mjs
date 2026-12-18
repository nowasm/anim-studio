import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
export const atlasResolutions = [1024, 2048, 4096]

export function planSpriteAtlas(resolution, actions) {
  if (!atlasResolutions.includes(resolution)) throw new Error('精灵图分辨率请选择 1K、2K 或 4K。')
  if (!actions.length || actions.some(action => !Number.isInteger(action.frames) || action.frames < 1)) {
    throw new Error('动作帧数无效。')
  }
  const totalFrames = actions.reduce((sum, action) => sum + action.frames, 0)
  const cols = Math.ceil(Math.sqrt(totalFrames))
  const rows = Math.ceil(totalFrames / cols)
  const tileSize = Math.floor(resolution / cols)
  let next = 0
  const layoutActions = actions.map(action => {
    const frames = Array.from({ length: action.frames }, (_, index) => {
      const slot = next++
      return { index, x: slot % cols * tileSize, y: Math.floor(slot / cols) * tileSize, width: tileSize, height: tileSize }
    })
    const layout = { id: action.id, label: action.label, fps: action.fps, frameCount: action.frames, loop: action.loop ?? action.id === 'move', frames }
    if (action.id === 'attack' && Number.isInteger(action.impactFrame)) {
      if (action.impactFrame < 0 || action.impactFrame >= action.frames) throw new Error('命中帧超出攻击序列范围。')
      layout.impactFrame = action.impactFrame
    }
    return layout
  })
  return { width: resolution, height: resolution, cols, rows, tileSize, totalFrames, actions: layoutActions }
}

export async function exportSpriteAtlas({ resolution, characterId, sequences, outputDir, ffmpeg, previewOnly = false }) {
  const layout = planSpriteAtlas(resolution, sequences.map(sequence => ({ ...sequence, frames: sequence.frames.length })))
  const dir = path.resolve(outputDir)
  const relative = file => {
    const value = path.relative(dir, file)
    if (!value || value.startsWith('..') || path.isAbsolute(value)) throw new Error('导出文件必须位于当前任务目录。')
    return value.split(path.sep).join('/')
  }
  const atlasPath = path.join(dir, 'sprite-atlas.png')
  const manifestPath = path.join(dir, 'sprite-atlas.json')
  const zipPath = path.join(dir, 'sprite-atlas.zip')
  const files = sequences.flatMap(sequence => sequence.frames)
  await mkdir(dir, { recursive: true })
  const staging = await mkdtemp(path.join(dir, '.atlas-frames-'))
  try {
    await Promise.all(files.map((file, index) => copyFile(file, path.join(staging, `frame-${String(index + 1).padStart(3, '0')}.png`))))
    await ffmpeg([
      '-framerate', '1', '-start_number', '1', '-i', path.join(staging, 'frame-%03d.png'),
      '-vf', [
        'format=rgba',
        `tile=${layout.cols}x${layout.rows}:nb_frames=${layout.totalFrames}:color=black@0.0`,
        `pad=${resolution}:${resolution}:0:0:color=black@0.0`
      ].join(','),
      '-frames:v', '1', '-threads:v', '1', '-pix_fmt', 'rgba', '-update', '1', atlasPath
    ], '生成合并精灵图')
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
  if (previewOnly) return { atlasPath, layout }

  const actions = layout.actions.map((action, index) => ({
    ...action, preview: relative(sequences[index].gifPath),
    frames: action.frames.map((frame, offset) => ({ ...frame, png: relative(sequences[index].frames[offset]) }))
  }))
  await writeFile(manifestPath, JSON.stringify({ version: 1, characterId, image: path.basename(atlasPath), ...layout, actions }, null, 2))
  const entries = [atlasPath, manifestPath, ...sequences.flatMap(sequence => [sequence.gifPath, ...sequence.frames])].map(relative)
  try {
    await run('tar', ['--format', 'zip', '-cf', zipPath, '-C', dir, ...entries], { windowsHide: true, timeout: 120_000 })
  } catch (error) {
    throw new Error(`打包合并序列帧失败。${String(error.stderr || '').trim().slice(0, 1000)}`)
  }
  return { atlasPath, manifestPath, zipPath, layout }
}
