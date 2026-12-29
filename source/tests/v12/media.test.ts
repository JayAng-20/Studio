// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { centerCrop, fitRect, limitSize, splitRanges, videoBitrate } from '@/lib/media/plan'
import {
  atempoChain,
  parseDuration,
  parseFFMetadata,
  parseLogTime,
  parseLoudnorm,
} from '@/lib/media/probe'
import { StreamResampler, TimeStretch } from '@/lib/media/stretch'

const sine = (hz: number, rate: number, sec: number) =>
  Float32Array.from(
    { length: Math.round(rate * sec) },
    (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate),
  )
/** 以過零次數估計頻率 */
const freq = (x: Float32Array, rate: number) => {
  let n = 0
  for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0) n++
  return (n * rate) / x.length
}
const feed = (
  p: { push(d: Float32Array[]): Float32Array[]; flush(): Float32Array[] },
  x: Float32Array,
  size: number,
) => {
  const out: number[] = []
  for (let i = 0; i < x.length; i += size) out.push(...p.push([x.slice(i, i + size)])[0])
  out.push(...p.flush()[0])
  return Float32Array.from(out)
}

describe('變速不變調', () => {
  for (const speed of [0.5, 1.5, 2, 4])
    it(`${speed}×：長度等比、音高不變`, () => {
      const y = feed(new TimeStretch(1, 48000, speed), sine(440, 48000, 4), 1024)
      expect(Math.abs(y.length / 48000 - 4 / speed)).toBeLessThan(0.1)
      expect(Math.abs(freq(y.slice(2000, -4000), 48000) - 440)).toBeLessThan(12)
      expect(y.reduce((a, v) => Math.max(a, v), 0)).toBeLessThan(0.7)
    })
})

describe('重新取樣', () => {
  it('44.1 kHz → 48 kHz：長度、頻率與振幅正確，分塊不影響結果', () => {
    const x = sine(1000, 44100, 1)
    const a = feed(new StreamResampler(44100, 48000), x, 1024)
    const b = feed(new StreamResampler(44100, 48000), x, 777)
    expect(Math.abs(a.length - 48000)).toBeLessThan(20)
    expect(Math.abs(freq(a, 48000) - 1000)).toBeLessThan(3)
    let worst = 0
    for (let i = 100; i < 47000; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]))
    expect(worst).toBeLessThan(1e-4)
    let err = 0
    for (let i = 100; i < 47000; i++)
      err = Math.max(err, Math.abs(a[i] - 0.5 * Math.sin((2 * Math.PI * 1000 * i) / 48000)))
    expect(err).toBeLessThan(0.01)
  })
})

describe('尺寸換算', () => {
  it('限制長邊、不放大、取偶數', () => {
    expect(limitSize(3840, 2160, 1920)).toEqual({ w: 1920, h: 1080 })
    expect(limitSize(641, 361, 1920)).toEqual({ w: 642, h: 362 })
  })
  it('置中裁切與放進框裡', () => {
    expect(centerCrop(1920, 1080, 1)).toEqual({ x: 0.21875, y: 0, w: 0.5625, h: 1 })
    expect(fitRect(100, 200, 400, 400)).toEqual({ x: 100, y: 0, w: 200, h: 400 })
  })
  it('分割', () => {
    expect(splitRanges(10, 'length', 4).map((r) => r.end)).toEqual([4, 8, 10])
    expect(splitRanges(9, 'parts', 3)).toHaveLength(3)
    expect(splitRanges(0, 'length', 4)).toEqual([])
  })
  it('畫質越高位元率越高', () =>
    expect(videoBitrate(1920, 1080, 30, 5)).toBeGreaterThan(videoBitrate(1920, 1080, 30, 1)))
})

describe('ffmpeg 記錄', () => {
  it('時間與長度', () => {
    expect(parseLogTime('frame=1 time=00:01:02.50 bitrate')).toBe(62.5)
    expect(parseDuration(['  Duration: 01:00:01.25, start'])).toBe(3601.25)
  })
  it('標籤：跳脫字元、跨行、忽略章節', () => {
    const m = parseFFMetadata(
      ';FFMETADATA1\ntitle=a\\=b\\;c\nlyrics=第一行\\\n第二行\nARTIST=X\n[CHAPTER]\ntitle=no\n',
    )
    expect(m).toEqual({ title: 'a=b;c', lyrics: '第一行\n第二行', artist: 'X' })
  })
  it('響度資訊', () =>
    expect(
      parseLoudnorm([
        'x',
        '{',
        '"input_i" : "-20.5",',
        '"input_tp" : "-3.0",',
        '"input_lra" : "1",',
        '"input_thresh" : "-30",',
        '"target_offset" : "0.1"',
        '}',
      ])?.input_i,
    ).toBe(-20.5))
  it('變速拆段', () => {
    expect(atempoChain(4)).toEqual(['atempo=2', 'atempo=2.0000'])
    expect(atempoChain(1)).toEqual([])
    expect(atempoChain(0.25)).toEqual(['atempo=0.5', 'atempo=0.5000'])
  })
})
