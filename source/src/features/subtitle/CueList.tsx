import { memo, useEffect, useRef, useState } from 'react'
import { Combine, Play, SplitSquareVertical, Timer, Trash2 } from 'lucide-react'
import { Badge, Button, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useT } from '@/i18n'
import {
  MAX_CPS,
  cps,
  mergeText,
  parseTimecode,
  splitCue,
  timecode,
  type Cue,
  type Issue,
} from './lib'
import { useSub } from './store'

const patch = (id: number, p: Partial<Cue>, key = '') => {
  const s = useSub.getState()
  s.commit(
    s.cues.map((c) => (c.id === id ? { ...c, ...p } : c)),
    key,
  )
}

function TimeInput({
  value,
  label,
  onCommit,
}: {
  value: number
  label: string
  onCommit: (v: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const done = () => {
    const v = draft === null ? null : parseTimecode(draft)
    if (v !== null) onCommit(v)
    setDraft(null)
  }
  return (
    <input
      aria-label={label}
      className="h-7 w-[104px] rounded-sm border border-transparent bg-transparent px-1.5 text-caption tabular-nums text-text-2 outline-none hover:border-border focus:border-accent focus:text-text"
      value={draft ?? timecode(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') setDraft(null)
      }}
    />
  )
}

function RowButton({
  label,
  icon: I,
  onClick,
}: {
  label: string
  icon: typeof Play
  onClick: () => void
}) {
  return (
    <Tooltip content={label}>
      <Button icon size="sm" variant="ghost" aria-label={label} onClick={onClick}>
        <I size={15} aria-hidden />
      </Button>
    </Tooltip>
  )
}

export interface RowActions {
  play: (c: Cue) => void
  now: () => number
  hasMedia: boolean
}

const Row = memo(function Row({
  cue: c,
  index,
  selected,
  issues,
  actions,
}: {
  cue: Cue
  index: number
  selected: boolean
  issues?: Issue[]
  actions: RowActions
}) {
  const t = useT()
  const ref = useRef<HTMLLIElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (selected && !ref.current?.contains(document.activeElement))
      ref.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  const speed = cps(c)
  const split = () => {
    const s = useSub.getState()
    const el = area.current
    const caret =
      el && el.selectionStart > 0 && el.selectionStart < c.text.length
        ? el.selectionStart
        : undefined
    const now = actions.hasMedia ? actions.now() : undefined
    s.commit(s.cues.flatMap((x) => (x.id === c.id ? splitCue(x, now, caret) : [x])))
  }
  const merge = () => {
    const s = useSub.getState()
    const i = s.cues.findIndex((x) => x.id === c.id)
    const n = s.cues[i + 1]
    if (!n) return
    s.commit(
      s.cues.flatMap((x) =>
        x.id === c.id
          ? [{ ...c, end: Math.max(c.end, n.end), text: mergeText(c.text, n.text) }]
          : x.id === n.id
            ? []
            : [x],
      ),
    )
  }
  const remove = () => {
    const s = useSub.getState()
    const i = s.cues.findIndex((x) => x.id === c.id)
    s.commit(s.cues.filter((x) => x.id !== c.id))
    s.set({ selected: (s.cues[i + 1] ?? s.cues[i - 1])?.id ?? null })
  }
  return (
    <li
      ref={ref}
      data-testid="cue-row"
      className={cn(
        'border-b border-border px-3 py-2 last:border-0',
        selected && 'bg-[color-mix(in_srgb,var(--accent)_9%,transparent)]',
      )}
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 78px' }}
      onFocus={() => useSub.getState().set({ selected: c.id })}
    >
      <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5">
        <button
          type="button"
          className="w-8 rounded text-left text-caption tabular-nums text-text-3 hover:text-text"
          aria-label={t('subtitle.list.play')}
          onClick={() => {
            useSub.getState().set({ selected: c.id })
            actions.play(c)
          }}
        >
          {index + 1}
        </button>
        <TimeInput
          label={t('subtitle.list.start')}
          value={c.start}
          onCommit={(v) => patch(c.id, { start: v, end: Math.max(v + 0.1, c.end) })}
        />
        <span aria-hidden className="text-text-3">
          –
        </span>
        <TimeInput
          label={t('subtitle.list.end')}
          value={c.end}
          onCommit={(v) => patch(c.id, { end: Math.max(c.start + 0.1, v) })}
        />
        {issues?.map((i) => (
          <Badge key={i} tone="warning" className="h-5 px-2">
            {t(`subtitle.list.issue.${i}`)}
          </Badge>
        ))}
        <span
          className={cn(
            'ml-auto text-caption tabular-nums',
            speed > MAX_CPS ? 'text-warning-ink' : 'text-text-3',
          )}
        >
          {t('subtitle.list.cps', { value: speed.toFixed(1) })}
        </span>
      </div>
      <textarea
        ref={area}
        aria-label={t('subtitle.list.text', { n: index + 1 })}
        rows={Math.max(1, c.text.split('\n').length)}
        value={c.text}
        className="mt-0.5 block w-full resize-none rounded-sm border border-transparent bg-transparent px-1.5 py-1 text-body leading-6 outline-none hover:border-border focus:border-accent focus:bg-surface"
        onChange={(e) => patch(c.id, { text: e.target.value }, `text${c.id}`)}
      />
      {selected && (
        <div className="mt-1 flex items-center gap-0.5">
          {actions.hasMedia && (
            <RowButton
              label={t('subtitle.list.play')}
              icon={Play}
              onClick={() => actions.play(c)}
            />
          )}
          {actions.hasMedia && (
            <RowButton
              label={`${t('subtitle.list.start')}：${t('subtitle.list.now')}`}
              icon={Timer}
              onClick={() =>
                patch(c.id, { start: actions.now(), end: Math.max(actions.now() + 0.1, c.end) })
              }
            />
          )}
          <RowButton label={t('subtitle.list.split')} icon={SplitSquareVertical} onClick={split} />
          <RowButton label={t('subtitle.list.merge')} icon={Combine} onClick={merge} />
          <RowButton label={t('subtitle.list.remove')} icon={Trash2} onClick={remove} />
        </div>
      )}
    </li>
  )
})

export function CueList({
  issues,
  actions,
}: {
  issues: Map<number, Issue[]>
  actions: RowActions
}) {
  const t = useT()
  const cues = useSub((s) => s.cues)
  const selected = useSub((s) => s.selected)
  if (!cues.length)
    return <p className="card p-8 text-center text-small text-text-3">{t('subtitle.list.empty')}</p>
  return (
    <ol className="card max-h-[52vh] overflow-y-auto">
      {cues.map((c, i) => (
        <Row
          key={c.id}
          cue={c}
          index={i}
          selected={c.id === selected}
          issues={issues.get(c.id)}
          actions={actions}
        />
      ))}
    </ol>
  )
}
