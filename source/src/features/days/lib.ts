/** 倒數日的日期計算（只用本地日期，不受時區與日光節約時間影響） */
export type Repeat = 'none' | 'yearly' | 'monthly' | 'weekly'

export interface DayEvent {
  id: string
  title: string
  /** YYYY-MM-DD */
  date: string
  repeat: Repeat
  color: string
  pinned: boolean
}

export const toKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const parts = (k: string) => k.split('-').map(Number) as [number, number, number]
/** 以 UTC 計算日數差，避免日光節約時間造成 23 或 25 小時的誤差 */
const dayNo = (y: number, m: number, d: number) => Math.round(Date.UTC(y, m - 1, d) / 86_400_000)
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** 下一次（含今天）的日期；不重複的事件就是原日期 */
export function nextDate(e: Pick<DayEvent, 'date' | 'repeat'>, today: string): string {
  const [y, m, d] = parts(e.date)
  const [ty, tm, td] = parts(today)
  const now = dayNo(ty, tm, td)
  const first = dayNo(y, m, d)
  if (e.repeat === 'none' || first >= now) return e.date
  const fmt = (yy: number, mm: number, dd: number) =>
    `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`
  if (e.repeat === 'weekly') {
    const n = first + Math.ceil((now - first) / 7) * 7
    const u = new Date(n * 86_400_000)
    return fmt(u.getUTCFullYear(), u.getUTCMonth() + 1, u.getUTCDate())
  }
  if (e.repeat === 'monthly') {
    for (let i = 0; i < 2; i++) {
      const mm = ((tm - 1 + i) % 12) + 1
      const yy = ty + (tm - 1 + i >= 12 ? 1 : 0)
      // 31 號在小月改算月底
      const dd = Math.min(d, lastDay(yy, mm))
      if (dayNo(yy, mm, dd) >= now) return fmt(yy, mm, dd)
    }
  }
  for (const yy of [ty, ty + 1]) {
    // 2 月 29 日在平年算 2 月 28 日
    const dd = Math.min(d, lastDay(yy, m))
    if (dayNo(yy, m, dd) >= now) return fmt(yy, m, dd)
  }
  return e.date
}

/** 距離今天幾天；負數代表已經過了 */
export function daysLeft(e: Pick<DayEvent, 'date' | 'repeat'>, today: string): number {
  return dayNo(...parts(nextDate(e, today))) - dayNo(...parts(today))
}

/** 每年重複的事件是第幾年（下一次發生時） */
export function yearCount(e: Pick<DayEvent, 'date' | 'repeat'>, today: string): number {
  return e.repeat === 'yearly' ? parts(nextDate(e, today))[0] - parts(e.date)[0] : 0
}

export function sortEvents(list: DayEvent[], today: string): DayEvent[] {
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    const x = daysLeft(a, today)
    const y = daysLeft(b, today)
    // 未來的在前（近的先），過去的在後（近的先）
    if (x >= 0 !== y >= 0) return x >= 0 ? -1 : 1
    return x >= 0 ? x - y : y - x
  })
}

/** 匯出成行事曆檔（RFC 5545，全天事件） */
export function toIcs(list: DayEvent[], stamp: string): string {
  const esc = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
  const freq = { yearly: 'YEARLY', monthly: 'MONTHLY', weekly: 'WEEKLY' }
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//JayAng Studio Web//Days//ZH',
    'CALSCALE:GREGORIAN',
  ]
  for (const e of list) {
    const [y, m, d] = parts(e.date)
    const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10).replace(/-/g, '')
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.id}@jayang-studio-web`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${e.date.replace(/-/g, '')}`,
      `DTEND;VALUE=DATE:${next}`,
      ...(e.repeat === 'none' ? [] : [`RRULE:FREQ=${freq[e.repeat]}`]),
      `SUMMARY:${esc(e.title)}`,
      'END:VEVENT',
    )
  }
  lines.push('END:VCALENDAR')
  // 每行最多 75 個位元組，超過要折行
  return lines.flatMap(fold).join('\r\n') + '\r\n'
}

function fold(line: string): string[] {
  const enc = new TextEncoder()
  const out: string[] = []
  let cur = ''
  let size = 0
  for (const c of line) {
    const n = enc.encode(c).length
    if (size + n > (out.length ? 74 : 75)) {
      out.push(cur)
      cur = ''
      size = 0
    }
    cur += c
    size += n
  }
  out.push(cur)
  return out.map((l, i) => (i ? ` ${l}` : l))
}
