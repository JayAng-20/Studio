import type { TaskContext, TaskResult } from '@/stores/tasks'
import { outputName } from '@/lib/filename'
import { compose, normalizeVideo, openInput, readMediaInfo } from '@/lib/media/compose'
import { limitSize, type QualityLevel } from '@/lib/media/plan'
import { activeAt, drawSubtitle, fontOf, type Cue, type Style } from './lib'

export const PEAKS_PER_SEC = 100

/** 串流讀取整段聲音的峰值，長影片也不必把 PCM 全放進記憶體 */
export async function streamPeaks(
  file: File,
  signal: AbortSignal,
  onProgress: (p: number) => void,
): Promise<Float32Array | null> {
  const mb = await import('mediabunny')
  let input
  try {
    input = await openInput(file)
    const track = await input.getPrimaryAudioTrack()
    if (!track) return null
    if (!(await track.canDecode())) throw new Error('undecodable')
    const duration = await input.computeDuration()
    const out = new Float32Array(Math.ceil(duration * PEAKS_PER_SEC) + 1)
    let last = 0
    for await (const { buffer, timestamp } of new mb.AudioBufferSink(track).buffers()) {
      if (signal.aborted) throw new DOMException('canceled', 'AbortError')
      const step = buffer.sampleRate / PEAKS_PER_SEC
      const d = buffer.getChannelData(0)
      for (let i = 0; i < d.length; i += 2) {
        const k = Math.floor(timestamp * PEAKS_PER_SEC + i / step)
        const v = d[i] < 0 ? -d[i] : d[i]
        if (k >= 0 && v > out[k]) out[k] = v
      }
      if (performance.now() - last > 120) {
        last = performance.now()
        onProgress(Math.min(1, timestamp / duration))
        await new Promise((r) => setTimeout(r))
      }
    }
    return out
  } catch (e) {
    if (signal.aborted) throw e
    // 瀏覽器讀不懂的容器或編碼：改用 ffmpeg 解碼
    const { decodeFile } = await import('@/features/audio/engine')
    const { peaks } = await import('@/features/audio/lib')
    return peaks(await decodeFile(file, signal), PEAKS_PER_SEC)
  } finally {
    input?.dispose()
  }
}

/** 把字幕燒進畫面 */
export async function burnIn(
  src: File,
  cues: Cue[],
  style: Style,
  o: { quality: QualityLevel; maxSide: number },
  { signal, progress }: TaskContext,
): Promise<TaskResult> {
  let file = src
  let info = await readMediaInfo(file)
  if (!info?.decodable) {
    file = await normalizeVideo(src, signal, progress, info?.duration)
    info = await readMediaInfo(file)
  }
  if (!info?.width) throw new Error('unreadable')
  const { w, h } = limitSize(info.width, info.height, o.maxSide)
  // 中文字型依字元分段載入：先把會用到的字全部載進來，避免缺字
  await document.fonts.load(fontOf(style, h), cues.map((c) => c.text).join(''))
  const blob = await compose({
    clips: [
      {
        file,
        start: 0,
        end: info.duration,
        speed: 1,
        volume: 1,
        rotate: 0,
        flip: false,
        crop: null,
        fadeIn: 0,
        fadeOut: 0,
      },
    ],
    width: w,
    height: h,
    container: 'mp4',
    quality: o.quality,
    fps: 0,
    audio: true,
    overlay: (ctx, cw, ch, t) => drawSubtitle(ctx, cw, ch, activeAt(cues, t), style),
    signal,
    onProgress: progress,
  })
  return { blob, name: outputName(src.name, 'subtitled', 'mp4') }
}
