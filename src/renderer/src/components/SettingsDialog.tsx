import { type ReactNode, useEffect, useState } from 'react'
import { FolderOpen, Plus, X } from 'lucide-react'
import { type Agent, AGENT_NAMES, AGENTS, type Command, COMMANDS, type Settings } from '../../../shared/settings'
import { isDraftCancelled } from '../state/commands'
import { attempt, notify } from '../state/notice'
import { keyLabel, keyName } from '../state/keys'
import { useSettings } from '../state/settings'
import { ENCODER_NAMES } from './ExportDialog'
import { IconButton, NumberInput } from './ui'

const COMMAND_NAMES: Record<Command, string> = {
  play: 'Відтворити або призупинити', replay: 'На початок рядка', fullscreen: 'Відео на весь екран', back: 'Перемотати назад', forward: 'Перемотати вперед', frameBack: 'Попередній кадр',
  frameForward: 'Наступний кадр', previous: 'Попередній рядок', next: 'Наступний рядок', previousHere: 'Попередній рядок від курсора', nextHere: 'Наступний рядок від курсора', approve: 'Готово, до наступного рядка', doubt: 'Позначити як сумнівний',
  startHere: 'Почати рядок тут', endHere: 'Закінчити рядок тут', replace: 'Знайти й замінити', delete: 'Видалити рядки', deselect: 'Зняти виділення', undo: 'Скасувати', redo: 'Повторити', save: 'Зберегти',
  loop: 'Повторювати рядок (увімкнути або вимкнути)', stop: 'Зупиняти в кінці рядка (увімкнути або вимкнути)', follow: 'Виділяти рядок, який відтворюється'
}

/** Saves at once. */
type Change = <K extends keyof Settings>(group: K, patch: Partial<Settings[K]>) => void
interface PageProps { value: Settings; change: Change }

const Row = ({ label, note, children }: { label: string; note?: string; children: ReactNode }) => (
  <label className="setting"><span>{label}{note && <small>{note}</small>}</span>{children}</label>
)

/** Reports on blur: half a word is never saved. */
export function TextInput({ value, onChange, rows }: { value: string; onChange: (v: string) => void; rows?: number }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const props = { value: draft, onBlur: () => { if (isDraftCancelled()) setDraft(value); else if (draft !== value) onChange(draft) } }
  return rows ? <textarea rows={rows} {...props} onChange={(e) => setDraft(e.target.value)} /> : <input {...props} onChange={(e) => setDraft(e.target.value)} />
}

function General({ value: { files, playback, checks, speech }, change }: PageProps) {
  const chooseFolder = attempt(async () => { const dir = await window.api.pickFolder(); if (dir) change('files', { libraryDir: dir }) })
  return <>
    <Row label="Крок перемотування" note="у секундах, клавіші ← →"><NumberInput label="Крок" value={playback.seekStepSeconds} onChange={(seekStepSeconds) => change('playback', { seekStepSeconds })} /></Row>
    <Row label="Поля таймлайну" note="% ширини з кожного боку"><NumberInput label="Поля" value={playback.marginPercent} onChange={(marginPercent) => change('playback', { marginPercent })} /></Row>
    <Row label="Найбільша швидкість читання" note="знаків за секунду"><NumberInput label="Межа" value={checks.maxCharsPerSecond} onChange={(maxCharsPerSecond) => change('checks', { maxCharsPerSecond })} /></Row>
    <Row label="Затримка автозбереження" note="у секундах після зміни"><NumberInput label="Затримка" value={files.autosaveDelayMs / 1000} onChange={(s) => change('files', { autosaveDelayMs: s * 1000 })} /></Row>
    <Row label="Кількість попередніх версій" note="на кожну серію"><NumberInput label="Версій" value={files.backupsPerEpisode} onChange={(backupsPerEpisode) => change('files', { backupsPerEpisode })} /></Row>
    <Row label="Зберігати кеш відео" note="днів після останнього відкриття"><NumberInput label="Днів" value={files.cacheDays} onChange={(cacheDays) => change('files', { cacheDays })} /></Row>
    <Row label="Тримати модель розпізнавання в пам’яті" note="хвилин після останньої фрази"><NumberInput label="Хвилин" value={speech.idleMinutes} onChange={(idleMinutes) => change('speech', { idleMinutes })} /></Row>
    <div className="setting"><span>Папка бібліотеки фрагментів<small>{files.libraryDir || 'Стандартна'}</small></span>
      {files.libraryDir && <IconButton icon={X} label="Повернути стандартну папку" onClick={() => change('files', { libraryDir: '' })} />}
      <button onClick={chooseFolder}><FolderOpen size={15} />Огляд…</button>
    </div>
  </>
}

function Keys({ value: { hotkeys }, change }: PageProps) {
  const [waiting, setWaiting] = useState<Command | null>(null)
  useEffect(() => {
    if (!waiting) return
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.key === 'Escape') { setWaiting(null); return }
      const key = keyName(e)
      if (!key) return
      const owner = COMMANDS.find((c) => c !== waiting && hotkeys[c].includes(key))
      if (owner) notify(`${keyLabel(key)} більше не діє для «${COMMAND_NAMES[owner]}»`)
      const others = owner ? { [owner]: hotkeys[owner].filter((k) => k !== key) } : {}
      change('hotkeys', { ...others, [waiting]: [...hotkeys[waiting].filter((k) => k !== key), key] })
      setWaiting(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [waiting, hotkeys, change])
  return <>{(Object.keys(COMMAND_NAMES) as Command[]).map((c) => (
    <div key={c} className="setting"><span>{COMMAND_NAMES[c]}</span>
      {hotkeys[c].map((k) => <button key={k} className="key" data-tip="Видалити" onClick={() => change('hotkeys', { [c]: hotkeys[c].filter((x) => x !== k) })}>{keyLabel(k)}<X size={11} /></button>)}
      <button className={waiting === c ? 'primary' : ''} onClick={() => setWaiting(waiting === c ? null : c)}>{waiting === c ? 'Натисніть клавіші…' : <Plus size={14} />}</button>
    </div>
  ))}</>
}

function Signs({ value: { signs }, change }: PageProps) {
  const { tolerance } = signs
  const names = { position: 'Положення', size: 'Розмір', angle: 'Кут', color: 'Колір', other: 'Інше' }
  return <>
    <Row label="Відстань прилипання до напрямних" note="у пікселях, 0 вимикає прилипання"><NumberInput label="Відстань" value={signs.snapDistance} onChange={(snapDistance) => change('signs', { snapDistance })} /></Row>
    <Row label="Найбільша пауза всередині напису" note="у мілісекундах, довша пауза розділяє групу"><NumberInput label="Пауза" value={signs.gapMs} onChange={(gapMs) => change('signs', { gapMs })} /></Row>
    <h3>Точність об’єднання кадрів</h3>
    <p className="muted">Що більше значення, то менше рядків, але рух менш точний.</p>
    {(Object.keys(names) as (keyof typeof names)[]).map((k) => (
      <Row key={k} label={names[k]}><NumberInput label={names[k]} value={tolerance[k]} onChange={(v) => change('signs', { tolerance: { ...tolerance, [k]: v } })} /></Row>
    ))}
  </>
}

function Export({ value: { export: e }, change }: PageProps) {
  return <>
    <Row label="Кодек"><select value={e.encoder} onChange={(x) => change('export', { encoder: x.target.value as Settings['export']['encoder'] })}>
      {Object.entries(ENCODER_NAMES).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
    </select></Row>
    <Row label="Стиснення" note="менше значення дає кращу якість"><NumberInput label="Стиснення" value={e.quality} onChange={(quality) => change('export', { quality })} /></Row>
    <Row label="Бітрейт звуку"><TextInput value={e.audioBitrate} onChange={(audioBitrate) => change('export', { audioBitrate })} /></Row>
    <Row label="Додати до назви файлу"><TextInput value={e.nameSuffix} onChange={(nameSuffix) => change('export', { nameSuffix })} /></Row>
    <Row label="Назва доріжки в MKV"><TextInput value={e.trackTitle} onChange={(trackTitle) => change('export', { trackTitle })} /></Row>
  </>
}

function AgentPage({ value: { agent, claude }, change }: PageProps) {
  const [rules, setRules] = useState<string | null>(null)
  useEffect(() => { attempt(async () => setRules(await window.api.prompt()))() }, [])
  const setPrompt = (at: number, patch: Partial<Settings['claude']['prompts'][number]>): void =>
    change('claude', { prompts: claude.prompts.map((p, i) => (i === at ? { ...p, ...patch } : p)) })
  return <>
    <Row label="Агент" note="має бути встановлений, з виконаним входом"><select value={agent.kind} onChange={(e) => change('agent', { kind: e.target.value as Agent })}>
      {AGENTS.map((a) => <option key={a} value={a}>{a === 'custom' ? 'Інший' : AGENT_NAMES[a]}</option>)}
    </select></Row>
    {agent.kind === 'claude' && <Row label="Модель" note="якщо порожньо, використовується стандартна"><TextInput value={claude.model} onChange={(model) => change('claude', { model })} /></Row>}
    {agent.kind === 'custom' && <>
      <Row label="Команда запуску" note="агент із підтримкою ACP"><TextInput value={agent.command} onChange={(command) => change('agent', { command })} /></Row>
      <p className="muted">Програма відхиляє запити агента на файли й команди, але не може заборонити те, про що він не питає.</p>
    </>}
    <h3>Готові завдання</h3>
    {claude.prompts.map((p, i) => <div key={i} className="prompt">
      <div className="bar"><TextInput value={p.label} onChange={(label) => setPrompt(i, { label })} />
        <IconButton icon={X} label="Видалити" onClick={() => change('claude', { prompts: claude.prompts.filter((_, n) => n !== i) })} /></div>
      <TextInput rows={3} value={p.text} onChange={(text) => setPrompt(i, { text })} />
    </div>)}
    <button onClick={() => change('claude', { prompts: [...claude.prompts, { label: 'Нове завдання', text: '' }] })}><Plus size={14} />Додати завдання</button>
    <h3>Запит для кнопки перекладу</h3>
    <TextInput rows={3} value={claude.translateSelected} onChange={(translateSelected) => change('claude', { translateSelected })} />
    <h3>Правила перекладу</h3>
    {rules !== null && <TextInput rows={14} value={rules} onChange={(text) => attempt(async () => { await window.api.savePrompt(text); setRules(text) })()} />}
  </>
}

const PAGES = {
  general: ['Загальне', General], keys: ['Клавіші', Keys], agent: ['Агент', AgentPage], signs: ['Написи', Signs], export: ['Експорт', Export]
} as const

export function SettingsDialog({ close }: { close: () => void }) {
  const value = useSettings()
  const [page, setPage] = useState<keyof typeof PAGES>('general')
  const Page = PAGES[page][1]
  const change: Change = (group, patch) => attempt(() => window.api.saveSettings({ ...value, [group]: { ...value[group], ...patch } }))()
  const reset = attempt(async () => { if (confirm('Скинути всі налаштування до стандартних?')) { await window.api.resetSettings(); close() } })
  return (
    <div className="backdrop" onPointerDown={(e) => {
      if (e.target !== e.currentTarget) return
      // A field saves its text on blur.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      close()
    }}>
      <div className="dialog settings" role="dialog" aria-label="Налаштування">
        <div className="bar"><h2>Налаштування</h2><span className="space" /><IconButton icon={X} label="Закрити" onClick={close} /></div>
        <div className="pages">
          <nav>
            {(Object.keys(PAGES) as (keyof typeof PAGES)[]).map((p) => <button key={p} className={p === page ? 'on' : ''} onClick={() => setPage(p)}>{PAGES[p][0]}</button>)}
            <span className="space" />
            <button onClick={reset}>Скинути все</button>
          </nav>
          <div className="page"><Page value={value} change={change} /></div>
        </div>
      </div>
    </div>
  )
}
