/** 字幕工作台的純函式：格式讀寫、時間調整、檢查、繪製 */
import { decodeEntities, parseSubtitle } from '@/features/player/logic/subtitles'

export interface Cue {
  id: number
  start: number
  end: number
  text: string
}
export type SubFormat = 'srt' | 'vtt' | 'ass' | 'lrc' | 'txt'

let seq = 1
export const nextId = () => seq++
const make = (start: number, end: number, text: string): Cue => ({ id: nextId(), start, end, text })
const r3 = (v: number) => Math.round(v * 1000) / 1000
export const sortCues = (c: Cue[]) => [...c].sort((a, b) => a.start - b.start || a.end - b.end)

/* ---------- 讀取 ---------- */

const assTime = (s: string) => {
  const m = /(\d+):(\d{1,2}):(\d{1,2})[.:](\d{1,3})/.exec(s)
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(`0.${m[4]}`) : 0
}

export function parseAss(text: string): Cue[] {
  const out: Cue[] = []
  let fields: string[] = []
  let inEvents = false
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) inEvents = /\[events\]/i.test(line)
    if (!inEvents) continue
    if (/^Format:/i.test(line))
      fields = line
        .slice(7)
        .split(',')
        .map((s) => s.trim().toLowerCase())
    if (!/^Dialogue:/i.test(line)) continue
    const names = fields.length
      ? fields
      : [
          'layer',
          'start',
          'end',
          'style',
          'name',
          'marginl',
          'marginr',
          'marginv',
          'effect',
          'text',
        ]
    const raw = line.slice(9).split(',')
    const at = (n: string) => raw[names.indexOf(n)] ?? ''
    // Text 是最後一欄，內容可以包含逗號
    const body = raw.slice(names.indexOf('text')).join(',')
    const t = body
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\\h/g, ' ')
      .trim()
    if (t) out.push(make(assTime(at('start')), assTime(at('end')), t))
  }
  return sortCues(out)
}

export function parseLrc(text: string): Cue[] {
  const rows: Array<{ t: number; text: string }> = []
  const offset = Number(/\[offset:\s*([+-]?\d+)\s*\]/i.exec(text)?.[1] ?? 0) / 1000
  for (const line of text.split(/\r?\n/)) {
    const tags = [...line.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)]
    if (!tags.length) continue
    const body = line
      .replace(/\[[^\]]*\]/g, '')
      .replace(/<\d+:\d+(?:\.\d+)?>/g, '')
      .trim()
    for (const m of tags)
      rows.push({
        t: Math.max(0, Number(m[1]) * 60 + Number(m[2].replace(':', '.')) - offset),
        text: body,
      })
  }
  rows.sort((a, b) => a.t - b.t)
  // 空白行代表上一句結束
  return rows.flatMap((r, i) =>
    r.text ? [make(r.t, r3(Math.min(rows[i + 1]?.t ?? r.t + 5, r.t + 10)), r.text)] : [],
  )
}

/** 純文字逐行變成字幕，先給估計的時間，之後再對時 */
export function parsePlain(text: string): Cue[] {
  let t = 0
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const len = Math.max(1.2, Math.min(7, readingUnits(l) / 5))
      const c = make(r3(t), r3(t + len), l)
      t += len + 0.1
      return c
    })
}

const stripTags = (s: string) =>
  decodeEntities(s.replace(/<\/?[a-z][^>]*>/gi, '').replace(/\{\\[^}]*\}/g, ''))

export function parseAny(text: string, name: string): Cue[] {
  if (/\.(ass|ssa)$/i.test(name) || /^\s*\[Script Info\]/i.test(text)) return parseAss(text)
  if (/\.lrc$/i.test(name) || /^\s*(\[[a-z]+:.*\]\s*)*\[\d{1,3}:\d{2}[.:]\d/i.test(text))
    return parseLrc(text)
  if (/\.(srt|vtt)$/i.test(name) || /-->/.test(text))
    return sortCues(
      parseSubtitle(text, name)
        .map((c) => make(r3(c.start), r3(c.end), stripTags(c.text).trim()))
        .filter((c) => c.text),
    )
  return parsePlain(text)
}

/* ---------- 輸出 ---------- */

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
function split(sec: number, unit: number) {
  const n = Math.max(0, Math.round(sec * unit))
  return {
    h: Math.floor(n / unit / 3600),
    m: Math.floor(n / unit / 60) % 60,
    s: Math.floor(n / unit) % 60,
    f: n % unit,
  }
}
export function timecode(sec: number, sep = '.') {
  const { h, m, s, f } = split(sec, 1000)
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(f, 3)}`
}
export function parseTimecode(s: string): number | null {
  const m = /^\s*(?:(?:(\d+):)?(\d{1,3}):)?(\d{1,5})(?:[.,](\d{1,3}))?\s*$/.exec(s)
  return m
    ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3]) + Number(`0.${m[4] ?? 0}`)
    : null
}

export interface Style {
  /** 字高佔畫面高度的百分比 */
  size: number
  color: string
  outline: string
  /** 外框粗細（字高的百分比） */
  stroke: number
  box: boolean
  bold: boolean
  /** 距離底部的百分比 */
  bottom: number
}
export const defaultStyle: Style = {
  size: 5.5,
  color: '#FFFFFF',
  outline: '#000000',
  stroke: 8,
  box: false,
  bold: true,
  bottom: 6,
}

const assColor = (hex: string, alpha = 0) =>
  `&H${pad(alpha, 2)}${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`.toUpperCase()

export function formatCues(cues: Cue[], f: SubFormat, style: Style = defaultStyle): string {
  const list = sortCues(cues).filter((c) => c.text.trim())
  if (f === 'srt')
    return list
      .map(
        (c, i) =>
          `${i + 1}\n${timecode(c.start, ',')} --> ${timecode(c.end, ',')}\n${c.text.trim()}\n`,
      )
      .join('\n')
  if (f === 'vtt')
    return `WEBVTT\n\n${list.map((c) => `${timecode(c.start)} --> ${timecode(c.end)}\n${c.text.trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/-->/g, '--&gt;')}\n`).join('\n')}`
  if (f === 'txt') return list.map((c) => c.text.trim()).join('\n')
  if (f === 'lrc') {
    const stamp = (s: number) => {
      const { h, m, s: ss, f: cs } = split(s, 100)
      return `[${pad(h * 60 + m)}:${pad(ss)}.${pad(cs)}]`
    }
    return list
      .flatMap((c, i) => {
        const next = list[i + 1]
        const line = `${stamp(c.start)}${c.text.trim().replace(/\n+/g, ' ')}`
        return !next || next.start - c.end > 1 ? [line, stamp(c.end)] : [line]
      })
      .join('\n')
  }
  const t = (s: number) => {
    const { h, m, s: ss, f: cs } = split(s, 100)
    return `${h}:${pad(m)}:${pad(ss)}.${pad(cs)}`
  }
  const px = Math.round((style.size / 100) * 1080)
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 1920',
    'PlayResY: 1080',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,PingFang TC,${px},${assColor(style.color)},${assColor(style.color)},${assColor(style.outline)},${assColor('#000000', 80)},${style.bold ? -1 : 0},0,0,0,100,100,0,0,${style.box ? 3 : 1},${((px * style.stroke) / 100 / 2).toFixed(1)},0,2,60,60,${Math.round((style.bottom / 100) * 1080)},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...list.map(
      (c) =>
        `Dialogue: 0,${t(c.start)},${t(c.end)},Default,,0,0,0,,${c.text
          .trim()
          .replace(/[{}]/g, (x) => (x === '{' ? '（' : '）'))
          .replace(/\n/g, '\\N')}`,
    ),
    '',
  ].join('\n')
}

/* ---------- 調整 ---------- */

export const shift = (cues: Cue[], by: number) =>
  cues.map((c) => {
    const start = Math.max(0, r3(c.start + by))
    return { ...c, start, end: Math.max(start + 0.1, r3(c.end + by)) }
  })
/** 影格率不同造成越來越偏：整體等比縮放 */
export const scaleTime = (cues: Cue[], k: number) =>
  cues.map((c) => ({ ...c, start: r3(c.start * k), end: r3(c.end * k) }))

export function splitCue(c: Cue, at?: number, caret?: number): [Cue, Cue] {
  const text = c.text
  let cut = caret ?? -1
  if (cut <= 0 || cut >= text.length) {
    // 找最接近中間的標點、換行或空白
    const mid = text.length / 2
    let best = Infinity
    cut = Math.ceil(mid)
    for (const m of text.matchAll(/[，。！？、；,.!?;\s]/g)) {
      const p = m.index + 1
      if (p < text.length && Math.abs(p - mid) < best) {
        best = Math.abs(p - mid)
        cut = p
      }
    }
  }
  const t =
    at !== undefined && at > c.start + 0.1 && at < c.end - 0.1
      ? at
      : c.start + (c.end - c.start) * (cut / Math.max(1, text.length))
  return [
    { ...c, end: r3(t), text: text.slice(0, cut).trim() },
    make(r3(t), c.end, text.slice(cut).trim()),
  ]
}

const cjk = (c: string) =>
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(c)
export const mergeText = (a: string, b: string) =>
  a && b && !cjk(a.slice(-1)) && !cjk(b[0]) ? `${a} ${b}` : a + b

/** 修正重疊：前一句提早結束，留 40 毫秒間隔 */
export function fixOverlaps(cues: Cue[]): Cue[] {
  const s = sortCues(cues).map((c) => ({ ...c }))
  for (let i = 0; i < s.length - 1; i++)
    if (s[i].end > s[i + 1].start) s[i].end = r3(Math.max(s[i].start + 0.1, s[i + 1].start - 0.04))
  return s
}

/** 雙語：把第二份字幕放到時間重疊最多的句子下面，對不到的自成一句 */
export function mergeBilingual(main: Cue[], other: Cue[]): Cue[] {
  const out = main.map((c) => ({ ...c }))
  const extra = new Map<Cue, string[]>()
  const alone: Cue[] = []
  for (const o of other) {
    let best: Cue | null = null
    let score = 0
    for (const c of out) {
      const v = Math.min(c.end, o.end) - Math.max(c.start, o.start)
      if (v > score) {
        score = v
        best = c
      }
    }
    if (best && score > Math.min(0.3, (o.end - o.start) * 0.3))
      extra.set(best, [...(extra.get(best) ?? []), o.text.replace(/\n/g, ' ')])
    else alone.push(o)
  }
  extra.forEach((t, c) => (c.text = `${c.text}\n${t.join(' ')}`))
  return sortCues([...out, ...alone])
}

/* ---------- 檢查 ---------- */

/** 閱讀量：中日韓字算 1，其他字元算 0.5 */
export function readingUnits(text: string): number {
  let n = 0
  for (const c of text.replace(/\s/g, '')) n += cjk(c) ? 1 : 0.5
  return n
}
export const cps = (c: Cue) => readingUnits(c.text) / Math.max(0.1, c.end - c.start)
export type Issue = 'fast' | 'overlap' | 'short' | 'empty'
export const MAX_CPS = 10

export function findIssues(cues: Cue[]): Map<number, Issue[]> {
  const m = new Map<number, Issue[]>()
  const s = sortCues(cues)
  s.forEach((c, i) => {
    const l: Issue[] = []
    if (!c.text.trim()) l.push('empty')
    else if (c.end - c.start < 0.5) l.push('short')
    else if (cps(c) > MAX_CPS) l.push('fast')
    if (s[i + 1] && c.end > s[i + 1].start + 0.001) l.push('overlap')
    if (l.length) m.set(c.id, l)
  })
  return m
}

/* ---------- 繪製（預覽與燒錄共用） ---------- */

const FONT = '"PingFang TC", "Noto Sans TC Variable", "Microsoft JhengHei", sans-serif'
export const fontOf = (style: Style, h: number) =>
  `${style.bold ? 700 : 500} ${Math.max(8, (style.size / 100) * h)}px ${FONT}`

export function wrapLine(line: string, max: number, measure: (s: string) => number): string[] {
  if (measure(line) <= max) return [line]
  const tokens = line.match(/[\p{Script=Latin}\p{N}'’.-]+|\s+|[\s\S]/gu) ?? []
  const out: string[] = []
  let cur = ''
  for (const tk of tokens) {
    // 標點不放在行首
    if (cur && measure(cur + tk) > max && !/^[，。！？、；：,.!?;:」』）)]$/.test(tk)) {
      out.push(cur.trimEnd())
      cur = tk.trimStart()
    } else cur += tk
  }
  if (cur.trim()) out.push(cur.trimEnd())
  return out
}

export function drawSubtitle(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  texts: string[],
  style: Style,
) {
  if (!texts.length) return
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.font = fontOf(style, h)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  const px = Math.max(8, (style.size / 100) * h)
  const lh = px * 1.32
  const lines = texts.flatMap((t) =>
    t.split('\n').flatMap((l) => wrapLine(l, w * 0.9, (s) => ctx.measureText(s).width)),
  )
  let y = h - (style.bottom / 100) * h - px * 0.22 - (lines.length - 1) * lh
  for (const l of lines) {
    if (style.box) {
      const bw = ctx.measureText(l).width + px * 0.7
      ctx.fillStyle = 'rgba(0,0,0,.7)'
      ctx.fillRect(w / 2 - bw / 2, y - px * 0.98, bw, lh)
    } else if (style.stroke > 0) {
      ctx.lineJoin = 'round'
      ctx.lineWidth = ((px * style.stroke) / 100) * 2
      ctx.strokeStyle = style.outline
      ctx.strokeText(l, w / 2, y)
    }
    ctx.fillStyle = style.color
    ctx.fillText(l, w / 2, y)
    y += lh
  }
  ctx.restore()
}

export const activeAt = (cues: Cue[], t: number) =>
  cues.filter((c) => t >= c.start && t < c.end).map((c) => c.text.trim())
