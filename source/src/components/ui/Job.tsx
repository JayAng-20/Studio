import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { CircleAlert, Download, FileArchive, RotateCcw } from 'lucide-react'
import type { ModuleId } from '@/config/modules'
import { useT } from '@/i18n'
import { downloadBlob, saveLargeBlob } from '@/lib/download'
import { fileKind } from '@/lib/files'
import { formatBytes } from '@/lib/format'
import { createZip } from '@/lib/zip'
import { spring, staggerDelay } from '@/design/motion'
import { asFile } from '@/stores/fileBus'
import { isAbortError, runTask, type TaskContext, type TaskResult } from '@/stores/tasks'
import { StageContainer } from '@/components/layout/ModulePage'
import { Button } from './Button'
import { FileName } from './FileName'
import { Callout } from './Misc'
import { ProgressBar } from './Progress'
import { SendToMenu } from './SendToMenu'
import { SuccessCheck } from './SuccessCheck'
import { toast } from './Toast'

export type JobPhase = 'edit' | 'working' | 'done'

export interface Job {
  phase: JobPhase
  progress: number | null
  results: TaskResult[]
  error: string | null
  /** 執行一個工作：進度、取消、任務中心、結果與錯誤都在這裡處理 */
  start: (name: string, fn: (ctx: TaskContext) => Promise<TaskResult[]>) => Promise<void>
  cancel: () => void
  reset: () => void
}

/** 模組的「設定 → 處理中 → 完成」流程 */
export function useJob(module: ModuleId): Job {
  const t = useT()
  const [state, setState] = useState<Pick<Job, 'phase' | 'progress' | 'results' | 'error'>>({
    phase: 'edit',
    progress: null,
    results: [],
    error: null,
  })
  const ctrl = useRef<AbortController | null>(null)
  const start = useCallback<Job['start']>(
    async (name, fn) => {
      if (ctrl.current) return
      const c = new AbortController()
      ctrl.current = c
      setState({ phase: 'working', progress: null, results: [], error: null })
      try {
        const results = await runTask(
          module,
          name,
          (ctx) =>
            fn({
              signal: ctx.signal,
              progress: (p) => {
                ctx.progress(p)
                setState((s) => (s.phase === 'working' ? { ...s, progress: p } : s))
              },
            }),
          { signal: c.signal },
        )
        setState({ phase: 'done', progress: 1, results, error: null })
      } catch (e) {
        if (isAbortError(e)) {
          toast(t('errors.canceled'))
          setState({ phase: 'edit', progress: null, results: [], error: null })
        } else {
          const msg = e instanceof Error ? e.message : String(e)
          const friendly =
            e instanceof UserError
              ? e.message
              : msg === 'webcodecs' || msg === 'no-encoder'
                ? t('job.noWebCodecs')
                : /memory|allocation|out of bounds/i.test(msg)
                  ? t('job.noMemory')
                  : t('job.failedDesc')
          setState({ phase: 'edit', progress: null, results: [], error: friendly })
        }
      } finally {
        ctrl.current = null
      }
    },
    [module, t],
  )
  const cancel = useCallback(() => ctrl.current?.abort(), [])
  const reset = useCallback(
    () => setState({ phase: 'edit', progress: null, results: [], error: null }),
    [],
  )
  return { ...state, start, cancel, reset }
}

/** 訊息可以直接給使用者看的錯誤 */
export class UserError extends Error {}

/** 依工作狀態切換：編輯畫面、處理中、結果 */
export function JobStage({
  job,
  module,
  targets = [],
  originalSize,
  children,
}: {
  job: Job
  module: ModuleId
  targets?: ModuleId[]
  originalSize?: number
  children: ReactNode
}) {
  const t = useT()
  return (
    <StageContainer stage={job.phase}>
      {job.phase === 'working' ? (
        <div className="card mx-auto flex max-w-xl flex-col items-center gap-5 px-6 py-14 text-center">
          <p className="text-h2 font-semibold tabular-nums" aria-live="polite">
            {job.progress === null
              ? t('job.loadingEngine')
              : `${t('job.working')} ${Math.round(job.progress * 100)}%`}
          </p>
          <ProgressBar value={job.progress} label={t('job.working')} className="w-full" />
          <p className="text-small text-text-3">{t('job.keepOpen')}</p>
          <Button onClick={job.cancel}>{t('common.cancel')}</Button>
        </div>
      ) : job.phase === 'done' ? (
        <ResultPanel
          module={module}
          results={job.results}
          targets={targets}
          onBack={job.reset}
          originalSize={originalSize}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {job.error && (
            <Callout
              tone="danger"
              icon={<CircleAlert size={18} aria-hidden />}
              title={t('job.failed')}
            >
              {job.error}
            </Callout>
          )}
          {children}
        </div>
      )}
    </StageContainer>
  )
}

export function ResultPanel({
  module,
  results,
  targets,
  onBack,
  originalSize,
}: {
  module: ModuleId
  results: TaskResult[]
  targets: ModuleId[]
  onBack: () => void
  originalSize?: number
}) {
  const t = useT()
  const [zipping, setZipping] = useState(false)
  const total = results.reduce((a, r) => a + r.blob.size, 0)
  const only = results.length === 1 ? results[0] : null
  const change = originalSize ? (total - originalSize) / originalSize : 0
  const zipAll = async () => {
    setZipping(true)
    try {
      const zip = await createZip(
        results.map((r) => ({ name: r.name, data: r.blob })),
        undefined,
        true,
      )
      await saveLargeBlob(zip, `${module}_${results.length}.zip`)
    } catch (e) {
      console.error(e)
      toast.error(t('job.noMemory'))
    } finally {
      setZipping(false)
    }
  }
  return (
    <div
      className="card mx-auto flex max-w-3xl flex-col items-center gap-5 p-5 sm:p-8"
      data-testid="job-result"
    >
      <SuccessCheck size={56} />
      <div className="text-center">
        <h2 className="text-h2 font-semibold">
          {only ? t('job.doneOne') : t('job.doneMany', { count: results.length })}
        </h2>
        <p className="mt-1 text-small tabular-nums text-text-2">
          {formatBytes(total)}
          {originalSize && Math.abs(change) >= 0.01
            ? `，${t(change < 0 ? 'job.saved' : 'job.larger', { value: `${Math.round(Math.abs(change) * 100)}%` })}`
            : ''}
        </p>
      </div>
      {only && <ResultPreview result={only} />}
      {!only && (
        <ul className="flex max-h-[420px] w-full flex-col gap-2 overflow-y-auto">
          {results.map((r, i) => (
            <motion.li
              key={`${r.name}-${i}`}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...spring.smooth, delay: staggerDelay(Math.min(i, 10)) }}
              className="flex items-center gap-3 rounded-md border border-border px-3 py-2"
            >
              <FileName name={r.name} className="min-w-0 flex-1 text-body font-medium" />
              <span className="shrink-0 text-caption tabular-nums text-text-3">
                {formatBytes(r.blob.size)}
              </span>
              <Button
                icon
                size="sm"
                variant="ghost"
                aria-label={t('job.downloadName', { name: r.name })}
                onClick={() => downloadBlob(r.blob, baseName(r.name))}
              >
                <Download size={16} aria-hidden />
              </Button>
            </motion.li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        {only ? (
          <Button
            variant="primary"
            leading={<Download size={17} aria-hidden />}
            onClick={() => void saveLargeBlob(only.blob, baseName(only.name))}
          >
            {t('common.download')}
          </Button>
        ) : (
          <Button
            variant="primary"
            loading={zipping}
            leading={<FileArchive size={17} aria-hidden />}
            onClick={() => void zipAll()}
          >
            {t('common.downloadZip')}
          </Button>
        )}
        {targets.length > 0 && (
          <SendToMenu
            from={module}
            targets={targets}
            getFiles={() => results.map((r) => asFile(r.blob, baseName(r.name)))}
          />
        )}
        <Button variant="ghost" leading={<RotateCcw size={16} aria-hidden />} onClick={onBack}>
          {t('job.back')}
        </Button>
      </div>
    </div>
  )
}

const baseName = (n: string) => n.split('/').pop() || n

function ResultPreview({ result }: { result: TaskResult }) {
  const kind = fileKind({ name: result.name, type: result.blob.type })
  const url = useObjectUrl(
    kind === 'video' || kind === 'audio' || kind === 'image' ? result.blob : null,
  )
  return (
    <div className="flex w-full flex-col items-center gap-3">
      {url && kind === 'video' && (
        <video
          src={url}
          controls
          playsInline
          className="max-h-[52vh] max-w-full rounded-lg bg-black"
        />
      )}
      {url && kind === 'audio' && <audio src={url} controls className="w-full max-w-lg" />}
      {url && kind === 'image' && (
        <img
          src={url}
          alt={result.name}
          className="max-h-[52vh] max-w-full rounded-lg ring-1 ring-border"
        />
      )}
      <FileName name={result.name} className="max-w-full text-body font-medium" />
    </div>
  )
}

/** Blob 的物件網址；換掉或卸載時釋放 */
export function useObjectUrl(blob: Blob | null | undefined): string | null {
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob])
  useEffect(() => {
    if (!url) return
    // StrictMode 會重複掛載：延後釋放，重新掛載時取消
    const pending = revoking.get(url)
    if (pending) {
      clearTimeout(pending)
      revoking.delete(url)
    }
    return () => {
      revoking.set(
        url,
        setTimeout(() => {
          URL.revokeObjectURL(url)
          revoking.delete(url)
        }, 200),
      )
    }
  }, [url])
  return url
}
const revoking = new Map<string, ReturnType<typeof setTimeout>>()
