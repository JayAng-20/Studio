import type { TaskContext, TaskResult } from '@/stores/tasks'
import { outputName, splitExt } from '@/lib/filename'
import { formatTime } from '@/lib/format'
import { canvasToBlob } from '@/lib/image'
import {
  MIME,
  compose,
  ensureAudioEncoder,
  makeFormat,
  normalizeVideo,
  openInput,
  pickVideoCodec,
  webCodecsSupported,
  type Clip,
  type MediaInfo,
  type VideoContainer,
} from '@/lib/media/compose'
import { FFmpegError, runFFmpeg, safeInput } from '@/lib/media/ffmpeg'
import { centerCrop, limitSize, videoBitrate, type QualityLevel } from '@/lib/media/plan'
import type { ConvertTarget, EditState, VideoItem } from './store'

const abortError = () => new DOMException('canceled', 'AbortError')

export const isAudioTarget = (t: ConvertTarget): t is 'mp3' | 'm4a' | 'wav' | 'flac' =>
  t === 'mp3' || t === 'm4a' || t === 'wav' || t === 'flac'

const AUDIO_ARGS = {
  mp3: { args: ['-c:a', 'libmp3lame', '-q:a', '2'], mime: 'audio/mpeg' },
  m4a: { args: ['-c:a', 'aac', '-b:a', '192k'], mime: 'audio/mp4' },
  wav: { args: ['-c:a', 'pcm_s16le'], mime: 'audio/wav' },
  flac: { args: ['-c:a', 'flac'], mime: 'audio/flac' },
} as const

export const hasNoAudio = (e: unknown) =>
  e instanceof FFmpegError &&
  e.log.some((l) => /does not contain any stream|matches no streams/i.test(l))

export interface ConvertOptions {
  target: ConvertTarget
  remux: boolean
  quality: QualityLevel
  maxSide: number
  fps: number
  mute: boolean
}

export async function convertVideo(
  item: VideoItem,
  o: ConvertOptions,
  { signal, progress }: TaskContext,
): Promise<TaskResult> {
  const { file, info } = item
  if (isAudioTarget(o.target)) {
    const a = AUDIO_ARGS[o.target]
    const name = safeInput(0, file.name)
    const out = `/out.${o.target}`
    const { blobs } = await runFFmpeg({
      inputs: [{ name, data: file }],
      passes: [['-i', `/in/${name}`, '-map', '0:a:0', '-vn', '-map_metadata', '0', ...a.args, out]],
      outputs: [{ path: out, type: a.mime }],
      duration: info?.duration,
      signal,
      onProgress: progress,
    })
    return { blob: blobs[0], name: outputName(file.name, 'audio', o.target) }
  }
  const container: VideoContainer = o.target
  if (info && webCodecsSupported()) {
    const blob = await convertNative(file, info, container, o, signal, progress)
    if (blob) return { blob, name: outputName(file.name, 'converted', container) }
  }
  return {
    blob: await convertWithFFmpeg(file, info ?? null, container, o, signal, progress),
    name: outputName(file.name, 'converted', container),
  }
}

/** WebCodecs 轉檔；有任何軌無法處理就回傳 null，改走 ffmpeg */
async function convertNative(
  file: File,
  info: MediaInfo,
  container: VideoContainer,
  o: ConvertOptions,
  signal: AbortSignal,
  progress: (p: number | null) => void,
): Promise<Blob | null> {
  const mb = await import('mediabunny')
  const size = limitSize(info.width, info.height, o.maxSide)
  const codec = o.remux ? undefined : await pickVideoCodec(container, size.w, size.h)
  if (codec === null) return null
  await ensureAudioEncoder(container === 'webm' ? 'opus' : 'aac')
  const input = await openInput(file)
  const output = new mb.Output({
    format: await makeFormat(container),
    target: new mb.BufferTarget(),
  })
  try {
    const fps = o.fps || Math.min(60, info.fps || 30)
    const conv = await mb.Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: codec
        ? {
            codec,
            width: size.w,
            height: size.h,
            fit: 'contain',
            bitrate: videoBitrate(size.w, size.h, fps, o.quality),
            forceTranscode: true,
            ...(o.fps && info.fps > o.fps ? { frameRate: o.fps } : {}),
          }
        : {},
      audio: o.mute
        ? { discard: true }
        : codec
          ? {
              codec: container === 'webm' ? 'opus' : 'aac',
              bitrate: o.quality >= 4 ? 192_000 : 128_000,
            }
          : {},
    })
    const lost = conv.discardedTracks.some((d) => d.reason !== 'discarded_by_user')
    if (!conv.isValid || lost) return null
    conv.onProgress = (p) => progress(Math.min(0.99, p))
    const onAbort = () => void conv.cancel()
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      await conv.execute()
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
    if (signal.aborted) throw abortError()
    const buf = (output.target as InstanceType<typeof mb.BufferTarget>).buffer
    return buf?.byteLength ? new Blob([buf], { type: MIME[container] }) : null
  } catch (e) {
    if (signal.aborted) throw abortError()
    console.error(e)
    return null
  } finally {
    input.dispose()
  }
}

async function convertWithFFmpeg(
  file: File,
  info: MediaInfo | null,
  container: VideoContainer,
  o: ConvertOptions,
  signal: AbortSignal,
  onProgress: (p: number | null) => void,
): Promise<Blob> {
  const name = safeInput(0, file.name)
  const out = `/out.${container}`
  const crf = { 1: 33, 2: 28, 3: 24, 4: 20, 5: 17 }[o.quality]
  const vf = [
    o.maxSide
      ? `scale='if(gte(iw,ih),min(${o.maxSide},iw),-2)':'if(gte(iw,ih),-2,min(${o.maxSide},ih))'`
      : '',
    'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    o.fps ? `fps=${o.fps}` : '',
  ].filter(Boolean)
  const codec = o.remux
    ? ['-c', 'copy']
    : container === 'webm'
      ? [
          '-c:v',
          'libvpx',
          '-deadline',
          'realtime',
          '-cpu-used',
          '8',
          '-crf',
          '10',
          '-b:v',
          '3M',
          '-c:a',
          'libopus',
        ]
      : [
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          String(crf),
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '160k',
        ]
  const { blobs } = await runFFmpeg({
    inputs: [{ name, data: file }],
    passes: [
      [
        ...['-i', `/in/${name}`, '-map', '0:v:0'],
        ...(o.mute ? ['-an'] : ['-map', '0:a:0?']),
        ...(o.remux ? [] : ['-vf', vf.join(',')]),
        ...codec,
        ...(container === 'mp4' || container === 'mov' ? ['-movflags', '+faststart'] : []),
        out,
      ],
    ],
    outputs: [{ path: out, type: MIME[container] }],
    duration: info?.duration,
    signal,
    onProgress,
  })
  return blobs[0]
}

export const ASPECTS: Record<string, number | null> = {
  free: null,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '1:1': 1,
  '4:3': 4 / 3,
  '4:5': 4 / 5,
}

/** 編輯設定 → 裁切框（旋轉之後的 0–1 座標） */
export function editCrop(e: EditState, info: { width: number; height: number }) {
  const ratio = ASPECTS[e.aspect]
  if (!ratio) return null
  const turned = e.rotate % 180 !== 0
  const c = centerCrop(turned ? info.height : info.width, turned ? info.width : info.height, ratio)
  return { ...c, x: (1 - c.w) * e.cropX, y: (1 - c.h) * e.cropY }
}

export function editSize(e: EditState, info: { width: number; height: number }, maxSide: number) {
  const turned = e.rotate % 180 !== 0
  const w = turned ? info.height : info.width
  const h = turned ? info.width : info.height
  const c = editCrop(e, info)
  return limitSize(w * (c?.w ?? 1), h * (c?.h ?? 1), maxSide)
}

export const isTrimOnly = (e: EditState) =>
  e.rotate === 0 &&
  !e.flip &&
  e.aspect === 'free' &&
  e.speed === 1 &&
  e.volume === 1 &&
  !e.fadeIn &&
  !e.fadeOut

const toClip = (file: File, e: EditState, info: MediaInfo): Clip => ({
  file,
  start: e.start,
  end: e.end,
  speed: e.speed,
  volume: e.mute ? 0 : e.volume,
  rotate: e.rotate,
  flip: e.flip,
  crop: editCrop(e, info),
  fadeIn: e.fadeIn,
  fadeOut: e.fadeOut,
})

export async function editVideo(
  file: File,
  info: MediaInfo,
  e: EditState,
  o: { quality: QualityLevel; maxSide: number; fps: number },
  { signal, progress }: TaskContext,
): Promise<TaskResult> {
  const { w, h } = editSize(e, info, o.maxSide)
  const blob = await compose({
    clips: [toClip(file, e, info)],
    width: w,
    height: h,
    container: 'mp4',
    quality: o.quality,
    fps: o.fps,
    audio: !e.mute,
    signal,
    onProgress: progress,
  })
  return { blob, name: outputName(file.name, 'edited', 'mp4') }
}

export async function mergeVideos(
  items: VideoItem[],
  o: { quality: QualityLevel; maxSide: number; fps: number; mute: boolean },
  { signal, progress }: TaskContext,
): Promise<TaskResult> {
  const clips: Clip[] = []
  let first: MediaInfo | null = null
  for (const it of items) {
    let file = it.file
    let info = it.info ?? null
    if (!info) {
      const { readMediaInfo } = await import('@/lib/media/compose')
      file = await normalizeVideo(file, signal, () => progress(null))
      info = await readMediaInfo(file)
    }
    if (!info) throw new Error('unreadable')
    if (info.width) first ??= info
    clips.push(toClip(file, { ...DEFAULT, end: info.duration, mute: o.mute }, info))
  }
  if (!first) throw new Error('unreadable')
  const { w, h } = limitSize(first.width, first.height, o.maxSide)
  const blob = await compose({
    clips,
    width: w,
    height: h,
    container: 'mp4',
    quality: o.quality,
    fps: o.fps,
    audio: !o.mute,
    signal,
    onProgress: progress,
  })
  return { blob, name: outputName(items[0].file.name, 'merged', 'mp4') }
}

const DEFAULT: EditState = {
  start: 0,
  end: 0,
  rotate: 0,
  flip: false,
  aspect: 'free',
  cropX: 0.5,
  cropY: 0.5,
  speed: 1,
  volume: 1,
  mute: false,
  fadeIn: 0,
  fadeOut: 0,
}

/** 分割：不重新編碼，起點會對齊到前一個關鍵影格 */
export async function splitVideo(
  file: File,
  ranges: Array<{ start: number; end: number }>,
  { signal, progress }: TaskContext,
): Promise<TaskResult[]> {
  const name = safeInput(0, file.name)
  const { ext } = splitExt(file.name)
  const outExt = ['mp4', 'mov', 'webm', 'mkv', 'm4v'].includes(ext) ? ext : 'mkv'
  const mime = MIME[(outExt === 'm4v' ? 'mp4' : outExt) as VideoContainer]
  const pad = String(ranges.length).length
  const outs: TaskResult[] = []
  for (const [i, r] of ranges.entries()) {
    const path = `/part${i}.${outExt}`
    const { blobs } = await runFFmpeg({
      inputs: [{ name, data: file }],
      passes: [
        [
          ...['-ss', r.start.toFixed(3), '-i', `/in/${name}`, '-t', (r.end - r.start).toFixed(3)],
          ...['-map', '0:v:0?', '-map', '0:a?', '-c', 'copy', '-avoid_negative_ts', 'make_zero'],
          ...(outExt === 'mp4' || outExt === 'mov' || outExt === 'm4v'
            ? ['-movflags', '+faststart']
            : []),
          path,
        ],
      ],
      outputs: [{ path, type: mime }],
      signal,
    })
    outs.push({
      blob: blobs[0],
      name: outputName(file.name, `part${String(i + 1).padStart(pad, '0')}`, outExt),
    })
    progress((i + 1) / ranges.length)
  }
  return outs
}

export interface SheetOptions {
  cols: number
  rows: number
  width: number
  stamps: boolean
  header: boolean
  background: string
  format: 'jpeg' | 'png'
}

/** 每格取樣時間：平均分佈，避開片頭與片尾的黑畫面 */
export function sheetTimes(duration: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => (duration * (i + 0.5)) / count)
}

export async function contactSheet(
  src: File,
  info: MediaInfo | null,
  o: SheetOptions,
  { signal, progress }: TaskContext,
): Promise<TaskResult> {
  const mb = await import('mediabunny')
  let file = src
  let meta = info
  if (!meta?.decodable) {
    const { readMediaInfo } = await import('@/lib/media/compose')
    file = await normalizeVideo(src, signal, progress, info?.duration)
    meta = await readMediaInfo(file)
  }
  if (!meta?.width) throw new Error('unreadable')
  const input = await openInput(file)
  const canvas = document.createElement('canvas')
  try {
    const gap = Math.max(4, Math.round(o.width / 160))
    const cw = Math.floor((o.width - gap * (o.cols + 1)) / o.cols)
    const ch = Math.round((cw * meta.height) / meta.width)
    const headH = o.header ? Math.round(o.width * 0.05) : 0
    canvas.width = o.width
    canvas.height = headH + gap + o.rows * (ch + gap)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = o.background
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    const n = parseInt(o.background.slice(1), 16)
    const dark = ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 140
    const font = (px: number, w = 600) =>
      `${w} ${px}px "Inter Variable", "PingFang TC", "Noto Sans TC Variable", sans-serif`
    if (o.header) {
      const px = Math.round(headH * 0.36)
      ctx.font = font(px)
      await document.fonts.load(ctx.font, src.name).catch(() => {})
      ctx.fillStyle = dark ? '#fff' : '#14161c'
      ctx.textBaseline = 'middle'
      const line = `${meta.width} × ${meta.height}   ${formatTime(meta.duration)}`
      ctx.textAlign = 'right'
      ctx.font = font(Math.round(px * 0.8), 500)
      const right = ctx.measureText(line).width
      ctx.globalAlpha = 0.75
      ctx.fillText(line, o.width - gap * 2, gap + headH / 2)
      ctx.globalAlpha = 1
      ctx.textAlign = 'left'
      ctx.font = font(px)
      let title = src.name
      const room = o.width - gap * 6 - right
      while (title.length > 4 && ctx.measureText(title).width > room)
        title = `${title.slice(0, -2)}…`
      ctx.fillText(title, gap * 2, gap + headH / 2)
    }
    const track = (await input.getPrimaryVideoTrack())!
    const times = sheetTimes(meta.duration, o.cols * o.rows)
    const first = await track.getFirstTimestamp()
    let i = 0
    const sink = new mb.CanvasSink(track, { width: cw, height: ch, fit: 'contain', poolSize: 2 })
    for await (const f of sink.canvasesAtTimestamps(times.map((x) => x + first))) {
      if (signal.aborted) throw abortError()
      const x = gap + (i % o.cols) * (cw + gap)
      const y = headH + gap + Math.floor(i / o.cols) * (ch + gap)
      if (f) {
        ctx.save()
        ctx.beginPath()
        ctx.roundRect(x, y, cw, ch, Math.max(3, gap * 0.8))
        ctx.clip()
        ctx.drawImage(f.canvas, x, y, cw, ch)
        ctx.restore()
      }
      if (o.stamps) {
        const px = Math.max(10, Math.round(cw * 0.055))
        ctx.font = font(px)
        ctx.textAlign = 'right'
        ctx.textBaseline = 'middle'
        const s = formatTime(times[i])
        const w = ctx.measureText(s).width + px
        const bx = x + cw - w - px * 0.5
        const by = y + ch - px * 2.1
        ctx.fillStyle = 'rgba(0,0,0,.66)'
        ctx.beginPath()
        ctx.roundRect(bx, by, w, px * 1.6, px * 0.4)
        ctx.fill()
        ctx.fillStyle = '#fff'
        ctx.fillText(s, bx + w - px * 0.5, by + px * 0.84)
      }
      i++
      progress(i / times.length)
    }
    const blob = await canvasToBlob(
      canvas,
      `image/${o.format}`,
      o.format === 'jpeg' ? 0.92 : undefined,
    )
    return { blob, name: outputName(src.name, 'sheet', o.format === 'jpeg' ? 'jpg' : 'png') }
  } finally {
    input.dispose()
    canvas.width = canvas.height = 0
  }
}

/** 精準分割：逐段重新編碼 */
export async function splitExact(
  file: File,
  info: MediaInfo,
  ranges: Array<{ start: number; end: number }>,
  quality: QualityLevel,
  { signal, progress }: TaskContext,
): Promise<TaskResult[]> {
  const pad = String(ranges.length).length
  const outs: TaskResult[] = []
  for (const [i, r] of ranges.entries()) {
    const res = await editVideo(
      file,
      info,
      { ...DEFAULT, ...r },
      { quality, maxSide: 0, fps: 0 },
      { signal, progress: (p) => progress(p === null ? null : (i + p) / ranges.length) },
    )
    outs.push({
      blob: res.blob,
      name: outputName(file.name, `part${String(i + 1).padStart(pad, '0')}`, 'mp4'),
    })
  }
  return outs
}
