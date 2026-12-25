import { useMemo } from 'react'
import type { Line } from '../../../shared/document'
import { colorOf, readShape, type ShapeKind, shapesOf } from '../../../shared/shapes'
import { formatTime } from '../../../shared/time'
import { editor, groupOf, select } from '../state/editor'
import { openTab } from '../state/layout'
import { player } from '../state/player'
import { SHAPE_NAMES } from './ShapePanel'

const LOOKS: Record<ShapeKind, string> = { rect: '1px', round: '5px', ellipse: '50%' }

/** The shapes of one table row, the top one first. */
export function ShapeLayers({ line }: { line: Line }) {
  const { doc, selected } = editor.use()
  const shapes = useMemo(() => {
    const layerOf = (lines: Line[]): number => Math.max(...lines.map((l) => Number(l.layer) || 0))
    // On one layer the later line is on top.
    return shapesOf(groupOf(line.id)?.lines ?? [line], doc.head).reverse().sort((a, b) => layerOf(b) - layerOf(a))
  }, [doc, line.id])
  const pick = (lines: Line[]): void => {
    const now = player.time()
    select(lines, !lines.some((l) => l.start <= now && now < l.end))
    // Only this tab shows the frame on the video and the fields of the shape.
    openTab('signs')
  }
  return (
    <div className="layers" role="listbox" aria-label="Фігури">
      {shapes.map((lines) => {
        const [first] = lines
        const shape = readShape(first, doc.head)
        const { color, opacity } = colorOf(first, doc.head, 'fill')
        const isOn = lines.includes(line)
        const [start, end] = [Math.min(...lines.map((l) => l.start)), Math.max(...lines.map((l) => l.end))]
        return (
          <button key={first.id} role="option" aria-selected={isOn} className={`${isOn ? 'on' : ''} ${lines.some((l) => selected.has(l.id)) ? 'picked' : ''}`} onClick={() => pick(lines)}>
            <span className="swatch"><span style={{ background: color, opacity, borderRadius: LOOKS[shape?.kind ?? 'rect'] }} /></span>
            <span className="title">{shape?.kind ? SHAPE_NAMES[shape.kind] : 'Власна форма'}
              <small>{shape && `${Math.round(shape.width)} × ${Math.round(shape.height)} · `}{formatTime(start)} – {formatTime(end)}</small></span>
            <small>Шар {first.layer}</small>
          </button>
        )
      })}
    </div>
  )
}
