import type { TaskContext, TaskResult } from '@/stores/tasks'
import { UserError } from '@/components/ui'
import { relPath } from '@/lib/files'
import { t } from '@/i18n'
import type { ArchiveRequest, ArchiveResponse } from '@/workers/archive.worker'
import {
  archiveBase,
  decodeName,
  guessZipEncoding,
  legacyZipNames,
  parseListing,
  safePath,
  type Entry,
  type LegacyNames,
  type ZipEncoding,
} from './lib'

type Run = Omit<ArchiveRequest, 'id'> & Partial<TaskContext>
type Done = Extract<ArchiveResponse, { type: 'done' }>

let seq = 0
/** 每個指令一個 Worker：結束就回收記憶體，取消時直接終止 */
export function run7z({ signal, progress, ...req }: Run): Promise<Done> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('canceled', 'AbortError'))
    const w = new Worker(new URL('../../workers/archive.worker.ts', import.meta.url), {
      type: 'module',
    })
    const end = () => {
      signal?.removeEventListener('abort', stop)
      w.terminate()
    }
    const stop = () => {
      end()
      reject(new DOMException('canceled', 'AbortError'))
    }
    signal?.addEventListener('abort', stop, { once: true })
    w.onmessage = (e: MessageEvent<ArchiveResponse>) => {
      if (e.data.type === 'progress') progress?.(e.data.value)
      else {
        end()
        resolve(e.data)
      }
    }
    w.onerror = (e) => {
      end()
      reject(new Error(e.message))
    }
    w.postMessage({ id: ++seq, ...req } satisfies ArchiveRequest)
  })
}

/** 沒有密碼時也要給 -p，否則 7-Zip 會停下來等輸入 */
const pw = (password: string) => `-p${password || '\u0001'}`

export interface OpenArchive {
  name: string
  /** 分卷時是多個檔案；第一個是入口 */
  inputs: Array<{ path: string; data: Blob }>
  entries: Entry[]
  legacy: LegacyNames | null
  encoding: ZipEncoding
  password: string
}

export type OpenResult =
  { ok: true; archive: OpenArchive } | { ok: false; reason: 'password' | 'wrong' | 'format' }

const applyNames = (entries: Entry[], legacy: LegacyNames | null, enc: ZipEncoding): Entry[] =>
  entries.map((e) => {
    const raw = legacy?.names.get(e.id.replace(/\/$/, ''))
    return { ...e, path: safePath(raw ? decodeName(raw, enc) : e.path) }
  })

export async function openArchive(files: File[], password = ''): Promise<OpenResult> {
  // 分卷：.001、.part1.rar、.z01＋.zip
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  const first =
    sorted.find((f) => /\.zip$/i.test(f.name)) ??
    sorted.find((f) => /\.(rar|001)$/i.test(f.name)) ??
    sorted[0]
  const isZip = /\.(zip|cbz|jar)$/i.test(first.name)
  const legacy = isZip && files.length === 1 ? await legacyZipNames(first).catch(() => null) : null
  const inputs = sorted.map((f) => ({
    path: f.name,
    data: f === first && legacy ? legacy.blob : f,
  }))
  const main = { path: first.name, data: legacy?.blob ?? first }
  const ordered = [main, ...inputs.filter((i) => i.path !== main.path)]
  const r = await run7z({
    inputs: ordered,
    args: ['l', '-slt', '-ba', '-sccUTF-8', pw(password), `/in/${main.path}`],
  })
  if (r.code !== 0) {
    if (/as archive|is not archive|Unexpected end/i.test(r.text) && !/encrypted/i.test(r.text))
      return { ok: false, reason: 'format' }
    if (/encrypted|password|EXCEPTION/i.test(r.text)) {
      const enc = await looksEncrypted(first)
      return { ok: false, reason: enc ? (password ? 'wrong' : 'password') : 'format' }
    }
    return { ok: false, reason: 'format' }
  }
  let entries = parseListing(r.text)
  // .tar.gz 這類兩層包裝：直接打開裡面的 tar
  if (
    entries.length === 1 &&
    (/\.tar$/i.test(entries[0].path) || /\.(tgz|tbz2?|txz|tzst)$/i.test(first.name))
  ) {
    const inner = await run7z({
      inputs: ordered,
      args: ['x', '-y', '-o/out', `/in/${main.path}`],
      collect: '/out',
    })
    if (inner.files.length === 1)
      return openArchive([
        new File(
          [inner.files[0].data as Uint8Array<ArrayBuffer>],
          `${archiveBase(first.name)}.tar`,
        ),
      ])
  }
  // 單檔 gz／xz 可能沒有記錄檔名
  if (entries.length === 1 && !entries[0].path)
    entries = [{ ...entries[0], path: archiveBase(first.name) }]
  const encoding = legacy ? guessZipEncoding(legacy.names.values()) : 'utf-8'
  return {
    ok: true,
    archive: {
      name: first.name,
      inputs: ordered,
      entries: applyNames(entries, legacy, encoding),
      legacy,
      encoding,
      password,
    },
  }
}

/** 7z 與 RAR 的檔頭：用來分辨「需要密碼」和「檔案壞了」 */
async function looksEncrypted(f: Blob) {
  const b = new Uint8Array(await f.slice(0, 8).arrayBuffer())
  const is7z = b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf
  const isRar = b[0] === 0x52 && b[1] === 0x61 && b[2] === 0x72 && b[3] === 0x21
  return is7z || isRar
}

export const withEncoding = (a: OpenArchive, encoding: ZipEncoding): OpenArchive => ({
  ...a,
  encoding,
  entries: applyNames(a.entries, a.legacy, encoding),
})

export class WrongPassword extends Error {}

export async function extract(
  a: OpenArchive,
  entries: Entry[],
  password: string,
  ctx: Partial<TaskContext> = {},
): Promise<TaskResult[]> {
  const files = entries.filter((e) => !e.dir)
  const all = files.length === a.entries.filter((e) => !e.dir).length
  const r = await run7z({
    inputs: a.inputs,
    args: [
      'x',
      '-y',
      '-bsp1',
      '-sccUTF-8',
      '-scsUTF-8',
      '-spd',
      '-o/out',
      pw(password),
      `/in/${a.inputs[0].path}`,
      ...(all ? [] : ['@/list.txt']),
    ],
    list: all ? undefined : files.map((f) => f.id),
    collect: '/out',
    ...ctx,
  })
  if (/Wrong password/i.test(r.text)) throw new WrongPassword()
  const byId = new Map(files.map((e) => [safePath(e.id), e]))
  // 只有一個檔、名稱對不上時（gz 沒記檔名）直接採用
  const out = r.files.map((f) => {
    const e = byId.get(safePath(f.path)) ?? (files.length === 1 ? files[0] : undefined)
    return {
      name: e?.path ?? safePath(f.path),
      blob: new Blob([f.data as Uint8Array<ArrayBuffer>], { type: mimeOf(e?.path ?? f.path) }),
    }
  })
  if (!out.length || (r.code !== 0 && out.length < files.length)) {
    console.error(r.text)
    throw new UserError(t('archive.open.damaged'))
  }
  return out
}

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  txt: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
  csv: 'text/csv',
  html: 'text/plain',
  xml: 'text/plain',
}
export const mimeOf = (p: string) =>
  TYPES[/\.([a-z0-9]+)$/i.exec(p)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream'

export type PackFormat = 'zip' | '7z' | 'tar.gz' | 'tar'
export interface PackOptions {
  format: PackFormat
  level: number
  password: string
  hideNames: boolean
  /** MB；0 表示不分卷 */
  volume: number
  name: string
}

export async function pack(
  files: File[],
  o: PackOptions,
  { signal, progress }: TaskContext,
): Promise<TaskResult[]> {
  const used = new Set<string>()
  const inputs = files.map((f) => {
    let p = safePath(relPath(f))
    for (let i = 2; used.has(p.toLowerCase()); i++)
      p = safePath(relPath(f)).replace(/(\.[^./]*)?$/, ` (${i})$1`)
    used.add(p.toLowerCase())
    return { path: p, data: f }
  })
  const top = [...new Set(inputs.map((i) => i.path.split('/')[0]))]
  const base = safePath(o.name).replace(/\//g, '_')
  const go = async (args: string[], ins = inputs, list = top) => {
    const r = await run7z({
      inputs: ins,
      cwd: '/in',
      args: ['a', '-bsp1', '-sccUTF-8', '-scsUTF-8', '-spd', ...args, '@/list.txt'],
      list,
      collect: '/out',
      signal,
      progress,
    })
    if (r.code > 1 || !r.files.length) throw new Error(r.text)
    return r.files.sort((a, b) => a.path.localeCompare(b.path))
  }
  const vol = o.volume > 0 ? [`-v${Math.round(o.volume * 1024)}k`] : []
  let out
  if (o.format === 'zip')
    out = await go([
      '-tzip',
      `-mx=${o.level}`,
      '-mcu=on',
      ...(o.password ? [pw(o.password), '-mem=AES256'] : []),
      ...vol,
      `/out/${base}.zip`,
    ])
  else if (o.format === '7z')
    out = await go([
      '-t7z',
      `-mx=${o.level}`,
      ...(o.password ? [pw(o.password), ...(o.hideNames ? ['-mhe=on'] : [])] : []),
      ...vol,
      `/out/${base}.7z`,
    ])
  else {
    out = await go(['-ttar', `/out/${base}.tar`])
    if (o.format === 'tar.gz') {
      const tar = `${base}.tar`
      out = await go(
        ['-tgzip', `-mx=${o.level}`, `/out/${tar}.gz`],
        [{ path: tar, data: new File([out[0].data as Uint8Array<ArrayBuffer>], tar) }],
        [tar],
      )
    }
  }
  return out.map((f) => ({
    name: f.path,
    blob: new Blob([f.data as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }),
  }))
}

type DirHandle = {
  getDirectoryHandle: (n: string, o: { create: boolean }) => Promise<DirHandle>
  getFileHandle: (
    n: string,
    o?: { create: boolean },
  ) => Promise<{ createWritable: () => Promise<WritableStream & { close(): Promise<void> }> }>
}
export const canPickFolder = () => 'showDirectoryPicker' in window

/** 寫進使用者選的資料夾；同名檔加流水號，不覆寫。回傳寫入數量，取消時回傳 null */
export async function saveToFolder(results: TaskResult[]): Promise<number | null> {
  let root: DirHandle
  try {
    root = await (
      window as unknown as { showDirectoryPicker: (o: unknown) => Promise<DirHandle> }
    ).showDirectoryPicker({ mode: 'readwrite' })
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null
    throw e
  }
  let n = 0
  for (const r of results) {
    const parts = safePath(r.name).split('/')
    let file = parts.pop()!
    let dir = root
    for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true })
    const original = file
    for (let i = 2; await exists(dir, file); i++)
      file = original.replace(/(\.[^.]*)?$/, ` (${i})$1`)
    const w = await (await dir.getFileHandle(file, { create: true })).createWritable()
    await r.blob.stream().pipeTo(w)
    n++
  }
  return n
}
const exists = (d: DirHandle, n: string) =>
  d.getFileHandle(n).then(
    () => true,
    (e: Error) => e.name === 'TypeMismatchError',
  )
