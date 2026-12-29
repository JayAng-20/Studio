import { create } from 'zustand'
import { defaultStyle, sortCues, type Cue, type Style } from './lib'

interface SubtitleStore {
  cues: Cue[]
  name: string
  media: File | null
  selected: number | null
  style: Style
  past: Cue[][]
  future: Cue[][]
  /** 改變字幕；key 相同的連續修改（打字、拖曳）合併成同一步 */
  commit: (cues: Cue[], key?: string) => void
  undo: () => void
  redo: () => void
  load: (cues: Cue[], name: string) => void
  set: (p: Partial<Pick<SubtitleStore, 'media' | 'selected' | 'style' | 'name'>>) => void
  clear: () => void
}

let lastKey = ''
let lastAt = 0

export const useSub = create<SubtitleStore>((set) => ({
  cues: [],
  name: 'subtitle',
  media: null,
  selected: null,
  style: defaultStyle,
  past: [],
  future: [],
  commit: (cues, key = '') =>
    set((s) => {
      const merge = key !== '' && key === lastKey && Date.now() - lastAt < 1500
      lastKey = key
      lastAt = Date.now()
      return { cues, past: merge ? s.past : [...s.past, s.cues].slice(-100), future: [] }
    }),
  undo: () =>
    set((s) => {
      lastKey = ''
      return s.past.length
        ? {
            cues: s.past[s.past.length - 1],
            past: s.past.slice(0, -1),
            future: [s.cues, ...s.future],
          }
        : {}
    }),
  redo: () =>
    set((s) =>
      s.future.length
        ? { cues: s.future[0], past: [...s.past, s.cues], future: s.future.slice(1) }
        : {},
    ),
  load: (cues, name) => {
    lastKey = ''
    set((s) => ({
      cues: sortCues(cues),
      name,
      selected: cues[0]?.id ?? null,
      past: s.cues.length ? [...s.past, s.cues] : [],
      future: [],
    }))
  },
  set: (p) => set(p),
  clear: () =>
    set({ cues: [], name: 'subtitle', media: null, selected: null, past: [], future: [] }),
}))
