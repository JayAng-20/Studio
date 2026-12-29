import type { TaskContext, TaskResult } from '@/stores/tasks'
import { outputName } from '@/lib/filename'
import { probeWithFFmpeg, runFFmpeg, safeInput } from '@/lib/media/ffmpeg'
import { parseDuration, parseFFMetadata, parseLoudnorm } from '@/lib/media/probe'
import {
  AUDIO_MIME,
  TAG_KEYS,
  buildFilters,
  canCover,
  encodeArgs,
  outputRate,
  pickTags,
  renderWav,
  tagArgs,
  type AudioFormat,
  type Effects,
  type Region,
  type Tags,
} from './lib'

/** 解碼成 PCM；瀏覽器不支援的格式（WMA、AIFF、影片容器…）先用 ffmpeg 轉成 WAV */
export async function decodeFile(file: File, signal?: AbortSignal): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, 1, 48000)
  try {
    return await ctx.decodeAudioData(await file.arrayBuffer())
  } catch {
    const name = safeInput(0, file.name)
    const { blobs } = await runFFmpeg({
      inputs: [{ name, data: file }],
      passes: [
        [
          '-i',
          `/in/${name}`,
          '-map',
          '0:a:0',
          '-vn',
          '-ac',
          '2',
          '-ar',
          '48000',
          '-c:a',
          'pcm_f32le',
          '/d.wav',
        ],
      ],
      outputs: [{ path: '/d.wav', type: 'audio/wav' }],
      signal,
    })
    return await ctx.decodeAudioData(await blobs[0].arrayBuffer())
  }
}

export interface OutputOptions {
  format: AudioFormat
  kbps: number
  effects: Effects
}

/** 濾鏡＋編碼；響度採兩段式（先量測、再套用），比單次更準 */
async function process(
  input: Blob,
  inputName: string,
  meta: File,
  rate: number,
  duration: number,
  o: OutputOptions,
  { signal, progress }: TaskContext,
): Promise<Blob> {
  const src = safeInput(0, inputName)
  const org = safeInput(1, meta.name)
  const two = o.effects.loudness !== 0
  let measured = null
  if (two) {
    const r = await runFFmpeg({
      inputs: [{ name: src, data: input }],
      passes: [
        [
          '-i',
          `/in/${src}`,
          '-map',
          '0:a:0',
          '-af',
          buildFilters(o.effects).join(','),
          '-t',
          '86400',
          '-c:a',
          'pcm_s16le',
          '-ar',
          '8000',
          '-ac',
          '1',
          '/m.wav',
        ],
      ],
      outputs: [{ path: '/m.wav', type: 'audio/wav' }],
      duration: duration / o.effects.speed,
      signal,
      onProgress: (p) => progress(p === null ? null : p * 0.5),
    })
    measured = parseLoudnorm(r.log)
  }
  const af = buildFilters(o.effects, measured)
  const ar = outputRate(o.format, rate, two)
  const out = `/out.${o.format}`
  const { blobs } = await runFFmpeg({
    inputs: [
      { name: src, data: input },
      { name: org, data: meta },
    ],
    passes: [
      [
        ...['-i', `/in/${src}`, '-i', `/in/${org}`, '-map', '0:a:0', '-map_metadata', '1', '-vn'],
        ...(af.length ? ['-af', af.join(',')] : []),
        ...(ar ? ['-ar', String(ar)] : []),
        ...encodeArgs(o.format, o.kbps),
        out,
      ],
    ],
    outputs: [{ path: out, type: AUDIO_MIME[o.format] }],
    duration: duration / o.effects.speed,
    signal,
    onProgress: (p) => progress(p === null ? null : two ? 0.5 + p * 0.5 : p),
  })
  return blobs[0]
}

export async function exportEdit(
  file: File,
  buf: AudioBuffer,
  regions: Region[],
  fades: { in: number; out: number },
  o: OutputOptions,
  ctx: TaskContext,
): Promise<TaskResult> {
  const wav = renderWav(buf, regions, fades.in, fades.out)
  const length = regions.reduce((a, r) => a + r.end - r.start, 0)
  const blob = await process(wav, 'edit.wav', file, buf.sampleRate, length, o, ctx)
  return { blob, name: outputName(file.name, 'edited', o.format) }
}

export async function batchConvert(
  files: File[],
  o: OutputOptions,
  { signal, progress }: TaskContext,
): Promise<TaskResult[]> {
  const out: TaskResult[] = []
  for (const [i, f] of files.entries()) {
    const log = await probeWithFFmpeg(f, signal)
    const rate = Number(/(\d+) Hz/.exec(log.join('\n'))?.[1]) || 48000
    const blob = await process(f, f.name, f, rate, parseDuration(log), o, {
      signal,
      progress: (p) => progress(p === null ? null : (i + p) / files.length),
    })
    out.push({ blob, name: outputName(f.name, 'converted', o.format) })
  }
  return out
}

export interface TagInfo {
  tags: Tags
  cover: Blob | null
}

export async function readTags(file: File): Promise<TagInfo> {
  const log = await probeWithFFmpeg(file)
  const i = log.indexOf('---META---')
  let meta = parseFFMetadata(log.slice(i + 1).join('\n'))
  // Ogg／Opus 的標籤掛在音軌上：從記錄檔取
  if (!meta.title && !meta.artist && /\.(ogg|opus|oga)$/i.test(file.name)) {
    meta = {}
    for (const l of log.slice(0, i)) {
      const m = /^\s+([A-Za-z_]+)\s*: (.*)$/.exec(l)
      if (m && (TAG_KEYS as readonly string[]).includes(m[1].toLowerCase()))
        meta[m[1].toLowerCase()] ??= m[2]
    }
  }
  let cover: Blob | null = null
  if (log.some((l) => /attached pic/.test(l))) {
    const png = log.some((l) => /Video: png/.test(l))
    const name = safeInput(0, file.name)
    const path = png ? '/cover.png' : '/cover.jpg'
    try {
      const r = await runFFmpeg({
        inputs: [{ name, data: file }],
        passes: [
          [
            '-i',
            `/in/${name}`,
            '-map',
            '0:v:0',
            '-c',
            'copy',
            '-frames:v',
            '1',
            '-f',
            'image2pipe',
            path,
          ],
        ],
        outputs: [{ path, type: png ? 'image/png' : 'image/jpeg' }],
      })
      cover = r.blobs[0]
    } catch (e) {
      console.warn(e)
    }
  }
  return { tags: pickTags(meta), cover }
}

/** 封面統一成最長邊 1200 px 的 JPEG，避免檔案暴增 */
export async function prepareCover(file: Blob): Promise<Blob> {
  const { canvasToBlob, createCanvas, releaseCanvas } = await import('@/lib/image')
  const { decodeAny } = await import('@/features/pdf/lib/raster')
  const bmp = await decodeAny(file as File)
  const s = Math.min(1, 1200 / Math.max(bmp.width, bmp.height))
  const c = createCanvas(Math.round(bmp.width * s), Math.round(bmp.height * s))
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  try {
    return await canvasToBlob(c, 'image/jpeg', 0.9)
  } finally {
    releaseCanvas(c)
  }
}

/** 只改標籤與封面，聲音原樣複製 */
export async function writeTags(
  file: File,
  info: TagInfo,
  { signal, progress }: TaskContext,
): Promise<TaskResult> {
  const name = safeInput(0, file.name)
  const ext = name.split('.').pop()!
  const cover = info.cover && canCover(file.name) ? info.cover : null
  const coverName = cover?.type === 'image/png' ? 'cover.png' : 'cover.jpg'
  const out = `/out.${ext}`
  const ogg = ext === 'ogg' || ext === 'opus'
  const { blobs } = await runFFmpeg({
    inputs: [{ name, data: file }, ...(cover ? [{ name: coverName, data: cover }] : [])],
    passes: [
      [
        ...['-i', `/in/${name}`, ...(cover ? ['-i', `/in/${coverName}`] : []), '-map', '0:a'],
        ...(cover
          ? [
              '-map',
              '1:v',
              '-disposition:v:0',
              'attached_pic',
              '-metadata:s:v',
              'title=Album cover',
              '-metadata:s:v',
              'comment=Cover (front)',
            ]
          : []),
        ...['-c', 'copy', '-map_metadata', '0'],
        ...(ogg
          ? tagArgs(info.tags).map((a) => (a === '-metadata' ? '-metadata:s:a:0' : a))
          : tagArgs(info.tags)),
        ...(ext === 'mp3' ? ['-id3v2_version', '3'] : []),
        out,
      ],
    ],
    outputs: [{ path: out, type: file.type || 'audio/mpeg' }],
    signal,
    onProgress: progress,
  })
  return { blob: blobs[0], name: file.name }
}
