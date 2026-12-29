/** ffmpeg 記錄檔的解析（純函式，方便測試） */

/** 從 log 取出 time=00:00:03.52 */
export function parseLogTime(line: string): number | null {
  const m = /time=\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(line)
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null
}

export function parseDuration(log: string[]): number {
  for (const l of log) {
    const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(l)
    if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
  }
  return 0
}

/** ffmetadata 文字 → 標籤（處理跳脫字元與跨行值） */
export function parseFFMetadata(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  let key = ''
  let buf = ''
  const flush = () => {
    if (key) out[key.toLowerCase()] = buf
    key = ''
    buf = ''
  }
  let i = 0
  let atLineStart = true
  let inKey = false
  let cur = ''
  let skip = false
  while (i < text.length) {
    const c = text[i]
    if (atLineStart) {
      if (c === ';') skip = true
      if (c === '[') break // 章節或串流區段之後不再是全域標籤
      atLineStart = false
      inKey = true
      cur = ''
    }
    if (c === '\\' && i + 1 < text.length) {
      cur += text[i + 1]
      i += 2
      continue
    }
    if (c === '\n') {
      if (!skip && !inKey) {
        buf = cur
        flush()
      }
      skip = false
      atLineStart = true
      cur = ''
      i++
      continue
    }
    if (c === '=' && inKey && !skip) {
      key = cur
      cur = ''
      inKey = false
      i++
      continue
    }
    cur += c
    i++
  }
  if (!atLineStart && !inKey && !skip) {
    buf = cur
    flush()
  }
  return out
}

export interface LoudnessInfo {
  input_i: number
  input_tp: number
  input_lra: number
  input_thresh: number
  target_offset: number
}

/** loudnorm print_format=json 的輸出 */
export function parseLoudnorm(log: string[]): LoudnessInfo | null {
  const text = log.join('\n')
  const start = text.lastIndexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end < start) return null
  try {
    const o = JSON.parse(text.slice(start, end + 1)) as Record<string, string>
    const n = (k: string) => Number(o[k])
    const r = {
      input_i: n('input_i'),
      input_tp: n('input_tp'),
      input_lra: n('input_lra'),
      input_thresh: n('input_thresh'),
      target_offset: n('target_offset'),
    }
    return Number.isNaN(r.input_i) ? null : r
  } catch {
    return null
  }
}

/** atempo 單段只能 0.5–2（更大會跳取樣），拆成多段 */
export function atempoChain(speed: number): string[] {
  const out: string[] = []
  let s = speed
  while (s > 2) {
    out.push('atempo=2')
    s /= 2
  }
  while (s < 0.5) {
    out.push('atempo=0.5')
    s /= 0.5
  }
  if (Math.abs(s - 1) > 0.0005) out.push(`atempo=${s.toFixed(4)}`)
  return out
}
