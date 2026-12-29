/** 字幕工作台（#/subtitle）：對著畫面與波形調時間、改字、轉格式、燒進影片 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Film, Pause, Play, Plus, Redo2, Undo2 } from 'lucide-react'
import { ModulePage, Workspace } from '@/components/layout/ModulePage'
import {
  AddFilesButton,
  Button,
  Callout,
  ColorPicker,
  DropTarget,
  DropZone,
  Field,
  JobStage,
  NumberField,
  Panel,
  SegmentedControl,
  Select,
  SliderField,
  Switch,
  toast,
  useJob,
  useObjectUrl,
} from '@/components/ui'
import { EmptyIllustration } from '@/design/illustrations'
import { modKey } from '@/lib/capabilities'
import { downloadBlob } from '@/lib/download'
import { splitExt } from '@/lib/filename'
import { fileKind } from '@/lib/files'
import { formatTime } from '@/lib/format'
import { decodeText } from '@/features/player/logic/encoding'
import { useIncomingFiles } from '@/stores/fileBus'
import { useModuleShortcuts, useUnsaved } from '@/stores/ui'
import { useT } from '@/i18n'
import type { QualityLevel } from '@/lib/media/plan'
import { CueList, type RowActions } from './CueList'
import { burnIn, streamPeaks } from './engine'
import {
  activeAt,
  drawSubtitle,
  findIssues,
  fixOverlaps,
  formatCues,
  mergeBilingual,
  nextId,
  parseAny,
  scaleTime,
  shift,
  sortCues,
  type SubFormat,
} from './lib'
import { useSub } from './store'
import { Timeline } from './Timeline'

const SUB_ACCEPT = '.srt,.vtt,.ass,.ssa,.lrc,.txt,text/plain'
const MEDIA_ACCEPT = 'video/*,audio/*,.mkv,.mov,.mp4,.webm,.avi,.mp3,.m4a,.wav,.flac'
const isSub = (f: File) => /\.(srt|vtt|ass|ssa|lrc|txt)$/i.test(f.name)

export default function SubtitlePage() {
  const t = useT()
  const cues = useSub((s) => s.cues)
  const media = useSub((s) => s.media)
  const [blank, setBlank] = useState(false)
  const job = useJob('subtitle')
  const add = useCallback(
    async (files: File[], second = false) => {
      const st = useSub.getState()
      const m = files.find((f) => !isSub(f) && ['video', 'audio'].includes(fileKind(f)))
      if (m) st.set({ media: m, ...(st.cues.length ? {} : { name: splitExt(m.name).base }) })
      const subs = files.filter(isSub)
      for (const [i, f] of subs.slice(0, 2).entries()) {
        const list = parseAny(decodeText(new Uint8Array(await f.arrayBuffer())).text, f.name)
        if (!list.length) {
          toast.error(t('subtitle.file.empty', { name: f.name }))
          continue
        }
        if ((second || i === 1) && useSub.getState().cues.length) {
          st.commit(mergeBilingual(useSub.getState().cues, list))
          toast.success(t('subtitle.file.merged'))
        } else {
          st.load(list, splitExt(f.name).base)
          toast.success(t('subtitle.file.loaded', { count: list.length }))
        }
      }
    },
    [t],
  )
  useIncomingFiles('subtitle', (p) => {
    job.reset()
    void add(p.files)
  })
  useUnsaved(
    'subtitle',
    useSub((s) => s.past.length > 0),
  )
  const empty = !cues.length && !media && !blank
  return (
    <ModulePage module="subtitle" wide>
      <DropTarget onFiles={(f) => void add(f)} accept={`${SUB_ACCEPT},${MEDIA_ACCEPT}`}>
        {empty ? (
          <DropZone
            onFiles={(f) => void add(f)}
            accept={`${SUB_ACCEPT},${MEDIA_ACCEPT}`}
            title={t('subtitle.drop.title')}
            formats={t('subtitle.drop.formats')}
            illustration={<EmptyIllustration module="subtitle" />}
          >
            <p className="mt-3 max-w-md text-caption text-text-3">{t('subtitle.drop.hint')}</p>
            <Button variant="ghost" className="mt-2" onClick={() => setBlank(true)}>
              {t('subtitle.drop.blank')}
            </Button>
          </DropZone>
        ) : (
          <JobStage job={job} module="subtitle" targets={['player', 'video']}>
            <Studio
              key={media ? `${media.name}${media.size}` : 'none'}
              add={add}
              job={job}
              onClose={() => {
                useSub.getState().clear()
                setBlank(false)
              }}
            />
          </JobStage>
        )}
      </DropTarget>
    </ModulePage>
  )
}

function Studio({
  add,
  job,
  onClose,
}: {
  add: (f: File[], second?: boolean) => Promise<void>
  job: ReturnType<typeof useJob>
  onClose: () => void
}) {
  const t = useT()
  const cues = useSub((s) => s.cues)
  const media = useSub((s) => s.media)
  const canUndo = useSub((s) => s.past.length > 0)
  const canRedo = useSub((s) => s.future.length > 0)
  const el = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const url = useObjectUrl(media)
  const [playing, setPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [bad, setBad] = useState(false)
  const [clock, setClock] = useState(0)
  const [peaks, setPeaks] = useState<Float32Array | null>(null)
  const [reading, setReading] = useState<number | null>(null)
  const stopAt = useRef<number | null>(null)
  const issues = useMemo(() => findIssues(cues), [cues])

  useEffect(() => {
    if (!media) return
    const c = new AbortController()
    streamPeaks(media, c.signal, setReading)
      .then((p) => !c.signal.aborted && setPeaks(p))
      .catch((e: Error) => !c.signal.aborted && console.error(e))
      .finally(() => !c.signal.aborted && setReading(null))
    return () => c.abort()
  }, [media])

  // 字幕層：與燒錄使用同一個繪製函式，看到的就是輸出的樣子
  useEffect(() => {
    let raf = 0
    let last = ''
    const loop = () => {
      raf = requestAnimationFrame(loop)
      const v = el.current
      const c = canvas.current
      if (!v) return
      if (stopAt.current !== null && v.currentTime >= stopAt.current) {
        stopAt.current = null
        v.pause()
      }
      if (!c) return
      const w = Math.round(c.clientWidth * Math.min(2, devicePixelRatio || 1))
      const h = Math.round(c.clientHeight * Math.min(2, devicePixelRatio || 1))
      const { cues: list, style } = useSub.getState()
      const now = activeAt(list, v.currentTime)
      const key = JSON.stringify([w, h, now, style])
      if (key === last) return
      last = key
      c.width = w
      c.height = h
      drawSubtitle(c.getContext('2d')!, w, h, now, style)
      // 中文字型分段載入，載完再畫一次
      void document.fonts.load(`700 20px "Noto Sans TC Variable"`, now.join('')).then(() => {
        if (key === last) drawSubtitle(c.getContext('2d')!, w, h, now, style)
      })
    }
    loop()
    const id = setInterval(() => setClock(el.current?.currentTime ?? 0), 100)
    return () => {
      cancelAnimationFrame(raf)
      clearInterval(id)
    }
  }, [])

  const actions = useMemo<RowActions>(
    () => ({
      hasMedia: !!media,
      now: () => Math.round((el.current?.currentTime ?? 0) * 1000) / 1000,
      play: (c) => {
        const v = el.current
        if (!v) return
        v.currentTime = c.start
        stopAt.current = c.end
        void v.play().catch((e) => console.error(e))
      },
    }),
    [media],
  )
  const toggle = () => {
    const v = el.current
    if (!v) return
    stopAt.current = null
    if (v.paused) void v.play().catch((e) => console.error(e))
    else v.pause()
  }
  const seek = (x: number) => {
    if (el.current) el.current.currentTime = x
  }
  const addCue = () => {
    const s = useSub.getState()
    const last = s.cues[s.cues.length - 1]
    const start = media ? actions.now() : last ? last.end + 0.1 : 0
    const next = s.cues.find((c) => c.start > start)
    const cue = {
      id: nextId(),
      start,
      end:
        Math.round(
          Math.max(start + 0.3, Math.min(start + 2.5, next ? next.start : Infinity)) * 1000,
        ) / 1000,
      text: '',
    }
    s.commit(sortCues([...s.cues, cue]))
    s.set({ selected: cue.id })
    requestAnimationFrame(() => {
      const i = useSub.getState().cues.findIndex((c) => c.id === cue.id)
      document
        .querySelector<HTMLTextAreaElement>(
          `textarea[aria-label="${t('subtitle.list.text', { n: i + 1 })}"]`,
        )
        ?.focus()
    })
  }
  const setTime = (k: 'start' | 'end') => {
    const s = useSub.getState()
    const now = actions.now()
    s.commit(
      s.cues.map((c) =>
        c.id !== s.selected
          ? c
          : k === 'start'
            ? { ...c, start: now, end: Math.max(now + 0.1, c.end) }
            : { ...c, end: Math.max(c.start + 0.1, now) },
      ),
    )
  }
  useModuleShortcuts([
    { keys: ['Space'], label: t('subtitle.keys.play') },
    { keys: ['I'], label: t('subtitle.keys.start') },
    { keys: ['O'], label: t('subtitle.keys.end') },
    { keys: ['N'], label: t('subtitle.keys.add') },
    { keys: [modKey(), 'Z'], label: t('subtitle.keys.undo') },
  ])
  const keys = useRef({ toggle, addCue, setTime })
  useEffect(() => {
    keys.current = { toggle, addCue, setTime }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = document.activeElement as HTMLElement | null
      if (
        a?.closest(
          'input:not([type=range]),textarea,select,[role="slider"],[role="combobox"],[role="dialog"],[role="switch"],[role="radio"]',
        )
      )
        return
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      if (mod && k === 'z') {
        e.preventDefault()
        if (e.shiftKey) useSub.getState().redo()
        else useSub.getState().undo()
      } else if (mod || e.altKey) return
      else if (k === ' ' && a?.tagName !== 'BUTTON') {
        e.preventDefault()
        keys.current.toggle()
      } else if (k === 'i') keys.current.setTime('start')
      else if (k === 'o') keys.current.setTime('end')
      else if (k === 'n') {
        e.preventDefault()
        keys.current.addCue()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const isVideo = media && fileKind(media) === 'video'
  return (
    <Workspace
      main={
        <div className="flex flex-col gap-3">
          {media ? (
            <div className="card overflow-hidden">
              <div className="relative grid place-items-center bg-[#0b0c10]">
                <div
                  className="relative"
                  style={
                    size
                      ? {
                          aspectRatio: `${size.w}/${size.h}`,
                          width: `min(100%, calc(40vh * ${size.w / size.h}))`,
                        }
                      : { aspectRatio: '16/6', width: '100%', maxHeight: '40vh' }
                  }
                >
                  <video
                    ref={el}
                    src={url ?? undefined}
                    playsInline
                    preload="auto"
                    className="absolute inset-0 size-full"
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget
                      setDuration(Number.isFinite(v.duration) ? v.duration : 0)
                      if (v.videoWidth) setSize({ w: v.videoWidth, h: v.videoHeight })
                    }}
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                    onError={() => setBad(true)}
                    onClick={toggle}
                  />
                  <canvas
                    ref={canvas}
                    role="img"
                    aria-label={t('subtitle.media.preview')}
                    className="pointer-events-none absolute inset-0 size-full"
                  />
                </div>
                {bad && (
                  <Callout tone="neutral" className="absolute m-6 bg-surface">
                    {t('subtitle.media.noPreview')}
                  </Callout>
                )}
              </div>
              <div className="flex items-center gap-3 px-3 py-2">
                <Button
                  icon
                  size="sm"
                  variant="primary"
                  disabled={bad}
                  aria-label={t(playing ? 'player.controls.pause' : 'player.controls.play')}
                  onClick={toggle}
                >
                  {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
                </Button>
                <span className="text-caption tabular-nums text-text-2">
                  {formatTime(clock, { tenths: true })} / {formatTime(duration)}
                </span>
                {reading !== null && (
                  <span className="text-caption tabular-nums text-text-3" aria-live="polite">
                    {t('subtitle.media.reading', { percent: Math.round(reading * 100) })}
                  </span>
                )}
                <span className="ml-auto">
                  <AddFilesButton
                    multiple={false}
                    size="sm"
                    variant="ghost"
                    accept={MEDIA_ACCEPT}
                    onFiles={(f) => void add(f)}
                    label={t('subtitle.media.change')}
                  />
                </span>
              </div>
            </div>
          ) : (
            <Callout
              tone="neutral"
              icon={<Film size={18} aria-hidden />}
              action={
                <AddFilesButton
                  multiple={false}
                  size="sm"
                  accept={MEDIA_ACCEPT}
                  onFiles={(f) => void add(f)}
                  label={t('subtitle.media.add')}
                />
              }
            >
              {t('subtitle.media.none')}
            </Callout>
          )}
          {(media || cues.length > 0) && (
            <Timeline media={el} peaks={peaks} duration={duration} onSeek={seek} />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              leading={<Plus size={15} aria-hidden />}
              onClick={addCue}
            >
              {t('subtitle.list.add')}
            </Button>
            <AddFilesButton
              multiple={false}
              size="sm"
              accept={SUB_ACCEPT}
              onFiles={(f) => void add(f)}
              label={t('subtitle.file.open')}
            />
            {cues.length > 0 && (
              <AddFilesButton
                multiple={false}
                size="sm"
                accept={SUB_ACCEPT}
                onFiles={(f) => void add(f, true)}
                label={t('subtitle.file.second')}
              />
            )}
            <span className="ml-auto flex items-center gap-0.5">
              <Button
                icon
                size="sm"
                variant="ghost"
                disabled={!canUndo}
                aria-label={t('common.undo')}
                onClick={() => useSub.getState().undo()}
              >
                <Undo2 size={16} aria-hidden />
              </Button>
              <Button
                icon
                size="sm"
                variant="ghost"
                disabled={!canRedo}
                aria-label={t('common.redo')}
                onClick={() => useSub.getState().redo()}
              >
                <Redo2 size={16} aria-hidden />
              </Button>
              <Button size="sm" variant="ghost" onClick={onClose}>
                {t('subtitle.file.close')}
              </Button>
            </span>
          </div>
          <CueList issues={issues} actions={actions} />
        </div>
      }
      panel={
        <SidePanel
          issues={issues.size}
          firstIssue={[...issues.keys()]}
          now={actions.now}
          job={job}
          isVideo={!!isVideo}
        />
      }
    />
  )
}

function SidePanel({
  issues,
  firstIssue,
  now,
  job,
  isVideo,
}: {
  issues: number
  firstIssue: number[]
  now: () => number
  job: ReturnType<typeof useJob>
  isVideo: boolean
}) {
  const t = useT()
  const cues = useSub((s) => s.cues)
  const media = useSub((s) => s.media)
  const style = useSub((s) => s.style)
  const [by, setBy] = useState(0.5)
  const [rate, setRate] = useState('25-23.976')
  const [find, setFind] = useState('')
  const [to, setTo] = useState('')
  const [format, setFormat] = useState<SubFormat>('srt')
  const [quality, setQuality] = useState(3)
  const [busy, setBusy] = useState(false)
  const commit = useSub((s) => s.commit)
  const setStyle = (p: Partial<typeof style>) =>
    useSub.getState().set({ style: { ...style, ...p } })
  const has = cues.length > 0
  const chinese = async (mode: 's2twp' | 'tw2sp') => {
    setBusy(true)
    try {
      const { convertChinese } = await import('@/features/text/chinese')
      const list = useSub.getState().cues
      // 用不會出現在字幕裡的分隔字元一次轉完，比逐句快很多
      const out = (await convertChinese(list.map((c) => c.text).join('\u0001'), mode)).split(
        '\u0001',
      )
      commit(list.map((c, i) => ({ ...c, text: out[i] ?? c.text })))
    } finally {
      setBusy(false)
    }
  }
  const nextIssue = () => {
    const st = useSub.getState()
    const i = firstIssue.indexOf(st.selected ?? -1)
    st.set({ selected: firstIssue[(i + 1) % firstIssue.length] })
  }
  return (
    <>
      <Panel title={t('subtitle.export.title')}>
        <SegmentedControl<SubFormat>
          label={t('subtitle.export.format')}
          full
          size="sm"
          value={format}
          onChange={setFormat}
          options={(['srt', 'vtt', 'ass', 'lrc', 'txt'] as const).map((v) => ({
            value: v,
            label: v.toUpperCase(),
          }))}
        />
        <Button
          variant="primary"
          disabled={!has}
          leading={<Download size={16} aria-hidden />}
          onClick={() =>
            downloadBlob(
              new Blob([formatCues(cues, format, style)], { type: 'text/plain;charset=utf-8' }),
              `${useSub.getState().name}.${format}`,
            )
          }
        >
          {t('subtitle.export.save')}
        </Button>
        {!has && <p className="text-caption text-text-3">{t('subtitle.export.needCues')}</p>}
        <SliderField
          label={t('video.convert.quality')}
          value={quality}
          min={1}
          max={5}
          step={1}
          onChange={setQuality}
          format={(v) => t(`video.convert.q${v as QualityLevel}`)}
        />
        <Button
          disabled={!has || !isVideo}
          onClick={() =>
            media &&
            void job.start(t('subtitle.export.task', { name: media.name }), async (ctx) => [
              await burnIn(
                media,
                cues,
                style,
                { quality: quality as QualityLevel, maxSide: 0 },
                ctx,
              ),
            ])
          }
        >
          {t('subtitle.export.burn')}
        </Button>
        <p className="text-caption text-text-3">
          {t(isVideo ? 'subtitle.export.burnHint' : 'subtitle.export.needVideo')}
        </p>
      </Panel>
      {has && (
        <Panel title={t('subtitle.tools.title')}>
          <div className="flex items-center gap-2 text-small">
            <span className={issues ? 'text-warning-ink' : 'text-success-ink'}>
              {issues
                ? t('subtitle.tools.issues', { count: issues })
                : t('subtitle.tools.noIssues')}
            </span>
            {issues > 0 && (
              <Button size="sm" variant="ghost" className="ml-auto" onClick={nextIssue}>
                {t('subtitle.tools.next')}
              </Button>
            )}
          </div>
          <div>
            <div className="flex items-end gap-2">
              <NumberField
                size="sm"
                className="flex-1"
                label={t('subtitle.tools.shift')}
                value={by}
                min={-36000}
                max={36000}
                step={0.1}
                onChange={setBy}
              />
              <Button size="sm" onClick={() => commit(shift(cues, by))}>
                {t('subtitle.tools.shiftApply')}
              </Button>
            </div>
            <p className="mt-1 text-caption text-text-3">{t('subtitle.tools.shiftHint')}</p>
          </div>
          {media && (
            <Button
              size="sm"
              className="h-auto min-h-8 whitespace-normal py-1.5"
              onClick={() => {
                const s = useSub.getState()
                const c = s.cues.find((x) => x.id === s.selected)
                if (c) commit(shift(cues, now() - c.start))
              }}
            >
              {t('subtitle.tools.toPlayhead')}
            </Button>
          )}
          <div>
            <div className="flex items-end gap-2">
              <Select
                className="flex-1"
                size="sm"
                label={t('subtitle.tools.scale')}
                value={rate}
                onChange={setRate}
                options={['25-23.976', '23.976-25', '30-29.97', '29.97-30', '25-24', '24-25'].map(
                  (v) => ({ value: v, label: v.replace('-', ' → ') }),
                )}
              />
              <Button
                size="sm"
                onClick={() => {
                  const [a, b] = rate.split('-').map(Number)
                  commit(scaleTime(cues, a / b))
                }}
              >
                {t('common.apply')}
              </Button>
            </div>
            <p className="mt-1 text-caption text-text-3">{t('subtitle.tools.scaleHint')}</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('subtitle.tools.find')} htmlFor="sub-find">
              <input
                id="sub-find"
                className="field"
                value={find}
                onChange={(e) => setFind(e.target.value)}
              />
            </Field>
            <Field label={t('subtitle.tools.replace')} htmlFor="sub-to">
              <input
                id="sub-to"
                className="field"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </Field>
          </div>
          <Button
            size="sm"
            disabled={!find}
            onClick={() => {
              const n = cues.reduce((a, c) => a + c.text.split(find).length - 1, 0)
              if (n) commit(cues.map((c) => ({ ...c, text: c.text.split(find).join(to) })))
              toast(t('subtitle.tools.replaced', { count: n }))
            }}
          >
            {t('subtitle.tools.replaceAll')}
          </Button>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" loading={busy} onClick={() => void chinese('s2twp')}>
              {t('subtitle.tools.s2t')}
            </Button>
            <Button size="sm" disabled={busy} onClick={() => void chinese('tw2sp')}>
              {t('subtitle.tools.t2s')}
            </Button>
            <Button size="sm" onClick={() => commit(fixOverlaps(cues))}>
              {t('subtitle.tools.fix')}
            </Button>
          </div>
        </Panel>
      )}
      <Panel title={t('subtitle.style.title')}>
        <p className="-mt-3 text-caption text-text-3">{t('subtitle.style.hint')}</p>
        <SliderField
          label={t('subtitle.style.size')}
          value={style.size}
          min={2.5}
          max={12}
          step={0.5}
          onChange={(size) => setStyle({ size })}
          format={(v) => `${v}%`}
        />
        <SliderField
          label={t('subtitle.style.bottom')}
          value={style.bottom}
          min={0}
          max={85}
          step={1}
          onChange={(bottom) => setStyle({ bottom })}
          format={(v) => `${v}%`}
        />
        <ColorPicker
          label={t('subtitle.style.color')}
          value={style.color}
          onChange={(color) => setStyle({ color })}
        />
        <Switch
          label={t('subtitle.style.box')}
          checked={style.box}
          onChange={(box) => setStyle({ box })}
        />
        {!style.box && (
          <>
            <ColorPicker
              label={t('subtitle.style.outline')}
              value={style.outline}
              onChange={(outline) => setStyle({ outline })}
            />
            <SliderField
              label={t('subtitle.style.stroke')}
              value={style.stroke}
              min={0}
              max={20}
              step={1}
              onChange={(stroke) => setStyle({ stroke })}
              format={(v) => `${v}%`}
            />
          </>
        )}
        <Switch
          label={t('subtitle.style.bold')}
          checked={style.bold}
          onChange={(bold) => setStyle({ bold })}
        />
      </Panel>
    </>
  )
}
