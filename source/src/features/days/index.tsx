/** 倒數日與專注計時（#/days） */
import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  CalendarPlus,
  Pause,
  Pencil,
  Pin,
  Play,
  RotateCcw,
  SkipForward,
  Trash2,
} from 'lucide-react'
import { ModulePage, StageContainer, Workspace } from '@/components/layout/ModulePage'
import {
  Badge,
  Button,
  Callout,
  ColorPicker,
  Dialog,
  EmptyState,
  Field,
  Panel,
  Select,
  SliderField,
  Switch,
  Tabs,
  toast,
} from '@/components/ui'
import { EmptyIllustration } from '@/design/illustrations'
import { spring, staggerDelay } from '@/design/motion'
import { downloadBlob } from '@/lib/download'
import { localMode } from '@/lib/localMode'
import { useLang, useT } from '@/i18n'
import {
  daysLeft,
  nextDate,
  sortEvents,
  toIcs,
  toKey,
  yearCount,
  type DayEvent,
  type Repeat,
} from './lib'
import { useDays, type Phase } from './store'

type Tab = 'days' | 'focus'

export default function DaysPage() {
  const t = useT()
  const running = useDays((s) => s.endAt !== null)
  const [tab, setTab] = useState<Tab>(running ? 'focus' : 'days')
  return (
    <ModulePage module="days">
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        label={t('days.tabs.label')}
        className="mb-5"
        items={[
          { value: 'days', label: t('days.tabs.days') },
          { value: 'focus', label: t('days.tabs.focus') },
        ]}
      />
      <StageContainer stage={tab}>{tab === 'days' ? <DaysView /> : <FocusView />}</StageContainer>
    </ModulePage>
  )
}

/** 今天的日期；跨過午夜自動更新 */
function useToday() {
  const [today, setToday] = useState(() => toKey(new Date()))
  useEffect(() => {
    const id = setInterval(() => setToday(toKey(new Date())), 30_000)
    return () => clearInterval(id)
  }, [])
  return today
}

const COLORS = [
  '#9C3D84',
  '#E5484D',
  '#D97706',
  '#16A34A',
  '#0891B2',
  '#2F6BEA',
  '#6D4AE8',
  '#475569',
]

function DaysView() {
  const t = useT()
  const lang = useLang()
  const today = useToday()
  const events = useDays((s) => s.events)
  const [editing, setEditing] = useState<Partial<DayEvent> | null>(null)
  const list = sortEvents(events, today)
  const fmt = new Intl.DateTimeFormat(lang, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  })
  const show = (k: string) => fmt.format(new Date(`${k}T12:00:00`))
  const add = () =>
    setEditing({
      title: '',
      date: today,
      repeat: 'yearly',
      color: COLORS[events.length % COLORS.length],
      pinned: false,
    })
  return (
    <div className="flex flex-col gap-4" data-tour="workspace">
      {localMode && events.length > 0 && (
        <Callout tone="warning">{t('days.list.localNote')}</Callout>
      )}
      {list.length === 0 ? (
        <EmptyState
          illustration={<EmptyIllustration module="days" />}
          title={t('days.list.emptyTitle')}
          description={t('days.list.emptyDesc')}
          action={
            <Button
              variant="primary"
              leading={<CalendarPlus size={17} aria-hidden />}
              onClick={add}
            >
              {t('days.list.add')}
            </Button>
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              leading={<CalendarPlus size={17} aria-hidden />}
              onClick={add}
            >
              {t('days.list.add')}
            </Button>
            <Button
              variant="ghost"
              onClick={() =>
                downloadBlob(
                  new Blob([toIcs(list, new Date().toISOString().replace(/[-:]|\.\d+/g, ''))], {
                    type: 'text/calendar;charset=utf-8',
                  }),
                  'days.ics',
                )
              }
            >
              {t('days.list.export')}
            </Button>
          </div>
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <AnimatePresence initial>
              {list.map((e, i) => {
                const n = daysLeft(e, today)
                const years = yearCount(e, today)
                return (
                  <motion.li
                    key={e.id}
                    layout
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    transition={{ ...spring.smooth, delay: staggerDelay(Math.min(i, 8)) }}
                  >
                    <button
                      type="button"
                      onClick={() => setEditing(e)}
                      aria-label={t('days.list.edit', { name: e.title })}
                      className="card card-interactive group flex h-full w-full flex-col overflow-hidden text-left"
                    >
                      <span
                        className="flex w-full items-center gap-2 px-5 py-3 text-white"
                        style={{
                          background: `linear-gradient(135deg, color-mix(in srgb, ${e.color} 88%, #000), color-mix(in srgb, ${e.color} 76%, #000))`,
                        }}
                      >
                        <span className="min-w-0 flex-1 truncate font-semibold">{e.title}</span>
                        {e.pinned && <Pin size={14} aria-label={t('days.list.pinned')} />}
                        <Pencil
                          size={14}
                          aria-hidden
                          className="opacity-60 transition-opacity group-hover:opacity-100"
                        />
                      </span>
                      <span className="flex w-full flex-1 flex-col justify-between gap-3 px-5 py-4">
                        {n === 0 ? (
                          <span className="py-2 text-[32px] font-bold leading-10">
                            {t('days.list.today')}
                          </span>
                        ) : (
                          <span className="flex items-baseline gap-2">
                            <span className="text-small text-text-2">
                              {t(n > 0 ? 'days.list.left' : 'days.list.past')}
                            </span>
                            <span className="text-[46px] font-bold leading-[52px] tracking-tight tabular-nums">
                              {Math.abs(n).toLocaleString()}
                            </span>
                            <span className="text-small text-text-2">{t('days.list.unit')}</span>
                          </span>
                        )}
                        <span className="flex flex-wrap items-center gap-2 text-caption text-text-3">
                          {show(nextDate(e, today))}
                          {years > 0 && <Badge>{t('days.list.year', { n: years })}</Badge>}
                        </span>
                      </span>
                    </button>
                  </motion.li>
                )
              })}
            </AnimatePresence>
          </ul>
        </>
      )}
      <Dialog
        open={!!editing}
        onOpenChange={(o) => !o && setEditing(null)}
        title={t(editing?.id ? 'days.form.editTitle' : 'days.form.addTitle')}
        size="sm"
      >
        {editing && (
          <EventForm key={editing.id ?? 'new'} initial={editing} onClose={() => setEditing(null)} />
        )}
      </Dialog>
    </div>
  )
}

function EventForm({ initial, onClose }: { initial: Partial<DayEvent>; onClose: () => void }) {
  const t = useT()
  const [e, setE] = useState(initial)
  const set = (p: Partial<DayEvent>) => setE((s) => ({ ...s, ...p }))
  const ok = !!e.title?.trim() && /^\d{4}-\d{2}-\d{2}$/.test(e.date ?? '')
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(ev) => {
        ev.preventDefault()
        if (!ok) return
        useDays.getState().save({ ...(e as DayEvent), title: e.title!.trim() })
        onClose()
      }}
    >
      <Field label={t('days.form.name')} htmlFor="day-name">
        <input
          id="day-name"
          autoFocus
          className="field"
          maxLength={60}
          value={e.title}
          placeholder={t('days.form.namePlaceholder')}
          onChange={(x) => set({ title: x.target.value })}
        />
      </Field>
      <Field label={t('days.form.date')} htmlFor="day-date">
        <input
          id="day-date"
          type="date"
          min="0100-01-01"
          max="9999-12-31"
          className="field"
          value={e.date}
          onChange={(x) => set({ date: x.target.value })}
        />
      </Field>
      <Select<Repeat>
        label={t('days.form.repeat')}
        value={e.repeat ?? 'none'}
        onChange={(repeat) => set({ repeat })}
        options={(['none', 'yearly', 'monthly', 'weekly'] as const).map((v) => ({
          value: v,
          label: t(`days.form.${v}`),
        }))}
      />
      <ColorPicker
        label={t('days.form.color')}
        value={e.color ?? COLORS[0]}
        onChange={(color) => set({ color })}
        swatches={COLORS}
      />
      <Switch
        label={t('days.form.pin')}
        checked={!!e.pinned}
        onChange={(pinned) => set({ pinned })}
      />
      <div className="flex gap-2">
        {e.id && (
          <Button
            variant="ghost"
            leading={<Trash2 size={16} aria-hidden />}
            onClick={() => {
              const before = useDays.getState().events
              useDays.getState().remove(e.id!)
              onClose()
              toast(t('days.list.removed', { name: initial.title ?? '' }), {
                action: {
                  label: t('common.undo'),
                  onClick: () => useDays.getState().restore(before),
                },
              })
            }}
          >
            {t('common.delete')}
          </Button>
        )}
        <Button type="submit" variant="primary" className="ml-auto" disabled={!ok}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  )
}

const clock = (ms: number) => {
  const s = Math.ceil(ms / 1000)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

function FocusView() {
  const t = useT()
  const s = useDays()
  const { prefs, phase, endAt, round } = s
  const [now, setNow] = useState(() => Date.now())
  const running = endAt !== null
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [running])
  const total = prefs[phase] * 60_000
  // 剛按下開始時 now 可能是舊值，限制在總長以內
  const left = running ? Math.min(total, Math.max(0, endAt - now)) : s.left
  const label = clock(left)
  const R = 130
  const C = 2 * Math.PI * R
  const [perm, setPerm] = useState(() =>
    'Notification' in window ? Notification.permission : 'unsupported',
  )
  const lang = useLang()
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date()
    d.setDate(d.getDate() - 6 + i)
    return { key: toKey(d), day: new Intl.DateTimeFormat(lang, { weekday: 'narrow' }).format(d) }
  })
  const max = Math.max(1, ...week.map((d) => s.log[d.key] ?? 0))
  const slider = (key: Phase, name: 'focusLen' | 'shortLen' | 'longLen', hi: number) => (
    <SliderField
      label={t(`days.focus.${name}`)}
      value={prefs[key]}
      min={1}
      max={hi}
      step={1}
      disabled={running && phase === key}
      onChange={(v) => s.setPrefs({ [key]: v })}
      format={(v) => t('days.focus.minutes', { value: v })}
    />
  )
  return (
    <Workspace
      main={
        <div className="card flex flex-col items-center gap-6 px-6 py-10">
          <p className="rounded-full bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] px-4 py-1.5 text-body font-semibold text-accent-ink">
            {t(`days.focus.phase.${phase}`)}
          </p>
          <div className="relative w-full max-w-[300px]">
            <svg viewBox="0 0 300 300" className="w-full -rotate-90" aria-hidden>
              <circle
                cx="150"
                cy="150"
                r={R}
                fill="none"
                stroke="var(--surface-3)"
                strokeWidth="14"
              />
              <circle
                cx="150"
                cy="150"
                r={R}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="14"
                strokeLinecap="round"
                strokeDasharray={C}
                strokeDashoffset={C * (1 - left / total)}
                style={{ transition: 'stroke-dashoffset 250ms linear' }}
              />
            </svg>
            <div className="absolute inset-0 grid place-items-center">
              <div className="text-center">
                <p
                  role="timer"
                  aria-label={t('days.focus.remaining', { value: label })}
                  className="text-[60px] font-bold leading-[68px] tracking-tight tabular-nums"
                >
                  {label}
                </p>
                <p className="mt-1 text-caption text-text-3">
                  {t('days.focus.round', {
                    n: Math.min(
                      prefs.rounds,
                      (round % prefs.rounds) + (phase === 'focus' ? 1 : 0) || prefs.rounds,
                    ),
                    total: prefs.rounds,
                  })}
                </p>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              variant="primary"
              size="lg"
              className="min-w-36"
              leading={running ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden />}
              onClick={() => {
                setNow(Date.now())
                if (running) s.pause()
                else s.start()
              }}
            >
              {t(
                running
                  ? 'days.focus.pause'
                  : left < total
                    ? 'days.focus.resume'
                    : 'days.focus.start',
              )}
            </Button>
            <Button size="lg" leading={<RotateCcw size={17} aria-hidden />} onClick={s.reset}>
              {t('days.focus.reset')}
            </Button>
            <Button
              size="lg"
              variant="ghost"
              leading={<SkipForward size={17} aria-hidden />}
              onClick={s.skip}
            >
              {t('days.focus.skip')}
            </Button>
          </div>
          <p className="text-center text-caption text-text-3">{t('days.focus.background')}</p>
        </div>
      }
      panel={
        <>
          <Panel>
            <div className="flex items-baseline justify-between">
              <h3 className="text-h3 font-semibold">{t('days.focus.today')}</h3>
              <span className="text-h3 font-semibold tabular-nums">
                {t('days.focus.minutes', { value: s.log[week[6].key] ?? 0 })}
              </span>
            </div>
            <ol className="flex h-28 items-end gap-2" aria-label={t('days.focus.week')}>
              {week.map((d) => {
                const v = s.log[d.key] ?? 0
                return (
                  <li
                    key={d.key}
                    className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                    title={`${d.key}：${t('days.focus.minutes', { value: v })}`}
                  >
                    <span
                      className="w-full rounded-t-[4px] bg-accent"
                      style={{ height: `${Math.max(3, (v / max) * 72)}%`, opacity: v ? 1 : 0.18 }}
                    />
                    <span className="text-caption text-text-3">{d.day}</span>
                  </li>
                )
              })}
            </ol>
          </Panel>
          <Panel title={t('days.focus.settings')}>
            {slider('focus', 'focusLen', 90)}
            {slider('short', 'shortLen', 30)}
            {slider('long', 'longLen', 60)}
            <SliderField
              label={t('days.focus.rounds')}
              value={prefs.rounds}
              min={2}
              max={8}
              step={1}
              onChange={(rounds) => s.setPrefs({ rounds })}
              format={(v) => t('days.focus.roundsValue', { value: v })}
            />
            <Switch
              label={t('days.focus.auto')}
              checked={prefs.auto}
              onChange={(auto) => s.setPrefs({ auto })}
            />
            <Switch
              label={t('days.focus.sound')}
              checked={prefs.sound}
              onChange={(sound) => s.setPrefs({ sound })}
            />
            {perm === 'default' && (
              <Button size="sm" onClick={() => void Notification.requestPermission().then(setPerm)}>
                {t('days.focus.notify')}
              </Button>
            )}
            {perm === 'granted' && (
              <p className="text-caption text-text-3">{t('days.focus.notifyOn')}</p>
            )}
            {perm === 'denied' && (
              <p className="text-caption text-text-3">{t('days.focus.notifyBlocked')}</p>
            )}
          </Panel>
        </>
      }
    />
  )
}
