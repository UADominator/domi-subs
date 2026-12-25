import { useEffect, useRef, useState } from 'react'
import { ArrowLeftToLine, ArrowRightToLine, Check, CircleHelp, Code, CopyCheck, Ellipsis, Plus, Sparkles, Trash2 } from 'lucide-react'
import { charsPerSecond, replaceWord } from '../../../shared/checks'
import { plainOriginal, plainText } from '../../../shared/document'
import { AGENT_NAMES } from '../../../shared/settings'
import { termInOriginal } from '../../../shared/glossary'
import { sameTiming } from '../../../shared/signs'
import { getStyles } from '../../../shared/styles'
import { isDrawing } from '../../../shared/tags'
import { pictureAt, textAt } from '../../../shared/tracks'
import { chat, sendMessage } from '../state/chat'
import { COMMANDS, hint } from '../state/commands'
import {
  addLine, activeLine, copyTextTo, deleteSelected, editLines, editor, identicalLines, keepOriginal, selectedLines, setEnd, setStart,
  setOriginal, setText, shiftLines, targetLines
} from '../state/editor'
import { hasModifier, keyName } from '../state/keys'
import { openTab } from '../state/layout'
import { fail } from '../state/notice'
import { project } from '../state/project'
import { issuesOf } from '../state/rows'
import { settings, useSettings } from '../state/settings'
import { ShapeLayers } from './ShapeLayers'
import { IconButton, Menu, MenuItem, NumberInput, TimeInput, selectFromEnd } from './ui'

const MAX_SUGGESTIONS = 5

function BadWord({ word, replace }: { word: string; replace: (to: string) => void }) {
  const [options, setOptions] = useState<string[] | null>(null)
  const toggle = (): void => {
    if (options) setOptions(null)
    else window.api.suggest(word).then(setOptions).catch(fail)
  }
  return <>
    <button className="chip bad" data-tip="Варіанти виправлення" onClick={toggle}>{word}</button>
    {options?.slice(0, MAX_SUGGESTIONS).map((o) => <button key={o} className="chip" onClick={() => replace(o)}>{o}</button>)}
    {options && <button className="chip" onClick={() => window.api.addWord(word).catch(fail)}>Додати до словника</button>}
  </>
}

/** Editable: recognized text can have mistakes. */
function Original({ text, disabled, onChange }: { text: string; disabled: boolean; onChange: (text: string) => void }) {
  const [editing, setEditing] = useState(false)
  if (!editing) return <div className="original" data-tip={disabled ? '' : 'Двічі клацніть, щоб змінити'} onDoubleClick={() => { if (!disabled) setEditing(true) }}>{text}</div>
  return <OriginalField text={text} close={() => setEditing(false)} onChange={onChange} />
}

/** Saves once, on close: the numbers of the tags belong to the original from before the edit. */
function OriginalField({ text, close, onChange }: { text: string; close: () => void; onChange: (text: string) => void }) {
  const typed = useRef(text)
  const save = (): void => {
    const value = typed.current
    typed.current = text
    if (value && value !== text) onChange(value)
  }
  // A shortcut can go to another line: this field then closes without a blur.
  useEffect(() => save, [])
  return <textarea className="source" aria-label="Оригінал" autoFocus rows={2} defaultValue={text}
    onChange={(e) => { typed.current = e.target.value }} onBlur={() => { save(); close() }}
    onKeyDown={(e) => {
      if (e.key === 'Escape') { typed.current = text; close() }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur() }
      if (hasModifier(e.nativeEvent) && settings().hotkeys.save.includes(keyName(e.nativeEvent) ?? '')) e.currentTarget.blur()
    }} />
}

function MoreMenu({ raw, toggleRaw }: { raw: boolean; toggleRaw: () => void }) {
  const [shift, setShift] = useState(0.1)
  const move = (sign: number): void => shiftLines(selectedLines(), Math.round(shift * 1000) * sign)
  return (
    <Menu icon={Ellipsis} label="Інші дії">
      <MenuItem icon={CopyCheck} onClick={keepOriginal}>Залишити як в оригіналі</MenuItem>
      <MenuItem icon={Code} onClick={toggleRaw}>{raw ? 'Сховати теги' : 'Показати теги'}</MenuItem>
      <MenuItem icon={Plus} onClick={addLine}>Новий рядок</MenuItem>
      <MenuItem icon={Trash2} onClick={deleteSelected}>Видалити</MenuItem>
      <div className="item" data-keep>
        Зсув, с
        <button onClick={() => move(-1)} aria-label="Раніше">−</button>
        <NumberInput label="Зсув у секундах" value={shift} onChange={setShift} />
        <button onClick={() => move(1)} aria-label="Пізніше">+</button>
      </div>
    </Menu>
  )
}

export function Editor() {
  const { doc, selected } = editor.use()
  const { terms, tracks, shown, path, video } = project.use()
  const { busy } = chat.use()
  const { checks, agent } = useSettings()
  const [raw, setRaw] = useState(false)
  const line = activeLine()
  if (!line) return (
    <div className="editor empty">
      {path ? (doc.lines.length ? 'Виберіть рядок у таблиці або на таймлайні' : 'Рядків немає') : 'Перетягніть сюди відео або файл .ass'}
      {path && <button onClick={addLine}><Plus size={16} />Новий рядок</button>}
    </div>
  )

  const lines = targetLines()
  const isArt = isDrawing(line.orig ?? line.text)
  const oneTime = sameTiming(lines)
  const speed = charsPerSecond(line)
  const issues = issuesOf(line)
  const picture = pictureAt(tracks, line, doc.track ?? video?.sourceTrack ?? null)
  const identical = identicalLines(line)
  const references = tracks.filter((t) => shown.includes(t.id)).map((t) => ({ label: t.label, text: textAt(t, line) })).filter((r) => r.text)
  return (
    <div className="editor">
      <div className="bar">
        <TimeInput label="Початок" value={Math.min(...lines.map((l) => l.start))} onChange={setStart} />
        <IconButton icon={ArrowLeftToLine} label={hint('Почати рядок тут', 'startHere')} onClick={COMMANDS.startHere} />
        <TimeInput label="Кінець" value={Math.max(...lines.map((l) => l.end))} onChange={setEnd} disabled={!oneTime} />
        <IconButton icon={ArrowRightToLine} label={hint('Закінчити рядок тут', 'endHere')} onClick={COMMANDS.endHere} disabled={!oneTime} />
        <select aria-label="Стиль" data-tip="Стиль" value={line.style} onChange={(e) => editLines(selectedLines(), (l) => ({ ...l, style: e.target.value }))}>
          {[...new Set([line.style, ...getStyles(doc.head).map((s) => s.name)])].map((s) => <option key={s}>{s}</option>)}
        </select>
        <span className="space" />
        {lines.length > 1 ? <small>Однакових: {lines.length}</small>
          : !isArt && <small className={speed > checks.maxCharsPerSecond ? 'bad' : ''} data-tip="Швидкість читання">{Math.round(speed)} зн/с</small>}
      </div>
      {picture && <img className="picture" src={picture.url} alt="Оригінал із відео" data-tip="Текст розпізнано з цього зображення" />}
      {line.orig !== null && <Original key={line.id} text={isArt ? 'Малюнок' : raw ? line.orig : plainOriginal(line)} disabled={isArt || raw} onChange={(text) => setOriginal(lines, text)} />}
      {references.map((r) => <div key={r.label} className="original reference"><small>{r.label}</small>{r.text}</div>)}
      {isArt && !raw ? <ShapeLayers line={line} /> : <textarea data-document aria-label="Переклад" onMouseDown={selectFromEnd} placeholder="Переклад" value={raw ? line.text : plainText(line)}
        onChange={(e) => { if (raw) editLines([line], (l) => ({ ...l, text: e.target.value }), `raw${line.id}`); else setText(e.target.value) }} />}
      <div className="chips">
        {line.orig && terms.filter((t) => termInOriginal(t, line.orig!)).map((t) => <span key={t.en} className="chip" data-tip={t.note}>{t.en} → {t.uk}</span>)}
        {issues.filter((i) => !i.words).map((i) => <span key={i.text} className="chip bad">{i.text}</span>)}
        {issues.flatMap((i) => i.words ?? []).map((w) => <BadWord key={w} word={w} replace={(to) => setText(replaceWord(plainText(line), w, to))} />)}
        {identical.length > 0 && <button className="chip" onClick={() => copyTextTo(line, identical)}>Застосувати до однакових ({identical.length})</button>}
      </div>
      <div className="bar">
        <button className="primary" data-tip={hint('Готово, до наступного рядка', 'approve')} onClick={COMMANDS.approve}><Check size={16} />Готово</button>
        <button data-tip={hint('Позначити як сумнівний', 'doubt')} onClick={COMMANDS.doubt}><CircleHelp size={16} />Сумнівно</button>
        <button disabled={busy} data-tip="Перекласти за допомогою ШІ" onClick={() => { openTab('chat'); sendMessage(settings().claude.translateSelected) }}><Sparkles size={16} />{AGENT_NAMES[agent.kind]}</button>
        <span className="space" />
        {selected.size > lines.length && <small>Виділено: {selected.size}</small>}
        <MoreMenu raw={raw} toggleRaw={() => setRaw(!raw)} />
      </div>
    </div>
  )
}
