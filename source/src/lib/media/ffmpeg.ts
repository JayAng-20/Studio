/**
 * 共用的 ffmpeg.wasm 執行器（單執行緒 core，打包進站台，不連外部網域）。
 * - 輸入以 WORKERFS 掛載，不必先把整個檔案複製進 WASM 記憶體，大檔也能處理。
 * - 同一時間只跑一個工作（單一 Worker），其他呼叫排隊。
 * - 取消時直接終止 Worker，下次使用再重新載入。
 */
import type { FFmpeg } from '@ffmpeg/ffmpeg'
import { parseLogTime } from './probe'

export interface FFInput {
  name: string
  data: Blob
}

export interface FFJob {
  inputs: FFInput[]
  /** 寫進記憶體檔案系統的小檔（字型、字幕、清單） */
  files?: Array<{ path: string; data: Uint8Array | string }>
  /** 依序執行的指令；輸入檔路徑是 /in/<name> */
  passes: string[][]
  /** 要讀回的輸出檔 */
  outputs: Array<{ path: string; type: string }>
  /** 預期輸出長度（秒），用來換算進度 */
  duration?: number
  signal?: AbortSignal
  onProgress?: (p: number | null) => void
}

export interface FFResult {
  blobs: Blob[]
  log: string[]
}

export class FFmpegError extends Error {
  constructor(
    public code: number,
    public log: string[],
  ) {
    super(
      log
        .filter((l) => /error|invalid|not |fail/i.test(l))
        .slice(-3)
        .join('\n') || `ffmpeg ${code}`,
    )
    this.name = 'FFmpegError'
  }
}

let instance: FFmpeg | null = null
let loading: Promise<FFmpeg> | null = null
let queue: Promise<unknown> = Promise.resolve()

const aborted = () => new DOMException('canceled', 'AbortError')

async function load(): Promise<FFmpeg> {
  if (instance?.loaded) return instance
  loading ??= (async () => {
    const [{ FFmpeg }, core, wasm] = await Promise.all([
      import('@ffmpeg/ffmpeg'),
      import('@ffmpeg/core?url'),
      import('@ffmpeg/core/wasm?url'),
    ])
    const ff = new FFmpeg()
    await ff.load({ coreURL: core.default, wasmURL: wasm.default })
    instance = ff
    return ff
  })()
  try {
    return await loading
  } finally {
    loading = null
  }
}

export function disposeSharedFFmpeg() {
  try {
    instance?.terminate()
  } catch (e) {
    console.error(e)
  }
  instance = null
}

/** 檔名只保留副檔名，避免特殊字元影響濾鏡語法 */
export const safeInput = (i: number, original: string) => {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(original)?.[1]?.toLowerCase() ?? 'bin'
  return `i${i}.${ext}`
}

export function runFFmpeg(job: FFJob): Promise<FFResult> {
  const next = queue.then(
    () => exec(job),
    () => exec(job),
  )
  queue = next.catch(() => {})
  return next
}

async function exec(job: FFJob): Promise<FFResult> {
  const { signal, onProgress } = job
  if (signal?.aborted) throw aborted()
  onProgress?.(null)
  const onAbort = () => disposeSharedFFmpeg()
  signal?.addEventListener('abort', onAbort, { once: true })
  const log: string[] = []
  let ff: FFmpeg | null = null
  let failed = true
  let mounted = false
  const onLog = ({ message }: { message: string }) => {
    log.push(message)
    if (log.length > 4000) log.splice(0, 1000)
    const tm = parseLogTime(message)
    if (tm !== null && job.duration) onProgress?.(Math.min(0.99, tm / job.duration))
  }
  try {
    ff = await load()
    if (signal?.aborted) throw aborted()
    ff.on('log', onLog)
    await ff.createDir('/in').catch(() => {})
    if (job.inputs.length) {
      await ff.mount(
        'WORKERFS' as never,
        { blobs: job.inputs.map((i) => ({ name: i.name, data: i.data })) },
        '/in',
      )
      mounted = true
    }
    for (const f of job.files ?? []) {
      const dir = f.path.slice(0, f.path.lastIndexOf('/'))
      if (dir) await ff.createDir(dir).catch(() => {})
      await ff.writeFile(f.path, f.data)
    }
    for (const args of job.passes) {
      const code = await ff.exec(['-hide_banner', '-y', ...args])
      if (signal?.aborted) throw aborted()
      if (code !== 0) throw new FFmpegError(code, log)
    }
    const blobs: Blob[] = []
    for (const o of job.outputs) {
      const data = await ff.readFile(o.path)
      if (typeof data === 'string' || !data.byteLength) throw new FFmpegError(-1, log)
      blobs.push(new Blob([data as Uint8Array<ArrayBuffer>], { type: o.type }))
    }
    failed = false
    return { blobs, log }
  } catch (e) {
    if (signal?.aborted) throw aborted()
    throw e
  } finally {
    signal?.removeEventListener('abort', onAbort)
    if (ff && instance === ff) {
      ff.off('log', onLog)
      if (failed) disposeSharedFFmpeg()
      else {
        for (const o of job.outputs) await ff.deleteFile(o.path).catch(() => {})
        for (const f of job.files ?? []) await ff.deleteFile(f.path).catch(() => {})
        if (mounted) await ff.unmount('/in').catch(() => {})
      }
    }
  }
}

/** 只讀取檔案資訊（ffmpeg -i，不產生輸出；結束碼一定不是 0，所以另外處理） */
export async function probeWithFFmpeg(file: File, signal?: AbortSignal): Promise<string[]> {
  const name = safeInput(0, file.name)
  const r = await runFFmpeg({
    inputs: [{ name, data: file }],
    passes: [['-i', `/in/${name}`, '-t', '0', '-f', 'ffmetadata', '/meta.txt']],
    outputs: [{ path: '/meta.txt', type: 'text/plain' }],
    signal,
  })
  return [...r.log, '---META---', ...(await r.blobs[0].text()).split('\n')]
}
