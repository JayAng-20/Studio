import { motion } from 'motion/react'
import { ProgressBar } from '@/components/ui'
import { spring } from '@/design/motion'
import { splitExt } from '@/lib/filename'
import { useT } from '@/i18n'
import type { PlayItem } from '../store'

/** 瀏覽器播不了的音樂：背景轉換時的提示 */
export function Converting({ item }: { item: PlayItem }) {
  const t = useT()
  const p = item.converting ?? null
  const title = t('player.converting.title', {
    format: splitExt(item.name).ext.toUpperCase() || item.name,
  })
  return (
    <div className="absolute inset-0 z-[25] grid place-items-center bg-[color-mix(in_srgb,var(--stage-bg)_70%,transparent)] p-4">
      <motion.div
        role="status"
        className="stage-glass flex w-full max-w-md flex-col gap-3 rounded-xl p-5"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={spring.smooth}
      >
        <p className="flex justify-between gap-3 font-semibold">
          {title}
          {p !== null && <span className="tabular-nums">{Math.round(p * 100)}%</span>}
        </p>
        <ProgressBar value={p} label={title} />
        <p className="text-small text-[var(--stage-fg-2)]">{t('player.converting.desc')}</p>
      </motion.div>
    </div>
  )
}
