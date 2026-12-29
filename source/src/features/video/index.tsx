/** 影片工具（#/video）：轉檔、剪輯、合併、分割、縮圖總覽，共用同一份影片清單。 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { FlipHorizontal2, Film, RotateCcw, RotateCw, X } from 'lucide-react'
import { ModulePage, Workspace } from '@/components/layout/ModulePage'
import {
  AddFilesButton,
  Badge,
  Button,
  Callout,
  ColorPicker,
  DropTarget,
  DropZone,
  Field,
  FileName,
  JobStage,
  NumberField,
  Panel,
  RangeSlider,
  SegmentedControl,
  Select,
  SliderField,
  SortableList,
  Switch,
  Tabs,
  useJob,
  type Job,
} from '@/components/ui'
import { EmptyIllustration } from '@/design/illustrations'
import { cn } from '@/lib/cn'
import { formatBytes, formatTime } from '@/lib/format'
import { readMediaInfo, type MediaInfo } from '@/lib/media/compose'
import { splitRanges, type QualityLevel } from '@/lib/media/plan'
import { useIncomingFiles } from '@/stores/fileBus'
import { useUnsaved } from '@/stores/ui'
import { useT } from '@/i18n'
import {
  ASPECTS,
  contactSheet,
  convertVideo,
  editSize,
  editVideo,
  isAudioTarget,
  isTrimOnly,
  mergeVideos,
  splitExact,
  splitVideo,
} from './engine'
import { EditPreview } from './Preview'
import { defaultEdit, useVideo, type ConvertTarget, type VideoItem, type VideoTab } from './store'

const ACCEPT =
  'video/*,.mp4,.m4v,.mov,.webm,.mkv,.avi,.wmv,.flv,.ts,.mts,.m2ts,.3gp,.ogv,.mpg,.mpeg'
const TABS: VideoTab[] = ['convert', 'edit', 'merge', 'split', 'sheet']

export default function VideoPage() {
  const t = useT()
  const tab = useVideo((s) => s.tab)
  const items = useVideo((s) => s.items)
  const job = useJob('video')

  const add = useCallback(async (files: File[]) => {
    const st = useVideo.getState()
    const before = new Set(st.items.map((i) => i.id))
    st.add(files)
    for (const it of useVideo.getState().items) {
      if (before.has(it.id)) continue
      const info = await readMediaInfo(it.file)
      useVideo.getState().setInfo(it.id, info)
    }
  }, [])
  useIncomingFiles('video', (p) => {
    const want = p.meta?.tab as VideoTab | undefined
    if (want && TABS.includes(want)) useVideo.getState().setTab(want)
    job.reset()
    void add(p.files)
  })
  useUnsaved('video', job.phase === 'working')

  const total = items.reduce((a, i) => a + i.file.size, 0)
  return (
    <ModulePage module="video">
      <Tabs<VideoTab>
        value={tab}
        onChange={(v) => {
          if (job.phase !== 'working') {
            job.reset()
            useVideo.getState().setTab(v)
          }
        }}
        label={t('video.tabs.label')}
        className="mb-5"
        items={TABS.map((v) => ({ value: v, label: t(`video.tabs.${v}`) }))}
      />
      <DropTarget onFiles={(f) => void add(f)} accept={ACCEPT}>
        {items.length === 0 ? (
          <div data-tour="dropzone">
            <DropZone
              onFiles={(f) => void add(f)}
              accept={ACCEPT}
              title={t('video.drop.title')}
              formats={t('video.drop.formats')}
              illustration={<EmptyIllustration module="video" />}
            >
              <p className="mt-3 max-w-md text-caption text-text-3">{t('video.drop.hint')}</p>
            </DropZone>
          </div>
        ) : (
          <JobStage
            job={job}
            module="video"
            targets={
              tab === 'sheet' ? ['tools', 'convert'] : ['player', 'gif', 'subtitle', 'video']
            }
            originalSize={tab === 'convert' ? total : undefined}
          >
            {tab === 'convert' && <ConvertView job={job} add={add} />}
            {tab === 'edit' && <EditView job={job} add={add} />}
            {tab === 'merge' && <MergeView job={job} add={add} />}
            {tab === 'split' && <SplitView job={job} add={add} />}
            {tab === 'sheet' && <SheetView job={job} add={add} />}
          </JobStage>
        )}
      </DropTarget>
    </ModulePage>
  )
}

type ViewProps = { job: Job; add: (f: File[]) => Promise<void> }

const CODEC_NAME: Record<string, string> = { avc: 'H.264', hevc: 'HEVC' }
const describe = (i: VideoItem) => {
  const x = i.info
  if (!x) return formatBytes(i.file.size)
  return [
    x.width ? `${x.width} × ${x.height}` : '',
    formatTime(x.duration),
    x.videoCodec ? (CODEC_NAME[x.videoCodec] ?? x.videoCodec.toUpperCase()) : '',
    formatBytes(i.file.size),
  ]
    .filter(Boolean)
    .join('・')
}

function ItemRow({
  item,
  handle,
  pickable,
}: {
  item: VideoItem
  handle?: ReactNode
  pickable?: boolean
}) {
  const t = useT()
  const active = useVideo((s) => s.current === item.id) && pickable
  const body = (
    <>
      <span className="grid size-10 shrink-0 place-items-center rounded-md bg-surface-2 text-accent-ink">
        <Film size={18} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <FileName name={item.file.name} className="text-body font-medium" />
        <span className="block truncate text-caption tabular-nums text-text-3">
          {item.info === undefined ? t('video.list.reading') : describe(item)}
        </span>
        {item.info === null && (
          <span className="mt-0.5 block text-caption text-warning-ink">
            {t('video.list.unknown')}
          </span>
        )}
      </span>
      {item.info && !item.info.audioCodec && <Badge>{t('video.list.noAudio')}</Badge>}
    </>
  )
  return (
    <div
      className={cn(
        'card flex items-center gap-2 p-2',
        active && 'border-[var(--accent)] ring-1 ring-[var(--accent)]',
      )}
    >
      {handle}
      {pickable ? (
        <button
          type="button"
          aria-pressed={!!active}
          onClick={() => useVideo.getState().select(item.id)}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left"
        >
          {body}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-3">{body}</div>
      )}
      <Button
        icon
        size="sm"
        variant="ghost"
        aria-label={t('video.list.remove', { name: item.file.name })}
        onClick={() => useVideo.getState().remove(item.id)}
      >
        <X size={16} aria-hidden />
      </Button>
    </div>
  )
}

function ItemList({
  add,
  pickable,
  sortable,
}: {
  add: ViewProps['add']
  pickable?: boolean
  sortable?: boolean
}) {
  const t = useT()
  const items = useVideo((s) => s.items)
  return (
    <div className="flex flex-col gap-3">
      {sortable ? (
        <SortableList
          items={items}
          getId={(i) => i.id}
          onReorder={(x) => useVideo.getState().reorder(x)}
          label={t('video.list.order')}
          render={(i, _n, handle) => <ItemRow item={i} handle={handle} />}
        />
      ) : (
        items.map((i) => <ItemRow key={i.id} item={i} pickable={pickable && items.length > 1} />)
      )}
      <div className="flex flex-wrap items-center gap-2">
        <AddFilesButton
          onFiles={(f) => void add(f)}
          accept={ACCEPT}
          size="sm"
          label={t('video.list.add')}
        />
        <Button size="sm" variant="ghost" onClick={() => useVideo.getState().clear()}>
          {t('common.clearAll')}
        </Button>
      </div>
    </div>
  )
}

const useCurrentItem = () => useVideo((s) => s.items.find((i) => i.id === s.current) ?? s.items[0])

function QualityFields({ video = true }: { video?: boolean }) {
  const t = useT()
  const o = useVideo((s) => s.options)
  const set = useVideo((s) => s.setOptions)
  if (!video) return null
  return (
    <>
      <SliderField
        label={t('video.convert.quality')}
        value={o.quality}
        min={1}
        max={5}
        step={1}
        onChange={(q) => set({ quality: q as QualityLevel })}
        format={(v) => t(`video.convert.q${v as QualityLevel}`)}
      />
      <Select
        label={t('video.convert.maxSide')}
        value={o.maxSide}
        onChange={(maxSide) => set({ maxSide })}
        options={[
          { value: '0', label: t('video.convert.keep') },
          ...['3840', '2560', '1920', '1280', '854', '640'].map((v) => ({
            value: v,
            label: `${v} px`,
          })),
        ]}
      />
      <Select
        label={t('video.convert.fps')}
        value={o.fps}
        onChange={(fps) => set({ fps })}
        options={[
          { value: '0', label: t('video.convert.keepFps') },
          ...['60', '30', '24', '15'].map((v) => ({ value: v, label: `${v} fps` })),
        ]}
      />
    </>
  )
}

function ConvertView({ job, add }: ViewProps) {
  const t = useT()
  const items = useVideo((s) => s.items)
  const o = useVideo((s) => s.options)
  const set = useVideo((s) => s.setOptions)
  const audio = isAudioTarget(o.target)
  const reading = items.some((i) => i.info === undefined)
  const run = () =>
    job.start(t('video.convert.task', { count: items.length }), async ({ signal, progress }) => {
      const out = []
      for (const [n, item] of items.entries()) {
        out.push(
          await convertVideo(
            item,
            {
              target: o.target,
              remux: o.remux,
              quality: o.quality,
              maxSide: Number(o.maxSide),
              fps: Number(o.fps),
              mute: o.mute,
            },
            { signal, progress: (p) => progress(p === null ? null : (n + p) / items.length) },
          ),
        )
      }
      return out
    })
  return (
    <Workspace
      main={<ItemList add={add} />}
      panel={
        <Panel title={t('video.convert.title')}>
          <Select<ConvertTarget>
            label={t('video.convert.target')}
            value={o.target}
            onChange={(target) => set({ target })}
            options={[
              { value: 'mp4', label: 'MP4（H.264）' },
              { value: 'webm', label: 'WebM（VP9）' },
              { value: 'mov', label: 'MOV（H.264）' },
              { value: 'mkv', label: 'MKV（H.264）' },
              ...(['mp3', 'm4a', 'wav', 'flac'] as const).map((v) => ({
                value: v,
                label: `${v.toUpperCase()}・${t('video.convert.groupAudio')}`,
              })),
            ]}
          />
          {!audio && (
            <>
              <Switch
                label={t('video.convert.remux')}
                description={t('video.convert.remuxHint')}
                checked={o.remux}
                onChange={(remux) => set({ remux })}
              />
              <QualityFields video={!o.remux} />
              <Switch
                label={t('video.convert.mute')}
                checked={o.mute}
                onChange={(mute) => set({ mute })}
              />
            </>
          )}
          <Button variant="primary" size="lg" disabled={reading} onClick={() => void run()}>
            {items.length > 1
              ? t('video.convert.startMany', { count: items.length })
              : t('video.convert.start')}
          </Button>
        </Panel>
      }
    />
  )
}

function EditView({ job, add }: ViewProps) {
  const t = useT()
  const item = useCurrentItem()
  const e = useVideo((s) => s.edit)
  const set = useVideo((s) => s.setEdit)
  const o = useVideo((s) => s.options)
  const [fast, setFast] = useState(false)
  const now = useRef(0)
  const info = item?.info
  // 切到剪輯分頁時，若還沒設定範圍就用整支影片
  useEffect(() => {
    if (info && e.end === 0) set({ end: info.duration })
  }, [info, e.end, set])
  if (!item) return null
  if (!info || !info.width)
    return (
      <div className="flex flex-col gap-4">
        <ItemList add={add} pickable />
        {info !== undefined && <Callout tone="warning">{t('video.edit.noInfo')}</Callout>}
      </div>
    )
  const trimOnly = isTrimOnly(e)
  const size = editSize(e, info, Number(o.maxSide))
  const run = () =>
    job.start(t('video.edit.task', { name: item.file.name }), async (ctx) => {
      if (fast && trimOnly && !e.mute) {
        const [r] = await splitVideo(item.file, [{ start: e.start, end: e.end }], ctx)
        return [{ ...r, name: r.name.replace('part1', 'trimmed') }]
      }
      return [
        await editVideo(
          item.file,
          info,
          e,
          { quality: o.quality, maxSide: Number(o.maxSide), fps: Number(o.fps) },
          ctx,
        ),
      ]
    })
  return (
    <Workspace
      main={
        <div className="flex flex-col gap-4">
          <EditPreview
            key={item.id}
            file={item.file}
            info={info}
            onTime={(x) => (now.current = x)}
          />
          <div className="card flex flex-col gap-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-small font-semibold">{t('video.edit.range')}</span>
              <span className="text-caption tabular-nums text-text-2">
                {t('video.edit.keepLen', {
                  value: formatTime((e.end - e.start) / e.speed, { tenths: true }),
                })}
              </span>
            </div>
            <RangeSlider
              value={[e.start, e.end]}
              max={info.duration}
              step={0.05}
              minGap={0.1}
              trackHeight={28}
              format={(v) => formatTime(v, { tenths: true })}
              onChange={([start, end]) => set({ start, end })}
            />
            <div className="flex flex-wrap items-end gap-2">
              <NumberField
                label={t('video.edit.from')}
                size="sm"
                className="w-36"
                value={Number(e.start.toFixed(2))}
                min={0}
                max={Math.max(0, e.end - 0.1)}
                step={0.1}
                onChange={(start) => set({ start })}
              />
              <NumberField
                label={t('video.edit.to')}
                size="sm"
                className="w-36"
                value={Number(e.end.toFixed(2))}
                min={e.start + 0.1}
                max={info.duration}
                step={0.1}
                onChange={(end) => set({ end })}
              />
              <Button
                size="sm"
                onClick={() => now.current < e.end - 0.1 && set({ start: now.current })}
              >
                {t('video.edit.setStart')}
              </Button>
              <Button
                size="sm"
                onClick={() => now.current > e.start + 0.1 && set({ end: now.current })}
              >
                {t('video.edit.setEnd')}
              </Button>
            </div>
          </div>
          <ItemList add={add} pickable />
        </div>
      }
      panel={
        <Panel title={t('video.edit.frame')}>
          <div className="flex gap-2">
            <Button
              size="sm"
              className="flex-1"
              leading={<RotateCw size={15} aria-hidden />}
              onClick={() => set({ rotate: ((e.rotate + 90) % 360) as 0 | 90 | 180 | 270 })}
            >
              {t('video.edit.rotate')}
            </Button>
            <Button
              size="sm"
              className="flex-1"
              aria-pressed={e.flip}
              leading={<FlipHorizontal2 size={15} aria-hidden />}
              onClick={() => set({ flip: !e.flip })}
            >
              {t('video.edit.flip')}
            </Button>
          </div>
          <Select
            label={t('video.edit.aspect')}
            value={e.aspect}
            onChange={(aspect) => set({ aspect })}
            options={Object.keys(ASPECTS).map((v) => ({
              value: v,
              label: v === 'free' ? t('video.edit.free') : v,
            }))}
          />
          {e.aspect !== 'free' && <CropPosition info={info} />}
          <h3 className="text-h3 font-semibold">{t('video.edit.sound')}</h3>
          <SliderField
            label={t('video.edit.speed')}
            value={e.speed}
            min={0.25}
            max={4}
            step={0.05}
            origin={1}
            onChange={(speed) => set({ speed })}
            format={(v) => `${v.toFixed(2).replace(/\.?0+$/, '')}×`}
          />
          {!e.mute && (
            <SliderField
              label={t('video.edit.volume')}
              value={e.volume}
              min={0}
              max={2}
              step={0.05}
              origin={1}
              onChange={(volume) => set({ volume })}
              format={(v) => `${Math.round(v * 100)}%`}
            />
          )}
          <Switch
            label={t('video.convert.mute')}
            checked={e.mute}
            onChange={(mute) => set({ mute })}
          />
          <SliderField
            label={t('video.edit.fadeIn')}
            value={e.fadeIn}
            min={0}
            max={5}
            step={0.1}
            onChange={(fadeIn) => set({ fadeIn })}
            format={(v) => t('video.edit.seconds', { value: v.toFixed(1) })}
          />
          <SliderField
            label={t('video.edit.fadeOut')}
            value={e.fadeOut}
            min={0}
            max={5}
            step={0.1}
            onChange={(fadeOut) => set({ fadeOut })}
            format={(v) => t('video.edit.seconds', { value: v.toFixed(1) })}
          />
          <h3 className="text-h3 font-semibold">{t('video.convert.title')}</h3>
          {trimOnly && !e.mute && (
            <Switch
              label={t('video.edit.fast')}
              description={t('video.edit.fastHint')}
              checked={fast}
              onChange={setFast}
            />
          )}
          {!(fast && trimOnly && !e.mute) && (
            <>
              <QualityFields />
              <p className="text-caption tabular-nums text-text-3">{t('video.edit.size', size)}</p>
            </>
          )}
          <Button variant="primary" size="lg" onClick={() => void run()}>
            {t('video.edit.start')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            leading={<RotateCcw size={14} aria-hidden />}
            onClick={() => set(defaultEdit(info.duration))}
          >
            {t('video.edit.reset')}
          </Button>
        </Panel>
      }
    />
  )
}

/** 只顯示真的能移動的方向 */
function CropPosition({ info }: { info: MediaInfo }) {
  const t = useT()
  const e = useVideo((s) => s.edit)
  const set = useVideo((s) => s.setEdit)
  const turned = e.rotate % 180 !== 0
  const src = turned ? info.height / info.width : info.width / info.height
  const ratio = ASPECTS[e.aspect] ?? src
  if (Math.abs(ratio - src) < 0.005) return null
  return ratio < src ? (
    <SliderField
      label={t('video.edit.posX')}
      value={e.cropX}
      min={0}
      max={1}
      step={0.01}
      onChange={(cropX) => set({ cropX })}
      format={(v) => `${Math.round(v * 100)}%`}
    />
  ) : (
    <SliderField
      label={t('video.edit.posY')}
      value={e.cropY}
      min={0}
      max={1}
      step={0.01}
      onChange={(cropY) => set({ cropY })}
      format={(v) => `${Math.round(v * 100)}%`}
    />
  )
}

function MergeView({ job, add }: ViewProps) {
  const t = useT()
  const items = useVideo((s) => s.items)
  const o = useVideo((s) => s.options)
  const set = useVideo((s) => s.setOptions)
  const total = items.reduce((a, i) => a + (i.info?.duration ?? 0), 0)
  const reading = items.some((i) => i.info === undefined)
  return (
    <Workspace
      main={
        <div className="flex flex-col gap-3">
          <p className="text-small text-text-2">{t('video.merge.hint')}</p>
          <ItemList add={add} sortable />
        </div>
      }
      panel={
        <Panel title={t('video.convert.title')}>
          <QualityFields />
          <Switch
            label={t('video.convert.mute')}
            checked={o.mute}
            onChange={(mute) => set({ mute })}
          />
          <p className="text-caption tabular-nums text-text-3">
            {items.length < 2
              ? t('video.merge.need')
              : t('video.merge.total', { count: items.length, value: formatTime(total) })}
          </p>
          <Button
            variant="primary"
            size="lg"
            disabled={items.length < 2 || reading}
            onClick={() =>
              void job.start(t('video.merge.task', { count: items.length }), async (ctx) => [
                await mergeVideos(
                  items,
                  {
                    quality: o.quality,
                    maxSide: Number(o.maxSide),
                    fps: Number(o.fps),
                    mute: o.mute,
                  },
                  ctx,
                ),
              ])
            }
          >
            {t('video.merge.start')}
          </Button>
        </Panel>
      }
    />
  )
}

function SplitView({ job, add }: ViewProps) {
  const t = useT()
  const item = useCurrentItem()
  const o = useVideo((s) => s.options)
  const set = useVideo((s) => s.setOptions)
  if (!item) return null
  const duration = item.info?.duration ?? 0
  const ranges = splitRanges(
    duration,
    o.splitMode,
    o.splitMode === 'length' ? o.splitLength : o.splitParts,
  )
  const ok = ranges.length > 0 && ranges.length <= 200
  return (
    <Workspace
      main={<ItemList add={add} pickable />}
      panel={
        <Panel title={t('video.split.mode')}>
          <SegmentedControl<'length' | 'parts'>
            label={t('video.split.mode')}
            full
            value={o.splitMode}
            onChange={(splitMode) => set({ splitMode })}
            options={[
              { value: 'length', label: t('video.split.byLength') },
              { value: 'parts', label: t('video.split.byParts') },
            ]}
          />
          {o.splitMode === 'length' ? (
            <NumberField
              label={t('video.split.length')}
              value={o.splitLength}
              min={1}
              max={36000}
              onChange={(splitLength) => set({ splitLength })}
            />
          ) : (
            <NumberField
              label={t('video.split.parts')}
              value={o.splitParts}
              min={2}
              max={200}
              onChange={(splitParts) => set({ splitParts })}
            />
          )}
          {duration > 0 ? (
            <p className={cn('text-caption tabular-nums', ok ? 'text-text-3' : 'text-warning-ink')}>
              {ok
                ? t('video.split.plan', {
                    count: ranges.length,
                    value: formatTime(ranges[0].end - ranges[0].start),
                  })
                : t('video.split.tooMany', { count: ranges.length })}
            </p>
          ) : (
            item.info !== undefined && <Callout tone="warning">{t('video.edit.noInfo')}</Callout>
          )}
          <Switch
            label={t('video.split.exact')}
            description={o.splitExact ? t('video.split.exactHint') : t('video.split.hint')}
            checked={o.splitExact}
            onChange={(v) => set({ splitExact: v })}
          />
          <Button
            variant="primary"
            size="lg"
            disabled={!ok}
            onClick={() =>
              void job.start(t('video.split.task', { name: item.file.name }), (ctx) =>
                o.splitExact && item.info
                  ? splitExact(item.file, item.info, ranges, o.quality, ctx)
                  : splitVideo(item.file, ranges, ctx),
              )
            }
          >
            {t('video.split.start')}
          </Button>
        </Panel>
      }
    />
  )
}

function SheetView({ job, add }: ViewProps) {
  const t = useT()
  const item = useCurrentItem()
  const o = useVideo((s) => s.options)
  const set = useVideo((s) => s.setOptions)
  if (!item) return null
  return (
    <Workspace
      main={<ItemList add={add} pickable />}
      panel={
        <Panel title={t('video.tabs.sheet')}>
          <p className="text-small text-text-2">
            {t('video.sheet.hint', { count: o.cols * o.rows })}
          </p>
          <SliderField
            label={t('video.sheet.cols')}
            value={o.cols}
            min={1}
            max={10}
            step={1}
            onChange={(cols) => set({ cols })}
          />
          <SliderField
            label={t('video.sheet.rows')}
            value={o.rows}
            min={1}
            max={12}
            step={1}
            onChange={(rows) => set({ rows })}
          />
          <SliderField
            label={t('video.sheet.width')}
            value={o.sheetWidth}
            min={800}
            max={6000}
            step={40}
            onChange={(sheetWidth) => set({ sheetWidth })}
            format={(v) => `${v} px`}
          />
          <Switch
            label={t('video.sheet.stamps')}
            checked={o.stamps}
            onChange={(stamps) => set({ stamps })}
          />
          <Switch
            label={t('video.sheet.header')}
            checked={o.header}
            onChange={(header) => set({ header })}
          />
          <ColorPicker
            label={t('video.sheet.bg')}
            value={o.sheetBg}
            onChange={(sheetBg) => set({ sheetBg })}
          />
          <Field label={t('video.sheet.format')}>
            <SegmentedControl<'jpeg' | 'png'>
              label={t('video.sheet.format')}
              full
              value={o.sheetFormat}
              onChange={(sheetFormat) => set({ sheetFormat })}
              options={[
                { value: 'jpeg', label: 'JPG' },
                { value: 'png', label: 'PNG' },
              ]}
            />
          </Field>
          <Button
            variant="primary"
            size="lg"
            disabled={item.info === undefined}
            onClick={() =>
              void job.start(t('video.sheet.task', { name: item.file.name }), async (ctx) => [
                await contactSheet(
                  item.file,
                  item.info ?? null,
                  {
                    cols: o.cols,
                    rows: o.rows,
                    width: o.sheetWidth,
                    stamps: o.stamps,
                    header: o.header,
                    background: o.sheetBg,
                    format: o.sheetFormat,
                  },
                  ctx,
                ),
              ])
            }
          >
            {t('video.sheet.start')}
          </Button>
        </Panel>
      }
    />
  )
}
