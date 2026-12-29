import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useT } from '@/i18n'
import { formatTime } from '@/lib/format'
import { editedLength, toSource, type Region } from './lib'

const PER_SEC = 200

/** 剪輯後時間軸的波形：拖曳選取、點一下定位、可放大捲動 */
export function Waveform({
  peaks,
  regions,
  selection,
  onSelect,
  position,
  onSeek,
  zoom,
  fades,
}: {
  peaks: Float32Array
  regions: Region[]
  selection: [number, number] | null
  onSelect: (s: [number, number] | null) => void
  /** 每格呼叫一次，避免每秒 60 次重新算繪 React */
  position: () => number
  onSeek: (t: number) => void
  zoom: number
  fades: { in: number; out: number }
}) {
  const t = useT()
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; t: number; moved: boolean } | null>(null)
  const [width, setWidth] = useState(800)
  const [theme, setTheme] = useState(0)
  const total = editedLength(regions)
  const full = width * zoom

  useEffect(() => {
    const el = scroller.current!
    const ro = new ResizeObserver(() => setWidth(Math.max(200, el.clientWidth)))
    ro.observe(el)
    const mo = new MutationObserver(() => setTheme((n) => n + 1))
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-module'],
    })
    return () => {
      ro.disconnect()
      mo.disconnect()
    }
  }, [])

  // 只畫看得到的範圍：畫布固定寬度，隨捲動重畫
  useEffect(() => {
    const el = scroller.current!
    const draw = () => {
      const c = canvas.current
      if (!c) return
      const dpr = Math.min(2, devicePixelRatio || 1)
      const h = c.clientHeight
      c.width = width * dpr
      c.height = h * dpr
      const ctx = c.getContext('2d')!
      ctx.scale(dpr, dpr)
      const css = getComputedStyle(c)
      const accent = css.getPropertyValue('--accent').trim()
      const dim = css.getPropertyValue('--text-3').trim()
      const left = el.scrollLeft
      const secPerPx = total / full
      const mid = h / 2
      for (let x = 0; x < width; x += 3) {
        const t0 = (left + x) * secPerPx
        const t1 = (left + x + 3) * secPerPx
        if (t0 >= total) break
        const a = Math.floor(toSource(regions, t0) * PER_SEC)
        const b = Math.max(a + 1, Math.min(peaks.length, a + Math.ceil((t1 - t0) * PER_SEC)))
        let v = 0
        for (let i = a; i < b; i++) if (peaks[i] > v) v = peaks[i]
        let g = 1
        if (fades.in && t0 < fades.in) g = t0 / fades.in
        if (fades.out && total - t0 < fades.out) g = Math.min(g, (total - t0) / fades.out)
        const bar = Math.max(1.5, v * g * (h - 12))
        const sel = selection && t0 >= selection[0] && t0 < selection[1]
        ctx.fillStyle = !selection || sel ? accent : dim
        ctx.globalAlpha = !selection || sel ? 1 : 0.45
        ctx.beginPath()
        ctx.roundRect(x, mid - bar / 2, 2, bar, 1)
        ctx.fill()
      }
      // 剪接點
      ctx.globalAlpha = 0.8
      ctx.fillStyle = css.getPropertyValue('--warning').trim()
      let p = 0
      regions.slice(0, -1).forEach((r) => {
        p += r.end - r.start
        const x = p / secPerPx - left
        if (x >= 0 && x <= width) ctx.fillRect(x - 0.75, 0, 1.5, h)
      })
    }
    draw()
    el.addEventListener('scroll', draw, { passive: true })
    return () => el.removeEventListener('scroll', draw)
  }, [peaks, regions, selection, width, full, total, theme, fades.in, fades.out])

  useEffect(() => {
    let raf = 0
    const loop = () => {
      raf = requestAnimationFrame(loop)
      if (head.current)
        head.current.style.transform = `translateX(${(position() / (total || 1)) * full}px)`
    }
    loop()
    return () => cancelAnimationFrame(raf)
  }, [position, total, full])

  const timeAt = (e: PointerEvent) => {
    const el = scroller.current!
    const x = e.clientX - el.getBoundingClientRect().left + el.scrollLeft
    return Math.max(0, Math.min(total, (x / full) * total))
  }
  const marks = Array.from(
    { length: Math.min(200, Math.ceil(8 * zoom)) + 1 },
    (_, i, a = Math.min(200, Math.ceil(8 * zoom))) => (total * i) / a,
  )
  return (
    <div
      ref={scroller}
      data-testid="waveform"
      role="group"
      aria-label={t('audio.edit.waveform')}
      className="relative cursor-crosshair touch-pan-x select-none overflow-x-auto overflow-y-hidden"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        // 點到捲軸時不處理
        if (e.clientY > e.currentTarget.getBoundingClientRect().top + 190) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, t: timeAt(e), moved: false }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        if (Math.abs(e.clientX - d.x) > 4) d.moved = true
        if (d.moved) {
          const now = timeAt(e)
          onSelect([Math.min(d.t, now), Math.max(d.t, now)])
        }
      }}
      onPointerUp={() => {
        const d = drag.current
        drag.current = null
        if (d && !d.moved) {
          onSelect(null)
          onSeek(d.t)
        }
      }}
      onPointerCancel={() => (drag.current = null)}
    >
      <div className="relative h-[190px]" style={{ width: full }}>
        <canvas
          ref={canvas}
          className="sticky left-0 block h-[164px]"
          style={{ width }}
          aria-hidden
        />
        {selection && (
          <div
            aria-hidden
            className="pointer-events-none absolute top-0 h-[164px] border-x-2 border-accent bg-[color-mix(in_srgb,var(--accent)_16%,transparent)]"
            style={{
              left: (selection[0] / total) * full,
              width: ((selection[1] - selection[0]) / total) * full,
            }}
          />
        )}
        <div
          ref={head}
          aria-hidden
          className="pointer-events-none absolute left-0 top-0 h-[164px] w-0.5 bg-danger"
        />
        <div
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-5 text-[11px] tabular-nums text-text-3"
        >
          {marks.slice(0, -1).map((m) => (
            <span key={m} className="absolute" style={{ left: (m / total) * full + 2 }}>
              {formatTime(m, { tenths: total / marks.length < 3 })}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
