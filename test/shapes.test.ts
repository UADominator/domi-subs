import { expect, test } from 'vitest'
import { type Line, parseAss } from '../src/shared/document'
import {
  centred, colorOf, drawShape, edgeOf, hasClip, isStriped, layerStep, readShape, redrawShape, resizeShape, shapesOf, turn, withAngle, withColor, withEdge, withoutClip
} from '../src/shared/shapes'
import { baseOf, mergeFrames } from '../src/shared/signs'
import { gripPoint, reshaped, shapeAt } from '../src/renderer/src/components/ShapeFrame'
import { ass, settings } from './helpers'

const doc = (...texts: string[]) => parseAss(ass(...texts.map((t) => `Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,${t}`)))
/** [start, end, text] in milliseconds. */
const parts = (...all: [number, number, string][]) => {
  const { lines } = doc(...all.map(([, , text]) => text))
  return { lines: lines.map((l, i) => ({ ...l, start: all[i][0], end: all[i][1], text: l.text.includes(' l ') ? l.text : l.text + drawShape('rect', 400, 200) })) }
}
const RECT = '\\an7\\pos(500,400)\\p1'
const { head } = doc('x')
const line = (text: string): Line => doc(text).lines[0]
const BOX = 'm 100 60 l 300 60 300 160 100 160'
/** From a real file. */
const BAND = '{\\an7\\pos(0,0)\\p1\\1c&HFAF6FE&\\1a&H20&\\bord0\\shad0\\blur36\\clip(0,491,1920,627)}m 260 559 b 260 520 600 515 960 515 b 1320 515 1660 520 1660 559 b 1660 598 1320 603 960 603 b 600 603 260 598 260 559'

// The expected places come from pictures that ffmpeg drew with libass.
test.each([
  ['\\an7\\pos(0,0)\\p1', 200, 110, 200, 100], ['\\an5\\pos(400,250)\\p1', 500, 310, 200, 100], ['\\an2\\pos(400,350)\\p1', 500, 360, 200, 100],
  ['\\an7\\pos(100,50)\\frz20\\p1', 325.5, 85, 200, 100], ['\\an5\\pos(400,250)\\frz30\\fscx50\\p1', 473, 277, 100, 100],
  ['\\an7\\org(300,200)\\pos(50,50)\\frz15\\p1', 241.5, 174, 200, 100], ['\\an9\\pos(700,100)\\p2', 700, 155, 100, 50]
])('a drawing with %s is found where libass draws it, and centring keeps the place', (tags, x, y, width, height) => {
  const l = line(`{${tags}}${BOX}`)
  for (const shape of [readShape(l, head)!, readShape(centred(l, head)!, head)!]) {
    expect(Math.abs(shape.center.x - x)).toBeLessThan(0.6)
    expect(Math.abs(shape.center.y - y)).toBeLessThan(0.6)
    expect(shape).toMatchObject({ width, height, kind: 'rect' })
  }
})

test('a centred drawing stays as it is, and a tilted or mixed one is not centred', () => {
  const l = centred(line(`{\\an7\\pos(0,0)\\p1}${BOX}`), head)!
  expect(centred(l, head)).toBe(l)
  expect(centred(line(`{\\pos(0,0)\\frx20\\p1}${BOX}`), head)).toBeNull()
  expect(centred(line(`{\\pos(0,0)\\p1\\t(\\fscx50)}${BOX}`), head)).toBeNull()
  expect(readShape(line('{\\p1}m 0 0 l 9 9{\\p0}Text'), head)).toBeNull()
})

test('a real blurred band can be resized, recoloured and freed of its clip', () => {
  const l = centred(line(BAND), head)!
  expect(readShape(l, head)).toMatchObject({ center: { x: 960, y: 559 }, width: 1400, height: 88, kind: null })
  expect(colorOf(l, head, 'fill')).toEqual({ color: '#FEF6FA', opacity: 1 - 32 / 255 })
  expect(edgeOf(l, head, 'blur')).toBe(36)
  const wide = resizeShape(l, head, { x: 0.5, y: 2 }, { x: 10, y: 0 })
  expect(readShape(wide, head)).toMatchObject({ center: { x: 970, y: 559 }, width: 700, height: 176 })
  expect(wide.text).toContain('\\clip(490,423,1450,695)')
  expect(hasClip(withoutClip(wide))).toBe(false)
  const painted = withColor(l, 'fill', { color: '#102030', opacity: 0.5 })
  expect(painted.text).toContain('\\1c&H302010&')
  expect(colorOf(painted, head, 'fill')).toEqual({ color: '#102030', opacity: 1 - 128 / 255 })
  expect(edgeOf(withEdge(l, 'blur', 5), head, 'blur')).toBe(5)
})

test('own forms are recognised, and a rounded one keeps its radius after a resize', () => {
  const make = (body: string): Line => line(`{\\an7\\pos(500,400)\\p1}${body}`)
  expect(readShape(make(drawShape('ellipse', 301, 77)), head)?.kind).toBe('ellipse')
  const round = make(drawShape('round', 300, 100, 20))
  expect(readShape(round, head)).toMatchObject({ kind: 'round', radius: 20 })
  expect(readShape(resizeShape(round, head, { x: 2, y: 0.8 }), head)).toMatchObject({ kind: 'round', radius: 20, width: 600, height: 80 })
  expect(readShape(redrawShape(round, 'rect', 0), head)).toMatchObject({ kind: 'rect', width: 300, height: 100 })
  expect(readShape(withAngle(round, 30), head)?.angle).toBe(30)
})

test('a drawing of the video changes in the original too', () => {
  const l: Line = { ...line('x'), text: '', orig: `{\\an7\\pos(500,400)\\p1}${drawShape('rect', 100, 50)}` }
  const next = resizeShape(l, head, { x: 2, y: 1 })
  expect(next.text).toBe('')
  expect(readShape(next, head)?.width).toBe(200)
})

test('different drawings of one group are different shapes', () => {
  const { lines } = parts([0, 100, `{\\p1}${BOX}`], [100, 200, `{\\p1}${BOX}`], [0, 100, '{\\p1}m 0 0 l 5 0 5 5'])
  expect(shapesOf(lines, head).map((s) => s.length)).toEqual([2, 1])
})

test('equal drawings at one time are different shapes, and layers of one drawing are not', () => {
  const sizes = (lines: Line[]): number[] => shapesOf(lines, head).map((s) => s.length)
  const at = (x: number, more = ''): string => `{\\an7\\pos(${x},300)${more}\\p1}${BOX}`
  expect(sizes(doc(at(300), at(300)).lines)).toEqual([1, 1])
  const layers = doc(at(300), at(300)).lines.map((l, i) => ({ ...l, layer: String(i) }))
  expect(sizes(layers)).toEqual([2])
  expect(sizes(doc(at(300), at(900)).lines.map((l, i) => ({ ...l, layer: String(i) })))).toEqual([1, 1])
  expect(sizes(doc(at(300, '\\clip(0,0,9,9)'), at(300, '\\clip(0,9,9,18)')).lines)).toEqual([2])
  const { lines } = parts([0, 40, at(300)], [0, 40, at(900)], [40, 80, at(890)], [40, 80, at(310)])
  expect(shapesOf(lines, head)).toEqual([[lines[0], lines[3]], [lines[1], lines[2]]])
})

test('a new shape does not take the next frame of another one', () => {
  const at = (x: number): string => `{\\an7\\pos(${x},300)\\p1}${BOX}`
  const { lines } = parts([0, 40, at(300)], [40, 80, at(900)], [40, 80, at(310)])
  expect(shapesOf(lines, head)).toEqual([[lines[0], lines[2]], [lines[1]]])
  const layered = lines.map((l, i) => ({ ...l, layer: i === 1 ? '1' : '0' }))
  expect(shapesOf(layered, head)).toEqual([[layered[0], layered[2]], [layered[1]]])
})

test('merged frames of one motion are one shape, and a jump between long parts is not', () => {
  const frames = parts(...Array.from({ length: 48 }, (_, i): [number, number, string] => [i * 40, i * 40 + 40, `{\\an7\\pos(${100 + i * i * 0.5},300)\\p1}`])).lines
  const merged = mergeFrames(frames, settings.signs, 25)
  expect(merged.filter((l) => l.end - l.start >= 100).length).toBeGreaterThan(2)
  expect(shapesOf(merged, head, true)).toHaveLength(1)
  const { lines } = parts([0, 1000, '{\\an7\\move(100,300,200,300)\\p1}'], [1000, 2000, '{\\an7\\pos(900,300)\\p1}'])
  expect(shapesOf(lines, head, true)).toHaveLength(2)
})

test.each([2, 3, 4, 6])('a motion that holds each place for %i frames is one shape', (hold) => {
  const frames = parts(...Array.from({ length: hold * 8 }, (_, i): [number, number, string] => [i * 40, i * 40 + 40, `{\\an7\\pos(${100 + Math.floor(i / hold) * 6},300)\\p1}`])).lines
  expect(shapesOf(mergeFrames(frames, settings.signs, 25), head, true)).toHaveLength(1)
})

test('a motion that ended before the end of its line does not hide a jump', () => {
  const { lines } = parts([5000, 8000, '{\\an7\\move(0,500,1000,500,0,200)\\p1}'], [8000, 10000, '{\\an7\\pos(1300,500)\\p1}'])
  expect(shapesOf(lines, head, true)).toHaveLength(2)
})

test('a short part between far places does not join the shapes', () => {
  const at = (x: number): string => `{\\an7\\pos(${x},300)\\p1}`
  const { lines } = parts([0, 3000, at(100)], [3000, 3250, at(1100)], [3250, 6000, at(500)])
  expect(shapesOf(lines, head, true)).toHaveLength(3)
})

test('a jump right after a motion over the whole line starts another shape', () => {
  const { lines } = parts([0, 1000, '{\\an7\\move(100,300,600,300)\\p1}'], [1000, 3000, '{\\an7\\pos(740,300)\\p1}'])
  expect(shapesOf(lines, head, true)).toHaveLength(2)
})

test('an equal drawing at another place after a pause is a different shape', () => {
  const at = (x: number): string => `{\\an7\\pos(${x},${x})\\p1}${BOX}`
  const { lines } = parts([0, 1000, at(300)], [4000, 5000, at(900)])
  expect(shapesOf(lines, head)).toHaveLength(2)
})

test('parts with different animated clips are one shape', () => {
  const half = (to: string): string => `{\\an7\\pos(500,300)\\clip(500,0,500,1080)\\t(\\clip(${to}))\\p1}${BOX}`
  expect(shapesOf(doc(half('0,0,500,1080'), half('500,0,1000,1080')).lines, head)).toHaveLength(1)
})

test('a shape stays whole after a new layer number', () => {
  const at = (more = ''): string => `{\\an7\\pos(300,300)${more}\\p1}${BOX}`
  const layers = doc(at(), at()).lines.map((l, i) => ({ ...l, layer: String(i + 1) }))
  const moved = (to: number): Line[] => layers.map((l) => ({ ...l, layer: String(Number(l.layer) + layerStep(layers, to)) }))
  expect(moved(5).map((l) => l.layer)).toEqual(['5', '6'])
  expect(shapesOf(moved(5), head)).toHaveLength(1)
  const reversed = [...layers].reverse()
  expect(layerStep(reversed, 0)).toBe(-1)
})

test('strips with different clips at one time are a gradient, frames and equal clips are not', () => {
  const at = (clip: string): string => `{\\an7\\pos(300,300)\\clip(${clip})\\p1}${BOX}`
  expect(isStriped(parts([0, 40, at('0,0,9,9')], [0, 40, at('0,9,9,18')]).lines)).toBe(true)
  expect(isStriped(parts([0, 90, at('0,0,9,9')], [10, 20, at('0,0,9,9')], [30, 60, at('0,9,9,18')]).lines)).toBe(true)
  expect(isStriped(parts([0, 40, at('0,0,9,9')], [40, 80, at('0,9,9,18')]).lines)).toBe(false)
  expect(isStriped(parts([0, 40, at('0,0,9,9')], [0, 40, at('0,0,9,9')]).lines)).toBe(false)
})

test('an animated clip of a moving shape follows the size at the end of the animation', () => {
  const l = line(`{\\an7\\move(100,300,900,300)\\clip(0,250,200,350)\\t(\\clip(800,250,1000,350))\\p1}${drawShape('rect', 200, 100)}`)
  expect(resizeShape(l, head, { x: 2, y: 1 }).text).toContain('\\clip(-100,250,300,350)\\t(\\clip(700,250,1100,350))')
})

test('a new size and a turn keep the scale and the angle of each part', () => {
  const grow = parts([0, 1000, `{${RECT}\\t(\\fscx200\\fscy200)}`], [1000, 2000, `{${RECT}\\fscx200\\fscy200\\t(\\fscx100\\fscy100)}`]).lines
  const shape = shapeAt(grow, 500, head)!
  expect(shape).toMatchObject({ width: 600, height: 300 })
  const next = reshaped(shape, { x: 1, y: 0 }, { x: 1100, y: 400 }, 500, head, false)
  expect(shapesOf(next, head)).toHaveLength(1)
  expect(next.map((l) => readShape(l, head)!.drawn.width)).toEqual([600, 600])

  const spin = parts([0, 40, `{${RECT}\\frz0}`], [40, 80, `{${RECT}\\frz10}`], [80, 120, `{${RECT}\\frz20}`]).lines
  const turned = reshaped(shapeAt(spin, 50, head)!, null, { x: 0, y: 400 }, 50, head, false)
  expect(turned.map((l) => baseOf(l, head).angle)).toEqual([80, 90, 100])
})

test('a thin line shape keeps its height when only the width changes', () => {
  const l = line(`{\\an7\\pos(500,400)\\p1}${drawShape('rect', 500, 2)}`)
  const shape = shapeAt([l], 1500, head)!
  const grip = { x: 1, y: 0 }
  const from = gripPoint(shape, grip)
  const next = reshaped(shape, grip, { x: from.x + 100, y: from.y }, 1500, head, false)[0]
  expect(readShape(next, head)).toMatchObject({ width: 600, height: 2, center: { x: 550, y: 400 } })
})

test.each(['\\t(\\fscx100\\fscy100)', '\\t(0,500,\\fscx100\\fscy100)'])('a shape that grows from nothing with %s has its size', (animation) => {
  const l = line(`{\\an7\\pos(500,400)\\fscx0\\fscy0${animation}\\p1}${drawShape('rect', 200, 100)}`)
  const { width, height } = shapeAt([l], 2999, head)!
  expect(Math.abs(width - 200) + Math.abs(height - 100)).toBeLessThan(1)
  const next = reshaped(shapeAt([l], 1000, head)!, { x: 1, y: 1 }, { x: 600, y: 500 }, 1000, head, true)[0]
  expect(next.text).toBe(l.text)
})

test('a clip follows the size in animations and on a turned shape, and all of it can go', () => {
  const make = (tags: string): Line => line(`{\\an7\\pos(500,400)${tags}\\p1}${drawShape('rect', 400, 200)}`)
  const reveal = make('\\clip(300,300,300,500)\\t(\\clip(300,300,700,500))')
  const wide = resizeShape(reveal, head, { x: 2, y: 1 })
  expect(wide.text).toContain('\\clip(100,300,100,500)\\t(\\clip(100,300,900,500))')
  expect(resizeShape(make('\\frz90\\clip(400,200,600,600)'), head, { x: 2, y: 1 }).text).toContain('\\clip(400,0,600,800)')
  expect(hasClip(make('\\t(\\clip(1,2,3,4))'))).toBe(true)
  const free = withoutClip(make('\\clip(1,2,3,4)\\t(\\clip(5,6,7,8)\\fscx50)'))
  expect(hasClip(free)).toBe(false)
  expect(free.text).toContain('\\t(\\fscx50)')
})

test('a positive angle turns against the clock', () => {
  const p = turn({ x: 10, y: 0 }, 90)
  expect([Math.round(p.x), Math.round(p.y)]).toEqual([0, -10])
})
