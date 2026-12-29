import { create } from 'zustand'
import type { MediaInfo, VideoContainer } from '@/lib/media/compose'
import type { QualityLevel } from '@/lib/media/plan'
import { uid } from '@/lib/files'

export type VideoTab = 'convert' | 'edit' | 'merge' | 'split' | 'sheet'
export type ConvertTarget = VideoContainer | 'mp3' | 'm4a' | 'wav' | 'flac'

export interface VideoItem {
  id: string
  file: File
  /** undefined：還在讀；null：瀏覽器讀不懂，會改用 ffmpeg */
  info?: MediaInfo | null
}

export interface EditState {
  start: number
  end: number
  rotate: 0 | 90 | 180 | 270
  flip: boolean
  aspect: string
  cropX: number
  cropY: number
  speed: number
  volume: number
  mute: boolean
  fadeIn: number
  fadeOut: number
}

export const defaultEdit = (duration = 0): EditState => ({
  start: 0,
  end: duration,
  rotate: 0,
  flip: false,
  aspect: 'free',
  cropX: 0.5,
  cropY: 0.5,
  speed: 1,
  volume: 1,
  mute: false,
  fadeIn: 0,
  fadeOut: 0,
})

interface Options {
  target: ConvertTarget
  /** 相容時直接換容器，不重新編碼 */
  remux: boolean
  quality: QualityLevel
  maxSide: string
  fps: string
  mute: boolean
  splitMode: 'length' | 'parts'
  splitLength: number
  splitParts: number
  splitExact: boolean
  cols: number
  rows: number
  sheetWidth: number
  stamps: boolean
  header: boolean
  sheetBg: string
  sheetFormat: 'jpeg' | 'png'
}

interface VideoStore {
  tab: VideoTab
  items: VideoItem[]
  current: string | null
  edit: EditState
  options: Options
  setTab: (t: VideoTab) => void
  add: (files: File[]) => void
  remove: (id: string) => void
  clear: () => void
  reorder: (items: VideoItem[]) => void
  select: (id: string) => void
  setInfo: (id: string, info: MediaInfo | null) => void
  setEdit: (p: Partial<EditState>) => void
  setOptions: (p: Partial<Options>) => void
}

export const useVideo = create<VideoStore>((set) => ({
  tab: 'convert',
  items: [],
  current: null,
  edit: defaultEdit(),
  options: {
    target: 'mp4',
    remux: false,
    quality: 3,
    maxSide: '0',
    fps: '0',
    mute: false,
    splitMode: 'length',
    splitLength: 60,
    splitParts: 3,
    splitExact: false,
    cols: 4,
    rows: 4,
    sheetWidth: 1920,
    stamps: true,
    header: true,
    sheetBg: '#14161C',
    sheetFormat: 'jpeg',
  },
  setTab: (tab) => set({ tab }),
  add: (files) =>
    set((s) => {
      const added = files.map((file) => ({ id: uid('v'), file }))
      const current = s.current ?? added[0]?.id ?? null
      return { items: [...s.items, ...added], current }
    }),
  remove: (id) =>
    set((s) => {
      const items = s.items.filter((i) => i.id !== id)
      if (s.current !== id) return { items }
      const next = items[0]
      return { items, current: next?.id ?? null, edit: defaultEdit(next?.info?.duration ?? 0) }
    }),
  clear: () => set({ items: [], current: null, edit: defaultEdit() }),
  reorder: (items) => set({ items }),
  select: (id) =>
    set((s) =>
      s.current === id
        ? {}
        : { current: id, edit: defaultEdit(s.items.find((i) => i.id === id)?.info?.duration ?? 0) },
    ),
  setInfo: (id, info) =>
    set((s) => ({
      items: s.items.map((i) => (i.id === id ? { ...i, info } : i)),
      ...(s.current === id && info ? { edit: { ...s.edit, end: info.duration } } : {}),
    })),
  setEdit: (p) => set((s) => ({ edit: { ...s.edit, ...p } })),
  setOptions: (p) => set((s) => ({ options: { ...s.options, ...p } })),
}))
