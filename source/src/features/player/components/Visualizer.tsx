import { useEffect, useRef } from 'react'
import { usePlayer } from '../store'
import { getAnalyser } from '../audio'
import type { Visualizer as Mode } from '../logic/prefs'
import { cn } from '@/lib/cn'

/** 環形與極光鋪滿整個畫面（在封面後面）；其餘在底部一條 */
const isFull = (m: Mode) => m === 'ring' || m === 'aurora'

/** 頻率對數分佈成 n 格：低頻多一點細節 */
export function toBands(freq: ArrayLike<number>, n: number): Float32Array {
  const out = new Float32Array(n)
  const top = freq.length * 0.7
  for (let i = 0; i < n; i++) {
    const lo = Math.floor(Math.pow(top, i / n))
    const hi = Math.max(lo + 1, Math.floor(Math.pow(top, (i + 1) / n)))
    let sum = 0
    for (let k = lo; k < hi; k++) sum += freq[k] ?? 0
    out[i] = sum / (hi - lo) / 255
  }
  return out
}

/** 即時視覺化：只在播放時跑；暫停時緩慢落下後停止 */
export function Visualizer() {
  const ref = useRef<HTMLCanvasElement>(null)
  const mode = usePlayer((s) => s.visualizer)
  const paused = usePlayer((s) => s.paused)
  useEffect(() => {
    const c = ref.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    let raf = 0
    let levels = new Float32Array(0)
    let freq: Uint8Array<ArrayBuffer> | null = null
    let wave: Uint8Array<ArrayBuffer> | null = null
    let phase = 0
    let last = performance.now()
    const reduced = document.documentElement.dataset.motion === 'off'
    const css = getComputedStyle(c)
    const m1 = css.getPropertyValue('--m-1').trim() || '#5aa2ff'
    const m2 = css.getPropertyValue('--m-2').trim() || '#2f6bea'

    const read = (n: number, playing: boolean) => {
      if (levels.length !== n) levels = new Float32Array(n)
      const an = getAnalyser()
      if (an && playing) {
        if (freq?.length !== an.frequencyBinCount) freq = new Uint8Array(an.frequencyBinCount)
        an.getByteFrequencyData(freq)
        const b = toBands(freq, n)
        for (let i = 0; i < n; i++) levels[i] = Math.max(b[i], levels[i] * 0.86)
      } else for (let i = 0; i < n; i++) levels[i] *= 0.9
    }

    const draw = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const w = c.clientWidth
      const h = c.clientHeight
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const cw = Math.round(w * dpr)
      const ch = Math.round(h * dpr)
      const resized = c.width !== cw || c.height !== ch
      if (resized) {
        c.width = cw
        c.height = ch
      }
      const playing = !usePlayer.getState().paused
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (mode !== 'waterfall') ctx.clearRect(0, 0, w, h)

      if (mode === 'wave') {
        const an = getAnalyser()
        if (an) {
          if (wave?.length !== an.fftSize) wave = new Uint8Array(an.fftSize)
          an.getByteTimeDomainData(wave)
          const grad = ctx.createLinearGradient(0, 0, w, 0)
          grad.addColorStop(0, m1)
          grad.addColorStop(1, m2)
          ctx.lineWidth = 2.5
          ctx.strokeStyle = grad
          ctx.shadowColor = m1
          ctx.shadowBlur = 12
          ctx.beginPath()
          for (let x = 0; x < w; x++) {
            const y = h * 0.55 + ((wave[Math.floor((x * wave.length) / w)] - 128) / 128) * h * 0.4
            if (x === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          ctx.stroke()
          ctx.shadowBlur = 0
        }
      } else if (mode === 'ring') {
        const n = 96
        read(n / 2, playing)
        const cover = c.parentElement?.querySelector('[data-cover]')?.getBoundingClientRect()
        const box = c.getBoundingClientRect()
        const cx = cover ? cover.left - box.left + cover.width / 2 : w / 2
        const cy = cover ? cover.top - box.top + cover.height / 2 : h * 0.35
        const r = (cover ? cover.width / 2 : h * 0.2) * 1.1
        phase += dt * 0.12
        ctx.lineCap = 'round'
        ctx.lineWidth = Math.max(2, (2 * Math.PI * r) / n / 2.4)
        const grad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r)
        grad.addColorStop(0, m1)
        grad.addColorStop(1, m2)
        ctx.strokeStyle = grad
        for (let i = 0; i < n; i++) {
          // 左右對稱，避免高頻那一側看起來空掉
          const v = levels[i < n / 2 ? i : n - 1 - i]
          const a = (i / n) * Math.PI * 2 + Math.PI / 2 + phase
          const len = 3 + v * r * 0.42
          ctx.globalAlpha = 0.4 + v * 0.6
          ctx.beginPath()
          ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r)
          ctx.lineTo(cx + Math.cos(a) * (r + len), cy + Math.sin(a) * (r + len))
          ctx.stroke()
        }
        ctx.globalAlpha = 1
      } else if (mode === 'aurora') {
        read(24, playing)
        const avg = (a: number, b: number) => {
          let s = 0
          for (let i = a; i < b; i++) s += levels[i]
          return s / (b - a)
        }
        phase += dt * (0.35 + avg(0, 6) * 0.8)
        ctx.globalCompositeOperation = 'lighter'
        const bands: Array<[string, number, number, number]> = [
          [m1, avg(0, 7), 0.42, 0],
          [m2, avg(7, 15), 0.56, 2.1],
          [m1, avg(15, 24), 0.68, 4.2],
        ]
        for (const [color, v, at, off] of bands) {
          const height = h * (0.1 + v * 0.42)
          const g = ctx.createLinearGradient(0, h * at - height, 0, h * at + height)
          g.addColorStop(0, 'transparent')
          g.addColorStop(0.5, color)
          g.addColorStop(1, 'transparent')
          ctx.fillStyle = g
          ctx.globalAlpha = 0.12 + v * 0.3
          const edge = (x: number, k: number) =>
            h * at +
            Math.sin((x / w) * 4.4 + phase + off) * h * 0.09 +
            Math.sin((x / w) * 9 - phase * 1.4 + off) * h * 0.035 +
            k * height
          ctx.beginPath()
          for (let x = 0; x <= w; x += 12) ctx.lineTo(x, edge(x, -1))
          for (let x = w; x >= 0; x -= 12) ctx.lineTo(x, edge(x, 1))
          ctx.fill()
        }
        ctx.globalAlpha = 1
        ctx.globalCompositeOperation = 'source-over'
      } else if (mode === 'waterfall') {
        read(Math.max(24, Math.floor(h / 3)), playing)
        if (playing && !resized) {
          // 整張往左推一格，再畫最右邊一欄
          const px = 2 * dpr
          ctx.setTransform(1, 0, 0, 1, 0, 0)
          ctx.globalCompositeOperation = 'copy'
          ctx.drawImage(c, -px, 0)
          ctx.globalCompositeOperation = 'source-over'
          const rows = levels.length
          for (let i = 0; i < rows; i++) {
            const v = levels[i]
            if (v < 0.03) continue
            ctx.globalAlpha = Math.min(1, v * 1.25)
            ctx.fillStyle = v > 0.6 ? '#fff' : v > 0.32 ? m1 : m2
            ctx.fillRect(cw - px, ch - ((i + 1) * ch) / rows, px, Math.ceil(ch / rows))
          }
          ctx.globalAlpha = 1
        }
      } else {
        const bars = Math.max(16, Math.min(64, Math.floor(w / 14)))
        read(bars, playing)
        const gap = 4
        const bw = (w - gap * (bars - 1)) / bars
        const grad = ctx.createLinearGradient(0, h, 0, 0)
        grad.addColorStop(0, m2)
        grad.addColorStop(1, m1)
        ctx.fillStyle = grad
        for (let i = 0; i < bars; i++) {
          const bh = Math.max(3, levels[i] * h * 0.92)
          ctx.globalAlpha = 0.55 + levels[i] * 0.45
          ctx.beginPath()
          ctx.roundRect(i * (bw + gap), h - bh, bw, bh, Math.min(4, bw / 2))
          ctx.fill()
        }
        ctx.globalAlpha = 1
      }
      const settled = !playing && levels.every((l) => l < 0.004)
      if (!reduced && !settled) raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [mode, paused])
  return (
    <canvas
      key={isFull(mode) ? 'full' : 'strip'}
      ref={ref}
      aria-hidden
      className={cn(
        'pointer-events-none absolute',
        isFull(mode)
          ? cn(
              mode === 'aurora'
                ? '-inset-x-[10%] inset-y-0 z-0 h-full w-[120%] blur-2xl'
                : 'inset-0 z-0 size-full opacity-90',
            )
          : 'inset-x-[6%] bottom-[calc(var(--controls-h)-4px)] h-[22%] w-[88%] opacity-90',
      )}
    />
  )
}
