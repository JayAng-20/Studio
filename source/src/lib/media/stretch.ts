/**
 * 變速不變調（WSOLA，串流版）：逐塊送入平面音訊，逐塊取出。
 * 以重疊相加合成，並在 ±10 ms 內搜尋最相似的接點，避免相位突變。
 */
export class TimeStretch {
  private buf: Float32Array[]
  private len = 0
  /** buf[0] 對應的輸入取樣位置 */
  private origin = 0
  private inPos = 0
  private tail: Float32Array[] | null = null
  private readonly win: number
  private readonly hop: number
  private readonly seek: number
  private readonly fade: Float32Array

  constructor(
    private readonly channels: number,
    sampleRate: number,
    private readonly speed: number,
  ) {
    this.hop = Math.round(sampleRate * 0.03)
    this.win = this.hop * 2
    this.seek = Math.round(sampleRate * 0.01)
    this.buf = Array.from({ length: channels }, () => new Float32Array(sampleRate))
    this.fade = Float32Array.from(
      { length: this.hop },
      (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / this.hop),
    )
  }

  push(data: Float32Array[]): Float32Array[] {
    if (this.speed === 1) return data
    const n = data[0].length
    if (this.len + n > this.buf[0].length) {
      this.buf = this.buf.map((b) => {
        const next = new Float32Array(Math.max(b.length * 2, this.len + n))
        next.set(b.subarray(0, this.len))
        return next
      })
    }
    data.forEach((d, c) => this.buf[c].set(d, this.len))
    this.len += n
    return this.drain(false)
  }

  flush(): Float32Array[] {
    if (this.speed === 1) return this.empty()
    return this.drain(true)
  }

  private empty() {
    return Array.from({ length: this.channels }, () => new Float32Array(0))
  }

  private drain(last: boolean): Float32Array[] {
    const parts: Float32Array[][] = []
    const { hop, win, seek, fade } = this
    for (;;) {
      const base = Math.round(this.inPos) - this.origin
      if (base + win + seek > this.len) {
        if (last && base < this.len && this.tail) {
          // 收尾：把剩下的樣本接上尾端
          const rest = Math.max(0, Math.min(hop, this.len - base))
          const out = this.tail.map((t, c) => {
            const o = new Float32Array(hop)
            for (let i = 0; i < hop; i++) {
              const s = i < rest ? this.buf[c][base + i] : 0
              o[i] = t[i] * (1 - fade[i]) + s * fade[i]
            }
            return o
          })
          parts.push(out)
          this.tail = null
        }
        break
      }
      let at = base
      if (this.tail) {
        // 以第一聲道找最相似的位置
        let best = -Infinity
        const ref = this.tail[0]
        const src = this.buf[0]
        for (let d = -Math.min(seek, base); d <= seek; d += 2) {
          let dot = 0
          let e = 1e-9
          for (let i = 0; i < hop; i += 4) {
            const v = src[base + d + i]
            dot += v * ref[i]
            e += v * v
          }
          const score = dot / Math.sqrt(e)
          if (score > best) {
            best = score
            at = base + d
          }
        }
      }
      const out = this.buf.map((b, c) => {
        const o = b.slice(at, at + hop)
        const t = this.tail?.[c]
        if (t) for (let i = 0; i < hop; i++) o[i] = t[i] * (1 - fade[i]) + o[i] * fade[i]
        return o
      })
      parts.push(out)
      this.tail = this.buf.map((b) => b.slice(at + hop, at + win))
      this.inPos += hop * this.speed
      const drop = Math.round(this.inPos) - this.origin - seek
      if (drop > this.buf[0].length / 2 && drop < this.len) {
        this.buf.forEach((b) => b.copyWithin(0, drop, this.len))
        this.len -= drop
        this.origin += drop
      }
    }
    if (!parts.length) return this.empty()
    const total = parts.reduce((a, p) => a + p[0].length, 0)
    return Array.from({ length: this.channels }, (_, c) => {
      const o = new Float32Array(total)
      let p = 0
      for (const part of parts) {
        o.set(part[c], p)
        p += part[c].length
      }
      return o
    })
  }
}

/** 串流重新取樣（16 點視窗化 sinc），並統一成雙聲道；合併不同取樣率的影片時使用 */
export class StreamResampler {
  private hist: Float32Array[] = [new Float32Array(HALF), new Float32Array(HALF)]
  /** 下一個輸出樣本在 hist＋新資料中的位置 */
  private pos = HALF

  constructor(
    private readonly from: number,
    private readonly to: number,
  ) {}

  push(planes: Float32Array[]): Float32Array[] {
    const stereo = [planes[0], planes[1] ?? planes[0]]
    if (this.from === this.to) return stereo
    const step = this.from / this.to
    const cutoff = Math.min(1, this.to / this.from)
    const src = stereo.map((p, c) => {
      const o = new Float32Array(this.hist[c].length + p.length)
      o.set(this.hist[c])
      o.set(p, this.hist[c].length)
      return o
    })
    const len = src[0].length
    const n = Math.max(0, Math.ceil((len - HALF - this.pos) / step))
    const out = [new Float32Array(n), new Float32Array(n)]
    for (let i = 0; i < n; i++) {
      const x = this.pos + i * step
      const base = Math.floor(x)
      let l = 0
      let r = 0
      let norm = 0
      for (let k = base - HALF + 1; k <= base + HALF; k++) {
        const d = x - k
        const a = Math.PI * d * cutoff
        const w = (d === 0 ? 1 : Math.sin(a) / a) * (0.5 + 0.5 * Math.cos((Math.PI * d) / HALF))
        const j = k < 0 ? 0 : k
        l += src[0][j] * w
        r += src[1][j] * w
        norm += w
      }
      out[0][i] = l / norm
      out[1][i] = r / norm
    }
    const next = this.pos + n * step
    const keep = Math.max(0, Math.min(len, Math.floor(next) - HALF))
    this.hist = src.map((s) => s.slice(keep))
    this.pos = next - keep
    return out
  }

  flush(): Float32Array[] {
    return this.from === this.to
      ? [new Float32Array(0), new Float32Array(0)]
      : this.push([new Float32Array(HALF), new Float32Array(HALF)])
  }
}
const HALF = 8
