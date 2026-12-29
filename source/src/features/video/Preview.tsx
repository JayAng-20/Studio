import { useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { Button, Callout, useObjectUrl } from '@/components/ui'
import { useT } from '@/i18n'
import type { MediaInfo } from '@/lib/media/compose'
import { fitRect } from '@/lib/media/plan'
import { formatTime } from '@/lib/format'
import { editCrop, editSize } from './engine'
import { useVideo } from './store'

/** 用和輸出相同的座標計算即時畫出旋轉、翻轉、裁切與淡入淡出 */
export function EditPreview({
  file,
  info,
  onTime,
}: {
  file: File
  info: MediaInfo
  onTime: (t: number) => void
}) {
  const t = useT()
  const url = useObjectUrl(file)
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [bad, setBad] = useState(false)
  const edit = useVideo((s) => s.edit)
  const cb = useRef(onTime)
  useEffect(() => {
    cb.current = onTime
  })

  useEffect(() => {
    let raf = 0
    let last = -1
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const v = video.current
      const c = canvas.current
      if (!v || !c) return
      const e = useVideo.getState().edit
      if (!v.paused && v.currentTime >= e.end - 0.02) {
        v.currentTime = e.start
      }
      if (Math.abs(v.currentTime - last) > 0.03) {
        last = v.currentTime
        setTime(last)
        cb.current(last)
      }
      v.playbackRate = Math.min(4, Math.max(0.25, e.speed))
      v.volume = e.mute ? 0 : Math.min(1, e.volume)
      const size = editSize(e, info, 960)
      if (c.width !== size.w || c.height !== size.h) {
        c.width = size.w
        c.height = size.h
      }
      const ctx = c.getContext('2d')
      if (!ctx || v.readyState < 2) return
      const { w: W, h: H } = size
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.globalAlpha = 1
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, W, H)
      const local = (v.currentTime - e.start) / e.speed
      const len = (e.end - e.start) / e.speed
      if (e.fadeIn && local < e.fadeIn) ctx.globalAlpha = Math.max(0, local / e.fadeIn)
      else if (e.fadeOut && len - local < e.fadeOut)
        ctx.globalAlpha = Math.max(0, (len - local) / e.fadeOut)
      const turned = e.rotate % 180 !== 0
      const rw = turned ? info.height : info.width
      const rh = turned ? info.width : info.height
      const cr = editCrop(e, info) ?? { x: 0, y: 0, w: 1, h: 1 }
      const r = fitRect(cr.w * rw, cr.h * rh, W, H)
      const s = r.w / (cr.w * rw)
      ctx.translate(W / 2, H / 2)
      ctx.scale(s, s)
      ctx.translate(rw / 2 - (cr.x + cr.w / 2) * rw, rh / 2 - (cr.y + cr.h / 2) * rh)
      if (e.flip) ctx.scale(-1, 1)
      ctx.rotate((e.rotate * Math.PI) / 180)
      ctx.drawImage(v, -info.width / 2, -info.height / 2, info.width, info.height)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [info])

  // 拖動起點時，畫面跟著跳到起點
  const start = edit.start
  useEffect(() => {
    const v = video.current
    if (v && v.paused) v.currentTime = start
  }, [start])

  const toggle = () => {
    const v = video.current
    if (!v) return
    if (v.paused) {
      const e = useVideo.getState().edit
      if (v.currentTime < e.start || v.currentTime >= e.end - 0.05) v.currentTime = e.start
      void v.play().catch((err) => console.error(err))
    } else v.pause()
  }
  return (
    <div className="card overflow-hidden">
      <div className="relative grid min-h-[220px] place-items-center bg-[#0b0c10]">
        <video
          ref={video}
          src={url ?? undefined}
          playsInline
          preload="auto"
          className="pointer-events-none absolute size-px opacity-0"
          tabIndex={-1}
          aria-hidden
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onError={() => setBad(true)}
        />
        {bad ? (
          <Callout tone="neutral" className="m-6 bg-surface">
            {t('video.edit.noPreview')}
          </Callout>
        ) : (
          <canvas
            ref={canvas}
            role="img"
            aria-label={t('video.edit.preview')}
            className="max-h-[52vh] max-w-full"
          />
        )}
      </div>
      <div className="flex items-center gap-3 px-3 py-2">
        <Button
          icon
          size="sm"
          variant="ghost"
          disabled={bad}
          aria-label={playing ? t('player.controls.pause') : t('player.controls.play')}
          onClick={toggle}
        >
          {playing ? <Pause size={17} aria-hidden /> : <Play size={17} aria-hidden />}
        </Button>
        <input
          type="range"
          className="h-6 min-w-0 flex-1 accent-[var(--accent)]"
          min={0}
          max={info.duration}
          step={0.01}
          value={time}
          aria-label={t('player.controls.timeline')}
          onChange={(e) => {
            const v = video.current
            if (v) v.currentTime = Number(e.target.value)
          }}
        />
        <span className="shrink-0 text-caption tabular-nums text-text-2">
          {formatTime(time, { tenths: true })} / {formatTime(info.duration)}
        </span>
      </div>
    </div>
  )
}
