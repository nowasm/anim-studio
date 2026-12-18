export const loopThumbnailSize = 48
export const maxLoopFrames = 240

function foregroundDistance(a, b) {
  let difference = 0
  let count = 0
  for (let offset = 0; offset < a.length; offset += 3) {
    const ar = a[offset], ag = a[offset + 1], ab = a[offset + 2]
    const br = b[offset], bg = b[offset + 1], bb = b[offset + 2]
    const greenA = ag > 100 && ag > Math.max(ar, ab) + 42
    const greenB = bg > 100 && bg > Math.max(br, bb) + 42
    if (greenA && greenB) continue
    difference += Math.abs(ar - br) + Math.abs(ag - bg) + Math.abs(ab - bb)
    count += 3
  }
  return count ? difference / count : 0
}

export function findVideoLoop(thumbnails, fps) {
  const bytesPerFrame = loopThumbnailSize ** 2 * 3
  const count = thumbnails.length / bytesPerFrame
  if (!Number.isInteger(count) || count < 2 || count > maxLoopFrames) return { status: 'unmatched' }
  const frame = index => thumbnails.subarray(index * bytesPerFrame, (index + 1) * bytesPerFrame)
  const frames = Array.from({ length: count }, (_, index) => frame(index))
  const distance = (first, second) => foregroundDistance(frames[first], frames[second])
  const adjacent = frames.slice(1).map((_, index) => distance(index, index + 1))
  const sorted = [...adjacent].sort((a, b) => a - b)
  const typical = sorted[Math.floor(0.75 * (sorted.length - 1))]
  const seamBefore = distance(count - 1, 0)
  if (typical < 1) return { status: 'unmatched', seamBefore, seamAfter: seamBefore }
  if (seamBefore <= Math.max(4, typical * 0.8)) return { status: 'smooth', seamBefore, seamAfter: seamBefore }

  const minLength = Math.max(12, Math.ceil(fps * 0.45))
  const poseLimit = Math.max(4, typical * 0.6)
  const seamLimit = Math.min(seamBefore * 0.8, Math.max(5, typical))
  const motion = [0]
  for (const change of adjacent) motion.push(motion.at(-1) + change)
  let best

  // The matching frame at end is excluded. It represents the first pose of the next cycle.
  for (let start = 0; start + minLength < count - 1; start++) {
    for (let end = start + minLength; end < count - 1; end++) {
      const length = end - start
      if ((motion[end - 1] - motion[start]) / (length - 1) < typical * 0.45) continue
      const pose = distance(start, end)
      if (pose > poseLimit) continue
      const seam = distance(end - 1, start)
      if (seam > seamLimit) continue
      const next = distance(start + 1, end + 1)
      const previous = start > 0 ? distance(start - 1, end - 1) : pose
      if (Math.max(next, previous) > Math.max(6, typical * 0.9)) continue
      const score = seam + pose * 0.7 + next * 0.35 + previous * 0.2
      if (!best || score < best.score) best = { start, end, score, seamAfter: seam }
    }
  }
  if (!best) return { status: 'unmatched', seamBefore, seamAfter: seamBefore }
  const { start, end, seamAfter } = best
  return { status: 'trimmed', start, end, seamBefore, seamAfter }
}
