/** 檔案工具（#/files）：批次改名、雜湊、重複檔案、資料夾比對、空間分析。全部只讀取，不更動原檔。 */
import { useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  ChevronRight,
  Download,
  FileText,
  Folder,
  FolderDown,
  FolderOpen,
  Plus,
  ShieldCheck,
  X,
} from 'lucide-react'
import { ModulePage, StageContainer, Workspace } from '@/components/layout/ModulePage'
import {
  Badge,
  Button,
  Callout,
  CopyButton,
  DropZone,
  EmptyState,
  Field,
  Menu,
  NumberField,
  Panel,
  ProgressBar,
  SegmentedControl,
  Select,
  Switch,
  Tabs,
  toast,
} from '@/components/ui'
import { EmptyIllustration } from '@/design/illustrations'
import { cn } from '@/lib/cn'
import { copyText, downloadBlob, saveLargeBlob } from '@/lib/download'
import { fileKind, relPath, uid } from '@/lib/files'
import { formatBytes } from '@/lib/format'
import { createZip } from '@/lib/zip'
import { useIncomingFiles } from '@/stores/fileBus'
import { isAbortError, runTask } from '@/stores/tasks'
import { useT } from '@/i18n'
import { canPickFolder, saveToFolder } from '@/features/archive/engine'
import { ALGOS, ALGO_NAME, contentHash, hashFile, type Algo } from './hash'
import {
  applyRules,
  buildTree,
  checkNames,
  compareFolders,
  dHash,
  groupBy,
  hamming,
  newRule,
  toCsv,
  treemap,
  type CompareKind,
  type CompareRow,
  type Item,
  type Node,
  type Rule,
  type RuleType,
} from './lib'

type Tab = 'rename' | 'hash' | 'dupes' | 'compare' | 'space'
const TABS: Tab[] = ['rename', 'hash', 'dupes', 'compare', 'space']

const toItems = (files: File[]): Item[] =>
  files
    .filter((f) => !/^(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(f.name))
    .map((file) => ({ file, path: relPath(file), size: file.size }))
const saveCsv = (rows: Array<Array<string | number>>, name: string) =>
  downloadBlob(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }), name)

export default function FilesPage() {
  const t = useT()
  const [tab, setTab] = useState<Tab>('rename')
  const [items, setItems] = useState<Item[]>([])
  useIncomingFiles('files', (p) => setItems(toItems(p.files)))
  const add = (f: File[]) => setItems((s) => [...s, ...toItems(f)])
  const clear = () => setItems([])
  return (
    <ModulePage module="files">
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        label={t('files.tabs.label')}
        className="mb-5"
        listClassName="overflow-x-auto hide-scrollbar"
        items={TABS.map((v) => ({ value: v, label: t(`files.tabs.${v}`) }))}
      />
      {tab === 'compare' ? (
        <CompareView />
      ) : (
        <StageContainer stage={items.length ? tab : `${tab}-empty`}>
          {items.length === 0 ? (
            <Picker onFiles={add} title={t(`files.${tab}.title`)} hint={t(`files.${tab}.hint`)} />
          ) : tab === 'rename' ? (
            <RenameView items={items} add={add} clear={clear} />
          ) : tab === 'hash' ? (
            <HashView items={items} add={add} clear={clear} />
          ) : tab === 'dupes' ? (
            <DupesView items={items} clear={clear} />
          ) : (
            <SpaceView items={items} clear={clear} />
          )}
        </StageContainer>
      )}
    </ModulePage>
  )
}

function FolderButton({
  onFiles,
  label,
  primary,
  size = 'md',
}: {
  onFiles: (f: File[]) => void
  label?: string
  primary?: boolean
  size?: 'sm' | 'md'
}) {
  const t = useT()
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button
        variant={primary ? 'primary' : 'secondary'}
        size={size}
        leading={<FolderOpen size={16} aria-hidden />}
        onClick={() => ref.current?.click()}
      >
        {label ?? t('files.pick.folder')}
      </Button>
      <input
        ref={(el) => {
          ref.current = el
          el?.setAttribute('webkitdirectory', '')
        }}
        type="file"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          onFiles(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
    </>
  )
}

function Picker({
  onFiles,
  title,
  hint,
}: {
  onFiles: (f: File[]) => void
  title: string
  hint: string
}) {
  const t = useT()
  return (
    <DropZone
      onFiles={onFiles}
      paste={false}
      folder
      title={title}
      formats={t('files.pick.formats')}
      browseLabel={t('files.pick.files')}
      illustration={<EmptyIllustration module="files" />}
    >
      <div className="mt-3 flex flex-col items-center gap-3">
        <FolderButton onFiles={onFiles} />
        <p className="max-w-md text-caption text-text-3">{hint}</p>
        <p className="flex items-center gap-1.5 text-caption text-text-3">
          <ShieldCheck size={13} aria-hidden /> {t('files.pick.readOnly')}
        </p>
      </div>
    </DropZone>
  )
}

function Summary({
  items,
  clear,
  children,
}: {
  items: Item[]
  clear: () => void
  children?: ReactNode
}) {
  const t = useT()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="mr-auto text-small tabular-nums text-text-2">
        {t('files.pick.count', {
          count: items.length.toLocaleString(),
          size: formatBytes(items.reduce((a, i) => a + i.size, 0)),
        })}
      </span>
      {children}
      <Button size="sm" variant="ghost" onClick={clear}>
        {t('files.pick.again')}
      </Button>
    </div>
  )
}

/** 掃描型工作：進度、取消、錯誤 */
function useScan() {
  const t = useT()
  const [progress, setProgress] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const ctrl = useRef<AbortController | null>(null)
  const run = async (
    name: string,
    fn: (ctx: { signal: AbortSignal; progress: (p: number) => void }) => Promise<void>,
  ) => {
    const c = new AbortController()
    ctrl.current = c
    setBusy(true)
    setProgress(0)
    try {
      await runTask(
        'files',
        name,
        (ctx) => fn({ signal: ctx.signal, progress: (p) => (ctx.progress(p), setProgress(p)) }),
        { signal: c.signal },
      )
    } catch (e) {
      if (isAbortError(e)) toast(t('errors.canceled'))
      else toast.error(t('job.failed'), { description: t('job.noMemory') })
    } finally {
      setBusy(false)
      ctrl.current = null
    }
  }
  const bar = busy && (
    <div className="card flex items-center gap-4 p-4" aria-live="polite">
      <ProgressBar value={progress} label={t('common.processing')} className="flex-1" />
      <span className="w-12 text-right text-small tabular-nums">
        {Math.round((progress ?? 0) * 100)}%
      </span>
      <Button size="sm" onClick={() => ctrl.current?.abort()}>
        {t('common.cancel')}
      </Button>
    </div>
  )
  return { run, busy, bar }
}

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
const LIST = 300

/* ---------- 批次改名 ---------- */

function RenameView({
  items,
  add,
  clear,
}: {
  items: Item[]
  add: (f: File[]) => void
  clear: () => void
}) {
  const t = useT()
  const [rules, setRules] = useState<Rule[]>(() => [{ ...newRule('number', uid('r')) }])
  const [sort, setSort] = useState<'name' | 'date' | 'size'>('name')
  const [busy, setBusy] = useState(false)
  const sorted = useMemo(
    () =>
      [...items].sort((a, b) =>
        sort === 'name'
          ? a.path.localeCompare(b.path, 'zh-Hant', { numeric: true })
          : sort === 'date'
            ? a.file.lastModified - b.file.lastModified
            : a.size - b.size,
      ),
    [items, sort],
  )
  const names = useMemo(
    () =>
      sorted.map((i, n) =>
        applyRules(
          { name: i.file.name, folder: dirOf(i.path), modified: i.file.lastModified },
          n,
          rules,
        ),
      ),
    [sorted, rules],
  )
  const issues = useMemo(
    () => checkNames(names.map((name, i) => ({ name, folder: dirOf(sorted[i].path) }))),
    [names, sorted],
  )
  const bad = issues.filter(Boolean).length
  const changed = names.filter((n, i) => n !== sorted[i].file.name).length
  const patch = (id: string, p: Partial<Rule>) =>
    setRules((r) => r.map((x) => (x.id === id ? { ...x, ...p } : x)))
  const results = () =>
    sorted.map((i, n) => ({
      name: [dirOf(i.path), names[n]].filter(Boolean).join('/'),
      blob: i.file as Blob,
    }))
  const guard = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      console.error(e)
      toast.error(t('files.rename.saveFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Workspace
      main={
        <div className="flex flex-col gap-3">
          <Summary items={items} clear={clear}>
            <FolderButton size="sm" onFiles={add} />
          </Summary>
          <div className="card max-h-[66vh] overflow-auto">
            <table className="w-full text-small">
              <thead className="sticky top-0 z-10 bg-surface text-left text-caption text-text-3">
                <tr>
                  <th className="px-4 py-2 font-medium">{t('files.rename.before')}</th>
                  <th className="px-4 py-2 font-medium">{t('files.rename.after')}</th>
                </tr>
              </thead>
              <tbody>
                {sorted.slice(0, LIST).map((it, i) => {
                  const same = names[i] === it.file.name
                  const issue = issues[i]
                  return (
                    <tr key={it.path + i} className="border-t border-border align-top">
                      <td className="break-all px-4 py-2 text-text-2">{it.file.name}</td>
                      <td
                        className={cn(
                          'break-all px-4 py-2',
                          issue ? 'text-danger-ink' : same ? 'text-text-3' : 'font-medium',
                        )}
                      >
                        {names[i] || '—'}
                        {issue && (
                          <span className="block text-caption">
                            {t(`files.rename.issue.${issue}`)}
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {sorted.length > LIST && (
              <p className="border-t border-border p-3 text-center text-caption text-text-3">
                {t('files.pick.more', { count: sorted.length - LIST })}
              </p>
            )}
          </div>
        </div>
      }
      panel={
        <Panel title={t('files.rename.rules')}>
          <p className="-mt-3 text-caption text-text-3">{t('files.rename.rulesHint')}</p>
          {rules.map((r) => (
            <RuleCard
              key={r.id}
              rule={r}
              onChange={(p) => patch(r.id, p)}
              onRemove={() => setRules((s) => s.filter((x) => x.id !== r.id))}
            />
          ))}
          <Menu
            label={t('files.rename.add')}
            trigger={
              <Button size="sm" leading={<Plus size={15} aria-hidden />}>
                {t('files.rename.add')}
              </Button>
            }
            items={(
              ['template', 'replace', 'insert', 'delete', 'case', 'number', 'ext'] as RuleType[]
            ).map((k) => ({
              key: k,
              label: t(`files.rename.types.${k}`),
              onSelect: () => setRules((s) => [...s, newRule(k, uid('r'))]),
            }))}
          />
          <Select
            label={t('files.rename.sort')}
            value={sort}
            onChange={setSort}
            options={[
              { value: 'name', label: t('files.rename.byName') },
              { value: 'date', label: t('files.rename.byDate') },
              { value: 'size', label: t('files.rename.bySize') },
            ]}
          />
          <p
            className={cn('text-caption', bad ? 'text-danger-ink' : 'text-text-3')}
            aria-live="polite"
          >
            {bad
              ? t('files.rename.blocked', { count: bad })
              : t('files.rename.changed', { count: changed })}
          </p>
          <Button
            variant="primary"
            loading={busy}
            disabled={!!bad || !changed}
            leading={<Download size={16} aria-hidden />}
            onClick={() =>
              void guard(async () => {
                const zip = await createZip(
                  results().map((r) => ({ name: r.name, data: r.blob })),
                  undefined,
                  true,
                )
                await saveLargeBlob(zip, 'renamed.zip')
              })
            }
          >
            {t('files.rename.zip')}
          </Button>
          {canPickFolder() && (
            <Button
              disabled={!!bad || !changed || busy}
              leading={<FolderDown size={16} aria-hidden />}
              onClick={() =>
                void guard(async () => {
                  const n = await saveToFolder(results())
                  if (n !== null) toast.success(t('files.rename.done', { count: n }))
                })
              }
            >
              {t('files.rename.toFolder')}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              saveCsv(
                [
                  [t('files.rename.before'), t('files.rename.after')],
                  ...sorted.map((i, n) => [i.path, names[n]]),
                ],
                'names.csv',
              )
            }
          >
            {t('files.rename.list')}
          </Button>
        </Panel>
      }
    />
  )
}

function RuleCard({
  rule: r,
  onChange,
  onRemove,
}: {
  rule: Rule
  onChange: (p: Partial<Rule>) => void
  onRemove: () => void
}) {
  const t = useT()
  const text = (key: 'template' | 'find' | 'to' | 'text' | 'ext', label: string, hint?: string) => (
    <Field label={label} htmlFor={`${r.id}-${key}`} hint={hint}>
      <input
        id={`${r.id}-${key}`}
        className="field"
        value={r[key]}
        onChange={(e) => onChange({ [key]: e.target.value })}
      />
    </Field>
  )
  const where = (a: string, b: string) => (
    <SegmentedControl<'start' | 'end'>
      label={t('files.rename.at')}
      full
      size="sm"
      value={r.at}
      onChange={(at) => onChange({ at })}
      options={[
        { value: 'start', label: a },
        { value: 'end', label: b },
      ]}
    />
  )
  let badRegex = false
  if (r.type === 'replace' && r.regex)
    try {
      new RegExp(r.find, 'u')
    } catch {
      badRegex = true
    }
  return (
    <div
      className={cn(
        'flex flex-col gap-3 rounded-md border border-border p-3',
        !r.on && 'opacity-60',
      )}
    >
      <div className="flex items-center gap-2">
        <span className="mr-auto text-small font-semibold">
          {t(`files.rename.types.${r.type}`)}
        </span>
        <Switch
          ariaLabel={t('files.rename.toggleRule')}
          checked={r.on}
          onChange={(on) => onChange({ on })}
          className="w-auto"
        />
        <Button
          icon
          size="sm"
          variant="ghost"
          aria-label={t('files.rename.removeRule')}
          onClick={onRemove}
        >
          <X size={15} aria-hidden />
        </Button>
      </div>
      {r.type === 'template' &&
        text('template', t('files.rename.template'), t('files.rename.templateHint'))}
      {r.type === 'replace' && (
        <>
          {text('find', t('files.rename.find'))}
          {text('to', t('files.rename.to'))}
          <Switch
            label={t('files.rename.regex')}
            checked={r.regex}
            onChange={(regex) => onChange({ regex })}
          />
          {badRegex && <p className="text-caption text-danger-ink">{t('files.rename.badRegex')}</p>}
        </>
      )}
      {r.type === 'insert' && (
        <>
          {text('text', t('files.rename.text'))}
          {where(t('files.rename.start'), t('files.rename.end'))}
        </>
      )}
      {r.type === 'delete' && (
        <>
          {where(t('files.rename.fromStart'), t('files.rename.fromEnd'))}
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              size="sm"
              label={t('files.rename.from')}
              value={r.from}
              min={1}
              max={250}
              onChange={(from) => onChange({ from })}
            />
            <NumberField
              size="sm"
              label={t('files.rename.count')}
              value={r.count}
              min={1}
              max={250}
              onChange={(count) => onChange({ count })}
            />
          </div>
        </>
      )}
      {r.type === 'case' && (
        <Select
          label={t('files.rename.types.case')}
          hideLabel
          size="sm"
          value={r.mode}
          onChange={(mode) => onChange({ mode })}
          options={[
            { value: 'lower', label: t('files.rename.lower') },
            { value: 'upper', label: t('files.rename.upper') },
            { value: 'title', label: t('files.rename.titleCase') },
          ]}
        />
      )}
      {r.type === 'number' && (
        <>
          {where(t('files.rename.start'), t('files.rename.end'))}
          {text('text', t('files.rename.sep'))}
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              size="sm"
              label={t('files.rename.startAt')}
              value={r.start}
              min={0}
              max={1e6}
              onChange={(start) => onChange({ start })}
            />
            <NumberField
              size="sm"
              label={t('files.rename.digits')}
              value={r.digits}
              min={1}
              max={8}
              onChange={(digits) => onChange({ digits })}
            />
          </div>
        </>
      )}
      {r.type === 'ext' && text('ext', t('files.rename.ext'), t('files.rename.extHint'))}
    </div>
  )
}

/* ---------- 雜湊 ---------- */

function HashView({
  items,
  add,
  clear,
}: {
  items: Item[]
  add: (f: File[]) => void
  clear: () => void
}) {
  const t = useT()
  const [algos, setAlgos] = useState<Algo[]>(['md5', 'sha256'])
  const [rows, setRows] = useState<Array<{ item: Item; hash: Partial<Record<Algo, string>> }>>([])
  const [want, setWant] = useState('')
  const { run, busy, bar } = useScan()
  const start = () =>
    void run(t('files.hash.task', { count: items.length }), async ({ signal, progress }) => {
      const total = items.reduce((a, i) => a + i.size, 0) || 1
      let done = 0
      const out: typeof rows = []
      for (const item of items) {
        const hash = await hashFile(item.file, algos, signal, (n) => progress((done += n) / total))
        out.push({ item, hash })
        setRows([...out])
      }
    })
  const target = want.toLowerCase().replace(/[^0-9a-f]/g, '')
  const hit = target
    ? rows.flatMap((r) =>
        ALGOS.filter((a) => r.hash[a] === target).map((a) => ({
          name: r.item.file.name,
          algo: ALGO_NAME[a],
        })),
      )[0]
    : undefined
  const table = () =>
    rows.map((r) => [r.item.path, r.item.size, ...algos.map((a) => r.hash[a] ?? '')])
  return (
    <Workspace
      main={
        <div className="flex flex-col gap-3">
          <Summary items={items} clear={clear}>
            <FolderButton size="sm" onFiles={add} />
          </Summary>
          {bar}
          <ul className="flex flex-col gap-2">
            {(rows.length
              ? rows
              : items.map((item) => ({ item, hash: {} as Partial<Record<Algo, string>> }))
            )
              .slice(0, LIST)
              .map(({ item, hash }, i) => (
                <li key={item.path + i} className="card p-3">
                  <div className="flex items-center gap-2">
                    <FileText size={16} aria-hidden className="shrink-0 text-text-3" />
                    <span className="min-w-0 flex-1 break-all text-body font-medium">
                      {item.path}
                    </span>
                    <span className="shrink-0 text-caption tabular-nums text-text-3">
                      {formatBytes(item.size)}
                    </span>
                  </div>
                  {ALGOS.filter((a) => hash[a]).map((a) => (
                    <div
                      key={a}
                      className={cn(
                        'mt-1.5 flex items-center gap-2 rounded-sm px-2 py-1',
                        target &&
                          hash[a] === target &&
                          'bg-[color-mix(in_srgb,var(--success)_16%,transparent)]',
                      )}
                    >
                      <span className="w-16 shrink-0 text-caption text-text-3">{ALGO_NAME[a]}</span>
                      <code className="min-w-0 flex-1 break-all text-caption">{hash[a]}</code>
                      <CopyButton
                        iconOnly
                        size="sm"
                        variant="ghost"
                        onCopy={() => copyText(hash[a]!)}
                      />
                    </div>
                  ))}
                </li>
              ))}
          </ul>
        </div>
      }
      panel={
        <Panel title={t('files.hash.algos')}>
          <div className="grid grid-cols-2 gap-2">
            {ALGOS.map((a) => (
              <label key={a} className="flex min-h-8 cursor-pointer items-center gap-2 text-small">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--accent-strong)]"
                  checked={algos.includes(a)}
                  onChange={(e) =>
                    setAlgos((s) =>
                      e.target.checked
                        ? ALGOS.filter((x) => s.includes(x) || x === a)
                        : s.filter((x) => x !== a),
                    )
                  }
                />
                {ALGO_NAME[a]}
              </label>
            ))}
          </div>
          <Button variant="primary" size="lg" disabled={!algos.length || busy} onClick={start}>
            {t('files.hash.start')}
          </Button>
          <Field
            label={t('files.hash.verify')}
            htmlFor="hash-verify"
            hint={t('files.hash.verifyHint')}
          >
            <input
              id="hash-verify"
              className="field font-mono"
              spellCheck={false}
              value={want}
              onChange={(e) => setWant(e.target.value)}
            />
          </Field>
          {target.length >= 8 && rows.length > 0 && !busy && (
            <Callout tone={hit ? 'success' : 'danger'}>
              {hit ? t('files.hash.match', hit) : t('files.hash.noMatch')}
            </Callout>
          )}
          {rows.length > 0 && !busy && (
            <div className="flex flex-wrap gap-2">
              <CopyButton
                size="sm"
                label={t('files.hash.copyAll')}
                onCopy={() =>
                  copyText(
                    rows
                      .flatMap((r) =>
                        ALGOS.filter((a) => r.hash[a]).map((a) => `${r.hash[a]}  ${r.item.path}`),
                      )
                      .join('\n'),
                  )
                }
              />
              <Button
                size="sm"
                onClick={() =>
                  saveCsv(
                    [
                      [
                        t('files.hash.name'),
                        t('files.hash.size'),
                        ...algos.map((a) => ALGO_NAME[a]),
                      ],
                      ...table(),
                    ],
                    'hashes.csv',
                  )
                }
              >
                {t('files.hash.csv')}
              </Button>
            </div>
          )}
        </Panel>
      }
    />
  )
}

/* ---------- 重複檔案 ---------- */

async function imageHash(f: File): Promise<bigint | null> {
  try {
    const bmp = await createImageBitmap(f, {
      resizeWidth: 9,
      resizeHeight: 8,
      resizeQuality: 'medium',
    })
    const c = document.createElement('canvas')
    c.width = 9
    c.height = 8
    const ctx = c.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(bmp, 0, 0)
    bmp.close()
    const d = ctx.getImageData(0, 0, 9, 8).data
    return dHash(
      Array.from(
        { length: 72 },
        (_, i) => d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114,
      ),
    )
  } catch {
    return null
  }
}

function DupesView({ items, clear }: { items: Item[]; clear: () => void }) {
  const t = useT()
  const [similar, setSimilar] = useState(false)
  const [result, setResult] = useState<{ exact: Item[][]; alike: Item[][] } | null>(null)
  const { run, busy, bar } = useScan()
  const start = () =>
    void run(t('files.dupes.task'), async ({ signal, progress }) => {
      setResult(null)
      const bySize = (
        await groupBy(
          items.filter((i) => i.size > 0),
          (i) => String(i.size),
        )
      ).flat()
      const images = similar ? items.filter((i) => fileKind(i.file) === 'image' && i.size > 0) : []
      const total = bySize.reduce((a, i) => a + i.size, 0) + images.length * 200_000 || 1
      let done = 0
      const exact = await groupBy(
        bySize,
        async (i) =>
          `${i.size}:${await contentHash(i.file, signal, (n) => progress((done += n) / total))}`,
      )
      exact.forEach((g) =>
        g.sort(
          (a, b) => a.file.lastModified - b.file.lastModified || a.path.length - b.path.length,
        ),
      )
      const skip = new Set(exact.flatMap((g) => g.slice(1)))
      const hashed: Array<{ i: Item; h: bigint }> = []
      for (const i of images) {
        if (signal.aborted) throw new DOMException('canceled', 'AbortError')
        const h = skip.has(i) ? null : await imageHash(i.file)
        if (h !== null) hashed.push({ i, h })
        progress((done += 200_000) / total)
      }
      const alike: Item[][] = []
      const used = new Set<Item>()
      for (const a of hashed) {
        if (used.has(a.i)) continue
        const g = hashed.filter((b) => !used.has(b.i) && hamming(a.h, b.h) <= 5).map((b) => b.i)
        if (g.length > 1) {
          g.forEach((x) => used.add(x))
          alike.push(g.sort((x, y) => y.size - x.size))
        }
      }
      exact.sort((a, b) => b[0].size * (b.length - 1) - a[0].size * (a.length - 1))
      setResult({ exact, alike })
    })
  const waste = result?.exact.reduce((a, g) => a + g[0].size * (g.length - 1), 0) ?? 0
  const groups = result
    ? [
        ...result.exact.map((g) => ({ g, exact: true })),
        ...result.alike.map((g) => ({ g, exact: false })),
      ]
    : []
  return (
    <Workspace
      main={
        <div className="flex flex-col gap-3">
          <Summary items={items} clear={clear} />
          {bar}
          {result && groups.length === 0 && <EmptyState title={t('files.dupes.none')} />}
          {groups.slice(0, 200).map(({ g, exact }, n) => (
            <section key={n} className="card p-3">
              <div className="mb-1.5 flex flex-wrap items-center gap-2">
                <Badge tone={exact ? 'accent' : 'warning'}>
                  {t(exact ? 'files.dupes.exact' : 'files.dupes.alike')}
                </Badge>
                {exact && (
                  <span className="text-caption tabular-nums text-text-3">
                    {t('files.dupes.group', { count: g.length, size: formatBytes(g[0].size) })}
                  </span>
                )}
              </div>
              <ul>
                {g.map((i, k) => (
                  <li key={i.path + k} className="flex items-center gap-2 py-1 text-small">
                    <span className="min-w-0 flex-1 break-all">{i.path}</span>
                    {!exact && (
                      <span className="shrink-0 text-caption tabular-nums text-text-3">
                        {formatBytes(i.size)}
                      </span>
                    )}
                    {exact && k === 0 && <Badge tone="success">{t('files.dupes.keep')}</Badge>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      }
      panel={
        <Panel>
          <Switch
            label={t('files.dupes.similar')}
            description={t('files.dupes.similarHint')}
            checked={similar}
            onChange={setSimilar}
          />
          <Button variant="primary" size="lg" disabled={busy} onClick={start}>
            {t('files.dupes.start')}
          </Button>
          {result && result.exact.length > 0 && (
            <p className="text-body font-semibold tabular-nums">
              {t('files.dupes.found', { groups: result.exact.length, size: formatBytes(waste) })}
            </p>
          )}
          {groups.length > 0 && (
            <>
              <Callout tone="neutral">{t('files.dupes.note')}</Callout>
              <Button
                size="sm"
                onClick={() =>
                  saveCsv(
                    [
                      ['#', t('files.hash.name'), t('files.hash.size'), ''],
                      ...groups.flatMap(({ g, exact }, n) =>
                        g.map((i, k) => [
                          n + 1,
                          i.path,
                          i.size,
                          exact ? (k ? '' : t('files.dupes.keep')) : t('files.dupes.alike'),
                        ]),
                      ),
                    ],
                    'duplicates.csv',
                  )
                }
              >
                {t('files.dupes.csv')}
              </Button>
            </>
          )}
        </Panel>
      }
    />
  )
}

/* ---------- 資料夾比對 ---------- */

const KINDS: CompareKind[] = ['changed', 'onlyA', 'onlyB', 'moved', 'same']
const KIND_TONE = {
  changed: 'warning',
  onlyA: 'accent',
  onlyB: 'accent',
  moved: 'neutral',
  same: 'success',
} as const

function CompareView() {
  const t = useT()
  const [a, setA] = useState<Item[]>([])
  const [b, setB] = useState<Item[]>([])
  const [rows, setRows] = useState<CompareRow[] | null>(null)
  const [kind, setKind] = useState<CompareKind>('changed')
  const { run, busy, bar } = useScan()
  const start = () =>
    void run(t('files.compare.task'), async ({ signal, progress }) => {
      setRows(null)
      const total = a.reduce((s, i) => s + i.size, 0) + b.reduce((s, i) => s + i.size, 0) || 1
      let done = 0
      const cache = new Map<Item, Promise<string>>()
      const r = await compareFolders(a, b, (i) => {
        let h = cache.get(i)
        if (!h)
          cache.set(
            i,
            (h = contentHash(i.file, signal, (n) => progress(Math.min(1, (done += n) / total)))),
          )
        return h
      })
      setRows(r)
      setKind(KINDS.find((k) => r.some((x) => x.kind === k)) ?? 'same')
    })
  const count = (k: CompareKind) => rows?.filter((r) => r.kind === k).length ?? 0
  const shown = rows?.filter((r) => r.kind === kind) ?? []
  const side = (name: string, items: Item[], set: (i: Item[]) => void) => (
    <div className="card flex flex-col items-start gap-3 p-4">
      <span className="flex items-center gap-2 text-h3 font-semibold">
        <Folder size={18} aria-hidden className="text-accent-ink" />
        {name}
      </span>
      <p className="min-h-5 break-all text-small text-text-2">
        {items.length
          ? `${items[0].path.split('/')[0]}・${t('files.pick.count', { count: items.length, size: formatBytes(items.reduce((s, i) => s + i.size, 0)) })}`
          : ''}
      </p>
      <FolderButton
        primary={!items.length}
        onFiles={(f) => (set(toItems(f)), setRows(null))}
        label={t('files.compare.choose', { name })}
      />
    </div>
  )
  return (
    <div className="flex flex-col gap-4" data-tour="workspace">
      <div className="grid gap-4 sm:grid-cols-2">
        {side(t('files.compare.a'), a, setA)}
        {side(t('files.compare.b'), b, setB)}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" disabled={!a.length || !b.length || busy} onClick={start}>
          {t('files.compare.start')}
        </Button>
        {(!a.length || !b.length) && (
          <p className="text-small text-text-3">{t('files.compare.need')}</p>
        )}
        {rows && (
          <Button
            size="sm"
            className="ml-auto"
            onClick={() =>
              saveCsv(
                [
                  ['', 'A', 'B'],
                  ...rows.map((r) => [
                    t(`files.compare.kinds.${r.kind}`),
                    r.a?.path ?? '',
                    r.b?.path ?? '',
                  ]),
                ],
                'compare.csv',
              )
            }
          >
            {t('files.compare.csv')}
          </Button>
        )}
      </div>
      {bar}
      {rows && (
        <>
          {rows.every((r) => r.kind === 'same') && (
            <Callout tone="success">{t('files.compare.identical')}</Callout>
          )}
          <Tabs<CompareKind>
            value={kind}
            onChange={setKind}
            label={t('files.tabs.compare')}
            listClassName="overflow-x-auto hide-scrollbar"
            items={KINDS.map((k) => ({
              value: k,
              label: `${t(`files.compare.kinds.${k}`)} ${count(k)}`,
            }))}
          />
          <ul className="card max-h-[56vh] overflow-y-auto">
            {shown.slice(0, LIST).map((r, i) => (
              <li
                key={i}
                className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-small last:border-0"
              >
                <Badge tone={KIND_TONE[r.kind]}>{t(`files.compare.kinds.${r.kind}`)}</Badge>
                <span className="min-w-0 break-all">{(r.a ?? r.b)!.path}</span>
                {r.kind === 'moved' && (
                  <>
                    <ArrowRight size={14} aria-hidden className="text-text-3" />
                    <span className="min-w-0 break-all">{r.b!.path}</span>
                  </>
                )}
                {r.kind === 'changed' && (
                  <span className="ml-auto text-caption tabular-nums text-text-3">
                    {formatBytes(r.a!.size)} → {formatBytes(r.b!.size)}
                  </span>
                )}
              </li>
            ))}
            {shown.length === 0 && <li className="p-6 text-center text-small text-text-3">0</li>}
            {shown.length > LIST && (
              <li className="p-3 text-center text-caption text-text-3">
                {t('files.pick.more', { count: shown.length - LIST })}
              </li>
            )}
          </ul>
        </>
      )}
    </div>
  )
}

/* ---------- 空間分析 ---------- */

function SpaceView({ items, clear }: { items: Item[]; clear: () => void }) {
  const t = useT()
  const tree = useMemo(() => buildTree(items), [items])
  const [path, setPath] = useState('')
  const node = useMemo(() => {
    let n: Node = tree
    for (const part of path ? path.split('/') : [])
      n = n.children?.find((c) => c.name === part && c.children) ?? n
    return n
  }, [tree, path])
  const kids = node.children ?? []
  const shown = kids.filter((k) => k.size > 0).slice(0, 60)
  const rest = kids.slice(shown.length)
  const restSize = rest.reduce((a, k) => a + k.size, 0)
  const boxes = treemap([...shown.map((k) => k.size), ...(restSize ? [restSize] : [])], {
    x: 0,
    y: 0,
    w: 160,
    h: 90,
  })
  const biggest = useMemo(() => [...items].sort((a, b) => b.size - a.size).slice(0, 20), [items])
  const types = useMemo(() => {
    const m = new Map<string, number>()
    for (const i of items) {
      const e = /\.([^./]{1,12})$/.exec(i.path)?.[1]?.toLowerCase() ?? ''
      m.set(e, (m.get(e) ?? 0) + i.size)
    }
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, 8)
  }, [items])
  const crumbs = path ? path.split('/') : []
  const block = (r: { x: number; y: number; w: number; h: number }) => ({
    left: `${(r.x / 160) * 100}%`,
    top: `${(r.y / 90) * 100}%`,
    width: `${(r.w / 160) * 100}%`,
    height: `${(r.h / 90) * 100}%`,
  })
  return (
    <Workspace
      main={
        <div className="flex flex-col gap-3">
          <Summary items={items} clear={clear} />
          <nav
            className="flex flex-wrap items-center gap-1 text-small"
            aria-label={t('files.space.map')}
          >
            {['', ...crumbs.map((_, i) => crumbs.slice(0, i + 1).join('/'))].map((p, i) => (
              <span key={p} className="flex items-center gap-1">
                {i > 0 && <ChevronRight size={14} aria-hidden className="text-text-3" />}
                <button
                  type="button"
                  className="max-w-52 truncate rounded px-1.5 py-0.5 font-medium hover:bg-surface-2"
                  onClick={() => setPath(p)}
                >
                  {p ? crumbs[i - 1] : t('files.space.root')}
                </button>
              </span>
            ))}
            <span className="ml-auto tabular-nums text-text-2">{formatBytes(node.size)}</span>
          </nav>
          <div
            className="card relative aspect-[16/9] overflow-hidden p-0"
            role="group"
            aria-label={t('files.space.map')}
          >
            {shown.map((k, i) => {
              const big = boxes[i].w > 16 && boxes[i].h > 9
              const share = k.size / (node.size || 1)
              return (
                <button
                  key={k.path}
                  type="button"
                  disabled={!k.children}
                  aria-label={t(k.children ? 'files.space.open' : 'files.space.item', {
                    name: k.name,
                    size: formatBytes(k.size),
                  })}
                  title={`${k.name}\n${formatBytes(k.size)}`}
                  onClick={() => setPath(k.path)}
                  className={cn(
                    'absolute flex items-start overflow-hidden border-2 border-surface p-2 text-left transition-[filter]',
                    k.children && 'cursor-pointer hover:brightness-110',
                  )}
                  style={{
                    ...block(boxes[i]),
                    background: k.children
                      ? `color-mix(in srgb, var(--accent) ${Math.round(28 + share * 50)}%, var(--surface))`
                      : `color-mix(in srgb, var(--text) ${Math.round(8 + share * 14)}%, var(--surface))`,
                  }}
                >
                  {big && (
                    <span className="flex max-w-full flex-col items-start rounded bg-[color-mix(in_srgb,var(--surface)_84%,transparent)] px-1.5 py-0.5 text-caption text-text">
                      <span className="flex max-w-full items-center gap-1 font-semibold">
                        {k.children && <Folder size={12} aria-hidden className="shrink-0" />}
                        <span className="truncate">{k.name}</span>
                      </span>
                      <span className="tabular-nums text-text-2">{formatBytes(k.size)}</span>
                    </span>
                  )}
                </button>
              )
            })}
            {restSize > 0 && (
              <div
                className="absolute grid place-items-center overflow-hidden border-2 border-surface bg-surface-2 text-center text-caption text-text-3"
                style={block(boxes[shown.length])}
              >
                {boxes[shown.length].w > 14 && t('files.space.others', { count: rest.length })}
              </div>
            )}
          </div>
          <p className="text-caption text-text-3">{t('files.space.hint')}</p>
        </div>
      }
      panel={
        <>
          <Panel title={t('files.space.types')}>
            <ul className="flex flex-col gap-2">
              {types.map(([e, size]) => (
                <li key={e} className="text-small">
                  <span className="flex justify-between">
                    <span>{e ? `.${e}` : t('files.space.noExt')}</span>
                    <span className="tabular-nums text-text-2">{formatBytes(size)}</span>
                  </span>
                  <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-surface-3">
                    <span
                      className="block h-full rounded-full bg-accent"
                      style={{ width: `${Math.max(1, (size / (types[0][1] || 1)) * 100)}%` }}
                    />
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title={t('files.space.biggest')}>
            <ol className="flex max-h-80 flex-col gap-1.5 overflow-y-auto">
              {biggest.map((i, n) => (
                <li key={i.path + n} className="flex gap-2 text-small">
                  <span className="min-w-0 flex-1 break-all">{i.path}</span>
                  <span className="shrink-0 tabular-nums text-text-2">{formatBytes(i.size)}</span>
                </li>
              ))}
            </ol>
          </Panel>
        </>
      }
    />
  )
}
