import { expect, test } from 'vitest'
import { type Line, parseAss } from '../src/shared/document'
import {
  centred, colorOf, drawShape, edgeOf, hasClip, readShape, redrawShape, resizeShape, shapesOf, turn, withAngle, withColor, withEdge, withoutClip
} from '../src/shared/shapes'
import { ass } from './helpers'

const doc = (...texts: string[]) => parseAss(ass(...texts.map((t) => `Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,${t}`)))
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
  const wide = resizeShape(l, head, { width: 700, height: 176 }, { x: 10, y: 0 })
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
  expect(readShape(resizeShape(round, head, { width: 600, height: 80 }), head)).toMatchObject({ kind: 'round', radius: 20, width: 600, height: 80 })
  expect(readShape(redrawShape(round, head, 'rect', 0), head)).toMatchObject({ kind: 'rect', width: 300, height: 100 })
  expect(readShape(withAngle(round, 30), head)?.angle).toBe(30)
})

test('a drawing of the video changes in the original too', () => {
  const l: Line = { ...line('x'), text: '', orig: `{\\an7\\pos(500,400)\\p1}${drawShape('rect', 100, 50)}` }
  const next = resizeShape(l, head, { width: 200, height: 50 })
  expect(next.text).toBe('')
  expect(readShape(next, head)?.width).toBe(200)
})

test('different drawings of one group are different shapes', () => {
  const { lines } = doc(`{\\p1}${BOX}`, `{\\p1}${BOX}`, '{\\p1}m 0 0 l 5 0 5 5')
  expect(shapesOf(lines).map((s) => s.length)).toEqual([2, 1])
})

test('a positive angle turns against the clock', () => {
  const p = turn({ x: 10, y: 0 }, 90)
  expect([Math.round(p.x), Math.round(p.y)]).toEqual([0, -10])
})
