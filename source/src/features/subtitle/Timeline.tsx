import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '@/components/ui'
import { cn } from '@/lib/cn'
import { formatTime } from '@/lib/format'
import { useT } from '@/i18n'
import { PEAKS_PER_SEC } from './engine'
import type { Cue } from './lib'
import { useSub } from './store'

const MIN = 0.1

/** 波形時間軸：以目前播放位置為準自動捲動；字幕方塊可以拖動與調整起訖 */
export function Timeline({
  media,
  peaks,
  duration,
  onSeek,
}: {
  media: RefObject<HTMLMediaElement | null>
  peaks: Float32Array | null
  duration: number
  onSeek: (t: number) => void
}) {
  const t = useT()
  const cues = useSub((s) => s.cues)
  const selected = useSub((s) => s.selected)
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const [span, setSpan] = useState(12)
  const [from, setFrom] = useState(0)
  const drag = useRef<{ id: number; mode: 'move' | 'start' | 'end'; x: number; cue: Cue } | null>(
    null,
  )
  const pan = useRef<{ x: number; from: number; moved: boolean } | null>(null)
  const max = Math.max(duration, cues[cues.length - 1]?.end ?? 0, span)

  // 播放頭：超出可視範圍就翻頁
  const view = useRef({ from, span })
  useEffect(() => {
    view.current = { from, span }
  }, [from, span])
  useEffect(() => {
    let raf = 0
    const loop = () => {
      raf = requestAnimationFrame(loop)
      const now = media.current?.currentTime ?? 0
      const v = view.current
      if (head.current && wrap.current)
        head.current.style.transform = `translateX(${((now - v.from) / v.span) * wrap.current.clientWidth}px)`
      if (
        !drag.current &&
        !pan.current &&
        media.current &&
        !media.current.paused &&
        (now < v.from || now > v.from + v.span * 0.92)
      )
        setFrom(Math.max(0, now - v.span * 0.08))
    }
    loop()
    return () => cancelAnimationFrame(raf)
  }, [media])

  // 選到別句時捲到看得見的位置
  const sel = cues.find((c) => c.id === selected)
  const [seen, setSeen] = useState(selected)
  if (selected !== seen) {
    setSeen(selected)
    if (sel && (sel.start < from || sel.end > from + span))
      setFrom(Math.max(0, sel.start - span * 0.2))
  }

  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const draw = () => {
      const w = c.clientWidth
      const h = c.clientHeight
      const dpr = Math.min(2, devicePixelRatio || 1)
      c.width = w * dpr
      c.height = h * dpr
      const ctx = c.getContext('2d')!
      ctx.scale(dpr, dpr)
      if (!peaks) return
      ctx.fillStyle = getComputedStyle(c).getPropertyValue('--accent').trim()
      ctx.globalAlpha = 0.55
      for (let x = 0; x < w; x += 3) {
        const a = Math.floor((from + (x / w) * span) * PEAKS_PER_SEC)
        const b = Math.max(a + 1, Math.floor((from + ((x + 3) / w) * span) * PEAKS_PER_SEC))
        let v = 0
        for (let i = Math.max(0, a); i < b && i < peaks.length; i++) if (peaks[i] > v) v = peaks[i]
        const bar = Math.max(1, v * (h - 6))
        ctx.fillRect(x, (h - bar) / 2, 2, bar)
      }
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(c)
    const mo = new MutationObserver(draw)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      ro.disconnect()
      mo.disconnect()
    }
  }, [peaks, from, span])

  const onCueDown = (e: PointerEvent, cue: Cue, mode: 'move' | 'start' | 'end') => {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: cue.id, mode, x: e.clientX, cue }
    useSub.getState().set({ selected: cue.id })
  }
  const onCueMove = (e: PointerEvent) => {
    const d = drag.current
    if (!d || !wrap.current) return
    const dt = ((e.clientX - d.x) / wrap.current.clientWidth) * span
    if (Math.abs(e.clientX - d.x) < 2) return
    const r = (v: number) => Math.round(v * 1000) / 1000
    const { start, end } = d.cue
    const next =
      d.mode === 'move'
        ? { start: r(Math.max(0, start + dt)), end: r(Math.max(0, start + dt) + end - start) }
        : d.mode === 'start'
          ? { start: r(Math.max(0, Math.min(end - MIN, start + dt))), end }
          : { start, end: r(Math.max(start + MIN, end + dt)) }
    const st = useSub.getState()
    st.commit(
      st.cues.map((c) => (c.id === d.id ? { ...c, ...next } : c)),
      `drag${d.id}${d.x}`,
    )
  }
  const shown = cues.filter((c) => c.end > from && c.start < from + span)
  const step = [0.5, 1, 2, 5, 10, 30, 60, 300].find((s) => span / s <= 10) ?? 600
  const ticks: number[] = []
  for (let x = Math.ceil(from / step) * step; x < from + span; x += step) ticks.push(x)
  const pct = (v: number) => `${((v - from) / span) * 100}%`
  return (
    <div className="card overflow-hidden">
      <div
        ref={wrap}
        role="group"
        aria-label={t('subtitle.timeline.label')}
        data-testid="sub-timeline"
        className="relative h-36 cursor-pointer touch-pan-y select-none overflow-hidden"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          pan.current = { x: e.clientX, from, moved: false }
        }}
        onPointerMove={(e) => {
          const p = pan.current
          if (!p) return
          if (Math.abs(e.clientX - p.x) > 4) p.moved = true
          if (p.moved)
            setFrom(
              Math.max(
                0,
                Math.min(
                  Math.max(0, max - span * 0.3),
                  p.from - ((e.clientX - p.x) / e.currentTarget.clientWidth) * span,
                ),
              ),
            )
        }}
        onPointerUp={(e) => {
          const p = pan.current
          pan.current = null
          if (p && !p.moved) {
            const b = e.currentTarget.getBoundingClientRect()
            onSeek(Math.min(duration || 1e9, from + ((e.clientX - b.left) / b.width) * span))
          }
        }}
        onPointerCancel={() => (pan.current = null)}
      >
        <canvas
          ref={canvas}
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-[72px] w-full"
        />
        {ticks.map((x) => (
          <span
            key={x}
            aria-hidden
            className="pointer-events-none absolute bottom-0 border-l border-border pl-1 text-[11px] leading-5 tabular-nums text-text-3"
            style={{ left: pct(x) }}
          >
            {formatTime(x, { tenths: step < 1 })}
          </span>
        ))}
        {shown.map((c) => (
          <div
            key={c.id}
            data-cue={c.id}
            className={cn(
              'absolute top-[76px] flex h-11 cursor-grab touch-none items-center overflow-hidden rounded-md border text-caption active:cursor-grabbing',
              c.id === selected
                ? 'z-10 border-accent bg-accent-strong text-white'
                : 'border-[color-mix(in_srgb,var(--accent)_45%,transparent)] bg-[color-mix(in_srgb,var(--accent)_18%,var(--surface))] text-text',
            )}
            style={{ left: pct(c.start), width: `${((c.end - c.start) / span) * 100}%` }}
            onPointerDown={(e) => onCueDown(e, c, 'move')}
            onPointerMove={onCueMove}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          >
            {(['start', 'end'] as const).map((m) => (
              <span
                key={m}
                title={t(`subtitle.timeline.${m}`)}
                className={cn(
                  'absolute inset-y-0 w-2 cursor-ew-resize touch-none hover:bg-[rgba(127,127,127,.4)]',
                  m === 'start' ? 'left-0' : 'right-0',
                )}
                onPointerDown={(e) => onCueDown(e, c, m)}
                onPointerMove={onCueMove}
                onPointerUp={(e) => (e.stopPropagation(), (drag.current = null))}
              />
            ))}
            <span className="pointer-events-none line-clamp-2 px-2.5 leading-4">{c.text}</span>
          </div>
        ))}
        <div
          ref={head}
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 z-20 w-0.5 bg-danger"
        />
      </div>
      <div className="flex items-center gap-2 border-t border-border px-3 py-1.5">
        <input
          type="range"
          aria-label={t('subtitle.timeline.label')}
          className="h-6 min-w-0 flex-1 accent-[var(--accent)]"
          min={0}
          max={Math.max(0, max - span * 0.3)}
          step={0.1}
          value={from}
          onChange={(e) => setFrom(Number(e.target.value))}
        />
        <Button
          icon
          size="sm"
          variant="ghost"
          aria-label={t('subtitle.timeline.zoomOut')}
          disabled={span >= 200}
          onClick={() => setSpan((s) => s * 1.6)}
        >
          <ZoomOut size={16} aria-hidden />
        </Button>
        <Button
          icon
          size="sm"
          variant="ghost"
          aria-label={t('subtitle.timeline.zoomIn')}
          disabled={span <= 2}
          onClick={() => setSpan((s) => s / 1.6)}
        >
          <ZoomIn size={16} aria-hidden />
        </Button>
      </div>
    </div>
  )
}
