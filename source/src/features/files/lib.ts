/** 檔案工具的純函式：改名規則、分組、比對、方塊圖版面 */

export type RuleType = 'template' | 'replace' | 'insert' | 'delete' | 'case' | 'number' | 'ext'
export interface Rule {
  id: string
  type: RuleType
  on: boolean
  /** template */
  template: string
  /** replace */
  find: string
  to: string
  regex: boolean
  /** insert／number */
  text: string
  at: 'start' | 'end'
  /** delete：從第幾字起刪幾字 */
  from: number
  count: number
  /** case */
  mode: 'lower' | 'upper' | 'title'
  /** number */
  start: number
  step: number
  digits: number
  /** ext */
  ext: string
}

export const newRule = (type: RuleType, id: string): Rule => ({
  id,
  type,
  on: true,
  template: '{date}_{name}',
  find: '',
  to: '',
  regex: false,
  text: type === 'number' ? '_' : '',
  at: 'end',
  from: 1,
  count: 1,
  mode: 'lower',
  start: 1,
  step: 1,
  digits: 3,
  ext: '',
})

const splitName = (n: string) => {
  const i = n.lastIndexOf('.')
  return i > 0 ? { base: n.slice(0, i), ext: n.slice(i + 1) } : { base: n, ext: '' }
}
const pad = (n: number, d: number) => String(n).padStart(d, '0')

export interface RenameInput {
  name: string
  folder: string
  modified: number
}

export function applyRules(f: RenameInput, index: number, rules: Rule[]): string {
  let { base, ext } = splitName(f.name)
  const d = new Date(f.modified)
  const vars: Record<string, string> = {
    name: '',
    ext,
    folder: f.folder.split('/').pop() ?? '',
    date: `${d.getFullYear()}${pad(d.getMonth() + 1, 2)}${pad(d.getDate(), 2)}`,
    time: `${pad(d.getHours(), 2)}${pad(d.getMinutes(), 2)}${pad(d.getSeconds(), 2)}`,
    n: String(index + 1),
  }
  for (const r of rules) {
    if (!r.on) continue
    if (r.type === 'template') {
      vars.name = base
      base = r.template.replace(/\{(\w+)(?::(\d))?\}/g, (m, k: string, w?: string) =>
        k in vars ? (w ? vars[k].padStart(Number(w), '0') : vars[k]) : m,
      )
    } else if (r.type === 'replace' && r.find) {
      if (r.regex) {
        try {
          base = base.replace(new RegExp(r.find, 'gu'), r.to)
        } catch {
          /* 規則寫到一半：先不套用 */
        }
      } else base = base.split(r.find).join(r.to)
    } else if (r.type === 'insert') base = r.at === 'start' ? r.text + base : base + r.text
    else if (r.type === 'delete') {
      const c = [...base]
      if (r.at === 'start') c.splice(Math.max(0, r.from - 1), r.count)
      else
        c.splice(
          Math.max(0, c.length - r.from + 1 - r.count),
          Math.min(r.count, c.length - r.from + 1),
        )
      base = c.join('')
    } else if (r.type === 'case') {
      base =
        r.mode === 'lower'
          ? base.toLowerCase()
          : r.mode === 'upper'
            ? base.toUpperCase()
            : base
                .toLowerCase()
                .replace(
                  /(^|[^\p{L}\p{N}])(\p{L})/gu,
                  (_m, a: string, b: string) => a + b.toUpperCase(),
                )
    } else if (r.type === 'number') {
      const n = pad(r.start + index * r.step, r.digits)
      base = r.at === 'start' ? n + r.text + base : base + r.text + n
    } else if (r.type === 'ext') ext = r.ext.replace(/^\.+/, '')
  }
  return ext ? `${base}.${ext}` : base
}

export type NameIssue = 'empty' | 'invalid' | 'long' | 'duplicate' | null

/** 逐一檢查新檔名：空白、不允許的字元、過長、同資料夾內重複（大小寫視為相同） */
export function checkNames(list: Array<{ folder: string; name: string }>): NameIssue[] {
  const seen = new Map<string, number>()
  for (const f of list) {
    const k = `${f.folder}/${f.name}`.toLowerCase()
    seen.set(k, (seen.get(k) ?? 0) + 1)
  }
  return list.map((f) => {
    const { base } = splitName(f.name)
    if (!base.trim()) return 'empty'
    if (
      // eslint-disable-next-line no-control-regex
      /[\u0000-\u001f<>:"/\\|?*]/.test(f.name) ||
      /[ .]$/.test(f.name) ||
      /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base)
    )
      return 'invalid'
    if (new TextEncoder().encode(f.name).length > 255) return 'long'
    if (seen.get(`${f.folder}/${f.name}`.toLowerCase())! > 1) return 'duplicate'
    return null
  })
}

/* ---------- 重複檔案 ---------- */

export interface Item {
  file: File
  path: string
  size: number
}

/** 依鍵值分組，只留兩個以上的 */
export async function groupBy<T>(
  items: T[],
  key: (t: T) => Promise<string> | string,
): Promise<T[][]> {
  const m = new Map<string, T[]>()
  for (const it of items) {
    const k = await key(it)
    m.set(k, [...(m.get(k) ?? []), it])
  }
  return [...m.values()].filter((g) => g.length > 1)
}

/** 9×8 灰階 → 64 位元差異雜湊，用來找長得很像的圖片 */
export function dHash(gray: ArrayLike<number>): bigint {
  let h = 0n
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) h = (h << 1n) | (gray[y * 9 + x] < gray[y * 9 + x + 1] ? 1n : 0n)
  return h
}
export function hamming(a: bigint, b: bigint): number {
  let v = a ^ b
  let n = 0
  while (v) {
    v &= v - 1n
    n++
  }
  return n
}

/* ---------- 資料夾比對 ---------- */

export type CompareKind = 'same' | 'changed' | 'onlyA' | 'onlyB' | 'moved'
export interface CompareRow {
  kind: CompareKind
  a?: Item
  b?: Item
}

/** 去掉最上層資料夾名稱，兩邊才能對得起來 */
export const inner = (p: string) => (p.includes('/') ? p.slice(p.indexOf('/') + 1) : p)

export async function compareFolders(
  a: Item[],
  b: Item[],
  hash: (i: Item) => Promise<string>,
): Promise<CompareRow[]> {
  const mapB = new Map(b.map((i) => [inner(i.path), i]))
  const rows: CompareRow[] = []
  const onlyA: Item[] = []
  for (const x of a) {
    const y = mapB.get(inner(x.path))
    if (!y) {
      onlyA.push(x)
      continue
    }
    mapB.delete(inner(x.path))
    const same = x.size === y.size && (await hash(x)) === (await hash(y))
    rows.push({ kind: same ? 'same' : 'changed', a: x, b: y })
  }
  // 大小相同再比內容：找出改名或搬移的檔案
  const left = new Set(mapB.values())
  for (const x of onlyA) {
    let match: Item | undefined
    if (x.size > 0)
      for (const y of left)
        if (y.size === x.size && (await hash(x)) === (await hash(y))) {
          match = y
          break
        }
    if (match) {
      left.delete(match)
      rows.push({ kind: 'moved', a: x, b: match })
    } else rows.push({ kind: 'onlyA', a: x })
  }
  left.forEach((y) => rows.push({ kind: 'onlyB', b: y }))
  return rows
}

/* ---------- 空間分析 ---------- */

export interface Node {
  name: string
  path: string
  size: number
  count: number
  children: Node[] | null
}

export function buildTree(items: Array<{ path: string; size: number }>): Node {
  const root: Node = { name: '', path: '', size: 0, count: 0, children: [] }
  const index = new Map<string, Node>([['', root]])
  for (const f of items) {
    const parts = f.path.split('/')
    let parent = root
    root.size += f.size
    root.count++
    parts.forEach((name, i) => {
      const path = parts.slice(0, i + 1).join('/')
      const leaf = i === parts.length - 1
      let n = index.get(path)
      if (!n) {
        n = { name, path, size: 0, count: 0, children: leaf ? null : [] }
        index.set(path, n)
        parent.children!.push(n)
      }
      n.size += f.size
      n.count++
      parent = n
    })
  }
  const sort = (n: Node) => {
    n.children?.sort((a, b) => b.size - a.size)
    n.children?.forEach(sort)
  }
  sort(root)
  return root
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** 方塊化版面（squarified treemap）：面積與大小成正比，長寬比盡量接近 1 */
export function treemap(values: number[], box: Rect): Rect[] {
  const total = values.reduce((a, v) => a + v, 0)
  const out: Rect[] = []
  if (!(total > 0) || box.w <= 0 || box.h <= 0)
    return values.map(() => ({ x: box.x, y: box.y, w: 0, h: 0 }))
  const area = values.map((v) => (v / total) * box.w * box.h)
  let { x, y, w, h } = box
  let i = 0
  while (i < area.length) {
    const side = Math.min(w, h)
    let sum = 0
    let end = i
    let worst = Infinity
    let min = Infinity
    let max = 0
    while (end < area.length) {
      const v = area[end]
      const s = sum + v
      const lo = Math.min(min, v)
      const hi = Math.max(max, v)
      const r =
        s > 0
          ? Math.max((side * side * hi) / (s * s), lo > 0 ? (s * s) / (side * side * lo) : Infinity)
          : Infinity
      if (r > worst && end > i) break
      worst = r
      sum = s
      min = lo
      max = hi
      end++
    }
    const thick = side > 0 ? sum / side : 0
    let p = 0
    for (let k = i; k < end; k++) {
      const len = thick > 0 ? area[k] / thick : 0
      out.push(w >= h ? { x, y: y + p, w: thick, h: len } : { x: x + p, y, w: len, h: thick })
      p += len
    }
    if (w >= h) {
      x += thick
      w -= thick
    } else {
      y += thick
      h -= thick
    }
    i = end
  }
  return out
}

export const toCsv = (rows: Array<Array<string | number>>) =>
  '\ufeff' +
  rows
    .map((r) =>
      r
        .map((c) => {
          const s = String(c)
          // 試算表會把 = + - @ 開頭的內容當成公式執行，前面加單引號
          const safe = typeof c === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
          return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
        })
        .join(','),
    )
    .join('\r\n')
