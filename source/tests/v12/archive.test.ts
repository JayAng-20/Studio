// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { zipSync, unzipSync } from 'fflate'
import { encodeLegacy } from '@/lib/cjk'
import {
  archiveBase,
  decodeName,
  guessZipEncoding,
  legacyZipNames,
  listFolder,
  parseListing,
  safePath,
} from '@/features/archive/lib'

/** 用 fflate 產生 ZIP，再把檔名換成 Big5 位元組並清掉 UTF-8 旗標 */
function big5Zip(names: string[]) {
  const enc = names.map((n) => encodeLegacy(n, 'big5').bytes)
  const holders = enc.map((b, i) => String.fromCharCode(65 + i).repeat(b.length))
  const zip = zipSync(Object.fromEntries(holders.map((h, i) => [h, new Uint8Array([i])])), {
    level: 0,
  })
  const find = (h: string) => {
    const at: number[] = []
    const p = new TextEncoder().encode(h)
    for (let i = 0; i + p.length <= zip.length; i++)
      if (p.every((b, k) => zip[i + k] === b)) at.push(i)
    return at
  }
  holders.forEach((h, i) => find(h).forEach((at) => zip.set(enc[i], at)))
  return new Blob([zip as Uint8Array<ArrayBuffer>])
}

describe('ZIP 舊編碼檔名', () => {
  const names = ['報告檔案.txt', '照片許功蓋.txt']
  it('換成代號後仍是有效的 ZIP，且能以 Big5 還原', async () => {
    const r = (await legacyZipNames(big5Zip(names)))!
    expect(guessZipEncoding(r.names.values())).toBe('big5')
    const files = unzipSync(new Uint8Array(await r.blob.arrayBuffer()))
    const got = Object.entries(files).map(([k, v]) => [decodeName(r.names.get(k)!, 'big5'), v[0]])
    expect(got).toEqual([
      [names[0], 0],
      [names[1], 1],
    ])
  })
  it('純 ASCII 或 UTF-8 的 ZIP 不處理', async () => {
    const z = zipSync({ 'a.txt': new Uint8Array(1), '中文.txt': new Uint8Array(1) })
    expect(await legacyZipNames(new Blob([z as Uint8Array<ArrayBuffer>]))).toBeNull()
  })
  it('不是 ZIP 回傳 null', async () => expect(await legacyZipNames(new Blob(['hello']))).toBeNull())
})

describe('路徑安全', () => {
  it('擋掉上層目錄、絕對路徑與磁碟代號', () => {
    expect(safePath('../../etc/passwd')).toBe('etc/passwd')
    expect(safePath('C:\\Windows\\a.txt')).toBe('Windows/a.txt')
    expect(safePath('/a/./b')).toBe('a/b')
    expect(safePath('..')).toBe('file')
    expect(safePath('a<b>:c?.txt')).toBe('a_b__c_.txt')
  })
})

describe('清單', () => {
  const text = `  0M Scan /           Path = 資料/說明.txt
Folder = -
Size = 12
Packed Size = 10
Modified = 2026-12-29 14:07:11
Encrypted = +

Path = 空資料夾
Folder = +
Size = 0

Path = b.txt
Size = 5
Attributes = A -rw-r--r--
`
  const e = parseListing(text)
  it('解析 7-Zip 輸出', () => {
    expect(e).toHaveLength(3)
    expect(e[0]).toMatchObject({
      path: '資料/說明.txt',
      size: 12,
      encrypted: true,
      dir: false,
      modified: '2026-12-29 14:07',
    })
    expect(e[1].dir).toBe(true)
  })
  it('資料夾檢視：資料夾在前並彙總大小', () => {
    expect(listFolder(e, '').map((r) => [r.name, r.dir, r.size])).toEqual([
      ['空資料夾', true, 0],
      ['資料', true, 12],
      ['b.txt', false, 5],
    ])
    expect(listFolder(e, '資料').map((r) => r.name)).toEqual(['說明.txt'])
  })
  it('去掉壓縮副檔名', () => {
    expect(archiveBase('a.tar.gz')).toBe('a')
    expect(archiveBase('備份.7z.001')).toBe('備份')
  })
})
