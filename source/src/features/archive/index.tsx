/** 壓縮與解壓縮（#/archive）：先看內容再解開，或把檔案壓成 ZIP／7z／tar */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ChevronRight,
  File as FileIcon,
  Folder,
  FolderDown,
  FolderPlus,
  Lock,
  X,
} from 'lucide-react'
import { ModulePage, Workspace } from '@/components/layout/ModulePage'
import {
  AddFilesButton,
  Badge,
  Button,
  Callout,
  Dialog,
  DropTarget,
  DropZone,
  Field,
  FileName,
  JobStage,
  NumberField,
  Panel,
  SegmentedControl,
  Select,
  SliderField,
  Spinner,
  Switch,
  Tabs,
  toast,
  useJob,
  useObjectUrl,
} from '@/components/ui'
import { EmptyIllustration } from '@/design/illustrations'
import { relPath } from '@/lib/files'
import { formatBytes } from '@/lib/format'
import { useIncomingFiles } from '@/stores/fileBus'
import { isAbortError, type TaskResult } from '@/stores/tasks'
import { useT } from '@/i18n'
import {
  WrongPassword,
  canPickFolder,
  extract,
  openArchive,
  pack,
  saveToFolder,
  withEncoding,
  type OpenArchive,
  type PackFormat,
} from './engine'
import { ZIP_ENCODINGS, archiveBase, listFolder, type Row, type ZipEncoding } from './lib'
import { fileKind } from '@/lib/files'

type Tab = 'open' | 'pack'

export default function ArchivePage() {
  const t = useT()
  const [tab, setTab] = useState<Tab>('open')
  const [incoming, setIncoming] = useState<File[] | null>(null)
  useIncomingFiles('archive', (p) => {
    const isArchive = p.files.every((f) => fileKind(f) === 'archive')
    setTab(isArchive ? 'open' : 'pack')
    setIncoming(p.files)
  })
  return (
    <ModulePage module="archive">
      <Tabs<Tab>
        value={tab}
        onChange={(v) => {
          setIncoming(null)
          setTab(v)
        }}
        label={t('archive.tabs.label')}
        className="mb-5"
        items={[
          { value: 'open', label: t('archive.tabs.open') },
          { value: 'pack', label: t('archive.tabs.pack') },
        ]}
      />
      {tab === 'open' ? <OpenView initial={incoming} /> : <PackView initial={incoming} />}
    </ModulePage>
  )
}

function OpenView({ initial }: { initial: File[] | null }) {
  const t = useT()
  const [archive, setArchive] = useState<OpenArchive | null>(null)
  const [loading, setLoading] = useState(false)
  const [bad, setBad] = useState(false)
  const [ask, setAsk] = useState<{
    wrong: boolean
    files?: File[]
    retry?: (pw: string) => void
  } | null>(null)
  const job = useJob('archive')

  const open = useCallback(async (files: File[], password = '') => {
    setLoading(true)
    setBad(false)
    setAsk(null)
    try {
      const r = await openArchive(files, password)
      if (r.ok) setArchive(r.archive)
      else if (r.reason === 'format') setBad(true)
      else setAsk({ wrong: r.reason === 'wrong', files })
    } catch (e) {
      console.error(e)
      setBad(true)
    } finally {
      setLoading(false)
    }
  }, [])
  const started = useRef<File[] | null>(null)
  useEffect(() => {
    if (!initial || started.current === initial) return
    started.current = initial
    void open(initial)
  }, [initial, open])

  return (
    <DropTarget onFiles={(f) => (job.reset(), void open(f))}>
      {loading ? (
        <div className="card flex flex-col items-center gap-4 py-16 text-text-2" aria-live="polite">
          <Spinner size={32} />
          {t('archive.open.reading')}
        </div>
      ) : !archive ? (
        <div className="flex flex-col gap-4" data-tour="dropzone">
          {bad && <Callout tone="danger">{t('archive.open.badFormat')}</Callout>}
          <DropZone
            onFiles={(f) => void open(f)}
            title={t('archive.open.title')}
            formats={t('archive.open.formats')}
            illustration={<EmptyIllustration module="archive" />}
          >
            <p className="mt-3 max-w-md text-caption text-text-3">{t('archive.open.hint')}</p>
          </DropZone>
        </div>
      ) : (
        <JobStage job={job} module="archive" targets={['files']}>
          <Browser
            key={archive.name}
            archive={archive}
            setArchive={setArchive}
            askPassword={(wrong, retry) => setAsk({ wrong, retry })}
            job={job}
          />
        </JobStage>
      )}
      {archive && job.phase === 'done' && canPickFolder() && <SaveFolder results={job.results} />}
      <PasswordDialog
        open={!!ask}
        wrong={!!ask?.wrong}
        onClose={() => setAsk(null)}
        onSubmit={(pw) => {
          setAsk(null)
          if (ask?.files) void open(ask.files, pw)
          else ask?.retry?.(pw)
        }}
      />
    </DropTarget>
  )
}

function SaveFolder({ results }: { results: TaskResult[] }) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  return (
    <div className="mx-auto mt-4 flex max-w-3xl flex-col items-center gap-2 text-center">
      <Button
        loading={busy}
        leading={<FolderDown size={17} aria-hidden />}
        onClick={async () => {
          setBusy(true)
          try {
            const n = await saveToFolder(results)
            if (n !== null) toast.success(t('archive.open.savedFolder', { count: n }))
          } catch (e) {
            console.error(e)
            toast.error(t('archive.open.saveFailed'))
          } finally {
            setBusy(false)
          }
        }}
      >
        {t('archive.open.toFolder')}
      </Button>
      <p className="text-caption text-text-3">{t('archive.open.toFolderHint')}</p>
    </div>
  )
}

function PasswordDialog({
  open,
  wrong,
  onClose,
  onSubmit,
}: {
  open: boolean
  wrong: boolean
  onClose: () => void
  onSubmit: (pw: string) => void
}) {
  const t = useT()
  const [value, setValue] = useState('')
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t('archive.open.passwordTitle')}
      description={t('archive.open.privacy')}
      size="sm"
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit(value)
          setValue('')
        }}
      >
        <Field label={t('archive.open.password')} htmlFor="archive-pw">
          <input
            id="archive-pw"
            type="password"
            autoFocus
            autoComplete="off"
            className="field"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </Field>
        {wrong && (
          <p role="alert" className="text-small text-danger-ink">
            {t('archive.open.wrong')}
          </p>
        )}
        <Button type="submit" variant="primary" disabled={!value}>
          {t('archive.open.unlock')}
        </Button>
      </form>
    </Dialog>
  )
}

const PAGE = 300

function Browser({
  archive,
  setArchive,
  askPassword,
  job,
}: {
  archive: OpenArchive
  setArchive: (a: OpenArchive | null) => void
  askPassword: (wrong: boolean, retry: (pw: string) => void) => void
  job: ReturnType<typeof useJob>
}) {
  const t = useT()
  const [folder, setFolder] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [limit, setLimit] = useState(PAGE)
  const [preview, setPreview] = useState<TaskResult | null>(null)
  const files = useMemo(() => archive.entries.filter((e) => !e.dir), [archive])
  const rows = useMemo(() => listFolder(archive.entries, folder), [archive, folder])
  const chosen = files.filter((f) => picked.has(f.id))
  const target = chosen.length ? chosen : files
  const size = target.reduce((a, f) => a + f.size, 0)
  const under = (r: Row) =>
    r.dir
      ? files.filter((f) => f.path.startsWith(`${r.path}/`))
      : files.filter((f) => f.path === r.path)
  const toggle = (list: typeof files, on: boolean) =>
    setPicked((s) => {
      const n = new Set(s)
      list.forEach((f) => (on ? n.add(f.id) : n.delete(f.id)))
      return n
    })

  const guarded = async (list: typeof files, act: (pw: string) => Promise<void>) => {
    const attempt = async (pw: string) => {
      try {
        await act(pw)
      } catch (e) {
        if (e instanceof WrongPassword) askPassword(!!pw, (x) => void attempt(x))
        else if (!isAbortError(e)) {
          console.error(e)
          toast.error(t('archive.open.damaged'))
        }
      }
    }
    if (list.some((f) => f.encrypted) && !archive.password)
      askPassword(false, (x) => void attempt(x))
    else await attempt(archive.password)
  }
  const verify = async (pw: string, list: typeof files) => {
    // 先用最小的加密檔試密碼，避免解到一半才發現不對
    const probe = list.filter((f) => f.encrypted && f.size > 0).sort((a, b) => a.size - b.size)[0]
    if (probe && pw !== archive.password) {
      await extract(archive, [probe], pw)
      setArchive({ ...archive, password: pw })
    }
  }
  const run = () =>
    guarded(target, async (pw) => {
      await verify(pw, target)
      await job.start(t('archive.open.task', { name: archive.name }), (ctx) =>
        extract(archive, target, pw, ctx),
      )
    })
  const show = (r: Row) => {
    const list = under(r)
    void guarded(list, async (pw) => {
      const [f] = await extract(archive, list, pw)
      if (pw !== archive.password) setArchive({ ...archive, password: pw })
      setPreview(f)
    })
  }
  const crumbs = folder ? folder.split('/') : []
  return (
    <Workspace
      main={
        <div className="card overflow-hidden">
          <nav
            aria-label={archive.name}
            className="flex flex-wrap items-center gap-1 border-b border-border px-3 py-2 text-small"
          >
            <button
              type="button"
              className="rounded px-1.5 py-0.5 font-medium hover:bg-surface-2"
              onClick={() => setFolder('')}
            >
              {t('archive.open.root')}
            </button>
            {crumbs.map((c, i) => (
              <span key={i} className="flex min-w-0 items-center gap-1">
                <ChevronRight size={14} aria-hidden className="shrink-0 text-text-3" />
                <button
                  type="button"
                  className="max-w-48 truncate rounded px-1.5 py-0.5 hover:bg-surface-2"
                  onClick={() => setFolder(crumbs.slice(0, i + 1).join('/'))}
                >
                  {c}
                </button>
              </span>
            ))}
          </nav>
          <ul className="max-h-[60vh] overflow-y-auto">
            {rows.length > 0 && (
              <li className="border-b border-border px-3 py-2">
                <Check
                  label={t('archive.open.selectAll')}
                  state={checkState(rows.flatMap(under), picked)}
                  onChange={(on) => toggle(rows.flatMap(under), on)}
                  showLabel
                />
              </li>
            )}
            {rows.slice(0, limit).map((r) => (
              <li
                key={`${r.dir}-${r.path}`}
                className="flex items-center gap-2 border-b border-border px-3 last:border-0 hover:bg-surface-2"
              >
                <Check
                  label={t('archive.open.select', { name: r.name })}
                  state={checkState(under(r), picked)}
                  onChange={(on) => toggle(under(r), on)}
                />
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 text-left"
                  aria-label={t(r.dir ? 'archive.open.openFolder' : 'archive.open.preview', {
                    name: r.name,
                  })}
                  onClick={() => (r.dir ? (setFolder(r.path), setLimit(PAGE)) : show(r))}
                >
                  {r.dir ? (
                    <Folder size={18} aria-hidden className="shrink-0 text-accent-ink" />
                  ) : (
                    <FileIcon size={18} aria-hidden className="shrink-0 text-text-3" />
                  )}
                  <FileName name={r.name} className="min-w-0 flex-1 text-body" />
                  {r.encrypted && !r.dir && (
                    <Lock
                      size={13}
                      aria-label={t('archive.open.encrypted')}
                      className="shrink-0 text-text-3"
                    />
                  )}
                  <span className="hidden shrink-0 text-caption tabular-nums text-text-3 sm:inline">
                    {r.modified}
                  </span>
                  <span className="w-20 shrink-0 text-right text-caption tabular-nums text-text-2">
                    {formatBytes(r.size)}
                  </span>
                </button>
              </li>
            ))}
            {rows.length === 0 && (
              <li className="p-8 text-center text-small text-text-3">{t('archive.open.empty')}</li>
            )}
            {rows.length > limit && (
              <li className="p-3 text-center">
                <Button size="sm" onClick={() => setLimit((l) => l + PAGE)}>
                  {t('archive.open.more', { count: Math.min(PAGE, rows.length - limit) })}
                </Button>
              </li>
            )}
          </ul>
          <PreviewDialog file={preview} onClose={() => setPreview(null)} />
        </div>
      }
      panel={
        <Panel>
          <div>
            <FileName name={archive.name} className="text-h3 font-semibold" />
            <p className="mt-1 text-small tabular-nums text-text-2">
              {t('archive.open.items', {
                count: files.length,
                size: formatBytes(files.reduce((a, f) => a + f.size, 0)),
              })}
            </p>
            {files.some((f) => f.encrypted) && (
              <Badge className="mt-2" icon={<Lock size={12} aria-hidden />}>
                {t('archive.open.encrypted')}
              </Badge>
            )}
          </div>
          {archive.legacy && (
            <div>
              <Select<ZipEncoding>
                label={t('archive.open.encoding')}
                value={archive.encoding}
                onChange={(e) => {
                  setFolder('')
                  setArchive(withEncoding(archive, e))
                }}
                options={ZIP_ENCODINGS.map((v) => ({ value: v, label: ENC_LABEL[v] }))}
              />
              <p className="mt-1.5 text-caption text-text-3">{t('archive.open.encodingHint')}</p>
            </div>
          )}
          {size > 1.2e9 && (
            <Callout tone="warning">
              {t('archive.open.tooLarge', { size: formatBytes(size) })}
            </Callout>
          )}
          <Button variant="primary" size="lg" disabled={!files.length} onClick={() => void run()}>
            {chosen.length
              ? t('archive.open.extractSome', { count: chosen.length })
              : t('archive.open.extractAll')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setArchive(null)}>
            {t('archive.open.another')}
          </Button>
        </Panel>
      }
    />
  )
}

const ENC_LABEL: Record<ZipEncoding, string> = {
  'utf-8': 'UTF‑8',
  big5: '繁體中文（Big5）',
  gb18030: '简体中文（GBK）',
  shift_jis: '日本語（Shift‑JIS）',
  'euc-kr': '한국어（EUC‑KR）',
  'windows-1252': 'Western（1252）',
}

type CheckState = boolean | 'mixed'
const checkState = (list: Array<{ id: string }>, picked: Set<string>): CheckState => {
  const n = list.filter((f) => picked.has(f.id)).length
  return n === 0 ? false : n === list.length ? true : 'mixed'
}

function Check({
  label,
  state,
  onChange,
  showLabel,
}: {
  label: string
  state: CheckState
  onChange: (on: boolean) => void
  showLabel?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === 'mixed'
  }, [state])
  return (
    <label className="flex min-h-8 cursor-pointer items-center gap-2 text-small text-text-2">
      <input
        ref={ref}
        type="checkbox"
        aria-label={showLabel ? undefined : label}
        checked={state === true}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 accent-[var(--accent-strong)]"
      />
      {showLabel && label}
    </label>
  )
}

function PreviewDialog({ file, onClose }: { file: TaskResult | null; onClose: () => void }) {
  return (
    <Dialog
      open={!!file}
      onOpenChange={(o) => !o && onClose()}
      title={file?.name.split('/').pop() ?? ''}
      size="lg"
    >
      {file && <PreviewBody file={file} />}
    </Dialog>
  )
}

function PreviewBody({ file }: { file: TaskResult }) {
  const t = useT()
  const type = file.blob.type
  const url = useObjectUrl(/^(image|video|audio)\//.test(type) ? file.blob : null)
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    if (!/^text\/|json/.test(type)) return
    void file.blob
      .slice(0, 200_000)
      .arrayBuffer()
      .then(async (b) => {
        const { decodeText } = await import('@/features/player/logic/encoding')
        if (live) setText(decodeText(new Uint8Array(b)).text)
      })
    return () => {
      live = false
    }
  }, [file, type])
  let body: ReactNode = (
    <p className="py-8 text-center text-text-2">{t('archive.open.noPreview')}</p>
  )
  if (url && type.startsWith('image/'))
    body = <img src={url} alt={file.name} className="mx-auto max-h-[60vh] max-w-full rounded-md" />
  else if (url && type.startsWith('video/'))
    body = <video src={url} controls className="mx-auto max-h-[60vh] max-w-full rounded-md" />
  else if (url && type.startsWith('audio/')) body = <audio src={url} controls className="w-full" />
  else if (text !== null)
    body = (
      <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface-2 p-4 text-small">
        {text}
      </pre>
    )
  return (
    <div className="flex flex-col gap-3">
      {body}
      <p className="text-center text-caption tabular-nums text-text-3">
        {formatBytes(file.blob.size)}
      </p>
    </div>
  )
}

function PackView({ initial }: { initial: File[] | null }) {
  const t = useT()
  const [files, setFiles] = useState<File[]>(initial ?? [])
  const [seen, setSeen] = useState(initial)
  if (initial && seen !== initial) {
    setSeen(initial)
    setFiles((f) => [...f, ...initial])
  }
  const [name, setName] = useState('')
  const [format, setFormat] = useState<PackFormat>('zip')
  const [level, setLevel] = useState(5)
  const [password, setPassword] = useState('')
  const [hideNames, setHideNames] = useState(true)
  const [split, setSplit] = useState(false)
  const [volume, setVolume] = useState(100)
  const folder = useRef<HTMLInputElement>(null)
  const job = useJob('archive')
  const add = (f: File[]) => setFiles((s) => [...s, ...f])
  const total = files.reduce((a, f) => a + f.size, 0)
  const canEncrypt = format === 'zip' || format === '7z'
  // 7-Zip 的 ZIP 加密只接受可列印的 ASCII 字元
  const badPw = format === 'zip' && !/^[\x20-\x7e]*$/.test(password)
  const auto = files.length
    ? relPath(files[0]).includes('/')
      ? relPath(files[0]).split('/')[0]
      : files.length === 1
        ? files[0].name.replace(/\.[^.]+$/, '')
        : t('archive.pack.defaultName')
    : ''
  const folderInput = (
    <>
      <Button
        size="sm"
        leading={<FolderPlus size={16} aria-hidden />}
        onClick={() => folder.current?.click()}
      >
        {t('archive.pack.addFolder')}
      </Button>
      <input
        ref={(el) => {
          folder.current = el
          el?.setAttribute('webkitdirectory', '')
        }}
        type="file"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          add(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
    </>
  )
  if (!files.length)
    return (
      <div data-tour="dropzone">
        <DropZone
          onFiles={add}
          folder
          title={t('archive.pack.title')}
          formats={t('archive.pack.formats')}
          illustration={<EmptyIllustration module="archive" />}
        >
          <div className="mt-3">{folderInput}</div>
        </DropZone>
      </div>
    )
  return (
    <DropTarget onFiles={add}>
      <JobStage job={job} module="archive" originalSize={total}>
        <Workspace
          main={
            <div className="card overflow-hidden">
              <ul className="max-h-[60vh] overflow-y-auto">
                {files.slice(0, 500).map((f, i) => (
                  <li
                    key={i}
                    className="flex items-center gap-2.5 border-b border-border px-3 py-1.5 last:border-0"
                  >
                    <FileIcon size={18} aria-hidden className="shrink-0 text-text-3" />
                    <FileName name={relPath(f)} className="min-w-0 flex-1 text-body" />
                    <span className="shrink-0 text-caption tabular-nums text-text-3">
                      {formatBytes(f.size)}
                    </span>
                    <Button
                      icon
                      size="sm"
                      variant="ghost"
                      aria-label={t('archive.pack.remove', { name: f.name })}
                      onClick={() => setFiles((s) => s.filter((x) => x !== f))}
                    >
                      <X size={15} aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center gap-2 border-t border-border p-3">
                <AddFilesButton onFiles={add} size="sm" label={t('archive.pack.add')} />
                {folderInput}
                <Button size="sm" variant="ghost" onClick={() => setFiles([])}>
                  {t('common.clearAll')}
                </Button>
                <span className="ml-auto text-caption tabular-nums text-text-3">
                  {t('archive.pack.total', { count: files.length, size: formatBytes(total) })}
                </span>
              </div>
            </div>
          }
          panel={
            <Panel title={t('archive.pack.settings')}>
              <Field label={t('archive.pack.name')} htmlFor="pack-name">
                <input
                  id="pack-name"
                  className="field"
                  value={name}
                  placeholder={auto}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
              <div>
                <SegmentedControl<PackFormat>
                  label={t('archive.pack.format')}
                  full
                  size="sm"
                  value={format}
                  onChange={setFormat}
                  options={[
                    { value: 'zip', label: 'ZIP' },
                    { value: '7z', label: '7z' },
                    { value: 'tar.gz', label: 'tar.gz' },
                    { value: 'tar', label: 'tar' },
                  ]}
                />
                <p className="mt-1.5 text-caption text-text-3">
                  {t(
                    format === 'tar.gz'
                      ? 'archive.pack.targzHint'
                      : (`archive.pack.${format}Hint` as 'archive.pack.zipHint'),
                  )}
                </p>
              </div>
              {format !== 'tar' && (
                <SliderField
                  label={t('archive.pack.level')}
                  value={level}
                  min={format === 'tar.gz' ? 1 : 0}
                  max={9}
                  step={1}
                  onChange={setLevel}
                  format={(v) =>
                    t(
                      v === 0
                        ? 'archive.pack.l0'
                        : v < 4
                          ? 'archive.pack.l1'
                          : v < 8
                            ? 'archive.pack.l5'
                            : 'archive.pack.l9',
                    )
                  }
                />
              )}
              {canEncrypt && (
                <>
                  <Field
                    label={t('archive.pack.password')}
                    htmlFor="pack-pw"
                    hint={
                      password
                        ? t(
                            format === '7z'
                              ? 'archive.pack.passwordHint7z'
                              : 'archive.pack.passwordHint',
                          )
                        : undefined
                    }
                  >
                    <input
                      id="pack-pw"
                      type="password"
                      autoComplete="new-password"
                      className="field"
                      value={password}
                      aria-invalid={badPw}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    {badPw && (
                      <p role="alert" className="mt-1 text-caption text-danger-ink">
                        {t('archive.pack.asciiOnly')}
                      </p>
                    )}
                  </Field>
                  {format === '7z' && password && (
                    <Switch
                      label={t('archive.pack.hideNames')}
                      checked={hideNames}
                      onChange={setHideNames}
                    />
                  )}
                  <Switch label={t('archive.pack.split')} checked={split} onChange={setSplit} />
                  {split && (
                    <NumberField
                      label={t('archive.pack.splitSize')}
                      value={volume}
                      min={0.1}
                      max={4000}
                      step={1}
                      onChange={setVolume}
                    />
                  )}
                </>
              )}
              <Button
                variant="primary"
                size="lg"
                disabled={badPw}
                onClick={() =>
                  void job.start(t('archive.pack.task', { count: files.length }), (ctx) =>
                    pack(
                      files,
                      {
                        format,
                        level,
                        password: canEncrypt ? password : '',
                        hideNames,
                        volume: canEncrypt && split ? volume : 0,
                        name: archiveBase(name.trim()) || auto,
                      },
                      ctx,
                    ),
                  )
                }
              >
                {t('archive.pack.start')}
              </Button>
            </Panel>
          }
        />
      </JobStage>
    </DropTarget>
  )
}
