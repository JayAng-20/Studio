import { AnimatePresence, motion } from 'motion/react'
import { Music } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import { splitExt } from '@/lib/filename'
import { duration as dur, sec, spring } from '@/design/motion'
import { usePlayer, type PlayItem } from '../store'
import { activeCues } from '../logic/subtitles'
import { seek } from '../actions'
import { Visualizer } from './Visualizer'
import { cn } from '@/lib/cn'
import { useT } from '@/i18n'

/**
 * 音訊檔畫面：封面（ID3 圖片或模組色漸層）＋標題／演出者，換曲目時交叉淡化；
 * 下方是 AnalyserNode 頻譜（柱狀或波形，顏色取模組色）。
 */
export function AudioView({ item }: { item: PlayItem }) {
  const title = item.meta?.title || splitExt(item.name).base
  const sub = [item.meta?.artist, item.meta?.album].filter(Boolean).join(' — ')
  const cover = item.meta?.coverUrl
  const track = item.subtitles.find((x) => x.id === item.activeSub)
  const subsOn = usePlayer((x) => x.subsOn)
  const ring = usePlayer((x) => x.visualizer === 'ring')
  const lyrics = subsOn && track && track.cues.length > 0 ? track.cues : null
  return (
    <div className="absolute inset-0 overflow-hidden">
      <AnimatePresence initial={false}>
        <motion.div
          key={`${item.id}-${cover ?? ''}`}
          className="absolute inset-0"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: sec(dur.slower) }}
        >
          {/* 背景：封面模糊放大，或模組色光暈 */}
          {cover ? (
            <img
              src={cover}
              alt=""
              aria-hidden
              className="absolute inset-0 size-full scale-125 object-cover opacity-45 blur-3xl"
            />
          ) : (
            <div
              aria-hidden
              className="absolute inset-0"
              style={{
                background:
                  'radial-gradient(60% 70% at 25% 30%, color-mix(in srgb, var(--accent-2) 45%, transparent), transparent 70%), radial-gradient(50% 60% at 80% 70%, color-mix(in srgb, var(--accent) 40%, transparent), transparent 70%)',
              }}
            />
          )}
          <div
            className="absolute inset-0 bg-[color-mix(in_srgb,var(--stage-bg)_45%,transparent)]"
            aria-hidden
          />
          <div className="absolute inset-x-0 top-0 flex h-[62%] flex-col items-center justify-center gap-4 px-6 @lg:flex-row @lg:gap-6 @lg:px-[8%]">
            <motion.div
              data-cover
              className={cn(
                'relative z-[1] aspect-square shrink-0 overflow-hidden shadow-[0_20px_50px_-12px_rgba(0,0,0,.7)]',
                // 環形頻譜：封面變成圓形唱片並縮小，四周留給頻譜
                ring
                  ? 'mx-[7cqh] h-[34cqh] max-h-40 rounded-full @lg:h-[38cqh]'
                  : 'h-[46cqh] max-h-56 rounded-xl @lg:h-[52cqh]',
              )}
              initial={{ scale: 0.9, y: 8 }}
              animate={{ scale: 1, y: 0 }}
              transition={spring.smooth}
            >
              {cover ? (
                <img src={cover} alt="" className="size-full object-cover" />
              ) : (
                <div
                  className="grid size-full place-items-center"
                  style={{ background: 'linear-gradient(135deg, var(--m-1), var(--m-2))' }}
                >
                  <Music className="size-1/3 text-white/90" strokeWidth={1.75} aria-hidden />
                  <span
                    aria-hidden
                    className="absolute inset-0 bg-[linear-gradient(180deg,rgba(255,255,255,.22),transparent_55%)]"
                  />
                </div>
              )}
            </motion.div>
            <motion.div
              className={cn(
                // 歌詞要在手勢層（z-6）上面才點得到；其餘區域仍讓手勢通過
                'pointer-events-none relative z-[7] min-w-0 max-w-full text-center @lg:text-left',
                lyrics && '@lg:flex-1',
              )}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...spring.smooth, delay: sec(dur.instant) }}
            >
              <p className="line-clamp-2 text-h2 font-semibold @2xl:text-[26px] @2xl:leading-9">
                {title}
              </p>
              {sub && <p className="mt-1 truncate text-body text-[var(--stage-fg-2)]">{sub}</p>}
              {lyrics && <Lyrics cues={lyrics} />}
            </motion.div>
          </div>
        </motion.div>
      </AnimatePresence>
      <Visualizer />
    </div>
  )
}

/** 逐行歌詞：目前這一句放大，點一行就跳過去 */
function Lyrics({ cues }: { cues: PlayItem['subtitles'][number]['cues'] }) {
  const t = useT()
  const time = usePlayer((s) => s.time)
  const delay = usePlayer((s) => s.subDelay)
  const box = useRef<HTMLDivElement>(null)
  const active = useMemo(() => activeCues(cues, time, delay)[0], [cues, time, delay])
  const index = active
    ? cues.indexOf(active)
    : Math.max(0, cues.findIndex((c) => c.start > time - delay) - 1)
  useEffect(() => {
    const el = box.current
    const row = el?.children[index] as HTMLElement | undefined
    if (!el || !row) return
    const off = document.documentElement.dataset.motion === 'off'
    el.scrollTo({
      top: row.offsetTop - el.clientHeight / 2 + row.clientHeight / 2,
      behavior: off ? 'auto' : 'smooth',
    })
  }, [index])
  return (
    <div
      ref={box}
      role="group"
      aria-label={t('player.audio.lyrics')}
      data-testid="lyrics"
      className="hide-scrollbar pointer-events-auto relative mt-3 h-[22cqh] overflow-y-auto [mask-image:linear-gradient(transparent,#000_22%,#000_78%,transparent)] @lg:h-[34cqh]"
    >
      {cues.map((c, i) => (
        <button
          key={`${c.start}-${i}`}
          type="button"
          aria-label={t('player.audio.lyricJump', { text: c.text.replace(/\n/g, ' ') })}
          aria-current={i === index}
          onClick={(e) => {
            e.stopPropagation()
            seek(Math.max(0, c.start + delay))
          }}
          className={cn(
            'block w-full whitespace-pre-line first:mt-[8cqh] last:mb-[8cqh] @lg:first:mt-[13cqh] @lg:last:mb-[13cqh] rounded-sm py-1 text-center transition-[opacity,font-weight] duration-(--dur-base) @lg:text-left',
            i === index
              ? 'text-[18px] font-semibold leading-7 opacity-100'
              : 'text-body leading-7 opacity-50 hover:opacity-80',
          )}
        >
          {c.text}
        </button>
      ))}
    </div>
  )
}
