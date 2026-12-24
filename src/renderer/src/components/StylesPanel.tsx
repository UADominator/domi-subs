import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react'
import { Plus, Save, Trash2 } from 'lucide-react'
import {
  addStyle, applySaved, freeName, getStyles, opacityOf, playRes, renameStyle, type SavedStyle, setStyle, type Style, toHex, withHex
} from '../../../shared/styles'
import { isDrawing, visible } from '../../../shared/tags'
import { shownText } from '../../../shared/document'
import { activeLine, edit, editLines, editor, selectedLines } from '../state/editor'
import { fonts, loadLocalFonts } from '../state/fonts'
import { layout } from '../state/layout'
import { attempt, notify } from '../state/notice'
import { fileName, project } from '../state/project'
import { deleteSaved, followStyle, savedStyles, saveStyle, seriesFolder } from '../state/savedStyles'
import { TextInput } from './SettingsDialog'
import { IconButton, NumberInput } from './ui'

const SAMPLE = 'Приклад тексту'
/** Smaller than in the video. The styles keep their proportions within SAMPLE_SIZE. */
const SAMPLE_HEIGHT = 430
const SAMPLE_SIZE = { min: 12, max: 40 }

const isOn = (flag: string | undefined): boolean => !!Number(flag)
const cssColor = (color: string): string => `${toHex(color)}${Math.round(opacityOf(color) * 255).toString(16).padStart(2, '0')}`
const family = (name: string): string => `"${name.replace(/^@/, '').replace(/["\\]/g, '')}"`

/** Approximate: the exact look is in the video. */
function sampleLook(style: Style, height: number): CSSProperties {
  const size = Number(style.fontsize) || 20
  const fontSize = Math.min(SAMPLE_SIZE.max, Math.max(SAMPLE_SIZE.min, size * SAMPLE_HEIGHT / height))
  const scale = fontSize / size
  const shadow = Number(style.shadow) * scale || 0
  return {
    fontFamily: family(style.fontname ?? ''), fontSize, fontWeight: isOn(style.bold) ? 700 : 400, fontStyle: isOn(style.italic) ? 'italic' : 'normal',
    color: cssColor(style.primarycolour ?? '&HFFFFFF'),
    // The browser draws the line on both sides of the edge: the inner half is under the letter.
    WebkitTextStroke: `${(Number(style.outline) || 0) * scale * 2}px ${cssColor(style.outlinecolour ?? '&H0')}`,
    textShadow: shadow ? `${shadow}px ${shadow}px ${cssColor(style.backcolour ?? '&H0')}` : undefined
  }
}

function StyleCard({ style, height, text, note, isActive, onClick }: {
  style: Style; height: number; text: string; note: ReactNode; isActive?: boolean; onClick?: () => void
}) {
  return (
    <button className={`style ${isActive ? 'on' : ''}`} aria-pressed={isActive} onClick={onClick}>
      <span className="sample" style={sampleLook(style, height)}>{text}</span>
      <small><span className="title">{style.name}</span>{note}</small>
    </button>
  )
}

function FontInput({ value, onChange }: { value: string; onChange: (font: string) => void }) {
  const { local, video } = fonts.use()
  /** null = closed, '' = all fonts. */
  const [query, setQuery] = useState<string | null>(null)
  const open = (): void => { setQuery(''); attempt(loadLocalFonts)() }
  const field = useRef<HTMLInputElement>(null)
  // Without the focus in the field, the keys work for the video again.
  const choose = (font: string): void => { field.current?.blur(); if (font && font !== value) onChange(font) }
  const wanted = (query ?? '').toLowerCase()
  const found = [...new Set([...video, ...local])].filter((f) => f.toLowerCase().includes(wanted))
  return <>
    <input ref={field} data-document={query ? undefined : ''} aria-label="Шрифт" placeholder={value} value={query || (query === null ? value : '')} onFocus={open} onClick={() => { if (query === null) open() }}
      onChange={(e) => setQuery(e.target.value)} onBlur={() => setQuery(null)}
      onKeyDown={(e) => {
        // Accepts a font that is not installed: the file can be for another computer.
        if (e.key === 'Enter' && query) choose(found.find((f) => f.toLowerCase() === wanted) ?? query.trim())
        if (e.key === 'Escape') setQuery(null)
      }} />
    {query !== null && <div className="fonts">
      {found.map((f) => (
        <button key={f} className={f === value ? 'on' : ''} style={{ fontFamily: family(f) }}
          // Keeps the focus: the click must come before the blur.
          onMouseDown={(e) => e.preventDefault()} onClick={() => choose(f)}>{f}</button>
      ))}
      {!found.length && <p className="empty">Шрифт не знайдено. Щоб усе одно вказати його, натисніть Enter.</p>}
    </div>}
  </>
}

const NUMBERS: Record<string, string> = { fontsize: 'Розмір', outline: 'Обведення', shadow: 'Тінь', marginv: 'Відступ від краю' }
const COLORS: Record<string, string> = { primarycolour: 'Колір тексту', outlinecolour: 'Колір обведення' }
const FLAGS: Record<string, string> = { bold: 'Жирний', italic: 'Курсив' }

/** A file can lack some fields: only its own ones are shown. */
function StyleForm({ style, onRename }: { style: Style; onRename: (name: string) => void }) {
  const { selected } = editor.use()
  const { autoSaveStyles } = layout.use()
  const { name } = style
  /** Remounts the field: after a refused name it shows the real one again. */
  const [renames, setRenames] = useState(0)
  const own = (names: Record<string, string>): [string, string][] => Object.entries(names).filter(([f]) => style[f] !== undefined)
  const change = (field: string, value: string): void => {
    edit((d) => ({ ...d, head: setStyle(d.head, name, { [field]: value }) }), `${field}${name}`)
    followStyle(name)
  }
  return (
    <div className="card">
      <TextInput key={renames} value={name} onChange={(to) => { onRename(to); setRenames(renames + 1) }} />
      <FontInput value={style.fontname} onChange={(font) => change('fontname', font)} />
      <div className="look">
        {own(NUMBERS).map(([f, title]) => <label key={f}>{title}<NumberInput label={title} value={Number(style[f]) || 0} onChange={(v) => change(f, String(Math.max(0, v)))} /></label>)}
        {own(COLORS).map(([f, title]) => <label key={f}>{title}<input type="color" value={toHex(style[f])} onChange={(e) => change(f, withHex(style[f], e.target.value))} /></label>)}
      </div>
      <div className="bar">
        {own(FLAGS).map(([f, title]) => <button key={f} className={isOn(style[f]) ? 'on' : ''} aria-pressed={isOn(style[f])} onClick={() => change(f, isOn(style[f]) ? '0' : '-1')}>{title}</button>)}
        <span className="space" />
        {!autoSaveStyles && <button data-tip="Зберегти для інших серій" onClick={() => { saveStyle(name); notify(`Стиль «${name}» збережено`) }}><Save size={15} />Зберегти</button>}
      </div>
      <button className="wide" disabled={!selected.size} onClick={() => editLines(selectedLines(), (l) => ({ ...l, style: name }))}>Застосувати до виділених рядків ({selected.size})</button>
    </div>
  )
}

function Saved() {
  const { list } = savedStyles.use()
  const { doc } = editor.use()
  const { path } = project.use()
  const { autoSaveStyles } = layout.use()
  const series = seriesFolder()
  const own = list.filter((s) => s.folder === series)
  const names = new Set(getStyles(doc.head).map((s) => s.name))
  const apply = (styles: SavedStyle[]): void => {
    edit((d) => ({ ...d, head: styles.reduce(applySaved, d.head) }))
    notify(`Застосовано стилів: ${styles.length}. Щоб скасувати, натисніть Ctrl+Z.`)
  }
  return <>
    <div className="bar heading"><h2>Збережені стилі</h2><span className="space" />
      <label data-tip="Зберігати змінені й нові стилі для інших серій"><input type="checkbox" checked={autoSaveStyles} onChange={() => layout.set({ autoSaveStyles: !autoSaveStyles })} />Зберігати автоматично</label>
    </div>
    {own.length > 0 && <button className="wide" onClick={() => apply(own)}>Застосувати всі стилі цього серіалу ({own.length})</button>}
    {[...own, ...list.filter((s) => s.folder !== series)].map((s) => (
      <div key={`${s.folder}/${s.style.name}`} className="bar">
        <StyleCard style={s.style} height={s.height} text={SAMPLE} note={<span className="title" data-tip={s.folder}>{fileName(s.folder)}</span>} />
        <button disabled={!path} onClick={() => apply([s])} data-tip={names.has(s.style.name) ? 'Замінити стиль із такою назвою в цій серії' : 'Додати стиль до цієї серії'}>{names.has(s.style.name) ? 'Замінити' : 'Додати'}</button>
        <IconButton icon={Trash2} label="Видалити зі збережених" onClick={() => deleteSaved(s)} />
      </div>
    ))}
    {!list.length && <p className="empty">Збережених стилів ще немає</p>}
  </>
}

export function StylesPanel() {
  const { doc, active } = editor.use()
  const { path } = project.use()
  const [chosen, setChosen] = useState<string | null>(null)
  useEffect(() => { const style = activeLine()?.style; if (style) setChosen(style) }, [active])
  const styles = getStyles(doc.head)
  const { height } = playRes(doc.head)
  const names = styles.map((s) => s.name)

  const create = (): void => {
    const base = styles.find((s) => s.name === chosen) ?? styles[0]
    const name = freeName('Новий стиль', names)
    edit((d) => ({ ...d, head: addStyle(d.head, { ...base, name }) }))
    followStyle(name)
    setChosen(name)
  }
  const rename = (from: string, value: string): void => {
    const to = value.replace(/,/g, '').trim()
    if (!to || to === from) return
    if (names.includes(to)) { notify(`Стиль «${to}» уже існує`, true); return }
    edit((d) => renameStyle(d, from, to))
    followStyle(to, from)
    setChosen(to)
  }
  return (
    <div className="panel">
      {styles.map((s) => {
        const lines = doc.lines.filter((l) => l.style === s.name && !l.comment)
        const sample = lines.map(shownText).find((t) => !isDrawing(t) && visible(t))
        const isActive = s.name === chosen
        return [
          <StyleCard key={s.name} style={s} height={height} text={sample ? visible(sample) : SAMPLE} isActive={isActive}
            note={<span>Рядків: {lines.length}</span>} onClick={() => setChosen(isActive ? null : s.name)} />,
          isActive && <StyleForm key={`${s.name} form`} style={s} onRename={(name) => rename(s.name, name)} />
        ]
      })}
      <button className="wide" disabled={!path || !styles.length} onClick={create}><Plus size={15} />Новий стиль</button>
      <Saved />
    </div>
  )
}
