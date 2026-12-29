/** 文字工具的純函式 */
import { dump, load } from 'js-yaml'
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml'
import { XMLBuilder, XMLParser, XMLValidator } from 'fast-xml-parser'

/* ---------- 快速處理 ---------- */

const CJK = '\\u2e80-\\u9fff\\uf900-\\ufaff\\u{20000}-\\u{323af}'

export const actions = {
  spacing: (s: string) =>
    s
      .replace(new RegExp(`([${CJK}])([A-Za-z0-9@#$%&=+])`, 'gu'), '$1 $2')
      .replace(new RegExp(`([A-Za-z0-9%!?=+)])([${CJK}])`, 'gu'), '$1 $2'),
  toHalf: (s: string) =>
    s
      .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
      .replace(/\u3000/g, ' '),
  toFull: (s: string) =>
    s
      .replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0))
      .replace(/ /g, '\u3000'),
  punctuation: (s: string) => {
    const map: Record<string, string> = {
      ',': '，',
      ';': '；',
      ':': '：',
      '?': '？',
      '!': '！',
      '.': '。',
    }
    let out = s.replace(
      new RegExp(`(?<=[${CJK}])([,;:?!.])\\s?(?=[${CJK}]|\\n|$|[「『（])`, 'gu'),
      (_m, p: string) => map[p],
    )
    out = out.replace(new RegExp(`(?<=[${CJK}])\\(([^()\\n]*)\\)`, 'gu'), '（$1）')
    return out
  },
  upper: (s: string) => s.toUpperCase(),
  lower: (s: string) => s.toLowerCase(),
  title: (s: string) =>
    s
      .toLowerCase()
      .replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase()),
  trim: (s: string) =>
    s
      .split('\n')
      .map((l) => l.trim())
      .join('\n'),
  noBlank: (s: string) =>
    s
      .split('\n')
      .filter((l) => l.trim())
      .join('\n'),
  joinLines: (s: string) =>
    s
      .split(/\n{2,}/)
      .map((p) =>
        p
          .split('\n')
          .map((l) => l.trim())
          .reduce(
            (a, l) =>
              !a ? l : /[A-Za-z0-9,.;:]$/.test(a) && /^[A-Za-z0-9]/.test(l) ? `${a} ${l}` : a + l,
            '',
          ),
      )
      .join('\n\n'),
  sort: (s: string) =>
    s
      .split('\n')
      .sort((a, b) => a.localeCompare(b, 'zh-Hant', { numeric: true }))
      .join('\n'),
  unique: (s: string) => [...new Set(s.split('\n'))].join('\n'),
  reverseLines: (s: string) => s.split('\n').reverse().join('\n'),
  number: (s: string) => {
    const l = s.split('\n')
    const w = String(l.length).length
    return l.map((x, i) => `${String(i + 1).padStart(w)}. ${x}`).join('\n')
  },
  urlEncode: (s: string) => encodeURIComponent(s),
  urlDecode: (s: string) => decodeURIComponent(s.replace(/\+/g, ' ')),
  base64Encode: (s: string) => {
    const b = new TextEncoder().encode(s)
    let bin = ''
    for (let i = 0; i < b.length; i += 0x8000)
      bin += String.fromCharCode(...b.subarray(i, i + 0x8000))
    return btoa(bin)
  },
  base64Decode: (s: string) => {
    const bin = atob(s.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/'))
    return new TextDecoder('utf-8', { fatal: true }).decode(
      Uint8Array.from(bin, (c) => c.charCodeAt(0)),
    )
  },
  htmlEscape: (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;'),
  htmlUnescape: (s: string) =>
    s
      .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&'),
} satisfies Record<string, (s: string) => string>
export type ActionId = keyof typeof actions

export const ACTION_GROUPS: Array<{
  id: 'layout' | 'lines' | 'case' | 'encode'
  items: ActionId[]
}> = [
  { id: 'layout', items: ['spacing', 'punctuation', 'toHalf', 'toFull', 'joinLines'] },
  { id: 'lines', items: ['trim', 'noBlank', 'unique', 'sort', 'reverseLines', 'number'] },
  { id: 'case', items: ['upper', 'lower', 'title'] },
  {
    id: 'encode',
    items: ['urlEncode', 'urlDecode', 'base64Encode', 'base64Decode', 'htmlEscape', 'htmlUnescape'],
  },
]

/* ---------- 格式 ---------- */

export type DataFormat = 'json' | 'yaml' | 'toml' | 'xml' | 'csv'

export function parseCsv(text: string, sep = ''): string[][] {
  const src = text.replace(/^\ufeff/, '')
  const first = src.slice(0, src.search(/[\r\n]|$/))
  const d = sep || [',', '\t', ';'].sort((a, b) => first.split(b).length - first.split(a).length)[0]
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let q = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (q) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') q = false
      else cell += c
    } else if (c === '"' && cell === '') q = true
    else if (c === d) {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.length > 1 || r[0] !== '')
}

const csvCell = (v: unknown) => {
  const s =
    v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export class FormatError extends Error {
  constructor(
    public kind: 'syntax' | 'table' | 'tomlRoot',
    message = '',
  ) {
    super(message)
  }
}

export function detectFormat(text: string): DataFormat {
  const s = text.trim()
  if (/^</.test(s)) return 'xml'
  if (/^[[{"]/.test(s)) {
    try {
      JSON.parse(s)
      return 'json'
    } catch {
      if (/^\{|^\[\s*[[{"\d\]]/.test(s)) return 'json'
    }
  }
  if (/^\s*\[[\w."-]+\]\s*$/m.test(s) || /^\s*[\w."-]+\s*=\s*\S/m.test(s)) return 'toml'
  const lines = s.split(/\r?\n/).slice(0, 5)
  const n = lines[0].split(',').length
  if (n > 1 && lines.length > 1 && lines.every((l) => l.split(',').length === n)) return 'csv'
  return 'yaml'
}

const xmlOpts = { ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#text' }

export function parseData(text: string, from: DataFormat): unknown {
  try {
    if (from === 'json') return JSON.parse(text.replace(/^\ufeff/, ''))
    if (from === 'yaml') return load(text)
    if (from === 'toml') return parseToml(text)
    if (from === 'xml') {
      const ok = XMLValidator.validate(text)
      if (ok !== true) throw new Error(`${ok.err.msg} (${ok.err.line}:${ok.err.col})`)
      return new XMLParser(xmlOpts).parse(text)
    }
    const [head, ...rows] = parseCsv(text)
    if (!head) return []
    return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])))
  } catch (e) {
    throw new FormatError('syntax', e instanceof Error ? e.message : String(e))
  }
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (v && typeof v === 'object' && !(v instanceof Date))
    return Object.fromEntries(
      Object.entries(v)
        .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
        .map(([k, x]) => [k, sortKeys(x)]),
    )
  return v
}

export function stringifyData(
  raw: unknown,
  to: DataFormat,
  o: { indent: number; sort: boolean },
): string {
  const v = o.sort ? sortKeys(raw) : raw
  if (to === 'json') return JSON.stringify(v, null, o.indent || undefined) ?? 'null'
  if (to === 'yaml') return dump(v, { indent: o.indent || 2, lineWidth: -1 })
  if (to === 'toml') {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new FormatError('tomlRoot')
    return stringifyToml(v as Record<string, unknown>)
  }
  if (to === 'xml') {
    const obj = Array.isArray(v)
      ? { root: { item: v } }
      : v && typeof v === 'object'
        ? v
        : { root: v }
    const keys = Object.keys(obj as object).filter((k) => k !== '?xml')
    const root = keys.length === 1 ? obj : { root: obj }
    return String(
      new XMLBuilder({ ...xmlOpts, format: o.indent > 0, indentBy: ' '.repeat(o.indent) }).build(
        root,
      ),
    ).trim()
  }
  const rows = Array.isArray(v) ? v : null
  if (!rows || !rows.length || rows.some((r) => !r || typeof r !== 'object'))
    throw new FormatError('table')
  if (rows.every(Array.isArray))
    return rows.map((r) => (r as unknown[]).map(csvCell).join(',')).join('\r\n')
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r as object)))]
  return [
    cols.map(csvCell).join(','),
    ...rows.map((r) => cols.map((c) => csvCell((r as Record<string, unknown>)[c])).join(',')),
  ].join('\r\n')
}

/* ---------- 統計 ---------- */

export interface Stats {
  chars: number
  charsNoSpace: number
  cjk: number
  words: number
  numbers: number
  punct: number
  lines: number
  paragraphs: number
  sentences: number
  bytes: number
  /** 閱讀與朗讀時間（分鐘） */
  read: number
  speak: number
  top: Array<{ word: string; count: number }>
}

const STOP = new Set('我們 你們 他們 這個 那個 一個 因為 所以 但是 可以 沒有 以及'.split(' '))
const STOP_WORDS = new Set(
  'the and for are was with that this from have has you your not but they his her its our can will'.split(
    ' ',
  ),
)

export function textStats(text: string): Stats {
  const count = (re: RegExp) => (text.match(re) ?? []).length
  const cjk = count(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)
  const words = count(/[\p{Script=Latin}][\p{Script=Latin}\p{M}'’-]*/gu)
  const numbers = count(/\d+(?:[.,]\d+)*/g)
  const freq = new Map<string, number>()
  const seg =
    typeof Intl !== 'undefined' && 'Segmenter' in Intl
      ? new Intl.Segmenter('zh-Hant', { granularity: 'word' })
      : null
  if (seg)
    for (const s of seg.segment(text.slice(0, 200_000))) {
      if (!s.isWordLike) continue
      const w = s.segment.toLowerCase()
      if ([...w].length < 2 || STOP.has(w) || STOP_WORDS.has(w) || /^\d+$/.test(w)) continue
      freq.set(w, (freq.get(w) ?? 0) + 1)
    }
  return {
    chars: [...text.replace(/\r?\n/g, '')].length,
    charsNoSpace: [...text.replace(/\s/g, '')].length,
    cjk,
    words,
    numbers,
    punct: count(/\p{P}/gu),
    lines: text ? text.split('\n').length : 0,
    paragraphs: text.split(/\n\s*\n/).filter((p) => p.trim()).length,
    sentences: text.split(/[。！？!?]+|\.(?=\s|$)/).filter((s) => /[\p{L}\p{N}]/u.test(s)).length,
    bytes: new TextEncoder().encode(text).length,
    read: cjk / 400 + words / 230,
    speak: cjk / 240 + words / 140,
    top: [...freq]
      .filter(([, n]) => n > 1)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([word, n]) => ({ word, count: n })),
  }
}

/* ---------- 比對 ---------- */

/** 中文逐字、英文逐詞，讓比對結果貼近閱讀單位 */
export const tokenize = (s: string) => s.match(/[\p{Script=Latin}\p{N}_]+|\s+|[\s\S]/gu) ?? []

/** 依句子切開，供朗讀使用 */
export function sentences(text: string): string[] {
  const out: string[] = []
  for (const para of text.split(/\n+/))
    for (const s of para.match(/[^。！？!?；;]+[。！？!?；;]*[」』）"”]*/g) ?? []) {
      const v = s.trim()
      if (!v) continue
      // 太長的句子再依逗號切開，避免語音引擎中途停止
      if (v.length > 160) out.push(...(v.match(/[^，,、]{1,140}[，,、]?/g) ?? [v]))
      else out.push(v)
    }
  return out
}

/** docx 的純文字 */
export function docxText(xml: string): string {
  return xml
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:(?:instrText|delText)[^>]*>[\s\S]*?<\/w:(?:instrText|delText)>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim()
}
