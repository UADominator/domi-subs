import { useMemo } from 'react'
import { ChevronLeft, ChevronRight, Combine, Plus, Trash2 } from 'lucide-react'
import type { Line } from '../../../shared/document'
import { changeKeys, isAnimated, type Key, keyAt, layersOf, lookAt, readLayers, retimeKey, sideOf, withKey } from '../../../shared/motion'
import { alignmentOf, lookOf, mergeFrames, type SignLook, withAlignment, withLook, tagsOf } from '../../../shared/signs'
import { playRes } from '../../../shared/styles'
import { visible } from '../../../shared/tags'
import { isShape, shapesOf } from '../../../shared/shapes'
import { activeLine, editLines, editor, mergeSign, replaceSign, targetLines } from '../state/editor'
import { notify } from '../state/notice'
import { player } from '../state/player'
import { useSettings } from '../state/settings'
import { useVideoTime } from '../state/videoTime'
import { AddShape, ShapePanel } from './ShapePanel'
import { IconButton, NumberInput, TimeInput } from './ui'

const FIELDS: [key: keyof SignLook, label: string, unit: string][] = [
  ['fontSize', 'Розмір шрифту', ''],
  ['fadeIn', 'Поява', 'мс'],
  ['fadeOut', 'Зникнення', 'мс']
]

/** Number pad order, the top row first. */
const PLACES = [7, 8, 9, 4, 5, 6, 1, 2, 3]

/** The part that a new motion covers before the user drags its end. */
const NEW_MOTION = 0.1

export function Motion({ lines, layers }: { lines: Line[]; layers: Line[][] }) {
  const { doc } = editor.use()
  const time = useVideoTime()
  const keys = readLayers(layers, doc.head)[0]
  const animated = isAnimated(keys)
  const [first, last] = [keys[0], keys.at(-1)!]
  const now = Math.min(last.time, Math.max(first.time, time))
  const at = keyAt(keys, now)
  const look = at < 0 ? lookAt(keys, now) : sideOf(keys[at], now)
  const change = (next: (keys: Key[]) => Key[]): void => replaceSign(lines, changeKeys(layers, doc.head, next))
  /** Without an animation the look is the same all the time. */
  const changeLook = (next: (k: Key) => Key): void => change((all) => (animated ? withKey(all, now, next) : all.map(next)))
  const toggle = (): void => change(([start, ...rest]) => {
    const end = { ...start, time: rest.at(-1)!.time }
    return [start, animated ? end : { ...end, x: start.x + playRes(doc.head).width * NEW_MOTION }]
  })
  const go = (k: Key | undefined): void => {
    if (!k) return
    if (k === last) player.seek(k.time - 1500 / player.fps)
    else player.seekInto(k.time)
  }
  const before = keys.findLast((k, i) => k.time < now && i !== at)
  const after = keys.find((k, i) => k.time > now && i !== at)
  return <>
    <label className="field"><span>Анімація</span><input type="checkbox" checked={animated} disabled={!visible(lines[0].orig ?? lines[0].text)} onChange={toggle} /></label>
    {animated && <div className="card">
      <div className="bar">
        <IconButton icon={ChevronLeft} label="Попередня точка" disabled={!before} onClick={() => go(before)} />
        <span>{at < 0 ? `Між точками ${keys.indexOf(before!) + 1} і ${keys.indexOf(after!) + 1}` : `Точка ${at + 1} з ${keys.length}`}</span>
        <IconButton icon={ChevronRight} label="Наступна точка" disabled={!after} onClick={() => go(after)} />
        <span className="space" />
        {at < 0
          ? <button onClick={() => change((all) => withKey(all, now, (k) => k))}><Plus size={14} />Додати точку</button>
          : <IconButton icon={Trash2} label="Видалити точку" disabled={keys.length < 3 || !at || at === keys.length - 1} onClick={() => change((all) => all.filter((_, i) => i !== at))} />}
      </div>
      {at >= 0 && <div className="bar"><span>Час</span><span className="space" /><TimeInput label="Час точки" value={keys[at].time} onChange={(ms) => { change((all) => retimeKey(all, at, ms)); player.seekInto(retimeKey(keys, at, ms)[at].time) }} /></div>}
      <p className="muted">Щоб додати точку, перетягніть напис у потрібний момент. Щоб перемістити всю анімацію, утримуйте Shift.</p>
    </div>}
    <label className="field"><span>Розмір</span>
      <NumberInput label="Розмір" value={Math.round(look.scaleX)} onChange={(v) => { if (v > 0) changeLook((k) => ({ ...k, scaleX: v, scaleY: (k.scaleY * v) / (k.scaleX || 100) })) }} /><small>%</small></label>
    <label className="field"><span>Поворот</span>
      <NumberInput label="Поворот" value={Math.round(look.angle * 10) / 10} onChange={(angle) => changeLook((k) => ({ ...k, angle }))} /><small>°</small></label>
  </>
}

export function SignPanel() {
  const { doc, selected, active } = editor.use()
  const { signs } = useSettings()
  const line = activeLine()
  const lines = useMemo(targetLines, [doc, selected, active])
  const merged = useMemo(() => (lines.length > 1 ? mergeFrames(lines, signs, player.fps).length : lines.length), [lines, signs])
  if (!line) return <div className="panel"><AddShape /><p className="empty">Виберіть напис або фігуру в таблиці чи на відео</p></div>
  if (isShape(line)) return <div className="panel"><AddShape /><ShapePanel lines={shapesOf(lines, doc.head).find((s) => s.includes(line)) ?? [line]} /></div>

  const layers = layersOf(lines)
  // The fade belongs to the first and the last part of an animation.
  const look = { ...lookOf(line, doc.head), ...(layers && { fadeIn: lookOf(layers[0][0], doc.head).fadeIn, fadeOut: lookOf(layers[0].at(-1)!, doc.head).fadeOut }) }
  const setLook = (key: keyof SignLook, value: number): void => {
    const touched = lines.filter((l) => key === 'fontSize' || !layers || layers.some((row) => l === (key === 'fadeIn' ? row[0] : row.at(-1))))
    editLines(touched, (l) => withLook(l, doc.head, { [key]: value }))
  }
  const isStandard = !tagsOf(line).some((t) => t.name === 'pos' || t.name === 'move')
  return (
    <div className="panel">
      <AddShape />
      {merged < lines.length && <div className="card">
        <p>Цей напис складається з окремих кадрів: {lines.length}</p>
        <button className="primary" onClick={() => { mergeSign(lines); notify(`Рядків було: ${lines.length}, стало: ${merged}`) }}>
          <Combine size={16} />Об’єднати в анімацію ({merged})
        </button>
      </div>}
      {layers ? <>
        <p className="muted">Перетягніть напис на відео. Щоб він не прилипав до напрямних, утримуйте Alt.</p>
        <div className="field top"><span>Стандартне положення</span>
          <div className="places">{PLACES.map((n) => (
            <button key={n} aria-label={`Положення ${n}`} className={isStandard && alignmentOf(line, doc.head) === n ? 'on' : ''} onClick={() => editLines(lines, (l) => withAlignment(l, n))} />
          ))}</div>
        </div>
        <Motion lines={lines} layers={layers} />
        {FIELDS.map(([key, label, unit]) => (
          <label key={key} className="field"><span>{label}</span>
            <NumberInput label={label} value={look[key]} onChange={(v) => setLook(key, v)} />
            <small>{unit}</small>
          </label>
        ))}
      </> : merged === lines.length && <p className="muted">Рух надто складний, тому об’єднати кадри не можна. Текст змінюється в усіх кадрах одразу.</p>}
    </div>
  )
}
