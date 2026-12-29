import { create } from 'zustand'
import { toast } from '@/components/ui/Toast'
import { t } from '@/i18n'
import { uid } from '@/lib/files'
import { STORAGE_KEYS, readJSON, writeJSON } from '@/lib/storage'
import { toKey, type DayEvent } from './lib'

export type Phase = 'focus' | 'short' | 'long'
interface FocusPrefs {
  focus: number
  short: number
  long: number
  rounds: number
  auto: boolean
  sound: boolean
}
interface DaysState {
  events: DayEvent[]
  save: (e: Omit<DayEvent, 'id'> & { id?: string }) => void
  remove: (id: string) => void
  restore: (list: DayEvent[]) => void

  prefs: FocusPrefs
  setPrefs: (p: Partial<FocusPrefs>) => void
  phase: Phase
  /** 這一輪已完成幾個專注時段 */
  round: number
  /** 執行中：結束時間戳；暫停時是 null */
  endAt: number | null
  /** 暫停或未開始時剩餘毫秒 */
  left: number
  /** 每天完成的專注分鐘數 */
  log: Record<string, number>
  start: () => void
  pause: () => void
  reset: () => void
  skip: () => void
}

const defaults: FocusPrefs = { focus: 25, short: 5, long: 15, rounds: 4, auto: false, sound: true }
const saved = readJSON<{ prefs?: Partial<FocusPrefs>; log?: Record<string, number> }>(
  STORAGE_KEYS.focus,
  {},
)
const prefs0 = { ...defaults, ...saved.prefs }
const ms = (p: FocusPrefs, phase: Phase) => p[phase] * 60_000

export const useDays = create<DaysState>((set, get) => ({
  events: readJSON<DayEvent[]>(STORAGE_KEYS.days, []),
  save: (e) => {
    const { events } = get()
    const next = e.id
      ? events.map((x) => (x.id === e.id ? { ...x, ...e, id: x.id } : x))
      : [...events, { ...e, id: uid('d') }]
    set({ events: next })
    writeJSON(STORAGE_KEYS.days, next)
  },
  remove: (id) => get().restore(get().events.filter((e) => e.id !== id)),
  restore: (events) => {
    set({ events })
    writeJSON(STORAGE_KEYS.days, events)
  },
  prefs: prefs0,
  setPrefs: (p) => {
    const s = get()
    const prefs = { ...s.prefs, ...p }
    const idle = s.endAt === null && s.left === ms(s.prefs, s.phase)
    set({ prefs, ...(idle ? { left: ms(prefs, s.phase) } : {}) })
    writeJSON(STORAGE_KEYS.focus, { prefs, log: s.log })
  },
  phase: 'focus',
  round: 0,
  endAt: null,
  left: ms(prefs0, 'focus'),
  log: saved.log ?? {},
  start: () => {
    unlockAudio()
    set((s) => ({ endAt: Date.now() + s.left }))
    tick()
  },
  pause: () => set((s) => ({ endAt: null, left: Math.max(0, (s.endAt ?? 0) - Date.now()) })),
  reset: () => set((s) => ({ endAt: null, left: ms(s.prefs, s.phase) })),
  skip: () => advance(false),
}))

/** 進入下一個階段；completed 表示這段真的走完（跳過的不列入統計） */
function advance(completed: boolean) {
  const s = useDays.getState()
  let { round, log } = s
  let phase: Phase
  if (s.phase === 'focus') {
    round += 1
    phase = round % s.prefs.rounds === 0 ? 'long' : 'short'
    if (completed) {
      const k = toKey(new Date())
      log = { ...log, [k]: (log[k] ?? 0) + s.prefs.focus }
      writeJSON(STORAGE_KEYS.focus, { prefs: s.prefs, log })
    }
  } else {
    phase = 'focus'
    if (s.phase === 'long') round = 0
  }
  const left = ms(s.prefs, phase)
  const go = completed && s.prefs.auto
  useDays.setState({ phase, round, log, left, endAt: go ? Date.now() + left : null })
  if (completed) {
    const title = t(phase === 'focus' ? 'days.focus.backTitle' : 'days.focus.doneTitle')
    toast.success(title)
    if (s.prefs.sound) chime()
    try {
      if ('Notification' in window && Notification.permission === 'granted' && document.hidden)
        new Notification(title, { icon: './icon-192.png' })
    } catch {
      /* 部分行動瀏覽器只允許由 Service Worker 發通知 */
    }
  }
  if (go) tick()
}

let timer: ReturnType<typeof setTimeout> | undefined
/** 切到其他工具仍會繼續計時；以時間戳計算，分頁被降頻也不會走慢 */
function tick() {
  clearTimeout(timer)
  const { endAt } = useDays.getState()
  if (endAt === null) return
  if (Date.now() >= endAt) advance(true)
  else timer = setTimeout(tick, Math.min(1000, Math.max(20, endAt - Date.now())))
}

let audio: AudioContext | null = null
function unlockAudio() {
  try {
    audio ??= new AudioContext()
    void audio.resume()
  } catch {
    /* 不支援就不出聲 */
  }
}
function chime() {
  if (!audio) return
  const now = audio.currentTime
  ;[523.25, 659.25, 783.99].forEach((f, i) => {
    const o = audio!.createOscillator()
    const g = audio!.createGain()
    o.frequency.value = f
    g.gain.setValueAtTime(0, now + i * 0.18)
    g.gain.linearRampToValueAtTime(0.22, now + i * 0.18 + 0.02)
    g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.18 + 0.9)
    o.connect(g).connect(audio!.destination)
    o.start(now + i * 0.18)
    o.stop(now + i * 0.18 + 1)
  })
}
