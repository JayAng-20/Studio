// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  applyRules,
  buildTree,
  checkNames,
  compareFolders,
  dHash,
  groupBy,
  hamming,
  newRule,
  toCsv,
  treemap,
  type Item,
  type Rule,
} from '@/features/files/lib'
import { contentHash, hashFile } from '@/features/files/hash'

const f = {
  name: '照片 01.JPG',
  folder: '旅行/東京',
  modified: new Date(2026, 0, 2, 3, 4, 5).getTime(),
}
const rule = (type: Rule['type'], p: Partial<Rule>) => ({ ...newRule(type, 'x'), ...p })

describe('改名規則', () => {
  it('樣板變數與補零', () =>
    expect(
      applyRules(f, 4, [rule('template', { template: '{folder}_{date}_{n:3}_{name}_{unknown}' })]),
    ).toBe('東京_20260102_005_照片 01_{unknown}.JPG'))
  it('依序套用、停用的略過', () =>
    expect(
      applyRules(f, 0, [
        rule('replace', { find: '照片', to: 'IMG' }),
        rule('case', { mode: 'upper', on: false }),
        rule('ext', { ext: '.jpg' }),
      ]),
    ).toBe('IMG 01.jpg'))
  it('正規表示式與寫錯時不套用', () => {
    expect(applyRules(f, 0, [rule('replace', { find: '(\\d+)', to: '<$1>', regex: true })])).toBe(
      '照片 <01>.JPG',
    )
    expect(applyRules(f, 0, [rule('replace', { find: '(', to: 'x', regex: true })])).toBe(
      '照片 01.JPG',
    )
  })
  it('刪除字元：從開頭與結尾', () => {
    expect(applyRules(f, 0, [rule('delete', { at: 'start', from: 1, count: 3 })])).toBe('01.JPG')
    expect(applyRules(f, 0, [rule('delete', { at: 'end', from: 1, count: 3 })])).toBe('照片.JPG')
    expect(applyRules(f, 0, [rule('delete', { at: 'end', from: 4, count: 9 })])).toBe(' 01.JPG')
  })
  it('序號', () =>
    expect(
      applyRules(f, 2, [rule('number', { at: 'start', text: '-', start: 10, step: 5, digits: 4 })]),
    ).toBe('0020-照片 01.JPG'))
  it('檢查檔名', () =>
    expect(
      checkNames([
        { folder: 'a', name: 'X.txt' },
        { folder: 'a', name: 'x.TXT' },
        { folder: 'b', name: 'x.txt' },
        { folder: 'a', name: 'a:b' },
        { folder: 'a', name: 'CON.txt' },
        { folder: 'a', name: '長'.repeat(90) },
        { folder: 'a', name: '' },
      ]),
    ).toEqual(['duplicate', 'duplicate', null, 'invalid', 'invalid', 'long', 'empty']))
})

describe('雜湊', () => {
  it('已知答案', async () => {
    const h = await hashFile(new Blob(['abc']), ['md5', 'sha1', 'sha256', 'crc32'])
    expect(h).toEqual({
      md5: '900150983cd24fb0d6963f7d28e17f72',
      sha1: 'a9993e364706816aba3e25717850c26c9cd0d89d',
      sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      crc32: '352441c2',
    })
  })
  it('分塊讀取與一次讀取結果相同', async () => {
    const big = new Uint8Array(9 * 1024 * 1024).map((_, i) => i * 31)
    const a = await contentHash(new Blob([big]))
    expect(await contentHash(new Blob([big.slice(0, 5e6), big.slice(5e6)]))).toBe(a)
    big[8e6] ^= 1
    expect(await contentHash(new Blob([big]))).not.toBe(a)
  })
})

const item = (path: string, text: string): Item => {
  const file = new File([text], path.split('/').pop()!)
  return { path, file, size: file.size }
}

describe('重複與比對', () => {
  it('分組', async () =>
    expect(await groupBy([1, 2, 3, 4, 5], (n) => String(n % 3))).toEqual([
      [1, 4],
      [2, 5],
    ]))
  it('圖片差異雜湊', () => {
    const g = Array.from({ length: 72 }, (_, i) => (i % 9) * 10)
    expect(dHash(g)).toBe((1n << 64n) - 1n)
    expect(hamming(dHash(g), dHash(g.map((v) => v + 3)))).toBe(0)
    expect(hamming(0b1011n, 0b0001n)).toBe(2)
  })
  it('資料夾比對：相同、不同、改名、只在一邊', async () => {
    const a = [
      item('A/1.txt', 'same'),
      item('A/2.txt', 'aaaa'),
      item('A/old.txt', 'moved!'),
      item('A/x/only.txt', 'left'),
    ]
    const b = [
      item('B/1.txt', 'same'),
      item('B/2.txt', 'bbbb'),
      item('B/sub/new.txt', 'moved!'),
      item('B/r.txt', 'right-only'),
    ]
    const rows = await compareFolders(a, b, (i) => i.file.text())
    expect(rows.map((r) => `${r.kind}:${(r.a ?? r.b)!.path}`)).toEqual([
      'same:A/1.txt',
      'changed:A/2.txt',
      'moved:A/old.txt',
      'onlyA:A/x/only.txt',
      'onlyB:B/r.txt',
    ])
  })
})

describe('空間分析', () => {
  it('樹狀彙總並由大到小', () => {
    const t = buildTree([
      { path: 'r/a/1', size: 1 },
      { path: 'r/b', size: 5 },
      { path: 'r/a/2', size: 2 },
    ])
    expect([t.size, t.count]).toEqual([8, 3])
    expect(t.children![0].children!.map((c) => [c.name, c.size])).toEqual([
      ['b', 5],
      ['a', 3],
    ])
  })
  it('方塊面積成正比、不超出邊界、總和填滿', () => {
    const v = [6, 6, 4, 3, 2, 2, 1]
    const r = treemap(v, { x: 0, y: 0, w: 160, h: 90 })
    const total = v.reduce((a, b) => a + b)
    r.forEach((b, i) => {
      expect(b.w * b.h).toBeCloseTo((v[i] / total) * 14400, 4)
      expect(b.x + b.w).toBeLessThanOrEqual(160.0001)
      expect(b.y + b.h).toBeLessThanOrEqual(90.0001)
    })
  })
  it('空資料不出錯', () => expect(treemap([0, 0], { x: 0, y: 0, w: 1, h: 1 })).toHaveLength(2))
  it('CSV 防公式注入', () => expect(toCsv([['=1+1', 3, 'a"b']])).toBe('\ufeff\'=1+1,3,"a""b"'))
})
