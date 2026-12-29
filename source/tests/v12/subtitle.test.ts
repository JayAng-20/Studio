import { describe, expect, it } from 'vitest'
import {
  cps,
  findIssues,
  fixOverlaps,
  formatCues,
  mergeBilingual,
  mergeText,
  parseAny,
  parseTimecode,
  scaleTime,
  shift,
  splitCue,
  timecode,
  wrapLine,
  type Cue,
} from '@/features/subtitle/lib'
import { useSub } from '@/features/subtitle/store'

const c = (start: number, end: number, text: string, id = start * 1000 + 1): Cue => ({
  id,
  start,
  end,
  text,
})
const plain = (l: Cue[]) => l.map(({ start, end, text }) => ({ start, end, text }))
const src = [c(1, 2.5, '第一句\n第二行'), c(3.25, 5, 'a < b & c')]

describe('字幕格式', () => {
  it.each(['srt', 'vtt', 'ass'] as const)('%s 輸出再讀回一致', (f) =>
    expect(plain(parseAny(formatCues(src, f), `x.${f}`))).toEqual(plain(src)),
  )
  it('LRC：時間戳、空白行代表結束', () => {
    const out = formatCues([c(61.5, 63, '歌詞'), c(70, 72, '下一句')], 'lrc')
    expect(out).toBe('[01:01.50]歌詞\n[01:03.00]\n[01:10.00]下一句\n[01:12.00]')
    expect(plain(parseAny(out, 'a.lrc'))).toEqual(plain([c(61.5, 63, '歌詞'), c(70, 72, '下一句')]))
  })
  it('LRC：一行多個時間、offset', () =>
    expect(
      parseAny('[ti:歌]\n[offset:500]\n[00:10.00][00:20.00]副歌', 'a.lrc').map((x) => x.start),
    ).toEqual([9.5, 19.5]))
  it('ASS：文字含逗號、去除覆寫碼、欄位順序不同', () => {
    const t =
      '[Script Info]\n[Events]\nFormat: Start, End, Style, Text\nDialogue: 0:00:01.50,0:00:02.00,D,{\\an8}嗨,你好\\N換行'
    expect(plain(parseAny(t, 'a.ass'))).toEqual([{ start: 1.5, end: 2, text: '嗨,你好\n換行' }])
  })
  it('SRT 去除標籤；純文字給估計時間', () => {
    expect(parseAny('1\n00:00:01,000 --> 00:00:02,000\n<i>斜體</i>\n', 'a.srt')[0].text).toBe(
      '斜體',
    )
    const p = parseAny('第一行\n\n第二行', 'a.txt')
    expect(p).toHaveLength(2)
    expect(p[1].start).toBeGreaterThan(p[0].end)
  })
  it('時間碼', () => {
    expect(timecode(3661.0005)).toBe('01:01:01.001')
    expect(timecode(59.9996)).toBe('00:01:00.000')
    expect(parseTimecode('1:02:03.5')).toBe(3723.5)
    expect(parseTimecode('90,25')).toBe(90.25)
    expect(parseTimecode('abc')).toBeNull()
  })
})

describe('調整', () => {
  it('平移不會小於 0', () =>
    expect(plain(shift([c(1, 2, 'x')], -5))).toEqual([{ start: 0, end: 0.1, text: 'x' }]))
  it('影格率縮放', () =>
    expect(scaleTime([c(100, 200, 'x')], 25 / 24)[0].start).toBeCloseTo(104.167, 3))
  it('分割：標點、游標、播放位置', () => {
    const [a, b] = splitCue(c(0, 10, '今天天氣很好，我們出去玩'))
    expect([a.text, b.text]).toEqual(['今天天氣很好，', '我們出去玩'])
    expect(a.end).toBe(b.start)
    expect(splitCue(c(0, 10, 'abcdef'), 3, 2).map((x) => [x.start, x.end, x.text])).toEqual([
      [0, 3, 'ab'],
      [3, 10, 'cdef'],
    ])
  })
  it('合併文字：英文補空格', () => {
    expect(mergeText('hello', 'world')).toBe('hello world')
    expect(mergeText('你好', '世界')).toBe('你好世界')
  })
  it('修正重疊並檢查', () => {
    const l = [c(0, 3, '一二三'), c(2, 4, '四')]
    expect(findIssues(l).get(l[0].id)).toEqual(['overlap'])
    const f = fixOverlaps(l)
    expect(f[0].end).toBe(1.96)
    expect(findIssues(f).size).toBe(0)
    expect(cps(c(0, 2, '一二三四 abcd'))).toBe(3)
  })
  it('雙語：依時間重疊配對', () =>
    expect(
      mergeBilingual(
        [c(0, 2, '你好'), c(3, 5, '再見')],
        [c(0.1, 2.1, 'Hello'), c(8, 9, 'End')],
      ).map((x) => x.text),
    ).toEqual(['你好\nHello', '再見', 'End']))
  it('換行：標點不在行首', () =>
    expect(wrapLine('一二三四，五六', 4, (s) => [...s].length)).toEqual(['一二三四，', '五六']))
})

describe('復原', () => {
  it('連續打字合併成一步', () => {
    const s = useSub.getState()
    s.load([c(0, 1, 'a', 1)], 'x')
    s.commit([c(0, 1, 'ab', 1)], 'text1')
    s.commit([c(0, 1, 'abc', 1)], 'text1')
    s.commit([c(0, 2, 'abc', 1)])
    useSub.getState().undo()
    expect(useSub.getState().cues[0].end).toBe(1)
    useSub.getState().undo()
    expect(useSub.getState().cues[0].text).toBe('a')
    useSub.getState().redo()
    expect(useSub.getState().cues[0].text).toBe('abc')
  })
})
