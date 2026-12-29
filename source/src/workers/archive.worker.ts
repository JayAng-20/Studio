/** 7-Zip（WebAssembly）：每個指令用一個全新的模組實例，避免上次的狀態殘留 */
import SevenZip from '7z-wasm'
import wasmURL from '7z-wasm/7zz.wasm?url'

export interface ArchiveRequest {
  id: number
  inputs: Array<{ path: string; data: Blob }>
  args: string[]
  cwd?: string
  /** @清單 檔內容 */
  list?: string[]
  /** 執行後讀回這個資料夾裡的所有檔案 */
  collect?: string
}
export type ArchiveResponse =
  | { id: number; type: 'progress'; value: number }
  | {
      id: number
      type: 'done'
      code: number
      text: string
      files: Array<{ path: string; data: Uint8Array }>
    }

let wasm: Promise<ArrayBuffer> | null = null

self.onmessage = async (ev: MessageEvent<ArchiveRequest>) => {
  const q = ev.data
  const post = (m: ArchiveResponse, transfer: Transferable[] = []) =>
    (self as unknown as Worker).postMessage(m, transfer)
  const lines: string[] = []
  let digits = ''
  let last = -1
  let line: number[] = []
  const onChar = (c: number) => {
    if (c < 0) c += 256
    if (c === 10) {
      lines.push(new TextDecoder().decode(new Uint8Array(line)))
      line = []
    } else if (c === 8) {
      if (line.length) line.pop()
    } else line.push(c)
    if (c >= 48 && c <= 57) digits += String.fromCharCode(c)
    else {
      if (c === 37 && digits) {
        const v = Number(digits)
        if (v !== last && v <= 100) post({ id: q.id, type: 'progress', value: (last = v) / 100 })
      }
      digits = ''
    }
  }
  try {
    wasm ??= fetch(wasmURL).then((r) => r.arrayBuffer())
    const z = await SevenZip({ wasmBinary: await wasm, stdout: onChar, stderr: onChar })
    const { FS } = z
    FS.mkdir('/in')
    FS.mkdir('/out')
    if (q.inputs.length)
      FS.mount(
        z.WORKERFS as never,
        { blobs: q.inputs.map((i) => ({ name: i.path, data: i.data })) } as never,
        '/in',
      )
    if (q.list) FS.writeFile('/list.txt', new TextEncoder().encode(q.list.join('\n')))
    if (q.cwd) FS.chdir(q.cwd)
    let code = 0
    try {
      code = (z.callMain(q.args) as unknown as number) ?? 0
    } catch (e) {
      // 開啟失敗（密碼錯誤、不是壓縮檔）時 7-Zip 會以 C++ 例外結束
      code = 2
      lines.push(`EXCEPTION ${String(e)}`)
    }
    if (line.length) lines.push(new TextDecoder().decode(new Uint8Array(line)))
    const files: Array<{ path: string; data: Uint8Array }> = []
    const walk = (dir: string) => {
      for (const n of FS.readdir(dir) as string[]) {
        if (n === '.' || n === '..') continue
        const p = `${dir}/${n}`
        if (FS.isDir((FS.lstat(p) as { mode: number }).mode)) walk(p)
        else {
          files.push({ path: p.slice(q.collect!.length + 1), data: FS.readFile(p) as Uint8Array })
          FS.unlink(p)
        }
      }
    }
    if (q.collect) walk(q.collect)
    post(
      { id: q.id, type: 'done', code, text: lines.join('\n'), files },
      files.map((f) => f.data.buffer as ArrayBuffer),
    )
  } catch (e) {
    post({ id: q.id, type: 'done', code: 255, text: String((e as Error)?.stack ?? e), files: [] })
  }
}
