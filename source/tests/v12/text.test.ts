// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { encodeLegacy, repairMojibake, scoreText } from '@/lib/cjk'
import {
  FormatError,
  actions,
  detectFormat,
  docxText,
  parseCsv,
  parseData,
  sentences,
  stringifyData,
  textStats,
  tokenize,
} from '@/features/text/lib'

describe('亂碼修復', () => {
  const src = '你好，這是測試檔案的內容'
  it('UTF-8 被當成 Windows-1252', () => {
    const bad = new TextDecoder('windows-1252').decode(new TextEncoder().encode(src))
    expect(repairMojibake(bad)[0].text).toBe(src)
  })
  it('Big5 被當成 Windows-1252', () => {
    const bad = new TextDecoder('windows-1252').decode(encodeLegacy(src, 'big5').bytes)
    const r = repairMojibake(bad)[0]
    expect(r.text).toBe(src)
    expect(r.actual).toBe('big5')
  })
  it('Big5 被當成 GBK', () => {
    const bad = new TextDecoder('gb18030').decode(encodeLegacy('這是測試', 'big5').bytes)
    expect(repairMojibake(bad).map((r) => r.text)).toContain('這是測試')
  })
  it('正常文字不提供修復', () => expect(repairMojibake(src)).toEqual([]))
  it('舊編碼來回一致，編不出來的字會回報', () => {
    const { bytes, missing } = encodeLegacy('許功蓋😀', 'big5')
    expect(new TextDecoder('big5').decode(bytes)).toBe('許功蓋?')
    expect(missing).toEqual(['😀'])
  })
  it('常用字分數較高', () => expect(scoreText('我們')).toBeGreaterThan(scoreText('龘靐')))
})

describe('快速處理', () => {
  it('中英文加空格', () =>
    expect(actions.spacing('使用React開發3個App')).toBe('使用 React 開發 3 個 App'))
  it('全形標點只改中文之間', () =>
    expect(actions.punctuation('你好,世界!版本1.2,ok')).toBe('你好，世界！版本1.2,ok'))
  it('全形半形互轉', () => {
    expect(actions.toHalf('ＡＢＣ　１２３！')).toBe('ABC 123!')
    expect(actions.toHalf(actions.toFull('a b~!'))).toBe('a b~!')
  })
  it('合併斷行：中文直接接、英文補空格、段落保留', () =>
    expect(actions.joinLines('第一行\n第二行\n\nhello\nworld')).toBe('第一行第二行\n\nhello world'))
  it('Base64 支援中文與網址安全字元', () => {
    expect(actions.base64Decode(actions.base64Encode('中文😀'))).toBe('中文😀')
    expect(actions.base64Decode('_-8'.replace('_-8', '5Lit'))).toBe('中')
  })
  it('HTML 還原不會重複解碼', () => expect(actions.htmlUnescape('&amp;lt;')).toBe('&lt;'))
  it('自然排序', () => expect(actions.sort('檔10\n檔2')).toBe('檔2\n檔10'))
})

describe('資料格式', () => {
  const data = [
    { name: '小明', note: 'a,b' },
    { name: '小"華', note: '換\n行' },
  ]
  it('CSV 來回一致（逗號、引號、換行）', () =>
    expect(parseData(stringifyData(data, 'csv', { indent: 2, sort: false }), 'csv')).toEqual(data))
  it('CSV 自動判斷分隔符號', () =>
    expect(parseCsv('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]))
  it('JSON、YAML、TOML、XML 互轉', () => {
    const v = { server: { host: 'localhost', port: 8080 }, on: true }
    for (const f of ['json', 'yaml', 'toml'] as const)
      expect(parseData(stringifyData(v, f, { indent: 2, sort: false }), f)).toEqual(v)
    expect(stringifyData(v, 'xml', { indent: 2, sort: false })).toContain('<port>8080</port>')
  })
  it('自動判斷格式', () => {
    expect(detectFormat('{"a":1}')).toBe('json')
    expect(detectFormat('[1, 2]')).toBe('json')
    expect(detectFormat('<a/>')).toBe('xml')
    expect(detectFormat('[server]\nport = 1')).toBe('toml')
    expect(detectFormat('a,b\n1,2')).toBe('csv')
    expect(detectFormat('a: 1\nb: 2')).toBe('yaml')
  })
  it('錯誤分類', () => {
    expect(() => parseData('{a', 'json')).toThrow(FormatError)
    expect(() => stringifyData({ a: 1 }, 'csv', { indent: 2, sort: false })).toThrow(FormatError)
    expect(() => stringifyData([1], 'toml', { indent: 2, sort: false })).toThrow(FormatError)
  })
  it('欄位排序含巢狀', () =>
    expect(stringifyData({ b: { d: 1, c: 2 }, a: 0 }, 'json', { indent: 0, sort: true })).toBe(
      '{"a":0,"b":{"c":2,"d":1}}',
    ))
})

describe('統計與切句', () => {
  it('中英文分開計算', () => {
    const s = textStats('今天用 React 寫了 3 個工具。\n很好！')
    expect(s.cjk).toBe(10)
    expect(s.words).toBe(1)
    expect(s.numbers).toBe(1)
    expect(s.lines).toBe(2)
    expect(s.sentences).toBe(2)
  })
  it('空白文字全部為 0', () => {
    const s = textStats('')
    expect([s.chars, s.lines, s.paragraphs, s.sentences]).toEqual([0, 0, 0, 0])
  })
  it('斷詞：中文逐字、英文逐詞', () =>
    expect(tokenize('改 word 好')).toEqual(['改', ' ', 'word', ' ', '好']))
  it('切句保留標點，過長再切', () => {
    expect(sentences('你好。再見！\n第三句')).toEqual(['你好。', '再見！', '第三句'])
    expect(sentences('很長，'.repeat(100)).every((x) => x.length <= 141)).toBe(true)
  })
  it('docx 文字', () =>
    expect(docxText('<w:p><w:r><w:t>一&amp;二</w:t></w:r></w:p><w:p><w:t>三</w:t></w:p>')).toBe(
      '一&二\n三',
    ))
})
