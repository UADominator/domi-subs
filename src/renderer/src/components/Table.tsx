import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Languages, Layers, Plus, Replace, Search, X } from 'lucide-react'
import { charsPerSecond } from '../../../shared/checks'
import type { Line, Status } from '../../../shared/document'
import { isDrawing, visible } from '../../../shared/tags'
import { formatTime } from '../../../shared/time'
import { type Track, textAt } from '../../../shared/tracks'
import { COMMANDS, hint, replaceBar } from '../state/commands'
import { addLine, countMatches, editor, groupOf, replaceText, select, selectedLines, setSelection, toggleSelection } from '../state/editor'
import { layout } from '../state/layout'
import { attempt, notify } from '../state/notice'
import { addTrack, project, toggleTrack, translateFrom } from '../state/project'
import { countRows, currentIndex, type Filter, issuesOf, type Row, rows, toggleExpanded, view } from '../state/rows'
import { settings, useSettings } from '../state/settings'
import { RowMenu } from './RowMenu'
import { IconButton, Menu, MenuItem } from './ui'

const ROW_HEIGHT = 40
const SPARE_ROWS = 6
const FILTERS: Record<Filter, string> = { all: 'Усі', new: 'Нові', review: 'На перевірку', issues: 'Проблеми' }
const STATUS_TITLES: Record<Status, string> = { '': 'Без перекладу', ai: 'Перекладено ШІ', doubt: 'Сумнівно', ok: 'Готово' }

const cellText = (text: string): string => (isDrawing(text) ? 'Малюнок' : visible(text))

function TracksMenu() {
  const { tracks, shown, video } = project.use()
  return (
    <Menu icon={Languages} label="Інші доріжки для порівняння" text="Порівняти">
      {tracks.map((t: Track) => (
        <div key={t.id} className="item" data-keep>
          <label><input type="checkbox" checked={shown.includes(t.id)} onChange={() => toggleTrack(t.id)} />{t.label}</label>
          <button data-tip="Перекладати з цієї доріжки" onClick={() => { translateFrom(t); notify('Оригінал замінено. Щоб скасувати, натисніть Ctrl+Z.') }}>Зробити оригіналом</button>
        </div>
      ))}
      <MenuItem icon={Plus} disabled={!video} onClick={attempt(addTrack)}>Додати файл</MenuItem>
    </Menu>
  )
}

function ReplaceBar() {
  const { doc, selected } = editor.use()
  const [find, setFind] = useState('')
  const [to, setTo] = useState('')
  const [onlySelected, setOnlySelected] = useState(selected.size > 1)
  const scope = onlySelected ? selectedLines() : doc.lines
  const found = countMatches(scope, find)
  return (
    <form className="bar" onSubmit={(e) => { e.preventDefault(); if (found) { replaceText(scope, find, to); notify(`Замінено збігів: ${found}`) } }}>
      <input autoFocus placeholder="Знайти" value={find} onChange={(e) => setFind(e.target.value)} />
      <input placeholder="Замінити на" value={to} onChange={(e) => setTo(e.target.value)} />
      <label><input type="checkbox" checked={onlySelected} onChange={(e) => setOnlySelected(e.target.checked)} />Лише у виділених рядках ({selected.size})</label>
      <button disabled={!found}>Замінити {found || ''}</button>
      <span className="space" />
      <IconButton icon={X} label="Закрити" onClick={COMMANDS.replace} />
    </form>
  )
}

function Toolbar() {
  const { doc } = editor.use()
  const { terms, dictionary, path } = project.use()
  const { filter, query } = view.use()
  const { grouped } = layout.use()
  const settings = useSettings()
  const counts = useMemo(countRows, [doc, terms, dictionary, grouped, settings])
  return (
    <div className="bar">
      <div className="tabs" role="tablist">
        {(Object.keys(FILTERS) as Filter[]).map((f) => (
          <button key={f} role="tab" aria-selected={f === filter} className={f === filter ? 'on' : ''} onClick={() => view.set({ filter: f })}>
            {FILTERS[f]} <small>{counts[f]}</small>
          </button>
        ))}
      </div>
      <label className="search"><Search size={15} /><input placeholder="Пошук" value={query} onChange={(e) => view.set({ query: e.target.value })} /></label>
      <span className="space" />
      <button data-tip="Додати рядок на поточному моменті відео" disabled={!path} onClick={addLine}><Plus size={15} />Рядок</button>
      <TracksMenu />
      <button data-tip={hint('Знайти й замінити', 'replace')} onClick={COMMANDS.replace}><Replace size={15} />Замінити</button>
      <button className={grouped ? 'on' : ''} aria-pressed={grouped} data-tip="Групувати однакові рядки" onClick={() => layout.set({ grouped: !grouped })}><Layers size={15} />Групувати</button>
    </div>
  )
}

function Speed({ line }: { line: Line }) {
  // The speed of one frame of a sign means nothing.
  if (line.comment || !line.text || isDrawing(line.text) || (groupOf(line.id)?.lines.length ?? 1) > 1) return <span />
  const speed = charsPerSecond(line)
  const limit = settings().checks.maxCharsPerSecond
  return (
    <span className={`speed ${speed > limit ? 'bad' : ''}`} data-tip={`Швидкість читання: ${Math.round(speed)} зн/с, межа ${limit}`}>
      {Math.round(speed)}<i style={{ width: `${Math.min(100, (speed / limit) * 100)}%` }} />
    </span>
  )
}

function TableRow({ row, tracks, top, onClick, onMenu }: {
  row: Row; tracks: Track[]; top: number; onClick: (e: React.MouseEvent) => void; onMenu: (e: React.MouseEvent) => void
}) {
  const { active, selected } = editor.get()
  const [line] = row.lines
  const size = row.lines.length
  const issues = line.comment ? [] : issuesOf(line)
  const isOpen = view.get().expanded.has(line.id)
  const state = [
    row.lines.some((l) => selected.has(l.id)) && 'selected', row.lines.some((l) => l.id === active) && 'active',
    line.comment && 'comment', row.inner && 'inner'
  ].filter(Boolean).join(' ')
  return (
    <div className={`row ${state}`} style={{ top, height: ROW_HEIGHT }} onClick={onClick} onContextMenu={onMenu}>
      <span className="muted">{row.number}</span>
      <span>{formatTime(line.start)}</span>
      <span className="text">
        {size > 1 && <button className="count" data-tip={isOpen ? 'Згорнути' : 'Показати всі'} onClick={(e) => { e.stopPropagation(); toggleExpanded(row) }}>
          {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{size}
        </button>}
        {cellText(line.orig ?? line.text)}
      </span>
      {tracks.map((t) => <span key={t.id} className="text muted">{textAt(t, line)}</span>)}
      <span className="text">{line.orig === null ? '' : cellText(line.text)}</span>
      <Speed line={line} />
      <span className={`state ${line.status}`} data-tip={[STATUS_TITLES[line.status], ...issues.map((i) => i.text)].join('\n')}>{issues.length > 0 && '!'}</span>
    </div>
  )
}

export function Table() {
  const { doc, active, selected } = editor.use()
  const { terms, dictionary, tracks, shown } = project.use()
  const { filter, query, expanded } = view.use()
  const { grouped } = layout.use()
  const settings = useSettings()
  const { open: replacing } = replaceBar.use()
  const box = useRef<HTMLDivElement>(null)
  const activeChanged = useRef(false)
  const [scroll, setScroll] = useState(0)
  const [height, setHeight] = useState(0)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const list = useMemo(rows, [doc, terms, dictionary, filter, query, expanded, grouped, settings])
  const references = tracks.filter((t) => shown.includes(t.id))

  useEffect(() => {
    const observer = new ResizeObserver(() => setHeight(box.current?.clientHeight ?? 0))
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  const showActive = (): void => {
    const at = currentIndex(list) * ROW_HEIGHT
    const el = box.current
    if (!el || at < 0) return
    if (at < el.scrollTop) el.scrollTop = at
    else if (at + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = at + ROW_HEIGHT - el.clientHeight
  }
  useEffect(() => { activeChanged.current = true; showActive() }, [active, filter])
  // The table is lower after full screen. Without a new active row, the scroll of the user stays.
  useEffect(() => {
    const onChange = (): void => {
      if (document.fullscreenElement) activeChanged.current = false
      else if (activeChanged.current) showActive()
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [list])

  const click = (e: React.MouseEvent, row: Row): void => {
    box.current?.focus()
    if (e.ctrlKey) {
      toggleSelection(row.lines)
    } else if (e.shiftKey) {
      const to = list.indexOf(row)
      const from = active === null ? to : Math.max(0, currentIndex(list))
      const range = list.slice(Math.min(from, to), Math.max(from, to) + 1).flatMap((r) => r.lines)
      setSelection(new Set(range.map((l: Line) => l.id)))
    } else select(row.lines, true)
  }
  const openMenu = (e: React.MouseEvent, row: Row): void => {
    e.preventDefault()
    if (!row.lines.some((l) => selected.has(l.id))) select(row.lines)
    setMenu({ x: e.clientX, y: e.clientY })
  }
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.ctrlKey && e.code === 'KeyA') {
      e.preventDefault()
      setSelection(new Set(list.flatMap((r) => r.lines.map((l) => l.id))))
    }
  }
  const first = Math.max(0, Math.floor(scroll / ROW_HEIGHT) - SPARE_ROWS)
  const visibleRows = list.slice(first, first + Math.ceil(height / ROW_HEIGHT) + SPARE_ROWS * 2)
  const columns = { '--texts': references.length + 2 } as React.CSSProperties
  return (
    <section className="table" style={columns}>
      <Toolbar />
      {replacing && <ReplaceBar />}
      <div className="row head">
        <span>№</span><span>Час</span><span>Оригінал</span>{references.map((t) => <span key={t.id} data-tip={t.label}>{t.label}</span>)}<span>Переклад</span><span data-tip="Швидкість читання, знаків за секунду">зн/с</span><span />
      </div>
      <div className="rows" ref={box} tabIndex={0} onScroll={(e) => setScroll(e.currentTarget.scrollTop)} onKeyDown={onKeyDown}>
        <div style={{ height: list.length * ROW_HEIGHT }}>
          {visibleRows.map((row, i) => (
            <TableRow key={`${row.lines[0].id}${row.inner}`} row={row} tracks={references} top={(first + i) * ROW_HEIGHT} onClick={(e) => click(e, row)} onMenu={(e) => openMenu(e, row)} />
          ))}
          {!list.length && <p className="empty">{doc.lines.length ? 'Нічого не знайдено' : 'Рядків немає'}</p>}
        </div>
      </div>
      {menu && <RowMenu {...menu} close={closeMenu} />}
    </section>
  )
}
