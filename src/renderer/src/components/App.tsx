import { type CSSProperties, useEffect, useState } from 'react'
import { ChevronDown, Clapperboard, Download, Ellipsis, FolderOpen, History, Redo2, RefreshCw, Settings as SettingsIcon, Undo2, X } from 'lucide-react'
import type { Progress } from '../../../shared/api'
import { formatDuration, remainingTime } from '../../../shared/time'
import { hint } from '../state/commands'
import { editor, redo, undo } from '../state/editor'
import { layout } from '../state/layout'
import { attempt, notice, notify, offer } from '../state/notice'
import { chooseFolder, fileName, open, project } from '../state/project'
import { useSettings } from '../state/settings'
import { Editor } from './Editor'
import { ExportDialog } from './ExportDialog'
import { SettingsDialog } from './SettingsDialog'
import { Side } from './Side'
import { Table } from './Table'
import { Tooltip } from './Tooltip'
import { IconButton, Menu, MenuItem, Splitter } from './ui'
import { Video } from './Video'
import { Waveform } from './Waveform'

const SAVING = { saved: 'Збережено', waiting: 'Збереження…', error: 'Не збережено' }
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

function Status() {
  const [progress, setProgress] = useState<Progress | null>(null)
  const { text, isError, action } = notice.use()
  useEffect(() => window.api.onProgress(setProgress), [])
  const left = progress?.elapsed === undefined ? null : remainingTime(progress.elapsed, progress.percent)
  if (progress) return (
    <div className="status" role="status">
      <span>{progress.label}{progress.percent !== null && ` ${Math.round(progress.percent)}%`}</span>
      {progress.elapsed !== undefined && <small className="times">Минуло {formatDuration(progress.elapsed)}{left !== null && `, лишилося ${formatDuration(left)}`}</small>}
      {progress.job !== null && <button onClick={() => void window.api.cancelExport(progress.job!)}>Скасувати</button>}
    </div>
  )
  return text ? (
    <div className={`status ${isError ? 'bad' : ''}`} role="status">
      <span data-tip={text}>{text}</span>
      {action && <button onClick={action.run}>{action.label}</button>}
      {(isError || action) && <IconButton icon={X} label="Закрити" onClick={() => notify('')} />}
    </div>
  ) : null
}

function OpenButtons() {
  const { lastFile, recent } = layout.use()
  const choose = attempt(async () => { const f = await window.api.pick('project', lastFile); if (f) await open(f) })
  const folder = (path: string): string => path.split(/[\\/]/).at(-2) ?? ''
  return (
    <div className="joined">
      <button data-tip="Відкрити відео або .ass" onClick={choose}><FolderOpen size={16} />Відкрити</button>
      <Menu icon={ChevronDown} label="Відкрити папку або нещодавній файл">
        <MenuItem icon={FolderOpen} onClick={attempt(chooseFolder)}>Відкрити папку із серіями</MenuItem>
        <hr />
        {recent.map((f) => <MenuItem key={f} icon={Clapperboard} onClick={attempt(() => open(f))}><span className="title">{fileName(f)}<small>{folder(f)}</small></span></MenuItem>)}
        {!recent.length && <p className="empty">Список порожній</p>}
      </Menu>
    </div>
  )
}

async function checkUpdate(): Promise<void> {
  notify('Перевірка оновлень…')
  const update = await window.api.checkUpdate()
  if (!update) return notify('У вас остання версія')
  offer(`Доступна версія ${update.version}`, update.canInstall ? 'Оновити' : 'Завантажити', () => {
    notify('')
    attempt(window.api.installUpdate)()
  })
}

function Header({ onExport, onSettings }: { onExport: () => void; onSettings: () => void }) {
  const { path, saving } = project.use()
  const { past, future } = editor.use()
  useSettings()
  return (
    <header>
      <OpenButtons />
      {path && <span className="file" data-tip={path}>{fileName(path)} <small className={saving === 'error' ? 'bad' : ''}>{SAVING[saving]}</small></span>}
      <IconButton icon={Undo2} label={hint('Скасувати', 'undo')} onClick={undo} disabled={!past.length} />
      <IconButton icon={Redo2} label={hint('Повторити', 'redo')} onClick={redo} disabled={!future.length} />
      <Status />
      <button className="primary" onClick={onExport} disabled={!path}><Download size={16} />Експорт</button>
      <Menu icon={Ellipsis} label="Інші дії">
        <MenuItem icon={History} disabled={!path} onClick={attempt(() => window.api.openBackups(path!))}>Попередні версії</MenuItem>
        <MenuItem icon={SettingsIcon} onClick={onSettings}>Налаштування</MenuItem>
        <MenuItem icon={RefreshCw} onClick={attempt(checkUpdate)}>Перевірити оновлення</MenuItem>
      </Menu>
    </header>
  )
}

export function App() {
  const { side, top, wave, video } = layout.use()
  const [dialog, setDialog] = useState<'export' | 'settings' | null>(null)
  const close = (): void => setDialog(null)
  const boxOf = (e: React.PointerEvent): DOMRect => e.currentTarget.parentElement!.getBoundingClientRect()
  const sizes = { '--side': `${side}px`, '--top': `${top}%`, '--wave': `${wave}px`, '--video': `${video}%` } as CSSProperties
  return (
    <div className="app" style={sizes}>
      <Header onExport={() => setDialog('export')} onSettings={() => setDialog('settings')} />
      <main>
        <section className="top">
          <Video />
          <Splitter direction="column" onDrag={(e) => {
            const box = boxOf(e)
            layout.set({ video: clamp(((e.clientX - box.left) / box.width) * 100, 30, 75) })
          }} />
          <Editor />
        </section>
        <Splitter direction="row" onDrag={(e) => {
          const box = boxOf(e)
          layout.set({ top: clamp(((e.clientY - box.top) / box.height) * 100, 25, 70) })
        }} />
        <Waveform />
        <Splitter direction="row" onDrag={(e) => {
          const box = boxOf(e)
          layout.set({ wave: clamp(e.clientY - box.top - (box.height * top) / 100, 80, 280) })
        }} />
        <Table />
      </main>
      <Splitter direction="column" onDrag={(e) => layout.set({ side: clamp(boxOf(e).right - e.clientX, 300, 640) })} />
      <Side />
      {dialog === 'export' && <ExportDialog close={close} />}
      {dialog === 'settings' && <SettingsDialog close={close} />}
      <Tooltip />
    </div>
  )
}
