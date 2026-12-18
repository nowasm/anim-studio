import { loopThumbnailSize, maxLoopFrames } from './video-loop.mjs'

const pixelsPerFrame = loopThumbnailSize ** 2
const bytesPerFrame = pixelsPerFrame * 3

function isGreen(frame, offset) {
  const red = frame[offset]
  const green = frame[offset + 1]
  const blue = frame[offset + 2]
  return green > 100 && green > Math.max(red, blue) + 42
}

function comparePoses(a, b) {
  let differences = 0
  let silhouetteChanges = 0
  let foreground = 0
  for (let offset = 0; offset < bytesPerFrame; offset += 3) {
    const greenA = isGreen(a, offset)
    const greenB = isGreen(b, offset)
    if (greenA && greenB) continue
    foreground++
    if (greenA !== greenB) silhouetteChanges++
    differences += Math.abs(a[offset] - b[offset]) + Math.abs(a[offset + 1] - b[offset + 1])
      + Math.abs(a[offset + 2] - b[offset + 2])
  }
  if (foreground < 16 || foreground > pixelsPerFrame * 0.93) {
    return { color: Infinity, silhouette: Infinity }
  }
  return { color: differences / (foreground * 3), silhouette: silhouetteChanges / foreground }
}

export function planActionLoop(thumbnails, fps) {
  const count = thumbnails.length / bytesPerFrame
  if (!Number.isInteger(count) || count < 2 || count > maxLoopFrames || !Number.isFinite(fps) || fps <= 0) {
    return { status: 'unmatched' }
  }
  const frame = index => thumbnails.subarray(index * bytesPerFrame, (index + 1) * bytesPerFrame)
  const compare = (a, b) => comparePoses(frame(a), frame(b))
  const terminal = compare(0, count - 1)
  if (!Number.isFinite(terminal.color)) return { status: 'unmatched' }
  const anchored = (start, end, transitionFrames) => ({
    status: 'anchored', start, end, transitionFrames, seamBefore: terminal.color, seamAfter: 0,
  })

  // A brief closing hold on the opening pose is enough when the whole action already returns to it.
  if (terminal.color <= 4 && terminal.silhouette <= 0.025) return anchored(0, count, 1)

  // Match only within a short, steady opening or closing hold so the action itself stays intact.
  const maxHold = Math.min(Math.floor(count * 0.12), Math.ceil(fps * 0.2))
  const stable = ({ color, silhouette }) => color <= 5 && silhouette <= 0.04
  const starts = [0]
  const ends = [count]
  for (let offset = 1; offset <= maxHold; offset++) {
    if (!stable(compare(0, offset))) break
    starts.push(offset)
  }
  for (let offset = 1; offset <= maxHold; offset++) {
    if (!stable(compare(count - 1 - offset, count - 1))) break
    ends.push(count - offset)
  }

  let best
  for (const start of starts) {
    for (const end of ends) {
      const pose = compare(start, end - 1)
      if (pose.color > 10 || pose.silhouette > 0.065) continue
      const score = pose.color + 60 * pose.silhouette + 0.5 * (start + count - end)
      if (!best || score < best.score) best = { start, end, pose, score }
    }
  }
  if (!best) return { status: 'unmatched', seamBefore: terminal.color, seamAfter: terminal.color }

  const transitionFrames = best.pose.color <= 4 && best.pose.silhouette <= 0.025
    ? 1
    : Math.min(5, Math.max(2, Math.ceil(fps * 0.1)))
  return anchored(best.start, best.end, transitionFrames)
}
