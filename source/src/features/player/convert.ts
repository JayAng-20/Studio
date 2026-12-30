/** 瀏覽器播不了的音樂（AIFF、WMA、APE、ALAC…）：在背景轉成無損 FLAC 後接著播放 */
import { FFmpegError, runFFmpeg, safeInput } from '@/lib/media/ffmpeg'
import { parseDuration } from '@/lib/media/probe'
import { splitExt } from '@/lib/filename'
import { isAbortError } from '@/stores/tasks'
import { loadMeta, requestPlay, urls } from './actions'
import { usePlayer, type PlayItem } from './store'

const jobs = new Map<string, AbortController>()
let intent: { id: string; play: boolean } | null = null

/** 這一首轉好之後要不要自動播放 */
export function setPlayIntent(id: string, play: boolean) {
  intent = { id, play }
}

export const cancelConversion = (id: string) => jobs.get(id)?.abort()

export const flacArgs = (input: string, output: string, cover: boolean) => [
  ...['-i', input, '-map', '0:a:0'],
  ...(cover ? ['-map', '0:v?', '-c:v', 'copy', '-disposition:v', 'attached_pic'] : ['-vn']),
  ...['-c:a', 'flac', '-compression_level', '2', '-map_metadata', '0', output],
]

async function toFlac(file: File, signal: AbortSignal, onProgress: (p: number | null) => void) {
  const name = safeInput(0, file.name)
  // 進度需要總長度：邊跑邊從記錄檔取得，所以先用短指令讀一次
  const probe = await runFFmpeg({
    inputs: [{ name, data: file }],
    passes: [['-i', `/in/${name}`, '-t', '0', '-f', 'ffmetadata', '/m.txt']],
    outputs: [{ path: '/m.txt', type: 'text/plain' }],
    signal,
  })
  const run = (cover: boolean) =>
    runFFmpeg({
      inputs: [{ name, data: file }],
      passes: [flacArgs(`/in/${name}`, '/play.flac', cover)],
      outputs: [{ path: '/play.flac', type: 'audio/flac' }],
      duration: parseDuration(probe.log),
      signal,
      onProgress,
    })
  try {
    return (await run(true)).blobs[0]
  } catch (e) {
    // 封面格式放不進 FLAC 時，只轉聲音
    if (!(e instanceof FFmpegError)) throw e
    return (await run(false)).blobs[0]
  }
}

/** 成功回傳 true；換歌或離開頁面而取消也回傳 true（不需要顯示錯誤） */
export async function convertForPlayback(item: PlayItem): Promise<boolean> {
  if (!item.file) return false
  // 剛取消的舊工作不算：切走再切回來要能重新開始
  const old = jobs.get(item.id)
  if (old && !old.signal.aborted) return true
  const c = new AbortController()
  jobs.set(item.id, c)
  const { updateItem } = usePlayer.getState()
  updateItem(item.id, { converting: null })
  try {
    const blob = await toFlac(item.file, c.signal, (p) => {
      if (!c.signal.aborted) updateItem(item.id, { converting: p })
    })
    const s = usePlayer.getState()
    if (c.signal.aborted || !s.items.some((i) => i.id === item.id)) return true
    const playFile = new File([blob], `${splitExt(item.name).base}.flac`, { type: 'audio/flac' })
    // 先前用原檔分析波形可能已失敗，清掉後會以轉換後的檔案重新分析
    const peaks = { ...s.peaks }
    delete peaks[item.id]
    s.set({ peaks })
    if (intent?.id === item.id && intent.play) requestPlay()
    updateItem(item.id, { converting: undefined, playFile, url: urls.create(playFile) })
    urls.revoke(item.url)
    void loadMeta({ ...item, file: playFile })
    return true
  } catch (e) {
    if (isAbortError(e) || c.signal.aborted) return true
    console.warn(e)
    return false
  } finally {
    // 已經有新的轉換在跑時，不能動到它的狀態
    if (jobs.get(item.id) === c) {
      jobs.delete(item.id)
      updateItem(item.id, { converting: undefined })
    }
  }
}
