/** 音訊工具的純函式：剪輯時間軸、濾鏡與編碼參數、WAV 產生 */
import { atempoChain, type LoudnessInfo } from '@/lib/media/probe'

/* ---------- 剪輯：保留片段的清單（來源時間） ---------- */

export interface Region {
  start: number
  end: number
}

export const editedLength = (r: Region[]) => r.reduce((a, x) => a + x.end - x.start, 0)

/** 剪輯後的時間 → 來源時間 */
export function toSource(regions: Region[], t: number): number {
  let left = Math.max(0, t)
  for (const r of regions) {
    const len = r.end - r.start
    if (left <= len) return r.start + left
    left -= len
  }
  return regions.length ? regions[regions.length - 1].end : 0
}

/** 取出剪輯後時間軸的 [a, b] 這一段 */
export function slice(regions: Region[], a: number, b: number): Region[] {
  const out: Region[] = []
  let pos = 0
  for (const r of regions) {
    const len = r.end - r.start
    const s = Math.max(a, pos)
    const e = Math.min(b, pos + len)
    if (e - s > 0.001) out.push({ start: r.start + s - pos, end: r.start + e - pos })
    pos += len
  }
  return out
}

/** 相鄰且相接的片段合併，避免多餘的接點 */
export function tidy(regions: Region[]): Region[] {
  const out: Region[] = []
  for (const r of regions) {
    const p = out[out.length - 1]
    if (p && Math.abs(p.end - r.start) < 0.0005) p.end = r.end
    else out.push({ ...r })
  }
  return out
}

export const removeRange = (r: Region[], a: number, b: number) =>
  tidy([...slice(r, 0, a), ...slice(r, b, editedLength(r))])

/* ---------- 效果 ---------- */

export type AudioFormat = 'mp3' | 'm4a' | 'wav' | 'flac' | 'opus' | 'ogg'
export interface Effects {
  /** 0 關閉、1 輕、2 中、3 強 */
  denoise: 0 | 1 | 2 | 3
  /** LUFS；0 表示不調整 */
  loudness: number
  silence: boolean
  karaoke: boolean
  speed: number
  /** 分貝 */
  gain: number
}
export const noEffects: Effects = {
  denoise: 0,
  loudness: 0,
  silence: false,
  karaoke: false,
  speed: 1,
  gain: 0,
}

export function buildFilters(e: Effects, measured?: LoudnessInfo | null): string[] {
  const f: string[] = []
  if (e.denoise) f.push('highpass=f=70', `afftdn=nr=${[0, 8, 14, 24][e.denoise]}:nf=-40:tn=1`)
  if (e.karaoke) f.push('pan=stereo|c0=0.5*c0-0.5*c1|c1=0.5*c1-0.5*c0')
  if (e.silence)
    f.push(
      'silenceremove=start_periods=1:start_threshold=-45dB:stop_periods=-1:stop_duration=0.5:stop_threshold=-45dB',
    )
  f.push(...atempoChain(e.speed))
  if (e.gain) f.push(`volume=${e.gain}dB`)
  if (e.loudness) {
    const base = `loudnorm=I=${e.loudness}:TP=-1.5:LRA=11`
    f.push(
      measured
        ? `${base}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true`
        : `${base}:print_format=json`,
    )
  } else if (e.gain > 0) f.push('alimiter=limit=0.97:level=false')
  return f
}

export const isLossless = (f: AudioFormat) => f === 'wav' || f === 'flac'

export function encodeArgs(f: AudioFormat, kbps: number): string[] {
  if (f === 'mp3') return ['-c:a', 'libmp3lame', '-b:a', `${kbps}k`, '-id3v2_version', '3']
  if (f === 'm4a') return ['-c:a', 'aac', '-b:a', `${kbps}k`, '-movflags', '+faststart']
  if (f === 'wav') return ['-c:a', 'pcm_s16le']
  if (f === 'flac') return ['-c:a', 'flac', '-compression_level', '8']
  if (f === 'opus') return ['-c:a', 'libopus', '-b:a', `${Math.min(256, kbps)}k`]
  return ['-c:a', 'libvorbis', '-b:a', `${kbps}k`]
}
/** Opus 只接受 48 kHz；loudnorm 會把取樣率升到 192 kHz，要降回來 */
export const outputRate = (f: AudioFormat, source: number, loudness: boolean) =>
  f === 'opus' ? 48000 : loudness || source > 48000 ? Math.min(48000, source || 48000) : 0

export const AUDIO_MIME: Record<AudioFormat, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  flac: 'audio/flac',
  opus: 'audio/ogg',
  ogg: 'audio/ogg',
}

/* ---------- PCM → WAV（32 位元浮點） ---------- */

export function wavHeader(frames: number, channels: number, rate: number): Uint8Array<ArrayBuffer> {
  const b = new DataView(new ArrayBuffer(44))
  const str = (o: number, s: string) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)))
  const size = frames * channels * 4
  str(0, 'RIFF')
  b.setUint32(4, Math.min(0xffffffff, 36 + size), true)
  str(8, 'WAVEfmt ')
  b.setUint32(16, 16, true)
  b.setUint16(20, 3, true)
  b.setUint16(22, channels, true)
  b.setUint32(24, rate, true)
  b.setUint32(28, rate * channels * 4, true)
  b.setUint16(32, channels * 4, true)
  b.setUint16(34, 32, true)
  str(36, 'data')
  b.setUint32(40, Math.min(0xffffffff, size), true)
  return new Uint8Array(b.buffer)
}

export interface Pcm {
  sampleRate: number
  numberOfChannels: number
  length: number
  getChannelData(c: number): Float32Array
}

/** 依片段與淡入淡出產生 WAV；接點做 3 ms 交叉淡化，避免爆音 */
export function renderWav(buf: Pcm, regions: Region[], fadeIn: number, fadeOut: number): Blob {
  const rate = buf.sampleRate
  const ch = Math.min(2, buf.numberOfChannels)
  const segs = regions.map((r) => {
    const from = Math.max(0, Math.round(r.start * rate))
    return { from, n: Math.max(0, Math.min(buf.length, Math.round(r.end * rate)) - from) }
  })
  const total = segs.reduce((a, s) => a + s.n, 0)
  const fi = Math.round(fadeIn * rate)
  const fo = Math.round(fadeOut * rate)
  const edge = Math.round(0.003 * rate)
  const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c))
  const parts: BlobPart[] = [wavHeader(total, ch, rate)]
  const CHUNK = 1 << 18
  let pos = 0
  segs.forEach((s, si) => {
    for (let o = 0; o < s.n; o += CHUNK) {
      const n = Math.min(CHUNK, s.n - o)
      const out = new Float32Array(n * ch)
      for (let i = 0; i < n; i++) {
        const k = o + i
        const at = pos + k
        let g = 1
        if (at < fi) g *= at / fi
        if (total - at <= fo) g *= (total - at) / fo
        if (si > 0 && k < edge) g *= k / edge
        if (si < segs.length - 1 && s.n - k <= edge) g *= (s.n - k) / edge
        for (let c = 0; c < ch; c++) out[i * ch + c] = data[c][s.from + k] * g
      }
      parts.push(out)
    }
    pos += s.n
  })
  return new Blob(parts, { type: 'audio/wav' })
}

/** 波形峰值：每格的最大絕對值（所有聲道） */
export function peaks(buf: Pcm, perSecond = 200): Float32Array {
  const step = buf.sampleRate / perSecond
  const n = Math.ceil(buf.length / step)
  const out = new Float32Array(n)
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c)
    for (let i = 0; i < n; i++) {
      const to = Math.min(d.length, Math.floor((i + 1) * step))
      let m = out[i]
      for (let k = Math.floor(i * step); k < to; k++) {
        const v = d[k] < 0 ? -d[k] : d[k]
        if (v > m) m = v
      }
      out[i] = m
    }
  }
  return out
}

/* ---------- 標籤 ---------- */

export const TAG_KEYS = [
  'title',
  'artist',
  'album',
  'album_artist',
  'date',
  'track',
  'genre',
  'comment',
] as const
export type TagKey = (typeof TAG_KEYS)[number]
export type Tags = Record<TagKey, string>
export const emptyTags = (): Tags => ({
  title: '',
  artist: '',
  album: '',
  album_artist: '',
  date: '',
  track: '',
  genre: '',
  comment: '',
})

export const pickTags = (m: Record<string, string>): Tags => {
  const t = emptyTags()
  for (const k of TAG_KEYS) t[k] = m[k] ?? ''
  if (!t.date) t.date = m.year ?? ''
  return t
}
export const tagArgs = (t: Tags) => TAG_KEYS.flatMap((k) => ['-metadata', `${k}=${t[k]}`])
export const TAGGABLE = /\.(mp3|m4a|flac|ogg|opus)$/i
export const canCover = (name: string) => /\.(mp3|m4a|flac)$/i.test(name)
