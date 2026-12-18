import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { isIP } from 'node:net'
import { basename, dirname, join, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { sshPasswordEnv } from './ssh-password.mjs'
import { resolveSshIdentity } from './ssh-identity.mjs'
import { findVideoLoop, loopThumbnailSize, maxLoopFrames } from './video-loop.mjs'
import { planActionLoop } from './action-loop.mjs'
import { exportSpriteAtlas, planSpriteAtlas } from './sprite-atlas.mjs'

const canvas = 512
const screen = '0x00FF00'
const maxVideoBytes = 256 * 1024 * 1024
const minute = 60_000
const noUpdate = () => {}
export const defaultVideoFps = 24
export const videoFpsOptions = [24, 30]

function run(binary, args, { label, timeout = 2 * minute, input, outputFile, env, stdoutLimit = 128 * 1024 } = {}) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(binary, args, {
      shell: false,
      env,
      windowsHide: true,
      stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe']
    })
    const chunks = []
    let outputSize = 0
    let stderr = ''
    let failure
    const stop = (reason) => {
      failure ??= reason
      child.kill()
    }
    const timer = setTimeout(() => stop(new Error(`${label}超时。`)), timeout)
    timer.unref()

    let written
    if (outputFile) {
      const limitSize = new Transform({
        transform(chunk, encoding, callback) {
          outputSize += chunk.length
          if (outputSize > maxVideoBytes) {
            callback(new Error('远程视频超过 256 MB。'))
          } else {
            callback(null, chunk)
          }
        }
      })
      written = pipeline(child.stdout, limitSize, createWriteStream(outputFile, { flags: 'wx' }))
        .catch(stop)
    } else {
      child.stdout.on('data', (chunk) => {
        outputSize += chunk.length
        if (outputSize <= stdoutLimit) chunks.push(chunk)
      })
    }

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2400) })
    child.on('error', (error) => {
      failure ??= new Error(error.code === 'ENOENT'
        ? `找不到 ${binary}。请检查连接设置或本机工具路径。`
        : `${label}启动失败：${error.message}`)
    })
    child.on('close', async (code) => {
      clearTimeout(timer)
      await written
      if (failure) return reject(failure)
      if (code !== 0) {
        return reject(new Error(`${label}失败。${stderr.trim() ? ` ${stderr.trim()}` : ` 退出码 ${code}。`}`))
      }
      resolveRun(Buffer.concat(chunks))
    })
    if (input) {
      child.stdin.on('error', (error) => {
        if (error.code !== 'EPIPE') stop(error)
      })
      if (input instanceof Readable) pipeline(input, child.stdin).catch(error => {
        if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') stop(error)
      })
      else child.stdin.end(input)
    }
  })
}

function quote(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

function remotePath(value, label) {
  if (typeof value !== 'string' || !value.startsWith('/') || /[\r\n\x00]/.test(value) ||
      value.split('/').includes('..') || !value.replace(/\//g, '').trim()) {
    throw new Error(`${label}必须为 Linux 上的绝对路径。`)
  }
  return value.replace(/\/+$/, '')
}

function sshSettings(config) {
  const host = (config.sshHost ?? '').trim()
  const user = (config.sshUser ?? '').trim()
  const port = Number(config.sshPort || 22)
  const password = config.sshAuth === 'password'
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9.])?$/i.test(host) && !isIP(host)) {
    throw new Error('请输入有效的 SSH 主机名、IPv4 或 IPv6 地址。')
  }
  if (!/^[a-z_][a-z0-9_.-]*$/i.test(user)) {
    throw new Error('请输入有效的 SSH 用户名。')
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SSH 端口应为 1 到 65535。')
  }
  const args = [
    '-T', '-p', String(port), '-l', user,
    '-o', 'ConnectTimeout=12',
    '-o', 'StrictHostKeyChecking=yes', '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3', '-o', 'ClearAllForwardings=yes'
  ]
  let env
  let executable = 'ssh'
  if (password) {
    env = sshPasswordEnv(config)
    const native = join(process.env.SystemRoot || 'C:/Windows', 'System32', 'OpenSSH', 'ssh.exe')
    if (existsSync(native)) executable = native
    args.push(
      '-F', 'none', '-o', 'BatchMode=no', '-o', 'PreferredAuthentications=password',
      '-o', 'PubkeyAuthentication=no', '-o', 'NumberOfPasswordPrompts=1'
    )
  } else {
    const key = resolveSshIdentity(config.sshKeyPath)
    args.push('-o', 'BatchMode=yes')
    if (key) args.push('-o', 'IdentitiesOnly=yes', '-i', key)
  }
  args.push(host)
  return { args, env, password, executable }
}

async function ssh(settings, command, options) {
  try {
    return await run(settings.executable, [...settings.args, command], { ...options, env: settings.env })
  } catch (error) {
    if (/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(error.message)) {
      throw new Error('SSH 主机指纹已变化，请核对服务器指纹。')
    }
    if (/Host key verification failed|No .* host key is known/i.test(error.message)) {
      throw new Error('SSH 主机指纹尚未确认。请先在终端登录一次并核对服务器指纹。')
    }
    if (settings.password && /Permission denied \(/i.test(error.message)) {
      throw new Error('SSH 密码认证失败，请核对登录用户名、密码和服务器的密码登录设置。')
    }
    throw error
  }
}

async function withRemoteJob(settings, jobId, work) {
  const command = 'umask 077; root="$HOME/.cache/animstudio/jobs"; ' +
    `mkdir -p -- "$root" && mktemp -d -- "$root/animstudio-${jobId}-XXXXXXXX"`
  const output = await ssh(settings, command, { label: 'SSH 登录与远程目录初始化', timeout: 25_000 })
  const dir = remotePath(output.toString('utf8').trim().split(/\r?\n/).at(-1), '远程任务目录')
  if (!new RegExp(`/\\.cache/animstudio/jobs/animstudio-${jobId}-[a-zA-Z0-9]{8}$`).test(dir)) {
    throw new Error('远端未返回工作台建立的任务目录。')
  }
  let failure
  try {
    return await work(dir)
  } catch (error) {
    failure = error
    throw error
  } finally {
    try {
      await ssh(settings, `rm -rf -- ${quote(dir)}`, { label: '清理远程任务目录', timeout: 25_000 })
    } catch (error) {
      if (!failure) throw error
      failure.message += ` ${error.message}`
    }
  }
}

export async function testConnection(config) {
  const settings = sshSettings(config)
  const executable = config.remoteCommand ? quote(remotePath(config.remoteCommand, 'H3 启动程序')) : null
  return withRemoteJob(settings, `test-${randomUUID()}`, async () => {
    if (!executable) return 'SSH 登录成功，临时目录可正常建立和清理。填写 H3 启动程序后即可检查执行权限。'
    await ssh(settings, `test -f ${executable} && test -x ${executable}`, {
      label: '检查 H3 启动程序执行权限', timeout: 25_000
    })
    return 'SSH 登录成功，临时目录可正常管理，H3 启动程序可执行。'
  })
}

export function ffmpeg(config, args, label, options = {}) {
  return run(config.ffmpegPath || 'ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-filter_threads', '1', '-filter_complex_threads', '1', ...args
  ], { ...options, label })
}

function ffprobe(config, args, label) {
  const binary = config.ffmpegPath || 'ffmpeg'
  const probe = /^ffmpeg(?:\.exe)?$/i.test(basename(binary))
    ? basename(binary).replace(/^ffmpeg/i, 'ffprobe')
    : process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
  const executable = dirname(binary) === '.' ? probe : join(dirname(binary), probe)
  return run(executable, ['-v', 'error', ...args], { label })
}

// Frame the video input in memory. The locked PNG and the character scale stay unchanged.
export async function frameVideoReference(config, png, offsetX = 0) {
  if (!offsetX) return png
  if (!Number.isFinite(offsetX) || offsetX < 0 || offsetX >= 1 || png.toString('ascii', 1, 4) !== 'PNG') {
    throw new Error('视频原画或构图偏移无效。')
  }
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  const dx = Math.round(width * offsetX)
  if (!dx) return png
  const input = ['-f', 'image2pipe', '-c:v', 'png', '-i', 'pipe:0', '-frames:v', '1']
  const strip = await ffmpeg(config, [
    ...input, '-vf', `format=rgba,alphaextract,crop=${dx}:ih:iw-${dx}:0`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'
  ], '检查视频构图右侧留白', { input: png, stdoutLimit: dx * height })
  if (strip.length !== dx * height || strip.some(v => v !== 0)) {
    throw new Error('原画右侧透明留白不足，右移会裁切角色。')
  }
  return ffmpeg(config, [
    ...input, '-vf', `format=rgba,pad=iw+${dx}:ih:${dx}:0:color=black@0,crop=${width}:ih:0:0`,
    '-f', 'image2pipe', '-c:v', 'png', '-'
  ], '为动作预留左侧空间', { input: png, stdoutLimit: 64 * 1024 * 1024 })
}

async function fetchRemoteVideo(config, character, action, videoFps, sourceImage, videoPath, jobId, update) {
  const source = await stat(sourceImage)
  if (source.size > 64 * 1024 * 1024) throw new Error('原画 PNG 超过 64 MB。')
  const reference = await frameVideoReference(config, await readFile(sourceImage), character.videoOffsetX)
  const request = {
    version: 1,
    character: { id: character.id, name: character.name },
    action: {
      id: action.id, label: action.label,
      fps: videoFps, frames: action.frames, exportFps: action.fps
    },
    prompt: [
      '以输入的已确认原画为唯一造型和朝向基准，始终保持参考画的左前三分之四角度。',
      `目标视频帧率为 ${videoFps} FPS，保留完整动作时长。`,
      action.prompt,
      '固定机位，角色全身及道具完整入画。头、胸、胯的左向角度始终与原画一致，保留鼻口和装备的透视。画面始终只有角色、原有实体道具和均匀纯绿 RGB(0,255,0) 背景，没有新增图形或亮度变化。',
      character.hover
        ? '始终保持悬浮，原画下方始终是空白绿幕，球体下沿及原有零件轮廓清晰。动作完成后恢复第一帧的角度、高度和姿势，首尾衔接。'
        : action.id === 'move'
          ? '连续完成至少两个已经起跑的左向跑步周期。按原画的足数交替支撑，脚向右后方蹬地。保持角色在画面中的根位置和每周期的重心节奏，片头片尾延续跑步，为游戏中的右向左位移制作原地循环。'
          : '开头采用参考原画的左向预备姿势，完整演出指定动作。恢复与第一帧完全相同的站姿、脚位、视线、手和武器角度及遮挡关系，回位后只保留短暂过渡。最后一帧能直接接回第一帧。'
    ].filter(Boolean).join('\n'),
    framing: { background: '#00FF00', loop: action.loop, camera: 'locked', size: canvas }
  }

  return fetchH3Video({ config, request, reference, videoPath, jobId, update })
}

// Both producers use the installed H3 protocol, but their prompts and PNGs are independent.
export async function fetchH3Video({ config, request, reference, videoPath, jobId, update = noUpdate }) {
  if (!/^[a-zA-Z0-9-]{1,80}$/.test(jobId)) throw new Error('H3 任务编号无效。')
  const settings = sshSettings(config)
  const executable = remotePath(config.remoteCommand, 'H3 启动程序')
  await update(12, '正在建立远程任务目录')
  await withRemoteJob(settings, jobId, async jobDir => {
    const remoteImage = `${jobDir}/base.png`
    const remoteRequest = `${jobDir}/request.json`
    const remoteVideo = `${jobDir}/video.mp4`
    const upload = (path, input, label) => ssh(
      settings, `umask 077; cat > ${quote(path)}`, { label, input }
    )
    const uploads = await Promise.allSettled([
      upload(remoteImage, reference, request.kind === 'effect' ? '上传独立特效参考图' : '上传已确认的原画'),
      upload(remoteRequest, Buffer.from(JSON.stringify(request, null, 2)), '上传动作要求')
    ])
    const failed = uploads.find(result => result.status === 'rejected')
    if (failed) throw failed.reason

    await update(28, 'H3 正在远程生成视频')
    await ssh(settings, [
      `cd ${quote(jobDir)} && exec ${quote(executable)}`,
      `--input ${quote(remoteImage)} --request ${quote(remoteRequest)} --output ${quote(remoteVideo)}`
    ].join(' '), { label: '运行远程 H3 启动程序', timeout: 35 * minute })
    await update(58, '正在下载生成视频')
    await ssh(settings, `test -s ${quote(remoteVideo)} && cat -- ${quote(remoteVideo)}`, {
      label: '从远程下载视频',
      outputFile: videoPath,
      timeout: 5 * minute
    })
  })
}

export async function probeVideo(config, videoPath) {
  const buffer = await ffprobe(config, [
    '-f', 'mov', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,duration,codec_name,pix_fmt,avg_frame_rate,nb_frames,color_range,color_space,color_primaries,color_transfer:format=duration', '-of', 'json', videoPath
  ], '读取视频信息')
  const info = JSON.parse(buffer.toString())
  const {
    width, height, duration: streamDuration, codec_name: codec, pix_fmt: pixelFormat, avg_frame_rate: avgRate = '', nb_frames
  } = info.streams?.[0] ?? {}
  const duration = Number(streamDuration) || Number(info.format?.duration)
  if (!Number.isFinite(duration) || duration < 0.15 || duration > 120) {
    throw new Error('输出须为含视频轨且时长 0.15 到 120 秒的 MP4。')
  }
  if (!width || !height || Math.max(width, height) > 4096 || Math.min(width, height) < 64) {
    throw new Error('视频的宽和高应在 64 到 4096 像素之间。')
  }
  const [rateNumerator, rateDenominator] = avgRate.split('/').map(Number)
  const stream = info.streams[0]
  const color = {
    matrix: stream.color_space, range: stream.color_range,
    primaries: stream.color_primaries, transfer: stream.color_transfer
  }
  return { width, height, duration, codec, pixelFormat, color, fps: rateNumerator / rateDenominator, frameCount: Number(nb_frames) }
}

// A yuv420p rawvideo pipe carries no colour metadata. Preserve the source's
// limited-range BT.709 interpretation when encoding an H3 cut.
export const bt709VideoOptions = Object.freeze([
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'
])

function isBt709({ color }) {
  return color.matrix === 'bt709' && color.primaries === 'bt709' &&
    color.transfer === 'bt709' && color.range === 'tv'
}

function encodingColor(info) {
  return isBt709(info) ? bt709VideoOptions : []
}

// Only for YUV cuts made directly from a known, tagged H3 source. Copy the
// compressed stream and restore both H.264 VUI and MP4 colr metadata.
export async function restoreVideoColor({ config, videoPath, originalVideoPath, outputDir }) {
  const [video, source] = await Promise.all([probeVideo(config, videoPath), probeVideo(config, originalVideoPath)])
  if (isBt709(video)) return { videoPath, changed: false }
  if (!isBt709(source) || video.codec !== 'h264' || video.pixelFormat !== 'yuv420p' ||
      source.pixelFormat !== video.pixelFormat || source.width !== video.width || source.height !== video.height ||
      Object.entries(video.color).some(([key, value]) => value && value !== 'unknown' && value !== source.color[key])) {
    throw new Error('源片与剪辑片的色彩参数不兼容，不能直接补写 BT.709 标记。')
  }
  const target = resolve(outputDir, 'video-color.mp4')
  if ([videoPath, originalVideoPath].some(file => resolve(file) === target) || existsSync(target)) {
    throw new Error('请在新目录中保存校色视频。')
  }
  await mkdir(outputDir, { recursive: true })
  await ffmpeg(config, [
    '-i', videoPath, '-map', '0:v:0', '-map', '0:a?', '-c', 'copy',
    '-bsf:v', 'h264_metadata=video_full_range_flag=0:colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
    ...bt709VideoOptions, '-movflags', '+faststart+write_colr', target
  ], '恢复原视频的色彩标记')
  const result = await probeVideo(config, target)
  if (!isBt709(result) || result.fps !== video.fps || result.frameCount !== video.frameCount) {
    throw new Error('校色后的视频参数与预期不符。')
  }
  return { videoPath: target, changed: true }
}

async function anchorActionLoop({ config, videoPath, outputDir, info, loop, update }) {
  const { fps } = info
  const { start, end, transitionFrames } = loop
  const lastFrame = end - start + transitionFrames - 1
  const aligned = join(outputDir, 'video-loop.mp4')
  const reset = `setpts=N/(${fps}*TB)`
  const hasBlend = transitionFrames > 1
  const filters = [
    `[0:v:0]split=${hasBlend ? '3[motion][opening][closing]' : '2[motion][opening]'}`,
    `[motion]trim=start_frame=${start}:end_frame=${end},${reset}[body]`,
    `[opening]trim=start_frame=${start}:end_frame=${start + 1},${reset}[anchor]`,
  ]
  if (hasBlend) {
    const pad = `tpad=stop_mode=clone:stop=${transitionFrames - 2}`
    filters.push(
      '[anchor]split=2[head][bookend]',
      `[head]${pad}[repeat]`,
      `[closing]trim=start_frame=${end - 1}:end_frame=${end},${reset},${pad}[tail]`,
      `[tail][repeat]blend=all_expr='A+(B-A)*(T*${fps}+1)/${transitionFrames}':shortest=1[return]`,
    )
  }
  filters.push(hasBlend ? '[body][return][bookend]concat=n=3:v=1:a=0[v]' : '[body][anchor]concat=n=2:v=1:a=0[v]')
  const audio = `atrim=start=${(start / fps).toFixed(8)}:end=${(end / fps).toFixed(8)},` +
    `asetpts=PTS-STARTPTS,apad=pad_dur=${(transitionFrames / fps).toFixed(8)}`

  await mkdir(outputDir, { recursive: true })
  await update(90, '正在对齐动作的首尾姿势')
  await ffmpeg(config, [
    '-noautorotate', '-f', 'mov', '-i', videoPath, '-filter_complex_threads', '1', '-filter_complex', filters.join(';'),
    '-map', '[v]', '-map', '0:a:0?', '-af', audio, '-r', String(fps), '-fps_mode', 'cfr',
    '-c:v', 'libx264', '-qp', '18', '-pix_fmt', 'yuv420p', ...encodingColor(info), '-x264-params', 'aq-mode=0:mbtree=0:scenecut=0',
    '-force_key_frames', `expr:eq(n,0)+eq(n,${lastFrame})`, '-c:a', 'aac', '-movflags', '+faststart', aligned,
  ], '编码首尾姿势相同的视频')

  const checked = await probeVideo(config, aligned)
  if (checked.fps !== fps || checked.frameCount !== lastFrame + 1) throw new Error('循环处理后的视频帧率或帧数不符。')
  const checksums = await ffmpeg(config, [
    '-i', aligned, '-map', '0:v:0', '-an', '-vf', `select='eq(n,0)+eq(n,${lastFrame})'`,
    '-fps_mode', 'passthrough', '-threads:v', '1', '-f', 'framemd5', '-',
  ], '验证视频首尾帧')
  const hashes = checksums.toString().split('\n').filter(line => line.startsWith('0,')).map(line => line.split(',').at(-1).trim())
  if (hashes.length !== 2 || hashes[0] !== hashes[1]) throw new Error('编码后的视频首尾帧未能保持一致。')
  return { videoPath: aligned, videoFps: checked.fps, loop }
}

export async function repairVideoLoop({ config, videoPath, outputDir, actionId = 'move', update = noUpdate }) {
  const info = await probeVideo(config, videoPath)
  await update(82, '正在比较视频的首尾姿势')
  if (!Number.isFinite(info.fps) || info.fps <= 0 || Math.round(info.fps * info.duration) > maxLoopFrames) {
    return { videoPath, videoFps: info.fps, loop: { status: 'unmatched' } }
  }
  const size = loopThumbnailSize
  const thumbnails = await ffmpeg(config, [
    '-noautorotate', '-f', 'mov', '-i', videoPath, '-map', '0:v:0', '-an',
    '-vf', `scale=${size}:${size}:flags=area,format=rgb24`, '-fps_mode', 'passthrough',
    '-frames:v', String(maxLoopFrames + 1), '-threads:v', '1', '-f', 'rawvideo', '-'
  ], '读取循环分析帧', { stdoutLimit: (maxLoopFrames + 1) * size * size * 3 })
  if (actionId !== 'move') {
    const loop = planActionLoop(thumbnails, info.fps)
    if (loop.status === 'anchored') return anchorActionLoop({ config, videoPath, outputDir, info, loop, update })
    return { videoPath, videoFps: info.fps, loop }
  }
  const loop = findVideoLoop(thumbnails, info.fps)
  if (loop.status !== 'trimmed') return { videoPath, videoFps: info.fps, loop }

  await mkdir(outputDir, { recursive: true })
  const aligned = join(outputDir, 'video-loop.mp4')
  await update(90, '正在提取首尾相接的完整步态')
  await ffmpeg(config, [
    '-noautorotate', '-f', 'mov', '-i', videoPath, '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', `trim=start_frame=${loop.start}:end_frame=${loop.end},setpts=N/(${info.fps}*TB)`,
    '-af', `atrim=start=${(loop.start / info.fps).toFixed(8)}:end=${(loop.end / info.fps).toFixed(8)},asetpts=PTS-STARTPTS`,
    '-r', String(info.fps), '-fps_mode', 'cfr', '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', ...encodingColor(info),
    '-c:a', 'aac', '-movflags', '+faststart', aligned
  ], '编码首尾对齐的视频')
  const checked = await probeVideo(config, aligned)
  if (checked.fps !== info.fps) throw new Error('循环处理后的视频帧率与原片不符。')
  if (Number.isFinite(checked.frameCount) && checked.frameCount !== loop.end - loop.start) {
    throw new Error('循环处理后的视频帧数与所选步态不符。')
  }
  return { videoPath: aligned, videoFps: checked.fps, loop }
}

export async function readVideoFrame(config, videoPath, frame) {
  const image = await ffmpeg(config, ['-noautorotate', '-i', videoPath, '-an', '-vf', `select='eq(n,${frame})'`,
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', '-'], '读取原始视频帧', { stdoutLimit: 32 * 1024 * 1024 })
  if (!image.length) throw new Error('视频中没有这一帧。')
  return image
}

function paintStroke(mask, width, height, [radius, ...points]) {
  const stamp = (cx, cy) => {
    for (let y = Math.max(0, cy - radius); y <= Math.min(height - 1, cy + radius); y++) {
      const span = Math.floor(Math.sqrt(radius ** 2 - (y - cy) ** 2))
      mask.fill(255, y * width + Math.max(0, cx - span), y * width + Math.min(width, cx + span + 1))
    }
  }
  stamp(points[0], points[1])
  for (let i = 2; i < points.length; i += 2) {
    const x = points[i - 2], y = points[i - 1]
    const dx = points[i] - x, dy = points[i + 1] - y
    const count = Math.max(1, Math.ceil(Math.hypot(dx, dy) / Math.max(1, radius / 2)))
    for (let step = 1; step <= count; step++) stamp(Math.round(x + dx * step / count), Math.round(y + dy * step / count))
  }
}

export async function eraseVideoFrames({ config, videoPath, outputDir, edits, anchored, update = noUpdate }) {
  const info = await probeVideo(config, videoPath)
  const { fps, width, height, frameCount, duration } = info
  const count = Number.isInteger(frameCount) ? frameCount : Math.round(duration * fps)
  if (!videoFpsOptions.includes(fps) || count < 1 || count > maxLoopFrames) throw new Error('逐帧编辑适用于工作台生成的短动作视频。')
  const frames = new Map(edits.map(({ frame, strokes }) => [frame, strokes]))
  for (const [frame, strokes] of frames) {
    if (frame >= count || strokes.some(([, ...points]) => points.some((value, i) => value >= (i % 2 ? height : width)))) {
      throw new Error('有擦除笔画超出当前视频的帧数或尺寸，请重新打开逐帧编辑。')
    }
  }
  if (anchored && (frames.has(0) || frames.has(count - 1))) {
    const ends = [...(frames.get(0) || []), ...(frames.get(count - 1) || [])]
    frames.set(0, ends)
    frames.set(count - 1, ends)
  }
  function* masks() {
    const blank = Buffer.alloc(width * height)
    for (let frame = 0; frame < count; frame++) {
      const strokes = frames.get(frame)
      if (!strokes) {
        yield blank
        continue
      }
      const mask = Buffer.alloc(blank.length)
      for (const stroke of strokes) paintStroke(mask, width, height, stroke)
      yield mask
    }
  }
  await mkdir(outputDir, { recursive: true })
  await update(25, '正在擦除标记的像素')
  const target = join(outputDir, 'video.mp4')
  const size = `${width}x${height}`
  const layers = [`color=c=${screen}:s=${size}:r=${fps},format=rgba[tint]`, '[tint][1:v]alphamerge[erase]',
    '[0:v][erase]overlay=shortest=1:format=auto,' +
    (isBt709(info) ? 'scale=out_color_matrix=bt709:out_range=tv,' : '') + 'format=yuv420p[out]'].join(';')
  await ffmpeg(config, ['-noautorotate', '-i', videoPath, '-f', 'rawvideo', '-pixel_format', 'gray',
    '-video_size', size, '-framerate', String(fps), '-i', 'pipe:0', '-filter_complex', layers,
    '-map', '[out]', '-map', '0:a?', '-frames:v', String(count), '-c:v', 'libx264', '-qp', '16',
    '-g', '1', '-pix_fmt', 'yuv420p', ...encodingColor(info), '-c:a', 'copy', '-movflags', '+faststart', target,
  ], '保存逐帧擦除后的视频', { input: Readable.from(masks()) })
  await update(90, '正在核对视频帧数和帧率')
  const checked = await probeVideo(config, target)
  if (checked.frameCount !== count || checked.fps !== fps) throw new Error('擦除后的视频帧数或帧率发生了变化。')
  return { videoPath: target, videoFps: fps }
}

async function sampleVideo(config, videoPath, info, action, pattern, frameSize, anchorFrames) {
  const { width, height, duration } = info
  const stretch = (action.frames / action.fps) / duration
  const edgeDespill = [
    'format=rgba',
    `colorkey=${screen}:0.24:0.12`,
    'split=3[raw][sp][al];[sp]despill=green[dsp];[al]alphaextract,lut=y=if(gt(val\\,240)\\,255\\,0),erosion,erosion[coremask];[raw][coremask]alphamerge[core];[dsp][core]overlay=format=auto',
    `scale=${frameSize}:${frameSize}:force_original_aspect_ratio=decrease:flags=lanczos`,
    `pad=${frameSize}:${frameSize}:(ow-iw)/2:(oh-ih)/2:color=black@0.0`,
  ].join(',')
  const filters = [
    `setpts=(PTS-STARTPTS)*${stretch.toFixed(9)}`,
    `fps=${action.fps}:start_time=0:round=near`,
    edgeDespill,
    `tpad=stop_mode=clone:stop_duration=${(1 / action.fps).toFixed(6)}`
  ].join(',')
  await ffmpeg(config, [
    '-noautorotate', '-f', 'mov', '-i', videoPath, '-map', '0:v:0', '-an', '-vf', filters,
    '-frames:v', String(action.frames), '-pix_fmt', 'rgba', '-start_number', '1', pattern
  ], '抽取透明 PNG 序列帧')
  if (anchorFrames) {
    await ffmpeg(config, [
      '-noautorotate', '-f', 'mov', '-i', videoPath, '-map', '0:v:0', '-an', '-vf', edgeDespill,
      '-frames:v', '1', '-pix_fmt', 'rgba', '-update', '1', anchorFrames[0],
    ], '导出循环起始帧')
    await copyFile(anchorFrames[0], anchorFrames[1])
  }
  const scale = frameSize / Math.max(width, height)
  return { width: Math.floor(width * scale), height: Math.floor(height * scale) }
}

async function renderDemo(config, sourceImage, action, videoFps, videoPath) {
  const videoFrames = Math.round(videoFps * action.frames / action.fps)
  const phase = `2*PI*t*${videoFps}/${videoFrames}`
  const pose = {
    idle: { angle: `0.008*sin(${phase})`, x: '0', y: `-3*(1-cos(${phase}))` },
    move: { angle: `0.035*sin(${phase})`, x: `7*sin(${phase})`, y: `-16*abs(sin(${phase}))` },
    attack: { angle: `0.10*sin(${phase})`, x: `-31*pow(sin(${phase}/2),4)`, y: `-5*abs(sin(${phase}))` },
    hit: { angle: `-0.13*pow(sin(${phase}/2),6)`, x: `21*pow(sin(${phase}/2),6)`, y: '0' }
  }[action.id]
  await ffmpeg(config, [
    '-loop', '1', '-framerate', String(videoFps), '-i', sourceImage,
    '-f', 'lavfi', '-i', `color=c=${screen}:s=${canvas}x${canvas}:r=${videoFps}`,
    '-filter_complex', [
      '[0:v]scale=448:448:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,',
      `rotate=angle='${pose.angle}':ow=iw:oh=ih:fillcolor=black@0.0[art];`,
      `[1:v][art]overlay=x='(W-w)/2+${pose.x}':y='(H-h)/2+${pose.y}'`
    ].join(''),
    '-frames:v', String(videoFrames), '-an', '-c:v', 'libx264',
    '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', videoPath
  ], '生成演示视频')
}

async function verifyFrames(config, action, pattern, imageArea) {
  const sampleSize = 32 * 32
  const scaledAlpha = 'alphaextract,scale=32:32:flags=area'
  const crop = imageArea ? [
    Math.max(1, imageArea.width - 2),
    Math.max(1, imageArea.height - 2)
  ] : null
  const filter = crop ? 'crop=' + crop.join(':') + ',' + scaledAlpha : scaledAlpha
  const alpha = await ffmpeg(config, [
    '-framerate', String(action.fps), '-start_number', '1', '-i', pattern,
    '-vf', filter, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'
  ], '校验序列帧')
  if (alpha.length !== action.frames * sampleSize) {
    throw new Error(`视频未能抽取足够帧，预期 ${action.frames} 张，实得 ${Math.floor(alpha.length / sampleSize)} 张。`)
  }
  for (let frame = 0; frame < action.frames; frame++) {
    const sample = alpha.subarray(frame * sampleSize, (frame + 1) * sampleSize)
    let clear = 0
    let opaque = 0
    for (const value of sample) {
      if (value < 20) clear++
      if (value > 230) opaque++
    }
    if (clear < sampleSize * 0.06 || opaque < sampleSize * 0.01) {
      throw new Error(`第 ${frame + 1} 帧缺少透明背景或清晰主体。请检查原画和视频绿幕。`)
    }
  }
}

function validateAction(action) {
  if (!['idle', 'move', 'attack', 'hit'].includes(action.id) || !Number.isInteger(action.frames) ||
      action.frames < 2 || action.frames > 24 || !Number.isInteger(action.fps) ||
      action.fps < 1 || action.fps > 60) {
    throw new Error('动作参数或 FPS 不合法。')
  }
}

export async function runVideo({
  config, character, action, sourceImage, outputDir, jobId, videoFps = defaultVideoFps, update = noUpdate
}) {
  validateAction(action)
  if (!videoFpsOptions.includes(videoFps)) throw new Error('生成视频帧率请选择 24 FPS 或 30 FPS。')
  if (!/^[a-z0-9-]{1,80}$/i.test(jobId)) throw new Error('任务编号不合法。')
  const dir = resolve(outputDir)
  const videoPath = join(dir, 'video.mp4')
  await mkdir(dir, { recursive: true })

  if (config.mode === 'live') {
    await ffmpeg(config, ['-version'], '检查 FFmpeg')
    await ffprobe(config, ['-version'], '检查 FFprobe')
    const downloaded = join(dir, 'h3-source.mp4')
    try {
      await fetchRemoteVideo(config, character, action, videoFps, sourceImage, downloaded, jobId, update)
      const sourceInfo = await probeVideo(config, downloaded)
      await update(68, `正在准备 ${videoFps} FPS 视频预览`)
      await ffmpeg(config, [
        '-f', 'mov', '-i', downloaded, '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', `fps=${videoFps},pad=ceil(iw/2)*2:ceil(ih/2)*2:color=${screen}`,
        '-fps_mode', 'cfr', '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', ...encodingColor(sourceInfo),
        '-c:a', 'aac', '-movflags', '+faststart', videoPath
      ], `按 ${videoFps} FPS 编码预览视频`)
    } finally {
      await rm(downloaded, { force: true })
    }
  } else {
    await update(25, '正在从原画渲染演示视频')
    await renderDemo(config, sourceImage, action, videoFps, videoPath)
  }

  await update(77, '正在验证视频能否播放')
  const info = await probeVideo(config, videoPath)
  if (info.codec !== 'h264' || !['yuv420p', 'yuvj420p'].includes(info.pixelFormat) || info.fps !== videoFps) {
    throw new Error(`视频预览须为 ${videoFps} FPS 的 H.264 8 位 4:2:0 MP4。`)
  }
  await ffmpeg(config, [
    '-err_detect', 'explode', '-f', 'mov', '-i', videoPath, '-map', '0:v:0',
    '-an', '-frames:v', '1', '-f', 'null', '-'
  ], '验证视频解码')
  const preview = action.loop && (action.id !== 'move' || config.mode === 'live')
    ? await repairVideoLoop({ config, videoPath, outputDir: dir, actionId: action.id, update })
    : { videoPath, videoFps: info.fps }
  await update(96, '视频已生成，等待验收')
  return { ...preview, originalVideoPath: preview.videoPath === videoPath ? undefined : videoPath }
}

async function exportSequence({ config, action, videoPath, anchored, impactFrame, outputDir, frameSize, previewOnly }) {
  validateAction(action)
  const dir = resolve(outputDir)
  const framesDir = join(dir, 'frames')
  const pattern = join(framesDir, `${action.id}_%02d.png`)
  const frames = Array.from({ length: action.frames }, (_, i) =>
    join(framesDir, `${action.id}_${String(i + 1).padStart(2, '0')}.png`))
  const gifPath = join(dir, 'preview.gif')
  await mkdir(framesDir, { recursive: true })

  const info = await probeVideo(config, videoPath)
  const anchorFrames = anchored ? [frames[0], frames.at(-1)] : null
  const imageArea = await sampleVideo(config, videoPath, info, action, pattern, frameSize, anchorFrames)

  await verifyFrames(config, action, pattern, imageArea)
  const sequence = { id: action.id, label: action.label, fps: action.fps, loop: action.loop, frames }
  // Export stretches the full clip to a fixed frame count, regardless of playback FPS.
  if (action.id === 'attack' && Number.isInteger(impactFrame)) {
    const count = Number.isInteger(info.frameCount) ? info.frameCount : Math.round(info.duration * info.fps)
    if (impactFrame < 0 || impactFrame >= count) throw new Error('命中帧超出攻击视频范围。')
    sequence.impactFrame = Math.floor(impactFrame * action.frames / count)
  }
  if (previewOnly) return sequence

  await ffmpeg(config, [
    '-framerate', String(action.fps), '-start_number', '1', '-i', pattern, '-filter_complex',
    'split[a][b];[a]palettegen=reserve_transparent=1:stats_mode=diff[p];[b][p]paletteuse=alpha_threshold=128',
    '-loop', action.loop ? '0' : '-1', gifPath
  ], '导出 GIF 预览')
  return { ...sequence, gifPath }
}

export async function exportCharacterAtlas({ config, character, videos, resolution, fps, outputDir, update = noUpdate, previewOnly = false }) {
  const actions = character.actions.map(action => ({ ...action, fps }))
  const layout = planSpriteAtlas(resolution, actions)
  const sequences = []
  for (const [index, action] of actions.entries()) {
    await update(10 + index * 23, `正在提取${action.label}的 ${action.frames} 张透明帧`)
    sequences.push(await exportSequence({
      config, action, ...videos[action.id],
      outputDir: join(outputDir, action.id), frameSize: layout.tileSize, previewOnly,
    }))
  }
  await update(84, `正在将 ${layout.totalFrames} 张帧合并到一张精灵图`)
  const packed = await exportSpriteAtlas({
    resolution, characterId: character.id, sequences, outputDir, previewOnly,
    ffmpeg: (args, label) => ffmpeg(config, args, label),
  })
  return { ...packed, sequences }
}
