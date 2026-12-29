import { scoreText } from '@/lib/cjk'
/** 壓縮檔的純函式：清單解析、ZIP 舊編碼檔名、路徑安全 */

export interface Entry {
  /** 7-Zip 看到的路徑（解壓縮時用） */
  id: string
  /** 顯示與輸出用的路徑 */
  path: string
  dir: boolean
  size: number
  packed: number
  modified: string
  encrypted: boolean
}

/** 解析 7zz l -slt -ba 的輸出 */
export function parseListing(text: string): Entry[] {
  const out: Entry[] = []
  for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
    const f: Record<string, string> = {}
    for (const line of block.split('\n')) {
      const m = /(?:^|\s)(Path) = (.*)$/.exec(line) ?? /^([A-Z][A-Za-z ]*) = (.*)$/.exec(line)
      if (m && !(m[1] in f)) f[m[1]] = m[2]
    }
    if (!f.Path) continue
    out.push({
      id: f.Path,
      path: f.Path.replace(/\\/g, '/'),
      dir: f.Folder === '+' || /^D/.test(f.Attributes ?? ''),
      size: Number(f.Size) || 0,
      packed: Number(f['Packed Size']) || 0,
      modified: (f.Modified ?? '').slice(0, 16),
      encrypted: f.Encrypted === '+',
    })
  }
  return out
}

/** 移除絕對路徑、磁碟代號與 ..，避免寫到資料夾外面 */
export function safePath(p: string): string {
  return (
    p
      .replace(/\\/g, '/')
      .replace(/^[a-z]:/i, '')
      .split('/')
      .filter((s) => s && s !== '.' && s !== '..')
      // eslint-disable-next-line no-control-regex
      .map((s) => s.replace(/[\u0000-\u001f<>:"|?*]/g, '_'))
      .join('/') || 'file'
  )
}

export const ZIP_ENCODINGS = [
  'utf-8',
  'big5',
  'gb18030',
  'shift_jis',
  'euc-kr',
  'windows-1252',
] as const
export type ZipEncoding = (typeof ZIP_ENCODINGS)[number]

export interface LegacyNames {
  /** 檔名改成純 ASCII 代號的 ZIP（以 Blob 切片組成，不複製內容） */
  blob: Blob
  /** 代號 → 原始檔名位元組 */
  names: Map<string, Uint8Array>
}

const u16 = (d: DataView, o: number) => d.getUint16(o, true)
const u32 = (d: DataView, o: number) => d.getUint32(o, true)

const strictUtf8 = (b: Uint8Array) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b)
  } catch {
    return null
  }
}

/**
 * ZIP 的檔名若沒有標成 UTF-8 又含非 ASCII 位元組，就換成同長度的代號並記下原始位元組，
 * 之後可以用任何編碼還原。不需要處理時回傳 null。
 */
export async function legacyZipNames(file: Blob): Promise<LegacyNames | null> {
  const tailLen = Math.min(file.size, 65557)
  const tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer())
  let e = -1
  for (let i = tail.byteLength - 22; i >= 0; i--)
    if (u32(tail, i) === 0x06054b50) {
      e = i
      break
    }
  if (e < 0) return null
  const cdSize = u32(tail, e + 12)
  const cdOff = u32(tail, e + 16)
  // ZIP64 或前面接了自解程式的檔案不處理
  if (cdOff === 0xffffffff || cdOff + cdSize > file.size) return null
  const cd = new Uint8Array(await file.slice(cdOff, cdOff + cdSize).arrayBuffer())
  const v = new DataView(cd.buffer)
  const found: Array<{ local: number; nameAt: number; name: Uint8Array }> = []
  let legacy = false
  for (let p = 0; p + 46 <= cd.length && u32(v, p) === 0x02014b50;) {
    const n = u16(v, p + 28)
    const name = cd.slice(p + 46, p + 46 + n)
    if (!(u16(v, p + 8) & 0x800) && name.some((b) => b > 127)) legacy = true
    found.push({ local: u32(v, p + 42), nameAt: p + 46, name })
    p += 46 + n + u16(v, p + 30) + u16(v, p + 32)
  }
  if (!legacy) return null
  const names = new Map<string, Uint8Array>()
  const patches: Array<{ at: number; bytes: Uint8Array<ArrayBuffer> }> = []
  for (const [i, f] of found.entries()) {
    if (!f.name.some((b) => b > 127)) {
      names.set(new TextDecoder().decode(f.name), f.name)
      continue
    }
    const dir = f.name[f.name.length - 1] === 0x2f
    const code = i.toString(36).padStart(f.name.length - (dir ? 1 : 0), '_')
    if (code.length > f.name.length - (dir ? 1 : 0)) continue
    const bytes = new TextEncoder().encode(code + (dir ? '/' : ''))
    cd.set(bytes, f.nameAt)
    patches.push({ at: f.local + 30, bytes })
    names.set(code, dir ? f.name.slice(0, -1) : f.name)
  }
  patches.sort((a, b) => a.at - b.at)
  const parts: BlobPart[] = []
  let pos = 0
  for (const p of patches) {
    parts.push(file.slice(pos, p.at), p.bytes)
    pos = p.at + p.bytes.length
  }
  parts.push(file.slice(pos, cdOff), cd, file.slice(cdOff + cdSize))
  return { blob: new Blob(parts), names }
}

/** 常用繁體字比例最高的編碼勝出；都解不開就用 Big5 */
export function guessZipEncoding(names: Iterable<Uint8Array>): ZipEncoding {
  const all = [...names]
  if (all.every((n) => strictUtf8(n) !== null)) return 'utf-8'
  let best: ZipEncoding = 'big5'
  let score = -Infinity
  for (const enc of ['big5', 'shift_jis', 'gb18030', 'euc-kr'] as const) {
    let s = 0
    for (const n of all) {
      let text: string
      try {
        text = new TextDecoder(enc, { fatal: true }).decode(n)
      } catch {
        s -= 50
        continue
      }
      s += scoreText(text)
    }
    if (s > score) {
      score = s
      best = enc
    }
  }
  return best
}

export function decodeName(bytes: Uint8Array, enc: ZipEncoding): string {
  return new TextDecoder(enc).decode(bytes).replace(/\\/g, '/')
}

/** 目前資料夾的內容（資料夾在前，名稱排序）；沒有獨立資料夾項目時由路徑推出 */
export interface Row {
  name: string
  path: string
  dir: boolean
  size: number
  count: number
  modified: string
  encrypted: boolean
}

export function listFolder(entries: Entry[], folder: string): Row[] {
  const prefix = folder ? `${folder}/` : ''
  const rows = new Map<string, Row>()
  for (const e of entries) {
    const path = e.path.replace(/\/+$/, '')
    if (!path.startsWith(prefix) || path === folder) continue
    const rest = path.slice(prefix.length)
    const cut = rest.indexOf('/')
    const name = cut < 0 ? rest : rest.slice(0, cut)
    const isDir = cut >= 0 || e.dir
    const key = `${isDir ? 'd' : 'f'}:${name}`
    const row = rows.get(key) ?? {
      name,
      path: prefix + name,
      dir: isDir,
      size: 0,
      count: 0,
      modified: '',
      encrypted: false,
    }
    if (!e.dir) {
      row.size += e.size
      row.count++
      row.encrypted ||= e.encrypted
    }
    if (cut < 0) row.modified = e.modified
    rows.set(key, row)
  }
  return [...rows.values()].sort(
    (a, b) =>
      Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, 'zh-Hant', { numeric: true }),
  )
}

export const archiveBase = (name: string) =>
  name.replace(
    /(\.tar)?\.(zip|7z|rar|tar|tgz|tbz2?|txz|gz|bz2|xz|zst|tzst|iso|cab|lzh|arj|jar)(\.\d{3})?$/i,
    '',
  ) || name
