/** 尺寸與位元率的換算（純函式） */
export type QualityLevel = 1 | 2 | 3 | 4 | 5

/** 每像素每格的位元數，由低到高五級 */
const BPP: Record<QualityLevel, number> = { 1: 0.035, 2: 0.06, 3: 0.095, 4: 0.15, 5: 0.24 }

export function videoBitrate(w: number, h: number, fps: number, q: QualityLevel): number {
  // 高影格率相鄰畫面更相似，位元率不必等比增加
  const f = fps <= 30 ? fps : 30 + (fps - 30) * 0.5
  return Math.round(Math.max(150_000, w * h * f * BPP[q]))
}

/** 等比放進框裡並置中 */
export function fitRect(w: number, h: number, W: number, H: number) {
  const s = Math.min(W / w, H / h)
  const rw = w * s
  const rh = h * s
  return { x: (W - rw) / 2, y: (H - rh) / 2, w: rw, h: rh }
}

/** 長邊限制（不放大），寬高取偶數 */
export function limitSize(w: number, h: number, maxSide: number): { w: number; h: number } {
  const s = maxSide > 0 ? Math.min(1, maxSide / Math.max(w, h)) : 1
  const even = (v: number) => Math.max(2, Math.round((v * s) / 2) * 2)
  return { w: even(w), h: even(h) }
}

/** 指定比例的最大置中裁切框（0–1） */
export function centerCrop(w: number, h: number, ratio: number) {
  const src = w / h
  if (ratio > src) {
    const ch = src / ratio
    return { x: 0, y: (1 - ch) / 2, w: 1, h: ch }
  }
  const cw = ratio / src
  return { x: (1 - cw) / 2, y: 0, w: cw, h: 1 }
}

/** 分割點：固定長度或平均分段 */
export function splitRanges(duration: number, mode: 'length' | 'parts', value: number) {
  const step = mode === 'length' ? value : duration / Math.max(1, Math.round(value))
  if (!(step > 0) || !(duration > 0)) return []
  const out: Array<{ start: number; end: number }> = []
  for (let i = 0; i * step < duration - 0.05; i++)
    out.push({ start: i * step, end: Math.min(duration, (i + 1) * step) })
  return out
}
