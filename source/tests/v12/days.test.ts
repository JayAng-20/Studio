import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  daysLeft,
  nextDate,
  sortEvents,
  toIcs,
  yearCount,
  type DayEvent,
} from '@/features/days/lib'
import { useDays } from '@/features/days/store'

const e = (date: string, repeat: DayEvent['repeat'] = 'none') => ({ date, repeat })

describe('倒數日', () => {
  it('一次性：未來、今天、過去', () => {
    expect(daysLeft(e('2027-01-01'), '2026-12-29')).toBe(3)
    expect(daysLeft(e('2026-12-29'), '2026-12-29')).toBe(0)
    expect(daysLeft(e('2026-12-01'), '2026-12-29')).toBe(-28)
  })
  it('每年：跨年、當天、2 月 29 日', () => {
    expect(nextDate(e('1990-03-05', 'yearly'), '2026-12-29')).toBe('2027-03-05')
    expect(nextDate(e('1990-12-29', 'yearly'), '2026-12-29')).toBe('2026-12-29')
    expect(nextDate(e('2000-02-29', 'yearly'), '2027-01-01')).toBe('2027-02-28')
    expect(nextDate(e('2000-02-29', 'yearly'), '2028-01-01')).toBe('2028-02-29')
    expect(yearCount(e('1990-03-05', 'yearly'), '2026-12-29')).toBe(37)
  })
  it('每月：小月算月底、跨年', () => {
    expect(nextDate(e('2026-01-31', 'monthly'), '2026-02-10')).toBe('2026-02-28')
    expect(nextDate(e('2026-01-05', 'monthly'), '2026-12-29')).toBe('2027-01-05')
  })
  it('每週', () => expect(nextDate(e('2026-12-01', 'weekly'), '2026-12-29')).toBe('2026-12-29'))
  it('重複事件尚未開始時用原日期', () =>
    expect(nextDate(e('2030-05-05', 'yearly'), '2026-12-29')).toBe('2030-05-05'))
  it('排序：置頂、未來近的、過去近的', () => {
    const mk = (id: string, date: string, pinned = false): DayEvent => ({
      id,
      title: id,
      date,
      repeat: 'none',
      color: '#000',
      pinned,
    })
    const l = [
      mk('old', '2026-01-01'),
      mk('recent', '2026-12-20'),
      mk('far', '2027-12-01'),
      mk('near', '2027-01-01'),
      mk('pin', '2020-01-01', true),
    ]
    expect(sortEvents(l, '2026-12-29').map((x) => x.id)).toEqual([
      'pin',
      'near',
      'far',
      'recent',
      'old',
    ])
  })
  it('iCalendar：跳脫、折行、跨月結束日', () => {
    const s = toIcs(
      [
        {
          id: 'a',
          title: `生日,派對;${'長'.repeat(40)}`,
          date: '2026-12-31',
          repeat: 'yearly',
          color: '#000',
          pinned: false,
        },
      ],
      '20261229T000000Z',
    )
    expect(s).toContain('DTEND;VALUE=DATE:20270101')
    expect(s).toContain('RRULE:FREQ=YEARLY')
    expect(s).toContain('生日\\,派對\\;')
    expect(s.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true)
  })
})

describe('專注計時', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useDays.setState({
      phase: 'focus',
      round: 0,
      endAt: null,
      left: 60_000,
      log: {},
      prefs: { focus: 1, short: 1, long: 2, rounds: 2, auto: false, sound: false },
    })
  })
  afterEach(() => vi.useRealTimers())
  it('走完專注 → 短休息，並記錄分鐘數', () => {
    useDays.getState().start()
    vi.advanceTimersByTime(30_000)
    useDays.getState().pause()
    expect(useDays.getState().left).toBe(30_000)
    vi.advanceTimersByTime(600_000)
    expect(useDays.getState().phase).toBe('focus')
    useDays.getState().start()
    vi.advanceTimersByTime(31_000)
    const s = useDays.getState()
    expect([s.phase, s.round, s.endAt]).toEqual(['short', 1, null])
    expect(Object.values(s.log)).toEqual([1])
  })
  it('跳過不列入統計；第二輪後是長休息，再回到第一輪', () => {
    const { skip } = useDays.getState()
    skip()
    skip()
    skip()
    expect(useDays.getState().phase).toBe('long')
    skip()
    expect([useDays.getState().phase, useDays.getState().round]).toEqual(['focus', 0])
    expect(useDays.getState().log).toEqual({})
  })
  it('自動接續下一段', () => {
    useDays.getState().setPrefs({ auto: true })
    useDays.getState().start()
    vi.advanceTimersByTime(61_000)
    expect(useDays.getState().phase).toBe('short')
    expect(useDays.getState().endAt).not.toBeNull()
  })
})
