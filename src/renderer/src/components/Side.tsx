import { type ComponentType, Fragment, useEffect, useRef, useState } from 'react'
import { layout, openTab } from '../state/layout'
import { type Tab, type Target, withBorder, withMovedTab } from '../state/sides'
import { ChatPanel } from './ChatPanel'
import { EpisodesPanel } from './EpisodesPanel'
import { FragmentsPanel } from './FragmentsPanel'
import { GlossaryPanel } from './GlossaryPanel'
import { SignPanel } from './SignPanel'
import { SpeechPanel } from './SpeechPanel'
import { StylesPanel } from './StylesPanel'
import { Splitter } from './ui'

const PANELS: Record<Tab, [title: string, panel: ComponentType]> = {
  episodes: ['Серії', EpisodesPanel],
  chat: ['Чат', ChatPanel],
  glossary: ['Глосарій', GlossaryPanel],
  fragments: ['Фрагменти', FragmentsPanel],
  signs: ['Написи', SignPanel],
  styles: ['Стилі', StylesPanel],
  speech: ['Розпізнавання', SpeechPanel]
}

const MIN_DRAG = 5
const MIN_BLOCK = 90

interface Drag { tab: Tab; x: number; y: number; isMoving: boolean; target: Target | null }

/** Over the tabs: a place between them. Over a panel: a new block above or below it. */
function targetAt(aside: HTMLElement, x: number, y: number): Target | null {
  const blocks = [...aside.querySelectorAll<HTMLElement>(':scope > .block')]
  const block = blocks.findIndex((b) => { const r = b.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom })
  if (block < 0) return null
  const bar = blocks[block].querySelector('.tabs')!.getBoundingClientRect()
  if (y <= bar.bottom) {
    const tabs = [...blocks[block].querySelectorAll('[role=tab]')].map((t) => t.getBoundingClientRect())
    // The tabs can take several rows.
    const at = tabs.findIndex((r) => y < r.bottom && x < r.left + r.width / 2)
    const rowEnd = tabs.findIndex((r) => r.top > y)
    return { block, at: at >= 0 ? at : rowEnd >= 0 ? rowEnd : tabs.length }
  }
  const { bottom } = blocks[block].getBoundingClientRect()
  return { before: y < (bar.bottom + bottom) / 2 ? block : block + 1 }
}

export function Side() {
  const { blocks } = layout.use()
  const aside = useRef<HTMLElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const isDragging = drag !== null
  useEffect(() => {
    if (!isDragging) return
    const cancel = (e: KeyboardEvent): void => { if (e.key === 'Escape') setDrag(null) }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [isDragging])

  const move = (e: React.PointerEvent): void => {
    if (!drag) return
    const isMoving = drag.isMoving || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) >= MIN_DRAG
    setDrag({ ...drag, isMoving, target: isMoving ? targetAt(aside.current!, e.clientX, e.clientY) : null })
  }
  const drop = (e: React.PointerEvent): void => {
    if (!drag) return
    const target = drag.isMoving ? targetAt(aside.current!, e.clientX, e.clientY) : null
    setDrag(null)
    if (!drag.isMoving) openTab(drag.tab)
    else if (target) layout.set({ blocks: withMovedTab(blocks, drag.tab, target) })
  }
  const target = drag?.target
  const markOf = (block: number): string => {
    if (!target || !('before' in target)) return ''
    return target.before === block ? 'above' : target.before === blocks.length && block === blocks.length - 1 ? 'below' : ''
  }
  return (
    <aside ref={aside} className={drag?.isMoving ? 'dragging' : ''}>
      {blocks.map((b, i) => {
        const Panel = PANELS[b.tab][1]
        return (
          <Fragment key={b.id}>
            {i > 0 && <Splitter direction="row" onDrag={(e) => {
              const [upper, lower] = [e.currentTarget.previousElementSibling!, e.currentTarget.nextElementSibling!].map((el) => el.getBoundingClientRect())
              const height = lower.bottom - upper.top
              if (height < MIN_BLOCK * 2) return
              layout.set({ blocks: withBorder(layout.get().blocks, i - 1, Math.min(height - MIN_BLOCK, Math.max(MIN_BLOCK, e.clientY - upper.top)) / height) })
            }} />}
            <div className={`block ${markOf(i)}`} style={{ flexGrow: b.size }}>
              <div className="tabs" role="tablist" data-tip="Перетягніть вкладку, щоб змінити порядок або створити окремий блок">
                {b.tabs.map((t, at) => (
                  <button key={t} role="tab" aria-selected={t === b.tab}
                    className={[t === b.tab && 'on', target && 'block' in target && target.block === i && (target.at === at ? 'drop' : target.at === b.tabs.length && at === b.tabs.length - 1 && 'drop-after')].filter(Boolean).join(' ')}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return
                      e.currentTarget.setPointerCapture(e.pointerId)
                      setDrag({ tab: t, x: e.clientX, y: e.clientY, isMoving: false, target: null })
                    }} onPointerMove={move} onPointerUp={drop} onPointerCancel={() => setDrag(null)}
                    // The keyboard: the pointer has its own handlers.
                    onClick={(e) => { if (!e.detail) openTab(t) }}>{PANELS[t][0]}</button>
                ))}
              </div>
              <Panel />
            </div>
          </Fragment>
        )
      })}
    </aside>
  )
}
