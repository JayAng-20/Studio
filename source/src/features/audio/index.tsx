/** 音訊工具（#/audio）：波形剪輯、批次轉檔、標籤與封面 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ImagePlus,
  Music,
  Pause,
  Play,
  Redo2,
  Scissors,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { ModulePage, Workspace } from '@/components/layout/ModulePage'
import {
  AddFilesButton,
  Button,
  Callout,
  DropTarget,
  DropZone,
  Field,
  FileName,
  JobStage,
  Panel,
  SegmentedControl,
  Select,
  SliderField,
  Spinner,
  Switch,
  Tabs,
  Tooltip,
  toast,
  useJob,
  useObjectUrl,
} from '@/components/ui'
import { EmptyIllustration } from '@/design/illustrations'
import { cn } from '@/lib/cn'
import { modKey } from '@/lib/capabilities'
import { formatBytes, formatTime } from '@/lib/format'
import { useIncomingFiles } from '@/stores/fileBus'
import { useModuleShortcuts } from '@/stores/ui'
import { useT } from '@/i18n'
import {
  batchConvert,
  decodeFile,
  exportEdit,
  prepareCover,
  readTags,
  writeTags,
  type TagInfo,
} from './engine'
import {
  TAGGABLE,
  TAG_KEYS,
  canCover,
  editedLength,
  isLossless,
  noEffects,
  peaks as computePeaks,
  removeRange,
  slice,
  tidy,
  type AudioFormat,
  type Effects,
  type Region,
} from './lib'
import { Waveform } from './Waveform'

const ACCEPT =
  'audio/*,video/*,.mp3,.m4a,.aac,.wav,.flac,.ogg,.oga,.opus,.wma,.aif,.aiff,.amr,.mka,.mkv,.mp4,.mov,.webm'
type Tab = 'edit' | 'batch' | 'tags'

interface Out {
  format: AudioFormat
  kbps: string
}

export default function AudioPage() {
  const t = useT()
  const [tab, setTab] = useState<Tab>('edit')
  const [files, setFiles] = useState<File[]>([])
  const [fx, setFx] = useState<Effects>(noEffects)
  const [out, setOut] = useState<Out>({ format: 'mp3', kbps: '192' })
  const add = useCallback((f: File[]) => setFiles((s) => [...s, ...f]), [])
  useIncomingFiles('audio', (p) => {
    add(p.files)
    setTab(p.files.length > 1 ? 'batch' : 'edit')
  })
  const shown = tab === 'tags' ? files.filter((f) => TAGGABLE.test(f.name)) : files
  const remove = (f: File) => setFiles((s) => s.filter((x) => x !== f))
  return (
    <ModulePage module="audio">
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        label={t('audio.tabs.label')}
        className="mb-5"
        items={(['edit', 'batch', 'tags'] as const).map((v) => ({
          value: v,
          label: t(`audio.tabs.${v}`),
        }))}
      />
      <DropTarget onFiles={add} accept={tab === 'tags' ? '.mp3,.m4a,.flac,.ogg,.opus' : ACCEPT}>
        {shown.length === 0 ? (
          <DropZone
            key={tab}
            onFiles={add}
            accept={tab === 'tags' ? '.mp3,.m4a,.flac,.ogg,.opus' : ACCEPT}
            multiple={tab !== 'edit'}
            title={t(
              tab === 'edit'
                ? 'audio.drop.title'
                : tab === 'batch'
                  ? 'audio.drop.batchTitle'
                  : 'audio.drop.tagsTitle',
            )}
            formats={t(tab === 'tags' ? 'audio.drop.tagFormats' : 'audio.drop.formats')}
            illustration={<EmptyIllustration module="audio" />}
          />
        ) : tab === 'edit' ? (
          <EditView
            key={`${files[files.length - 1].name}-${files.length}`}
            file={files[files.length - 1]}
            onClose={() => remove(files[files.length - 1])}
            fx={fx}
            setFx={setFx}
            out={out}
            setOut={setOut}
          />
        ) : tab === 'batch' ? (
          <BatchView
            files={files}
            add={add}
            remove={remove}
            clear={() => setFiles([])}
            fx={fx}
            setFx={setFx}
            out={out}
            setOut={setOut}
          />
        ) : (
          <TagsView files={shown} add={add} remove={remove} />
        )}
      </DropTarget>
    </ModulePage>
  )
}

interface FxProps {
  fx: Effects
  setFx: (e: Effects) => void
  out: Out
  setOut: (o: Out) => void
}

function EffectFields({ fx, setFx }: Pick<FxProps, 'fx' | 'setFx'>) {
  const t = useT()
  const set = (p: Partial<Effects>) => setFx({ ...fx, ...p })
  return (
    <>
      <h3 className="text-h3 font-semibold">{t('audio.fx.title')}</h3>
      <div>
        <p className="label">{t('audio.fx.denoise')}</p>
        <SegmentedControl
          label={t('audio.fx.denoise')}
          full
          size="sm"
          value={String(fx.denoise)}
          onChange={(v) => set({ denoise: Number(v) as Effects['denoise'] })}
          options={(['0', '1', '2', '3'] as const).map((v) => ({
            value: v,
            label: t(`audio.fx.d${v}`),
          }))}
        />
      </div>
      <Select
        label={t('audio.fx.loudness')}
        value={String(fx.loudness)}
        onChange={(v) => set({ loudness: Number(v) })}
        options={[
          { value: '0', label: t('audio.fx.l0') },
          { value: '-14', label: t('audio.fx.l14') },
          { value: '-16', label: t('audio.fx.l16') },
          { value: '-23', label: t('audio.fx.l23') },
        ]}
      />
      {fx.loudness === 0 && (
        <SliderField
          label={t('audio.fx.gain')}
          value={fx.gain}
          min={-20}
          max={20}
          step={0.5}
          origin={0}
          onChange={(gain) => set({ gain })}
          format={(v) => `${v > 0 ? '+' : ''}${v} dB`}
        />
      )}
      <SliderField
        label={t('audio.fx.speed')}
        value={fx.speed}
        min={0.5}
        max={3}
        step={0.05}
        origin={1}
        onChange={(speed) => set({ speed })}
        format={(v) => `${Number(v.toFixed(2))}×`}
      />
      <Switch
        label={t('audio.fx.silence')}
        description={t('audio.fx.silenceHint')}
        checked={fx.silence}
        onChange={(silence) => set({ silence })}
      />
      <Switch
        label={t('audio.fx.karaoke')}
        description={fx.karaoke ? t('audio.fx.karaokeHint') : undefined}
        checked={fx.karaoke}
        onChange={(karaoke) => set({ karaoke })}
      />
    </>
  )
}

function OutputFields({ out, setOut }: Pick<FxProps, 'out' | 'setOut'>) {
  const t = useT()
  return (
    <>
      <h3 className="text-h3 font-semibold">{t('audio.out.title')}</h3>
      <Select<AudioFormat>
        label={t('audio.out.format')}
        value={out.format}
        onChange={(format) => setOut({ ...out, format })}
        options={[
          { value: 'mp3', label: 'MP3' },
          { value: 'm4a', label: 'M4A（AAC）' },
          { value: 'wav', label: 'WAV' },
          { value: 'flac', label: 'FLAC' },
          { value: 'opus', label: 'Opus' },
          { value: 'ogg', label: 'OGG（Vorbis）' },
        ]}
      />
      {!isLossless(out.format) && (
        <Select
          label={t('audio.out.bitrate')}
          value={out.kbps}
          onChange={(kbps) => setOut({ ...out, kbps })}
          options={['64', '96', '128', '192', '256', '320'].map((v) => ({
            value: v,
            label: `${v} kbps`,
          }))}
        />
      )}
    </>
  )
}

/* ---------- 剪輯 ---------- */

function EditView({
  file,
  onClose,
  fx,
  setFx,
  out,
  setOut,
}: { file: File; onClose: () => void } & FxProps) {
  const t = useT()
  const [buf, setBuf] = useState<AudioBuffer | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const c = new AbortController()
    decodeFile(file, c.signal)
      .then((b) => !c.signal.aborted && setBuf(b))
      .catch((e: Error) => {
        if (e.name === 'AbortError' || c.signal.aborted) return
        console.error(e)
        setFailed(true)
      })
    return () => c.abort()
  }, [file])
  if (failed)
    return (
      <Callout
        tone="danger"
        action={
          <Button size="sm" onClick={onClose}>
            {t('audio.edit.other')}
          </Button>
        }
      >
        {t('audio.edit.decodeFailed')}
      </Callout>
    )
  if (!buf)
    return (
      <div className="card flex flex-col items-center gap-4 py-16 text-text-2" aria-live="polite">
        <Spinner size={32} />
        {t('audio.edit.decoding')}
      </div>
    )
  return (
    <Editor
      file={file}
      buf={buf}
      onClose={onClose}
      fx={fx}
      setFx={setFx}
      out={out}
      setOut={setOut}
    />
  )
}

/** 依片段排程播放；位置用 AudioContext 的時鐘計算 */
function usePlayback(buf: AudioBuffer, regions: Region[], fades: { in: number; out: number }) {
  const [playing, setPlaying] = useState(false)
  const st = useRef({
    ctx: null as AudioContext | null,
    nodes: [] as AudioScheduledSourceNode[],
    at: 0,
    from: 0,
    on: false,
  })
  const total = editedLength(regions)
  const position = useCallback(() => {
    const s = st.current
    return s.on && s.ctx ? Math.min(total, s.from + Math.max(0, s.ctx.currentTime - s.at)) : s.from
  }, [total])
  const stop = useCallback(() => {
    const s = st.current
    s.from = position()
    s.on = false
    s.nodes.forEach((n) => {
      n.onended = null
      try {
        n.stop()
      } catch {
        /* 已經停止 */
      }
      n.disconnect()
    })
    s.nodes = []
    setPlaying(false)
  }, [position])
  const play = useCallback(
    (from: number) => {
      stop()
      const s = st.current
      s.ctx ??= new AudioContext()
      const ctx = s.ctx
      void ctx.resume()
      const begin = from >= total - 0.05 ? 0 : from
      const parts = slice(regions, begin, total)
      if (!parts.length) return
      const t0 = ctx.currentTime + 0.05
      const gain = ctx.createGain()
      gain.connect(ctx.destination)
      const env = (x: number) =>
        Math.min(
          fades.in ? Math.min(1, x / fades.in) : 1,
          fades.out ? Math.min(1, (total - x) / fades.out) : 1,
        )
      gain.gain.setValueAtTime(Math.max(0, env(begin)), t0)
      if (fades.in > begin) gain.gain.linearRampToValueAtTime(1, t0 + fades.in - begin)
      if (fades.out) {
        const fs = Math.max(begin, total - fades.out)
        gain.gain.setValueAtTime(env(fs), t0 + fs - begin)
        gain.gain.linearRampToValueAtTime(0, t0 + total - begin)
      }
      let at = t0
      parts.forEach((p, i) => {
        const n = ctx.createBufferSource()
        n.buffer = buf
        n.connect(gain)
        n.start(at, p.start, p.end - p.start)
        at += p.end - p.start
        if (i === parts.length - 1)
          n.onended = () => {
            s.on = false
            s.from = 0
            s.nodes = []
            setPlaying(false)
          }
        s.nodes.push(n)
      })
      s.at = t0
      s.from = begin
      s.on = true
      setPlaying(true)
    },
    [buf, regions, total, fades.in, fades.out, stop],
  )
  const seek = useCallback(
    (x: number) => {
      const on = st.current.on
      if (on) play(x)
      else st.current.from = x
    },
    [play],
  )
  useEffect(() => {
    const s = st.current
    return () => {
      s.nodes.forEach((n) => {
        n.onended = null
        n.disconnect()
      })
      void s.ctx?.close()
      s.ctx = null
      s.on = false
    }
  }, [])
  return { playing, play, stop, seek, position }
}

function Editor({
  file,
  buf,
  onClose,
  fx,
  setFx,
  out,
  setOut,
}: { file: File; buf: AudioBuffer; onClose: () => void } & FxProps) {
  const t = useT()
  const job = useJob('audio')
  const [history, setHistory] = useState<{ list: Region[][]; at: number }>({
    list: [[{ start: 0, end: buf.duration }]],
    at: 0,
  })
  const regions = history.list[history.at]
  const [sel, setSel] = useState<[number, number] | null>(null)
  const [zoom, setZoom] = useState(1)
  const [fades, setFades] = useState({ in: 0, out: 0 })
  const peaks = useMemo(() => computePeaks(buf), [buf])
  const total = editedLength(regions)
  const pb = usePlayback(buf, regions, fades)
  const { play, stop, seek, position, playing } = pb
  const [clock, setClock] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setClock(position()), 100)
    return () => clearInterval(id)
  }, [position])

  const commit = (r: Region[], at = 0) => {
    stop()
    setHistory((h) => ({
      list: [...h.list.slice(0, h.at + 1), r].slice(-60),
      at: Math.min(h.at + 1, 59),
    }))
    setSel(null)
    seek(Math.min(at, editedLength(r)))
  }
  const step = (d: number) => {
    stop()
    setSel(null)
    setHistory((h) => ({ ...h, at: Math.max(0, Math.min(h.list.length - 1, h.at + d)) }))
  }
  const cut = () => {
    if (!sel) return
    const r = removeRange(regions, sel[0], sel[1])
    if (editedLength(r) > 0.05) commit(r, sel[0])
  }
  const keep = () => sel && commit(tidy(slice(regions, sel[0], sel[1])))
  const toggle = () =>
    playing
      ? stop()
      : play(sel && (position() < sel[0] || position() > sel[1]) ? sel[0] : position())

  useModuleShortcuts([
    { keys: ['Space'], label: t('audio.edit.keyPlay') },
    { keys: ['Delete'], label: t('audio.edit.keyCut') },
    { keys: [modKey(), 'Z'], label: t('common.undo') },
  ])
  const keys = useRef({ toggle, cut, step })
  useEffect(() => {
    keys.current = { toggle, cut, step }
  })
  const editing = job.phase === 'edit'
  useEffect(() => {
    if (!editing) return
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null
      if (
        el?.closest(
          'input,textarea,select,[role="slider"],[role="switch"],[role="radio"],[role="tab"],[role="combobox"],[role="dialog"]',
        )
      )
        return
      if (e.key === ' ') {
        if (el?.tagName === 'BUTTON') return
        e.preventDefault()
        keys.current.toggle()
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        keys.current.cut()
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        keys.current.step(e.shiftKey ? 1 : -1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editing])

  const run = () => {
    stop()
    void job.start(t('audio.edit.task', { name: file.name }), async (ctx) => [
      await exportEdit(
        file,
        buf,
        regions,
        fades,
        { format: out.format, kbps: Number(out.kbps), effects: fx },
        ctx,
      ),
    ])
  }
  const tenths = (v: number) => formatTime(v, { tenths: true })
  const icon = (label: string, I: typeof Undo2, onClick: () => void, disabled = false) => (
    <Tooltip content={label}>
      <Button
        icon
        size="sm"
        variant="ghost"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
      >
        <I size={16} aria-hidden />
      </Button>
    </Tooltip>
  )
  return (
    <JobStage job={job} module="audio" targets={['player', 'subtitle', 'audio']}>
      <Workspace
        main={
          <div className="flex flex-col gap-3">
            <div className="card overflow-hidden">
              <div className="flex items-center gap-3 border-b border-border px-4 py-2">
                <Music size={17} aria-hidden className="shrink-0 text-accent-ink" />
                <FileName name={file.name} className="min-w-0 flex-1 font-medium" />
                <Button size="sm" variant="ghost" onClick={onClose}>
                  {t('audio.edit.other')}
                </Button>
              </div>
              <div className="px-3 pt-3">
                <Waveform
                  peaks={peaks}
                  regions={regions}
                  selection={sel}
                  onSelect={setSel}
                  position={position}
                  onSeek={seek}
                  zoom={zoom}
                  fades={fades}
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-3 py-2">
                <Button
                  icon
                  variant="primary"
                  aria-label={t(playing ? 'player.controls.pause' : 'player.controls.play')}
                  onClick={toggle}
                >
                  {playing ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden />}
                </Button>
                <span className="mx-2 text-small tabular-nums text-text-2">
                  {tenths(clock)} / {tenths(total)}
                </span>
                <span className="ml-auto flex items-center gap-0.5">
                  {icon(t('common.undo'), Undo2, () => step(-1), history.at === 0)}
                  {icon(
                    t('common.redo'),
                    Redo2,
                    () => step(1),
                    history.at >= history.list.length - 1,
                  )}
                  {icon(
                    t('audio.edit.zoomOut'),
                    ZoomOut,
                    () => setZoom((z) => Math.max(1, z / 2)),
                    zoom <= 1,
                  )}
                  {icon(
                    t('audio.edit.zoomIn'),
                    ZoomIn,
                    () => setZoom((z) => Math.min(64, z * 2)),
                    zoom >= 64,
                  )}
                </span>
              </div>
            </div>
            <div className="card flex min-h-14 flex-wrap items-center gap-2 px-4 py-2.5">
              {sel ? (
                <>
                  <span className="mr-auto text-small tabular-nums">
                    {t('audio.edit.selection', {
                      from: tenths(sel[0]),
                      to: tenths(sel[1]),
                      len: tenths(sel[1] - sel[0]),
                    })}
                  </span>
                  <Button size="sm" leading={<Scissors size={14} aria-hidden />} onClick={keep}>
                    {t('audio.edit.keep')}
                  </Button>
                  <Button size="sm" onClick={cut}>
                    {t('audio.edit.cut')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setSel(null)}>
                    {t('audio.edit.clear')}
                  </Button>
                </>
              ) : (
                <>
                  <span className="mr-auto text-small text-text-2">{t('audio.edit.hint')}</span>
                  {history.at > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => commit([{ start: 0, end: buf.duration }])}
                    >
                      {t('audio.edit.all')}
                    </Button>
                  )}
                </>
              )}
            </div>
            <p className="text-caption text-text-3">{t('audio.edit.previewNote')}</p>
          </div>
        }
        panel={
          <Panel title={t('audio.edit.fades')}>
            <SliderField
              label={t('audio.edit.fadeIn')}
              value={fades.in}
              min={0}
              max={10}
              step={0.1}
              onChange={(v) => (stop(), setFades((f) => ({ ...f, in: v })))}
              format={(v) => t('audio.edit.seconds', { value: v.toFixed(1) })}
            />
            <SliderField
              label={t('audio.edit.fadeOut')}
              value={fades.out}
              min={0}
              max={10}
              step={0.1}
              onChange={(v) => (stop(), setFades((f) => ({ ...f, out: v })))}
              format={(v) => t('audio.edit.seconds', { value: v.toFixed(1) })}
            />
            <EffectFields fx={fx} setFx={setFx} />
            <OutputFields out={out} setOut={setOut} />
            <Button variant="primary" size="lg" onClick={run}>
              {t('audio.edit.start')}
            </Button>
          </Panel>
        }
      />
    </JobStage>
  )
}

/* ---------- 批次 ---------- */

function BatchView({
  files,
  add,
  remove,
  clear,
  fx,
  setFx,
  out,
  setOut,
}: {
  files: File[]
  add: (f: File[]) => void
  remove: (f: File) => void
  clear: () => void
} & FxProps) {
  const t = useT()
  const job = useJob('audio')
  return (
    <JobStage
      job={job}
      module="audio"
      targets={['player']}
      originalSize={files.reduce((a, f) => a + f.size, 0)}
    >
      <Workspace
        main={
          <div className="flex flex-col gap-3">
            <ul className="flex flex-col gap-2">
              {files.map((f, i) => (
                <li key={i} className="card flex items-center gap-3 px-3 py-2">
                  <Music size={17} aria-hidden className="shrink-0 text-accent-ink" />
                  <FileName name={f.name} className="min-w-0 flex-1 font-medium" />
                  <span className="text-caption tabular-nums text-text-3">
                    {formatBytes(f.size)}
                  </span>
                  <Button
                    icon
                    size="sm"
                    variant="ghost"
                    aria-label={t('audio.batch.remove', { name: f.name })}
                    onClick={() => remove(f)}
                  >
                    <X size={16} aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <AddFilesButton
                onFiles={add}
                accept={ACCEPT}
                size="sm"
                label={t('audio.batch.add')}
              />
              <Button size="sm" variant="ghost" onClick={clear}>
                {t('common.clearAll')}
              </Button>
            </div>
          </div>
        }
        panel={
          <Panel>
            <OutputFields out={out} setOut={setOut} />
            <EffectFields fx={fx} setFx={setFx} />
            <Button
              variant="primary"
              size="lg"
              onClick={() =>
                void job.start(t('audio.batch.task', { count: files.length }), (ctx) =>
                  batchConvert(
                    files,
                    { format: out.format, kbps: Number(out.kbps), effects: fx },
                    ctx,
                  ),
                )
              }
            >
              {t('audio.batch.start')}
            </Button>
          </Panel>
        }
      />
    </JobStage>
  )
}

/* ---------- 標籤 ---------- */

function TagsView({
  files,
  add,
  remove,
}: {
  files: File[]
  add: (f: File[]) => void
  remove: (f: File) => void
}) {
  const t = useT()
  const job = useJob('audio')
  const [info, setInfo] = useState<Map<File, TagInfo>>(new Map())
  const [current, setCurrent] = useState<File>(files[0])
  const file = files.includes(current) ? current : files[0]
  const started = useRef(new Set<File>())
  useEffect(() => {
    for (const f of files) {
      if (started.current.has(f)) continue
      started.current.add(f)
      readTags(f)
        .then((x) => setInfo((m) => new Map(m).set(f, x)))
        .catch((e) => {
          console.error(e)
          toast.error(t('audio.tags.readFailed', { name: f.name }))
          remove(f)
        })
    }
  }, [files, remove, t])
  const now = info.get(file)
  const patch = (p: Partial<TagInfo>) =>
    now && setInfo((m) => new Map(m).set(file, { ...now, ...p }))
  const coverUrl = useObjectUrl(now?.cover)
  const input = useRef<HTMLInputElement>(null)
  const ready = files.every((f) => info.has(f))
  const applyAll = () => {
    if (!now) return
    setInfo((m) => {
      const n = new Map(m)
      for (const f of files) {
        const x = n.get(f)
        if (!x) continue
        const { artist, album, album_artist, date, genre } = now.tags
        n.set(f, {
          cover: now.cover,
          tags: { ...x.tags, artist, album, album_artist, date, genre },
        })
      }
      return n
    })
    toast.success(t('audio.tags.applied', { count: files.length }))
  }
  const run = () =>
    job.start(t('audio.tags.task', { count: files.length }), async (ctx) => {
      const out = []
      for (const [i, f] of files.entries()) {
        out.push(await writeTags(f, info.get(f)!, { signal: ctx.signal, progress: () => {} }))
        ctx.progress((i + 1) / files.length)
      }
      return out
    })
  return (
    <JobStage job={job} module="audio" targets={['player']}>
      <Workspace
        main={
          !now ? (
            <div
              className="card flex flex-col items-center gap-4 py-16 text-text-2"
              aria-live="polite"
            >
              <Spinner size={28} />
              {t('audio.tags.reading')}
            </div>
          ) : (
            <div className="card grid gap-6 p-5 sm:grid-cols-[180px_1fr]">
              <div className="flex flex-col items-center gap-2">
                <div className="grid aspect-square w-full max-w-[180px] place-items-center overflow-hidden rounded-lg bg-surface-2 text-text-3 ring-1 ring-border">
                  {coverUrl ? (
                    <img
                      src={coverUrl}
                      alt={t('audio.tags.cover')}
                      className="size-full object-cover"
                    />
                  ) : (
                    <span className="flex flex-col items-center gap-2 text-caption">
                      <Music size={34} aria-hidden />
                      {t('audio.tags.noCover')}
                    </span>
                  )}
                </div>
                {canCover(file.name) ? (
                  <>
                    <Button
                      size="sm"
                      leading={<ImagePlus size={15} aria-hidden />}
                      onClick={() => input.current?.click()}
                    >
                      {t('audio.tags.chooseCover')}
                    </Button>
                    {now.cover && (
                      <Button size="sm" variant="ghost" onClick={() => patch({ cover: null })}>
                        {t('audio.tags.removeCover')}
                      </Button>
                    )}
                    <input
                      ref={input}
                      type="file"
                      accept="image/*,.heic"
                      className="sr-only"
                      tabIndex={-1}
                      aria-hidden
                      data-testid="cover-input"
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        e.target.value = ''
                        if (f)
                          prepareCover(f)
                            .then((cover) => patch({ cover }))
                            .catch(() => toast.error(t('errors.unsupportedFile')))
                      }}
                    />
                  </>
                ) : (
                  <p className="text-center text-caption text-text-3">
                    {t('audio.tags.coverUnsupported')}
                  </p>
                )}
              </div>
              <div className="grid content-start gap-3 sm:grid-cols-2">
                {TAG_KEYS.map((k) => (
                  <Field
                    key={k}
                    label={t(`audio.tags.${k}`)}
                    htmlFor={`tag-${k}`}
                    className={cn((k === 'title' || k === 'comment') && 'sm:col-span-2')}
                  >
                    <input
                      id={`tag-${k}`}
                      className="field"
                      value={now.tags[k]}
                      onChange={(e) => patch({ tags: { ...now.tags, [k]: e.target.value } })}
                    />
                  </Field>
                ))}
              </div>
            </div>
          )
        }
        panel={
          <Panel>
            <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
              {files.map((f, i) => (
                <li
                  key={i}
                  className={cn(
                    'flex items-center gap-1 rounded-md',
                    f === file && 'bg-[color-mix(in_srgb,var(--accent)_12%,transparent)]',
                  )}
                >
                  <button
                    type="button"
                    aria-pressed={f === file}
                    className="min-w-0 flex-1 px-2.5 py-2 text-left text-small"
                    onClick={() => setCurrent(f)}
                  >
                    <FileName name={f.name} />
                  </button>
                  <Button
                    icon
                    size="sm"
                    variant="ghost"
                    aria-label={t('audio.batch.remove', { name: f.name })}
                    onClick={() => remove(f)}
                  >
                    <X size={14} aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
            <AddFilesButton
              onFiles={add}
              accept=".mp3,.m4a,.flac,.ogg,.opus"
              size="sm"
              label={t('audio.batch.add')}
            />
            {files.length > 1 && (
              <div>
                <Button size="sm" className="w-full" disabled={!ready} onClick={applyAll}>
                  {t('audio.tags.applyAll')}
                </Button>
                <p className="mt-1.5 text-caption text-text-3">{t('audio.tags.applyAllHint')}</p>
              </div>
            )}
            <Button variant="primary" size="lg" disabled={!ready} onClick={() => void run()}>
              {files.length > 1
                ? t('audio.tags.startMany', { count: files.length })
                : t('audio.tags.start')}
            </Button>
            <p className="text-caption text-text-3">{t('audio.tags.lossless')}</p>
          </Panel>
        }
      />
    </JobStage>
  )
}
