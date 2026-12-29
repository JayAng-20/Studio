/**
 * 影片合成引擎：以 WebCodecs（硬體加速）逐格解碼、繪製、編碼。
 * 剪輯、合併與燒錄字幕共用同一條管線；瀏覽器無法解碼的來源先用 ffmpeg 轉成 H.264 再處理。
 */
import type { AudioCodec, Input, InputAudioTrack, InputVideoTrack, VideoCodec } from 'mediabunny'
import { safeInput, runFFmpeg } from './ffmpeg'
import { fitRect, videoBitrate, type QualityLevel } from './plan'
import { StreamResampler, TimeStretch } from './stretch'

export type VideoContainer = 'mp4' | 'webm' | 'mov' | 'mkv'

export interface Clip {
  file: File
  start: number
  end: number
  speed: number
  /** 0–2 */
  volume: number
  rotate: 0 | 90 | 180 | 270
  flip: boolean
  /** 旋轉與翻轉之後的畫面裁切（0–1） */
  crop: { x: number; y: number; w: number; h: number } | null
  fadeIn: number
  fadeOut: number
}

export interface ComposeOptions {
  clips: Clip[]
  width: number
  height: number
  container: VideoContainer
  quality: QualityLevel
  /** 上限影格率；0 表示跟隨來源 */
  fps: number
  audio: boolean
  background?: string
  /** 每格最後疊上的內容（字幕等），時間是輸出時間 */
  overlay?: (ctx: CanvasRenderingContext2D, w: number, h: number, time: number) => void
  signal: AbortSignal
  onProgress: (p: number | null) => void
}

export interface MediaInfo {
  duration: number
  width: number
  height: number
  fps: number
  videoCodec: string | null
  audioCodec: string | null
  sampleRate: number
  channels: number
  bitrate: number
  /** 瀏覽器能不能直接解碼畫面 */
  decodable: boolean
}

export const MIME: Record<VideoContainer, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
}

export const webCodecsSupported = () =>
  typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined'

const abortError = () => new DOMException('canceled', 'AbortError')

export async function openInput(file: Blob): Promise<Input> {
  const mb = await import('mediabunny')
  return new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS })
}

/** 讀取影片資訊；讀不懂容器時回傳 null（例如 AVI、WMV） */
export async function readMediaInfo(file: Blob): Promise<MediaInfo | null> {
  let input: Input | null = null
  try {
    input = await openInput(file)
    const v = await input.getPrimaryVideoTrack()
    const a = await input.getPrimaryAudioTrack()
    if (!v && !a) return null
    const duration = await input.computeDuration()
    const stats = v ? await v.computePacketStats(120).catch(() => null) : null
    return {
      duration,
      width: v ? await v.getDisplayWidth() : 0,
      height: v ? await v.getDisplayHeight() : 0,
      fps: stats?.averagePacketRate ?? 0,
      videoCodec: v ? await v.getCodec() : null,
      audioCodec: a ? await a.getCodec() : null,
      sampleRate: a ? await a.getSampleRate() : 0,
      channels: a ? await a.getNumberOfChannels() : 0,
      bitrate: duration ? (file.size * 8) / duration : 0,
      decodable: v ? webCodecsSupported() && (await v.canDecode()) : false,
    }
  } catch (e) {
    // 讀不懂的容器（AVI、WMV）屬於預期情況，會改用 ffmpeg
    if ((e as Error)?.name !== 'UnsupportedInputFormatError') console.error(e)
    return null
  } finally {
    input?.dispose()
  }
}

/** 瀏覽器解不開的影片（AVI、WMV、ProRes、部分 HEVC）先轉成 H.264 MP4 */
export async function normalizeVideo(
  file: File,
  signal: AbortSignal,
  onProgress: (p: number | null) => void,
  duration = 0,
): Promise<File> {
  const name = safeInput(0, file.name)
  const { blobs } = await runFFmpeg({
    inputs: [{ name, data: file }],
    passes: [
      [
        ...['-i', `/in/${name}`, '-map', '0:v:0', '-map', '0:a:0?'],
        ...['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'ultrafast'],
        ...['-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '/norm.mp4'],
      ],
    ],
    outputs: [{ path: '/norm.mp4', type: 'video/mp4' }],
    duration,
    signal,
    onProgress,
  })
  return new File(blobs, file.name.replace(/\.[^.]+$/, '') + '.mp4', { type: 'video/mp4' })
}

/** 瀏覽器沒有 AAC 編碼器時（例如 Linux、Firefox）改用內建的 WebAssembly 編碼器 */
export async function ensureAudioEncoder(codec: AudioCodec) {
  const mb = await import('mediabunny')
  if (await mb.canEncodeAudio(codec)) return
  if (codec === 'aac') {
    const { registerAacEncoder } = await import('@mediabunny/aac-encoder')
    registerAacEncoder()
  }
}

export async function pickVideoCodec(
  container: VideoContainer,
  width: number,
  height: number,
): Promise<VideoCodec | null> {
  const mb = await import('mediabunny')
  const order: VideoCodec[] = container === 'webm' ? ['vp9', 'vp8', 'av1'] : ['avc', 'hevc', 'vp9']
  for (const c of order) if (await mb.canEncodeVideo(c, { width, height })) return c
  return null
}

export async function makeFormat(container: VideoContainer) {
  const mb = await import('mediabunny')
  if (container === 'webm') return new mb.WebMOutputFormat()
  if (container === 'mkv') return new mb.MkvOutputFormat()
  if (container === 'mov') return new mb.MovOutputFormat({ fastStart: 'in-memory' })
  return new mb.Mp4OutputFormat({ fastStart: 'in-memory' })
}

export async function compose(o: ComposeOptions): Promise<Blob> {
  if (!webCodecsSupported()) throw new Error('webcodecs')
  const mb = await import('mediabunny')
  const { signal } = o
  const W = Math.max(2, Math.round(o.width / 2) * 2)
  const H = Math.max(2, Math.round(o.height / 2) * 2)
  const total = o.clips.reduce((a, c) => a + (c.end - c.start) / c.speed, 0)
  const codec = await pickVideoCodec(o.container, W, H)
  if (!codec) throw new Error('no-encoder')

  const opened: Array<{
    clip: Clip
    input: Input
    video: InputVideoTrack | null
    audio: InputAudioTrack | null
  }> = []
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  let output: InstanceType<typeof mb.Output> | null = null
  const check = () => {
    if (signal.aborted) throw abortError()
  }
  try {
    let srcFps = 0
    for (const clip of o.clips) {
      check()
      let file = clip.file
      let input = await openInput(file)
      let video = await input.getPrimaryVideoTrack().catch(() => null)
      if (!video || !(await video.canDecode())) {
        input.dispose()
        file = await normalizeVideo(clip.file, signal, () => o.onProgress(null))
        input = await openInput(file)
        video = await input.getPrimaryVideoTrack()
      }
      const audio = o.audio && clip.volume > 0 ? await input.getPrimaryAudioTrack() : null
      opened.push({ clip, input, video, audio: audio && (await audio.canDecode()) ? audio : null })
      if (video) {
        const s = await video.computePacketStats(60).catch(() => null)
        srcFps = Math.max(srcFps, (s?.averagePacketRate ?? 30) * clip.speed)
      }
    }
    const fps = Math.min(o.fps || 60, Math.max(1, srcFps || 30))
    const hasAudio = opened.some((x) => x.audio)
    const audioCodec: AudioCodec = o.container === 'webm' ? 'opus' : 'aac'
    if (hasAudio) await ensureAudioEncoder(audioCodec)

    output = new mb.Output({ format: await makeFormat(o.container), target: new mb.BufferTarget() })
    const vs = new mb.CanvasSource(canvas, {
      codec,
      bitrate: videoBitrate(W, H, fps, o.quality),
      keyFrameInterval: 2,
    })
    output.addVideoTrack(vs)
    const as = hasAudio
      ? new mb.AudioSampleSource({
          codec: audioCodec,
          bitrate: o.quality >= 4 ? 192_000 : 128_000,
        })
      : null
    if (as) output.addAudioTrack(as)
    await output.start()

    const ctx = canvas.getContext('2d', { alpha: false })!
    ctx.imageSmoothingQuality = 'high'
    const minGap = 1 / fps

    const videoLoop = async () => {
      let base = 0
      let last = -Infinity
      for (const { clip, video } of opened) {
        const len = (clip.end - clip.start) / clip.speed
        if (video) {
          const sink = new mb.VideoSampleSink(video)
          for await (const sample of sink.samples(clip.start, clip.end)) {
            check()
            const local = Math.max(0, (sample.timestamp - clip.start) / clip.speed)
            const at = base + local
            if (at - last < minGap * 0.75 || local >= len) {
              sample.close()
              continue
            }
            const dw = sample.displayWidth
            const dh = sample.displayHeight
            const turned = clip.rotate % 180 !== 0
            const rw = turned ? dh : dw
            const rh = turned ? dw : dh
            const cr = clip.crop ?? { x: 0, y: 0, w: 1, h: 1 }
            const cw = cr.w * rw
            const ch = cr.h * rh
            const r = fitRect(cw, ch, W, H)
            ctx.setTransform(1, 0, 0, 1, 0, 0)
            ctx.globalAlpha = 1
            ctx.fillStyle = o.background ?? '#000'
            ctx.fillRect(0, 0, W, H)
            ctx.save()
            ctx.beginPath()
            ctx.rect(r.x, r.y, r.w, r.h)
            ctx.clip()
            if (clip.fadeIn > 0 && local < clip.fadeIn) ctx.globalAlpha = local / clip.fadeIn
            else if (clip.fadeOut > 0 && len - local < clip.fadeOut)
              ctx.globalAlpha = Math.max(0, (len - local) / clip.fadeOut)
            const s = r.w / cw
            ctx.translate(r.x + r.w / 2, r.y + r.h / 2)
            ctx.scale(s, s)
            ctx.translate(rw / 2 - (cr.x * rw + cw / 2), rh / 2 - (cr.y * rh + ch / 2))
            if (clip.flip) ctx.scale(-1, 1)
            ctx.rotate((clip.rotate * Math.PI) / 180)
            sample.draw(ctx, -dw / 2, -dh / 2, dw, dh)
            ctx.restore()
            const duration = Math.max(
              1 / 240,
              Math.min(sample.duration / clip.speed || minGap, len - local),
            )
            sample.close()
            o.overlay?.(ctx, W, H, at)
            await vs.add(at, Math.max(duration, 0.001))
            last = at
            o.onProgress(Math.min(0.99, at / total))
          }
        }
        base += len
      }
      vs.close()
    }

    const audioLoop = async () => {
      if (!as) return
      let base = 0
      for (const { clip, audio } of opened) {
        const len = (clip.end - clip.start) / clip.speed
        if (!audio) {
          await addSilence(base, len)
        } else {
          let ts: TimeStretch | null = null
          let rs: StreamResampler | null = null
          const rate = 48_000
          let written = 0
          const emit = async (planes: Float32Array[]) => {
            let n = planes[0].length
            const maxFrames = Math.round(len * rate) - written
            if (n > maxFrames) n = maxFrames
            if (n <= 0) return
            const data = new Float32Array(n * planes.length)
            planes.forEach((p, c) => {
              for (let i = 0; i < n; i++) {
                const local = (written + i) / rate
                let g = clip.volume
                if (clip.fadeIn > 0 && local < clip.fadeIn) g *= local / clip.fadeIn
                if (clip.fadeOut > 0 && len - local < clip.fadeOut)
                  g *= (len - local) / clip.fadeOut
                data[c * n + i] = Math.max(-1, Math.min(1, p[i] * g))
              }
            })
            const s = new mb.AudioSample({
              data,
              format: 'f32-planar',
              numberOfChannels: planes.length,
              sampleRate: rate,
              timestamp: base + written / rate,
            })
            try {
              await as.add(s)
            } finally {
              s.close()
            }
            written += n
          }
          let expected = clip.start
          for await (const { buffer, timestamp } of new mb.AudioBufferSink(audio).buffers(
            clip.start,
            clip.end,
          )) {
            check()
            const inRate = buffer.sampleRate
            const ch = Math.min(2, buffer.numberOfChannels)
            ts ??= new TimeStretch(ch, inRate, clip.speed)
            rs ??= new StreamResampler(inRate, rate)
            // 音軌比畫面晚開始或中間有缺口：補靜音，保持同步
            const gap = Math.round((timestamp - expected) * inRate)
            if (gap > inRate * 0.02)
              await emit(rs.push(ts.push(Array.from({ length: ch }, () => new Float32Array(gap)))))
            const from = Math.max(0, Math.round((clip.start - timestamp) * inRate))
            const to = Math.min(buffer.length, Math.round((clip.end - timestamp) * inRate))
            if (to <= from) continue
            const planes = Array.from({ length: ch }, (_, c) =>
              buffer.getChannelData(c).slice(from, to),
            )
            await emit(rs.push(ts.push(planes)))
            expected = timestamp + buffer.length / inRate
          }
          if (ts && rs) {
            await emit(rs.push(ts.flush()))
            await emit(rs.flush())
          }
          const missing = len - written / rate
          if (missing > 0.02) await addSilence(base + written / rate, missing)
        }
        base += len
      }
      as.close()
    }

    const addSilence = async (from: number, seconds: number) => {
      const rate = 48_000
      let left = Math.round(seconds * rate)
      let at = from
      while (left > 0) {
        const n = Math.min(left, rate)
        const s = new mb.AudioSample({
          data: new Float32Array(n * 2),
          format: 'f32-planar',
          numberOfChannels: 2,
          sampleRate: rate,
          timestamp: at,
        })
        await as!.add(s)
        s.close()
        left -= n
        at += n / rate
      }
    }

    await Promise.all([videoLoop(), audioLoop()])
    check()
    await output.finalize()
    const buf = (output.target as InstanceType<typeof mb.BufferTarget>).buffer
    if (!buf?.byteLength) throw new Error('empty output')
    o.onProgress(1)
    return new Blob([buf], { type: MIME[o.container] })
  } catch (e) {
    await output?.cancel().catch(() => {})
    if (signal.aborted) throw abortError()
    throw e
  } finally {
    opened.forEach((x) => x.input.dispose())
    canvas.width = canvas.height = 0
  }
}
