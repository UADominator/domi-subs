import { Circle, RectangleHorizontal, Square, TextSelect } from 'lucide-react'
import type { Line } from '../../../shared/document'
import { layersOf } from '../../../shared/motion'
import {
  centred, colorOf, edgeOf, hasClip, isStriped, layerStep, MIN_SIZE, type Paint, readShape, redrawShape, resizeShape, type ShapeKind, withColor, withEdge, withoutClip
} from '../../../shared/shapes'
import { baseOf, lookOf, withLook } from '../../../shared/signs'
import { editLines, editor } from '../state/editor'
import { project } from '../state/project'
import { addBackground, addShape, textForBackground } from '../state/shapes'
import { Motion } from './SignPanel'
import { NumberInput } from './ui'

export const SHAPE_NAMES: Record<ShapeKind, string> = { rect: 'Прямокутник', round: 'Заокруглений', ellipse: 'Еліпс' }
const PAINTS: Record<Paint, string> = { fill: 'Колір', border: 'Колір обведення' }

export function AddShape() {
  editor.use()
  const { path } = project.use()
  return (
    <div className="add-shape">
      <button disabled={!path} data-tip="Додати прямокутник" onClick={() => addShape('rect')}><Square size={15} />Прямокутник</button>
      <button disabled={!path} data-tip="Додати прямокутник із заокругленими кутами" onClick={() => addShape('round')}><RectangleHorizontal size={15} />Заокруглений</button>
      <button disabled={!path} data-tip="Додати еліпс або коло" onClick={() => addShape('ellipse')}><Circle size={15} />Еліпс</button>
      <button disabled={!path || !textForBackground()} data-tip="Додати фон під текст виділеного рядка" onClick={addBackground}><TextSelect size={15} />Фон під текст</button>
    </div>
  )
}

/** "lines" are the parts or frames of one shape. */
export function ShapePanel({ lines }: { lines: Line[] }) {
  const { doc: { head } } = editor.use()
  const [line] = lines
  const ready = lines.map((l) => centred(l, head))
  const shape = readShape(line, head)
  const isEditable = shape !== null && ready.every((l) => l !== null)
  const shown = isEditable ? ready.filter((l) => l !== null) : lines
  const layers = layersOf(shown)
  const change = (next: (l: Line) => Line, key = ''): void => editLines(lines, next, key && `${key}${line.id}`)
  /** The size and the form need a centred drawing. */
  const reshape = (next: (l: Line) => Line): void => change((l) => { const ready = centred(l, head); return ready ? next(ready) : l })
  /** A shape that grows from nothing has a start scale of 0: its panel shows the full size. */
  const { scaleX, scaleY } = baseOf(line, head)
  const unit = { width: (scaleX || 100) / 100, height: (scaleY || 100) / 100 }
  /** By a ratio: each part and frame has its own scale. */
  const resize = (key: 'width' | 'height', to: number): void => {
    const old = shape!.drawn[key] * unit[key]
    if (!old) return
    const ratio = Math.max(MIN_SIZE, to) / old
    reshape((l) => resizeShape(l, head, key === 'width' ? { x: ratio, y: 1 } : { x: 1, y: ratio }))
  }
  const redraw = (kind: ShapeKind, radius: number): void => reshape((l) => redrawShape(l, kind, radius))
  const size = (label: string, key: 'width' | 'height') => (
    <label className="field"><span>{label}</span><NumberInput label={label} value={Math.round(shape!.drawn[key] * unit[key])} onChange={(v) => resize(key, v)} /><small>px</small></label>
  )
  const edge = (label: string, name: 'bord' | 'blur') => (
    <label className="field"><span>{label}</span><NumberInput label={label} value={edgeOf(line, head, name)} onChange={(v) => change((l) => withEdge(l, name, v))} /><small>px</small></label>
  )
  const paint = (kind: Paint) => {
    const { color, opacity } = colorOf(line, head, kind)
    return <>
      <label className="field"><span>{PAINTS[kind]}</span>
        <input type="color" aria-label={PAINTS[kind]} value={color} onChange={(e) => change((l) => withColor(l, kind, { color: e.target.value }), kind)} /><span /></label>
      <label className="field"><span>{kind === 'fill' ? 'Непрозорість' : 'Непрозорість обведення'}</span>
        <NumberInput label="Непрозорість" value={Math.round(opacity * 100)} onChange={(v) => change((l) => withColor(l, kind, { opacity: v / 100 }))} /><small>%</small></label>
    </>
  }
  return <>
    {isEditable ? <>
      <p className="muted">Перетягніть фігуру на відео, щоб перемістити її. Квадратики змінюють розмір, кружечок обертає. Shift зберігає пропорції або крок 15°.</p>
      <label className="field"><span>Форма</span>
        <select aria-label="Форма" value={shape.kind ?? ''} onChange={(e) => redraw(e.target.value as ShapeKind, shape.drawn.radius || Math.min(shape.drawn.width * unit.width, shape.drawn.height * unit.height) / 5 / unit.width)}>
          {!shape.kind && <option value="" disabled>Власна</option>}
          {(Object.keys(SHAPE_NAMES) as ShapeKind[]).map((k) => <option key={k} value={k}>{SHAPE_NAMES[k]}</option>)}
        </select></label>
      {size('Ширина', 'width')}
      {size('Висота', 'height')}
      {shape.kind === 'round' && <label className="field"><span>Радіус кутів</span>
        <NumberInput label="Радіус кутів" value={Math.round(shape.drawn.radius * unit.width)} onChange={(v) => { if (v > 0) redraw('round', v / unit.width) }} /><small>px</small></label>}
    </> : <p className="muted">Цей малюнок надто складний, щоб змінювати його форму. Його можна перемістити й перефарбувати.</p>}
    {paint('fill')}
    {edge('Розмиття країв', 'blur')}
    {edge('Обведення', 'bord')}
    {edgeOf(line, head, 'bord') > 0 && paint('border')}
    <label className="field"><span data-tip="Рядок із більшим шаром закриває рядок із меншим">Шар</span>
      <NumberInput label="Шар" value={Number(line.layer) || 0} onChange={(v) => { const by = layerStep(lines, Math.round(v)); change((l) => ({ ...l, layer: String((Number(l.layer) || 0) + by) })) }} /><span /></label>
    {hasClip(line) && !isStriped(lines) && <button onClick={() => change(withoutClip)} data-tip="Частина фігури схована за межами обрізання">Прибрати обрізання</button>}
    {isEditable && layers && <Motion lines={shown} layers={layers} />}
    {layers && (['fadeIn', 'fadeOut'] as const).map((key) => (
      <label key={key} className="field"><span>{key === 'fadeIn' ? 'Поява' : 'Зникнення'}</span>
        <NumberInput label={key === 'fadeIn' ? 'Поява' : 'Зникнення'} value={lookOf(key === 'fadeIn' ? layers[0][0] : layers[0].at(-1)!, head)[key]}
          onChange={(v) => editLines(layers.map((row) => (key === 'fadeIn' ? row[0] : row.at(-1)!)), (l) => withLook(l, head, { [key]: v }))} /><small>мс</small></label>
    ))}
  </>
}
