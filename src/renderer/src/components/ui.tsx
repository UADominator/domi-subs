import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { formatTime, parseTime } from '../../../shared/time'
import { isDraftCancelled } from '../state/commands'

interface IconButtonProps { icon: LucideIcon; label: string; onClick: () => void; disabled?: boolean; active?: boolean }
export const IconButton = ({ icon: Icon, label, onClick, disabled, active }: IconButtonProps) => (
  <button className={`icon ${active ? 'on' : ''}`} data-tip={label} aria-label={label} onClick={onClick} disabled={disabled}><Icon size={16} /></button>
)

/** A click on an item inside closes it, unless the item has data-keep. */
export function Menu({ icon: Icon, label, text, children }: { icon: LucideIcon; label: string; text?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: Event): void => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', close) }
  }, [open])
  return (
    <div className="menu" ref={box}>
      <button className={text ? '' : 'icon'} data-tip={label} aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}><Icon size={16} />{text}</button>
      {open && <div className="popup" onClick={(e) => { if (!(e.target as Element).closest('[data-keep]')) setOpen(false) }}>{children}</div>}
    </div>
  )
}

export const MenuItem = ({ icon: Icon, children, onClick, disabled }: { icon: LucideIcon; children: ReactNode; onClick: () => void; disabled?: boolean }) => (
  <button className="item" onClick={onClick} disabled={disabled}><Icon size={15} />{children}</button>
)

/** Dragging reports the pointer position. */
export function Splitter({ direction, onDrag }: { direction: 'row' | 'column'; onDrag: (e: React.PointerEvent) => void }) {
  return (
    <div className={`splitter ${direction}`}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) onDrag(e) }} />
  )
}

interface FieldProps<T> { value: T; onChange: (value: T) => void; disabled?: boolean; label: string }

/** Reports only complete and valid values. */
function DraftInput<T>({ value, onChange, disabled, label, className, format, parse }: FieldProps<T> & {
  className: string; format: (v: T) => string; parse: (s: string) => T | null
}) {
  const [draft, setDraft] = useState(format(value))
  useEffect(() => setDraft(format(value)), [value])
  const commit = (): void => {
    const next = isDraftCancelled() ? null : parse(draft)
    // The owner can refuse or limit the new value.
    if (next === null || format(next) !== format(value)) setDraft(format(value))
    if (next !== null && format(next) !== format(value)) onChange(next)
  }
  return <input className={className} data-tip={label} aria-label={label} disabled={disabled} value={draft}
    onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit() }} />
}

export const TimeInput = (p: FieldProps<number>) => <DraftInput {...p} className="time" format={formatTime}
  parse={(s) => { const ms = parseTime(s); return Number.isNaN(ms) ? null : ms }} />

export const NumberInput = (p: FieldProps<number>) => <DraftInput {...p} className="number" format={String}
  parse={(s) => { const n = Number(s.trim().replace(',', '.')); return s.trim() && Number.isFinite(n) ? n : null }} />

/** Without the empty space below the text. */
function textHeight(el: HTMLTextAreaElement): number {
  const { cssText } = el.style
  el.style.cssText += ';flex:none;height:0;min-height:0'
  const height = el.scrollHeight
  el.style.cssText = cssText
  return height
}

/** A press below the text selects from the very end. The browser would start in the middle of the last row. */
export function selectFromEnd(e: React.MouseEvent<HTMLTextAreaElement>): void {
  const el = e.currentTarget
  const box = el.getBoundingClientRect()
  const isScrolled = el.scrollHeight > el.clientHeight
  if (e.button !== 0 || e.shiftKey || e.detail > 1) return
  if (isScrolled || e.clientY < box.top + textHeight(el)) {
    // A press on selected text would drag it. Without the old selection it starts a new one.
    el.setSelectionRange(el.selectionEnd, el.selectionEnd)
    return
  }
  e.preventDefault()
  el.focus()
  const end = el.value.length
  el.setSelectionRange(end, end)
  const move = (m: MouseEvent): void => {
    const bottom = box.top + textHeight(el)
    if (m.clientY >= bottom) { el.setSelectionRange(end, end); return }
    if (m.clientY <= box.top) { el.setSelectionRange(0, end, 'backward'); return }
    const x = Math.min(box.right - 2, Math.max(box.left + 2, m.clientX))
    const caret = document.caretPositionFromPoint(x, m.clientY)
    if (caret?.offsetNode === el) el.setSelectionRange(caret.offset, end, 'backward')
  }
  const stop = (): void => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', stop) }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', stop)
}
