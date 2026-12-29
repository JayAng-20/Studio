/** 文字工具（#/text）：轉換、編碼、格式、比對、統計、朗讀，共用同一份文字 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { diffArrays, type ChangeObject } from 'diff'
import {
  ArrowLeftRight,
  Check,
  Download,
  FileUp,
  Pause,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react'
import { ModulePage, Workspace } from '@/components/layout/ModulePage'
import {
  Badge,
  Button,
  Callout,
  CopyButton,
  DropTarget,
  DropZone,
  Panel,
  SegmentedControl,
  Select,
  SliderField,
  Switch,
  Tabs,
  toast,
} from '@/components/ui'
import { encodeLegacy, repairMojibake } from '@/lib/cjk'
import { cn } from '@/lib/cn'
import { copyText, downloadBlob } from '@/lib/download'
import { splitExt } from '@/lib/filename'
import { formatBytes } from '@/lib/format'
import { readZip } from '@/lib/zip'
import {
  decodeText,
  decodeWith,
  MANUAL_ENCODINGS,
  type TextEncodingName,
} from '@/features/player/logic/encoding'
import { useIncomingFiles } from '@/stores/fileBus'
import { useT, type TKey } from '@/i18n'
import { CONVERTERS, convertChinese, type Chinese } from './chinese'
import {
  ACTION_GROUPS,
  FormatError,
  actions,
  detectFormat,
  docxText,
  parseData,
  sentences,
  stringifyData,
  textStats,
  tokenize,
  type ActionId,
  type DataFormat,
} from './lib'

type Tab = 'convert' | 'encoding' | 'format' | 'compare' | 'stats' | 'speak'
const TABS: Tab[] = ['convert', 'encoding', 'format', 'compare', 'stats', 'speak']

async function readText(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (/\.docx$/i.test(file.name)) {
    const xml = (await readZip(bytes))['word/document.xml']
    if (!xml) throw new Error('not docx')
    return docxText(new TextDecoder().decode(xml))
  }
  // 有 NUL 位元組（而且不是 UTF-16）就不是文字檔
  if (!(bytes[0] >= 0xfe || bytes[1] >= 0xfe) && bytes.subarray(0, 4000).includes(0))
    throw new Error('binary')
  return decodeText(bytes).text.replace(/\r\n?/g, '\n')
}

export default function TextPage() {
  const t = useT()
  const [tab, setTab] = useState<Tab>('convert')
  const [text, setText] = useState('')
  const [other, setOther] = useState('')
  const load = useCallback(
    async (files: File[], set: (s: string) => void = setText) => {
      try {
        set(await readText(files[0]))
      } catch (e) {
        console.error(e)
        toast.error(t('text.common.fileFailed'))
      }
    },
    [t],
  )
  useIncomingFiles('text', (p) => {
    void load(p.files)
    if (p.files[1]) {
      void load([p.files[1]], setOther)
      setTab('compare')
    }
  })
  return (
    <ModulePage module="text">
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        label={t('text.tabs.label')}
        className="mb-5"
        listClassName="overflow-x-auto hide-scrollbar"
        items={TABS.map((v) => ({ value: v, label: t(`text.tabs.${v}`) }))}
      />
      {tab === 'encoding' ? (
        <EncodingView onUse={(s) => (setText(s), setTab('convert'))} />
      ) : tab === 'compare' ? (
        <CompareView a={text} b={other} setA={setText} setB={setOther} load={load} />
      ) : (
        <DropTarget onFiles={(f) => void load(f)} multiple={false}>
          {tab === 'convert' && <ConvertView text={text} setText={setText} load={load} />}
          {tab === 'format' && <FormatView text={text} setText={setText} load={load} />}
          {tab === 'stats' && <StatsView text={text} setText={setText} load={load} />}
          {tab === 'speak' && <SpeakView text={text} setText={setText} load={load} />}
        </DropTarget>
      )}
    </ModulePage>
  )
}

type Load = (f: File[], set?: (s: string) => void) => Promise<void>
interface ViewProps {
  text: string
  setText: (s: string) => void
  load: Load
}

function Editor({
  label,
  value,
  onChange,
  load,
  readOnly,
  mono,
  footer,
  placeholder,
  invalid,
}: {
  label: string
  value: string
  onChange?: (s: string) => void
  load?: Load
  readOnly?: boolean
  mono?: boolean
  footer?: ReactNode
  placeholder?: string
  invalid?: boolean
}) {
  const t = useT()
  const input = useRef<HTMLInputElement>(null)
  return (
    <div
      className="card flex flex-col overflow-hidden"
      data-tour={readOnly ? undefined : 'dropzone'}
    >
      <div className="flex min-h-12 items-center gap-2 border-b border-border px-4 py-1.5">
        <span className="text-small font-semibold">{label}</span>
        <span className="text-caption tabular-nums text-text-3">
          {t('text.common.chars', { count: [...value.replace(/\s/g, '')].length.toLocaleString() })}
        </span>
        <span className="ml-auto flex items-center gap-1">
          {load && onChange && (
            <>
              <Button
                size="sm"
                variant="ghost"
                leading={<FileUp size={15} aria-hidden />}
                onClick={() => input.current?.click()}
              >
                {t('text.common.open')}
              </Button>
              <input
                ref={input}
                type="file"
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                onChange={(e) => {
                  const f = Array.from(e.target.files ?? [])
                  e.target.value = ''
                  if (f.length) void load(f, onChange)
                }}
              />
              {value && (
                <Button size="sm" variant="ghost" onClick={() => onChange('')}>
                  {t('common.clear')}
                </Button>
              )}
            </>
          )}
          {footer}
        </span>
      </div>
      <textarea
        aria-label={label}
        aria-invalid={invalid}
        value={value}
        readOnly={readOnly}
        spellCheck={false}
        placeholder={
          placeholder ?? (readOnly ? t('text.common.empty') : t('text.common.placeholder'))
        }
        onChange={(e) => onChange?.(e.target.value)}
        className={cn(
          'min-h-56 w-full resize-y bg-transparent px-4 py-3 text-body leading-7 text-text outline-none placeholder:text-text-3 focus-visible:shadow-[inset_0_0_0_2px_var(--accent)]',
          mono && 'font-mono text-small leading-6',
        )}
        style={{ height: '34vh' }}
      />
    </div>
  )
}

function ResultActions({
  value,
  name,
  onUse,
}: {
  value: string
  name: string
  onUse?: () => void
}) {
  const t = useT()
  if (!value) return null
  return (
    <>
      {onUse && (
        <Button size="sm" variant="ghost" onClick={onUse}>
          {t('text.common.useResult')}
        </Button>
      )}
      <Button
        icon
        size="sm"
        variant="ghost"
        aria-label={t('text.common.save')}
        onClick={() => downloadBlob(new Blob([value], { type: 'text/plain;charset=utf-8' }), name)}
      >
        <Download size={16} aria-hidden />
      </Button>
      <CopyButton size="sm" variant="ghost" iconOnly onCopy={() => copyText(value)} />
    </>
  )
}

function ConvertView({ text, setText, load }: ViewProps) {
  const t = useT()
  const [out, setOut] = useState('')
  const [busy, setBusy] = useState<Chinese | null>(null)
  const chinese = async (mode: Chinese) => {
    setBusy(mode)
    try {
      setOut(await convertChinese(text, mode))
    } finally {
      setBusy(null)
    }
  }
  const apply = (id: ActionId) => {
    try {
      setOut(actions[id](text))
    } catch (e) {
      console.warn(e)
      toast.error(t('text.convert.failed'))
    }
  }
  return (
    <Workspace
      main={
        <div className="flex flex-col gap-4">
          <Editor label={t('text.common.input')} value={text} onChange={setText} load={load} />
          <Editor
            label={t('text.common.output')}
            value={out}
            readOnly
            footer={
              <ResultActions value={out} name="text.txt" onUse={() => (setText(out), setOut(''))} />
            }
          />
        </div>
      }
      panel={
        <Panel title={t('text.convert.chinese')}>
          <div className="flex flex-col gap-2">
            {(Object.keys(CONVERTERS) as Chinese[]).map((m, i) => (
              <Button
                key={m}
                variant={i === 0 ? 'primary' : 'secondary'}
                size="sm"
                className="h-9"
                disabled={!text}
                loading={busy === m}
                onClick={() => void chinese(m)}
              >
                {t(`text.convert.${m}`)}
              </Button>
            ))}
          </div>
          <h3 className="text-h3 font-semibold">{t('text.convert.quick')}</h3>
          {ACTION_GROUPS.map((g) => (
            <div key={g.id}>
              <p className="mb-1.5 text-caption font-medium text-text-3">
                {t(`text.convert.groups.${g.id}`)}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {g.items.map((id) => (
                  <Button key={id} size="sm" disabled={!text} onClick={() => apply(id)}>
                    {t(`text.convert.actions.${id}`)}
                  </Button>
                ))}
              </div>
            </div>
          ))}
        </Panel>
      }
    />
  )
}

const ENC_NAME: Record<string, string> = {
  'utf-8': 'UTF‑8',
  'utf-16le': 'UTF‑16 LE',
  'utf-16be': 'UTF‑16 BE',
  big5: 'Big5',
  gb18030: 'GBK／GB18030',
  shift_jis: 'Shift‑JIS',
  'windows-1252': 'Windows‑1252',
}
type OutEnc = 'utf-8' | 'utf-8-bom' | 'big5' | 'gb18030' | 'shift_jis'

function EncodingView({ onUse }: { onUse: (s: string) => void }) {
  const t = useT()
  const [garbled, setGarbled] = useState('')
  const found = useMemo(
    () => (garbled.trim() ? repairMojibake(garbled.slice(0, 100_000)) : []),
    [garbled],
  )
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null)
  const [enc, setEnc] = useState<TextEncodingName>('utf-8')
  const [out, setOut] = useState<OutEnc>('utf-8')
  const [eol, setEol] = useState<'keep' | 'lf' | 'crlf'>('keep')
  const text = useMemo(() => (file ? (decodeWith(file.bytes, enc) ?? '') : ''), [file, enc])
  const legacy = useMemo(
    () => (file && out !== 'utf-8' && out !== 'utf-8-bom' ? encodeLegacy(text, out) : null),
    [file, text, out],
  )
  const pick = async (files: File[]) => {
    const f = files[0]
    const bytes = new Uint8Array(await f.arrayBuffer())
    setFile({ name: f.name, bytes })
    setEnc(decodeText(bytes).encoding)
  }
  const save = () => {
    if (!file) return
    const s = eol === 'keep' ? text : text.replace(/\r\n?|\n/g, eol === 'lf' ? '\n' : '\r\n')
    const data: BlobPart[] =
      out === 'utf-8' ? [s] : out === 'utf-8-bom' ? ['\ufeff', s] : [encodeLegacy(s, out).bytes]
    const { base, ext } = splitExt(file.name)
    downloadBlob(
      new Blob(data, { type: 'application/octet-stream' }),
      `${base}_${out}.${ext || 'txt'}`,
    )
  }
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="flex flex-col gap-3">
        <h2 className="text-h2 font-semibold">{t('text.encoding.repairTitle')}</h2>
        <p className="text-small text-text-2">{t('text.encoding.repairHint')}</p>
        <Editor
          label={t('text.common.input')}
          value={garbled}
          onChange={setGarbled}
          placeholder={t('text.encoding.repairPlaceholder')}
        />
        {garbled.trim() && (
          <div className="flex flex-col gap-2" aria-live="polite">
            <p className="text-small font-semibold">{t('text.encoding.candidates')}</p>
            {found.length === 0 && (
              <p className="text-small text-text-3">{t('text.encoding.none')}</p>
            )}
            {found.map((r) => (
              <div key={r.wrong + r.actual} className="card flex flex-col gap-2 p-3">
                <p className="line-clamp-4 whitespace-pre-wrap break-words text-body">{r.text}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="mr-auto text-caption text-text-3">
                    {t('text.encoding.from', {
                      actual: ENC_NAME[r.actual],
                      wrong: ENC_NAME[r.wrong],
                    })}
                  </span>
                  <CopyButton size="sm" variant="ghost" onCopy={() => copyText(r.text)} />
                  <Button size="sm" onClick={() => onUse(r.text)}>
                    {t('text.encoding.use')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-h2 font-semibold">{t('text.encoding.fileTitle')}</h2>
        {!file ? (
          <DropZone
            compact
            multiple={false}
            paste={false}
            onFiles={(f) => void pick(f)}
            title={t('text.encoding.fileDrop')}
            formats={t('text.encoding.fileFormats')}
          />
        ) : (
          <div className="card flex flex-col gap-4 p-4">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium">{file.name}</span>
              <span className="text-caption tabular-nums text-text-3">
                {formatBytes(file.bytes.length)}
              </span>
              <Button size="sm" variant="ghost" onClick={() => setFile(null)}>
                {t('common.remove')}
              </Button>
            </div>
            <Select<TextEncodingName>
              label={t('text.encoding.detected')}
              value={enc}
              onChange={setEnc}
              options={[...new Set<TextEncodingName>([...MANUAL_ENCODINGS, enc])].map((v) => ({
                value: v,
                label: ENC_NAME[v],
              }))}
            />
            <div>
              <p className="label">{t('text.encoding.preview')}</p>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface-2 p-3 text-small leading-6">
                {text.slice(0, 5000)}
              </pre>
            </div>
            <Select<OutEnc>
              label={t('text.encoding.target')}
              value={out}
              onChange={setOut}
              options={[
                { value: 'utf-8', label: t('text.encoding.utf8') },
                { value: 'utf-8-bom', label: t('text.encoding.utf8bom') },
                { value: 'big5', label: 'Big5' },
                { value: 'gb18030', label: 'GBK' },
                { value: 'shift_jis', label: 'Shift‑JIS' },
              ]}
            />
            <SegmentedControl<'keep' | 'lf' | 'crlf'>
              label={t('text.encoding.newline')}
              full
              size="sm"
              value={eol}
              onChange={setEol}
              options={[
                { value: 'keep', label: t('text.encoding.keep') },
                { value: 'lf', label: 'LF' },
                { value: 'crlf', label: 'CRLF' },
              ]}
            />
            {!!legacy?.missing.length && (
              <Callout tone="warning">
                {t('text.encoding.missing', {
                  count: legacy.missing.length,
                  chars: legacy.missing.slice(0, 20).join(' '),
                })}
              </Callout>
            )}
            <Button variant="primary" leading={<Download size={16} aria-hidden />} onClick={save}>
              {t('text.encoding.save')}
            </Button>
          </div>
        )}
      </section>
    </div>
  )
}

const FORMATS: DataFormat[] = ['json', 'yaml', 'toml', 'xml', 'csv']

function FormatView({ text, setText, load }: ViewProps) {
  const t = useT()
  const [from, setFrom] = useState<DataFormat | 'auto'>('auto')
  const [to, setTo] = useState<DataFormat>('json')
  const [indent, setIndent] = useState('2')
  const [sort, setSort] = useState(false)
  const actual = from === 'auto' ? (text.trim() ? detectFormat(text) : 'json') : from
  const { out, error } = useMemo(() => {
    if (!text.trim()) return { out: '', error: null }
    try {
      return {
        out: stringifyData(parseData(text, actual), to, { indent: Number(indent), sort }),
        error: null,
      }
    } catch (e) {
      const f =
        e instanceof FormatError ? e : new FormatError('syntax', String((e as Error).message))
      return { out: '', error: f }
    }
  }, [text, actual, to, indent, sort])
  return (
    <Workspace
      main={
        <div className="flex flex-col gap-4">
          <Editor
            label={t('text.common.input')}
            value={text}
            onChange={setText}
            load={load}
            mono
            invalid={error?.kind === 'syntax'}
          />
          {error && (
            <Callout tone="danger">
              {t(`text.format.${error.kind}`, { message: error.message })}
            </Callout>
          )}
          <Editor
            label={t('text.common.output')}
            value={out}
            readOnly
            mono
            footer={<ResultActions value={out} name={`data.${to}`} onUse={() => setText(out)} />}
          />
        </div>
      }
      panel={
        <Panel>
          <Select<DataFormat | 'auto'>
            label={t('text.format.from')}
            value={from}
            onChange={setFrom}
            options={[
              { value: 'auto', label: t('text.format.auto', { format: actual.toUpperCase() }) },
              ...FORMATS.map((v) => ({ value: v, label: v.toUpperCase() })),
            ]}
          />
          <Select<DataFormat>
            label={t('text.format.to')}
            value={to}
            onChange={setTo}
            options={FORMATS.map((v) => ({ value: v, label: v.toUpperCase() }))}
          />
          {(to === 'json' || to === 'xml' || to === 'yaml') && (
            <SegmentedControl
              label={t('text.format.indent')}
              full
              size="sm"
              value={to === 'yaml' && indent === '0' ? '2' : indent}
              onChange={setIndent}
              options={[
                ...(to === 'yaml' ? [] : [{ value: '0', label: t('text.format.minify') }]),
                { value: '2', label: t('text.format.spaces', { count: 2 }) },
                { value: '4', label: t('text.format.spaces', { count: 4 }) },
              ]}
            />
          )}
          <Switch label={t('text.format.sort')} checked={sort} onChange={setSort} />
          {out && (
            <Badge tone="success" icon={<Check size={13} aria-hidden />} className="w-fit">
              {t('text.format.ok')}
            </Badge>
          )}
        </Panel>
      }
    />
  )
}

function CompareView({
  a,
  b,
  setA,
  setB,
  load,
}: {
  a: string
  b: string
  setA: (s: string) => void
  setB: (s: string) => void
  load: Load
}) {
  const t = useT()
  const [mode, setMode] = useState<'inline' | 'side'>('inline')
  const [ignore, setIgnore] = useState(false)
  const parts = useMemo(() => {
    if (!a || !b) return null
    const opt = {
      timeout: 2500,
      ...(ignore
        ? { comparator: (x: string, y: string) => x === y || (!x.trim() && !y.trim()) }
        : {}),
    }
    return diffArrays(tokenize(a), tokenize(b), opt) as ChangeObject<string[]>[] | undefined
  }, [a, b, ignore])
  const len = (k: 'added' | 'removed') =>
    (parts ?? [])
      .filter((p) => p[k])
      .reduce((n, p) => n + [...p.value.join('').replace(/\s/g, '')].length, 0)
  const added = len('added')
  const removed = len('removed')
  const same = parts && !parts.some((p) => p.added || p.removed)
  const view = (hide: 'added' | 'removed' | null) => (
    <div className="whitespace-pre-wrap break-words p-4 text-body leading-7">
      {(parts ?? [])
        .filter((p) => !hide || !p[hide])
        .map((p, i) =>
          p.added ? (
            <ins
              key={i}
              className="rounded-[3px] bg-[color-mix(in_srgb,var(--success)_22%,transparent)] text-text no-underline"
            >
              {p.value.join('')}
            </ins>
          ) : p.removed ? (
            <del
              key={i}
              className="rounded-[3px] bg-[color-mix(in_srgb,var(--danger)_20%,transparent)] text-text decoration-[var(--danger)]"
            >
              {p.value.join('')}
            </del>
          ) : (
            <span key={i}>{p.value.join('')}</span>
          ),
        )}
    </div>
  )
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <DropTarget multiple={false} onFiles={(f) => void load(f, setA)}>
          <Editor label={t('text.compare.left')} value={a} onChange={setA} load={load} />
        </DropTarget>
        <DropTarget multiple={false} onFiles={(f) => void load(f, setB)}>
          <Editor label={t('text.compare.right')} value={b} onChange={setB} load={load} />
        </DropTarget>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <SegmentedControl<'inline' | 'side'>
          label={t('text.compare.mode')}
          size="sm"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'inline', label: t('text.compare.inline') },
            { value: 'side', label: t('text.compare.side') },
          ]}
        />
        <Switch
          label={t('text.compare.ignoreSpace')}
          checked={ignore}
          onChange={setIgnore}
          className="w-auto gap-3"
        />
        <Button
          size="sm"
          variant="ghost"
          leading={<ArrowLeftRight size={15} aria-hidden />}
          onClick={() => (setA(b), setB(a))}
        >
          {t('text.compare.swap')}
        </Button>
        {parts && (
          <span className="ml-auto text-small tabular-nums text-text-2" aria-live="polite">
            {same ? t('text.compare.same') : t('text.compare.summary', { added, removed })}
          </span>
        )}
      </div>
      {!a || !b ? (
        <p className="card p-8 text-center text-small text-text-3">{t('text.compare.need')}</p>
      ) : !parts ? (
        <Callout tone="warning">{t('text.compare.tooLong')}</Callout>
      ) : mode === 'inline' ? (
        <div className="card" data-testid="diff">
          {view(null)}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2" data-testid="diff">
          <div className="card">{view('added')}</div>
          <div className="card">{view('removed')}</div>
        </div>
      )}
    </div>
  )
}

function StatsView({ text, setText, load }: ViewProps) {
  const t = useT()
  const s = useMemo(() => textStats(text), [text])
  const time = (min: number) => {
    const sec = Math.round(min * 60)
    return sec < 60
      ? t('text.stats.seconds', { s: sec })
      : t('text.stats.minutes', { m: Math.floor(sec / 60), s: sec % 60 })
  }
  const keys = [
    'chars',
    'charsNoSpace',
    'cjk',
    'words',
    'numbers',
    'punct',
    'lines',
    'paragraphs',
    'sentences',
  ] as const
  const max = s.top[0]?.count ?? 1
  return (
    <Workspace
      main={
        <div className="flex flex-col gap-4">
          <Editor label={t('text.common.input')} value={text} onChange={setText} load={load} />
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {keys.map((k) => (
              <div key={k} className="card flex flex-col-reverse px-4 py-3">
                <dt className="text-caption text-text-3">{t(`text.stats.${k}` as TKey)}</dt>
                <dd className="text-h2 font-semibold tabular-nums">{s[k].toLocaleString()}</dd>
              </div>
            ))}
          </dl>
        </div>
      }
      panel={
        <Panel>
          <dl className="flex flex-col gap-2 text-small">
            {(
              [
                ['read', time(s.read)],
                ['speak', time(s.speak)],
                ['bytes', formatBytes(s.bytes)],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="text-text-2">{t(`text.stats.${k}`)}</dt>
                <dd className="font-medium tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          <h3 className="text-h3 font-semibold">{t('text.stats.top')}</h3>
          {s.top.length ? (
            <ol className="flex flex-col gap-1.5">
              {s.top.map((w) => (
                <li
                  key={w.word}
                  className="relative flex items-center justify-between overflow-hidden rounded-sm px-2 py-1 text-small"
                >
                  <span
                    aria-hidden
                    className="absolute inset-y-0 left-0 origin-left bg-[color-mix(in_srgb,var(--accent)_16%,transparent)]"
                    style={{ width: `${(w.count / max) * 100}%` }}
                  />
                  <span className="relative">{w.word}</span>
                  <span className="relative tabular-nums text-text-2">{w.count}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-small text-text-3">{t('text.stats.noTop')}</p>
          )}
        </Panel>
      }
    />
  )
}

function SpeakView({ text, setText, load }: ViewProps) {
  const t = useT()
  const supported = 'speechSynthesis' in window
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [voice, setVoice] = useState('')
  const [rate, setRate] = useState(1)
  const [pitch, setPitch] = useState(1)
  const [at, setAt] = useState<number | null>(null)
  const [paused, setPaused] = useState(false)
  const run = useRef(0)
  const list = useMemo(() => sentences(text), [text])
  useEffect(() => {
    if (!supported) return
    // 只列本機語音：雲端語音會把文字送到廠商伺服器
    const read = () => setVoices(speechSynthesis.getVoices().filter((v) => v.localService))
    read()
    speechSynthesis.addEventListener('voiceschanged', read)
    return () => {
      speechSynthesis.removeEventListener('voiceschanged', read)
      speechSynthesis.cancel()
    }
  }, [supported])
  const sorted = useMemo(() => {
    const rank = (v: SpeechSynthesisVoice) =>
      /zh[-_]TW/i.test(v.lang) ? 0 : /^zh/i.test(v.lang) ? 1 : /^en/i.test(v.lang) ? 2 : 3
    return [...voices].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  }, [voices])
  const chosen = sorted.find((v) => v.voiceURI === voice) ?? sorted[0]
  const stop = () => {
    run.current++
    speechSynthesis.cancel()
    setAt(null)
    setPaused(false)
  }
  const play = (from: number) => {
    stop()
    const id = run.current
    const step = (i: number) => {
      if (id !== run.current) return
      if (i >= list.length) {
        setAt(null)
        return
      }
      setAt(i)
      const u = new SpeechSynthesisUtterance(list[i])
      u.voice = chosen ?? null
      if (chosen) u.lang = chosen.lang
      u.rate = rate
      u.pitch = pitch
      u.onend = () => step(i + 1)
      u.onerror = (e) => {
        if (e.error !== 'canceled' && e.error !== 'interrupted') stop()
      }
      speechSynthesis.speak(u)
    }
    step(from)
  }
  if (!supported) return <Callout tone="warning">{t('text.speak.unsupported')}</Callout>
  return (
    <Workspace
      main={
        at === null ? (
          <Editor label={t('text.common.input')} value={text} onChange={setText} load={load} />
        ) : (
          <div className="card max-h-[70vh] overflow-y-auto p-5 text-[17px] leading-9">
            {list.map((s, i) => (
              <button
                key={i}
                type="button"
                title={t('text.speak.paragraph')}
                onClick={() => play(i)}
                className={cn(
                  'inline rounded px-0.5 text-left transition-colors',
                  i === at
                    ? 'bg-[color-mix(in_srgb,var(--accent)_22%,transparent)] font-medium'
                    : i < at
                      ? 'text-text-3'
                      : 'hover:bg-surface-2',
                )}
              >
                {s}
              </button>
            ))}
          </div>
        )
      }
      panel={
        <Panel>
          {voices.length === 0 ? (
            <Callout tone="warning">{t('text.speak.noVoice')}</Callout>
          ) : (
            <Select
              label={t('text.speak.voice')}
              value={chosen?.voiceURI ?? ''}
              onChange={setVoice}
              options={sorted.map((v) => ({ value: v.voiceURI, label: `${v.name}（${v.lang}）` }))}
            />
          )}
          <SliderField
            label={t('text.speak.rate')}
            value={rate}
            min={0.5}
            max={2}
            step={0.1}
            origin={1}
            onChange={setRate}
            format={(v) => `${v.toFixed(1)}×`}
          />
          <SliderField
            label={t('text.speak.pitch')}
            value={pitch}
            min={0.5}
            max={1.5}
            step={0.1}
            origin={1}
            onChange={setPitch}
            format={(v) => v.toFixed(1)}
          />
          {at === null ? (
            <Button
              variant="primary"
              size="lg"
              disabled={!list.length || !voices.length}
              leading={<Play size={17} aria-hidden />}
              onClick={() => play(0)}
            >
              {t('text.speak.play')}
            </Button>
          ) : (
            <div className="flex gap-2">
              <Button
                variant="primary"
                className="flex-1"
                leading={
                  paused ? <RotateCcw size={16} aria-hidden /> : <Pause size={16} aria-hidden />
                }
                onClick={() => {
                  if (paused) speechSynthesis.resume()
                  else speechSynthesis.pause()
                  setPaused(!paused)
                }}
              >
                {paused ? t('text.speak.resume') : t('text.speak.pause')}
              </Button>
              <Button className="flex-1" leading={<Square size={15} aria-hidden />} onClick={stop}>
                {t('text.speak.stop')}
              </Button>
            </div>
          )}
          <p className="text-caption text-text-3">{t('text.speak.local')}</p>
        </Panel>
      }
    />
  )
}
