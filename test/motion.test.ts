import { expect, test } from 'vitest'
import { asOriginal, type Line, parseAss } from '../src/shared/document'
import { changeKeys, isAnimated, keyAt, layersOf, readKeys, readLayers, retimeKey, setPoints, withKey } from '../src/shared/motion'
import { groupLines } from '../src/shared/signs'
import { ass, settings } from './helpers'

const { head } = parseAss(ass())
const read = (...tags: string[]): Line[] =>
  asOriginal(parseAss(ass(...tags.map((t) => `Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{${t}}Sign`)))).lines
const texts = (lines: Line[]): string[] => lines.map((l) => `${l.start}-${l.end} ${l.orig}`)
const addPoint = (lines: Line[], time: number, x: number): Line[] =>
  changeKeys(layersOf(lines)!, head, (keys) => withKey(keys, time, (k) => ({ ...k, x })))

test('a point in the middle splits the line, and the sign stays one group', () => {
  const lines = addPoint(read('\\b1\\move(0,10,100,10)\\fad(200,300)\\t(\\fscx200\\frz40)'), 2000, 500)
  expect(texts(lines)).toEqual([
    '1000-2000 {\\b1\\move(0,10,500,10)\\fad(200,0)\\t(\\fscx150\\frz20)}Sign',
    '2000-3000 {\\b1\\move(500,10,100,10)\\fscx150\\frz20\\fad(0,300)\\t(\\fscx200\\frz40)}Sign'
  ])
  expect(groupLines(lines, settings.signs.gapMs)).toHaveLength(1)
  const third = addPoint(lines, 2500, 0)
  expect(readKeys(third, head).map((k) => [k.time, k.x, k.scaleX, k.angle])).toEqual([[1000, 0, 100, 0], [2000, 500, 150, 20], [2500, 0, 175, 30], [3000, 100, 200, 40]])
  const back = changeKeys(layersOf(third)!, head, (keys) => [keys[0], keys[3]])
  expect(texts(back)).toEqual(['1000-3000 {\\b1\\move(0,10,100,10)\\fad(200,300)\\t(\\fscx200\\frz40)}Sign'])
})

test('own times of a motion become points, and other animations keep their moment', () => {
  const lines = read('\\move(0,0,100,0,500,1500)\\t(400,1200,\\1c&HFF&)')
  expect(readKeys(lines, head).map((k) => [k.time, k.x])).toEqual([[1000, 0], [1500, 0], [2500, 100], [3000, 100]])
  expect(texts(changeKeys([lines], head, (k) => k))).toEqual([
    '1000-1500 {\\pos(0,0)\\t(400,1200,\\1c&HFF&)}Sign',
    '1500-2500 {\\move(0,0,100,0)\\t(-100,700,\\1c&HFF&)}Sign',
    '2500-3000 {\\pos(100,0)\\t(-1100,-300,\\1c&HFF&)}Sign'
  ])
})

test('layers move together, frames have no points, a still line keeps its standard place', () => {
  expect(texts(addPoint(read('\\pos(0,0)\\b1', '\\pos(0,0)\\b0'), 2000, 50))).toHaveLength(4)
  const frames = parseAss(ass(...[0, 4, 8].map((c) => `Dialogue: 0,0:00:01.0${c},0:00:01.${String(c + 4).padStart(2, '0')},Default,,0,0,0,,Sign`))).lines
  expect(layersOf(frames)).toBeNull()
  const still = read('\\b1')
  expect(isAnimated(readKeys(still, head))).toBe(false)
  expect(texts(changeKeys([still], head, (k) => k))).toEqual(['1000-3000 {\\b1}Sign'])
})

test('points are found by time and cannot pass each other', () => {
  const keys = readKeys(addPoint(read('\\move(0,0,9,0)'), 2000, 5), head)
  expect([keyAt(keys, 2042), keyAt(keys, 1500)]).toEqual([1, -1])
  expect(retimeKey(keys, 1, 5000)[1].time).toBe(2900)
  expect(retimeKey(keys, 1, 0)[1].time).toBe(1100)
})

const row = (start: string, end: string, tags: string, text = 'Sign'): string => `Dialogue: 0,0:00:0${start},0:00:0${end},Default,,0,0,0,,{${tags}}${text}`
const readRows = (...rows: string[]): Line[] => asOriginal(parseAss(ass(...rows))).lines

test('layers with different points get the same points', () => {
  const lines = read('\\move(0,0,100,0,500,1500)', '\\pos(0,0)')
  const next = changeKeys(layersOf(lines)!, head, (keys) => keys.filter((_, i) => i !== 1))
  expect(texts(next)).toEqual(['1000-2500 {\\move(0,0,100,0)}Sign', '1000-2500 {\\pos(0,0)}Sign', '2500-3000 {\\pos(100,0)}Sign', '2500-3000 {\\pos(0,0)}Sign'])
})

test('a jump between two lines stays a jump', () => {
  const lines = readRows(row('1.00', '2.00', '\\pos(0,0)'), row('2.00', '3.00', '\\pos(500,0)'))
  expect(texts(changeKeys(layersOf(lines)!, head, (keys) => keys))).toEqual(['1000-2000 {\\pos(0,0)}Sign', '2000-3000 {\\pos(500,0)}Sign'])
})

test('a part keeps its own line when its first point moves earlier', () => {
  const lines = readRows(row('1.00', '2.00', '\\pos(0,0)\\b1'), row('2.00', '3.00', '\\pos(0,0)\\i1'))
  expect(texts(changeKeys(layersOf(lines)!, head, (keys) => retimeKey(keys, 1, 1500)))).toEqual(['1000-1500 {\\b1\\pos(0,0)}Sign', '1500-3000 {\\i1\\pos(0,0)}Sign'])
})

test('a line without length has a look, and it is not an animation', () => {
  const lines = readRows(row('1.00', '1.00', '\\pos(5,5)'))
  expect(isAnimated(readLayers(layersOf(lines)!, head)[0])).toBe(false)
})

test('a still part before a jump moves whole, and the part after the jump stays', () => {
  const lines = readRows(row('1.00', '2.00', '\\pos(100,100)'), row('2.00', '3.00', '\\pos(500,100)'))
  const drag = (from: Line[], time: number): string[] => texts(changeKeys(layersOf(from)!, head, (keys) => withKey(keys, time, (k) => ({ ...k, x: k.x + 50 }))))
  const next = ['1000-2000 {\\pos(150,100)}Sign', '2000-3000 {\\pos(500,100)}Sign']
  expect(drag(lines, 1950)).toEqual(next)
  expect(drag(lines, 1000)).toEqual(next)
  const moving = readRows(row('1.00', '2.00', '\\move(0,100,100,100)'), row('2.00', '3.00', '\\pos(500,100)'))
  expect(drag(moving, 1950)).toEqual(['1000-2000 {\\move(0,100,150,100)}Sign', '2000-3000 {\\pos(500,100)}Sign'])
  expect(drag(moving, 1000)).toEqual(['1000-2000 {\\move(50,100,100,100)}Sign', '2000-3000 {\\pos(500,100)}Sign'])
})

test('a layer without a jump stays with the layer that jumps', () => {
  const lines = readRows(
    row('1.00', '2.00', '\\pos(0,0)'), row('1.00', '2.00', '\\pos(9,0)'), row('2.00', '3.00', '\\pos(500,0)'), row('2.00', '3.00', '\\pos(9,0)'))
  const next = changeKeys(layersOf(lines)!, head, (keys) => withKey(keys, 1950, (k) => ({ ...k, y: 50 })))
  expect(texts(next)).toEqual(['1000-2000 {\\pos(0,50)}Sign', '1000-2000 {\\pos(9,50)}Sign', '2000-3000 {\\pos(500,0)}Sign', '2000-3000 {\\pos(9,0)}Sign'])
})

test('points of different layers that are almost at one time are one point', () => {
  const lines = read('\\move(0,0,100,0,200,800)', '\\move(0,0,100,0,250,800)')
  const next = changeKeys(layersOf(lines)!, head, (keys) => withKey(keys, 1200, (k) => ({ ...k, y: k.y + 100 })))
  expect(readLayers(layersOf(next)!, head).map((keys) => keys.map((k) => [k.time, k.y]))).toEqual(
    [0, 1].map(() => [[1000, 0], [1200, 100], [1800, 0], [3000, 0]]))
})

test('given points replace the old ones, and the look holds before and after them', () => {
  const lines = read('\\b1\\pos(0,0)', '\\pos(10,5)')
  const next = setPoints(layersOf(lines)!, head, [{ time: 1500, x: 100 }, { time: 2500, x: 200, angle: 90 }])
  expect(readLayers(layersOf(next)!, head).map((keys) => keys.map((k) => [k.time, k.x, k.y, k.angle]))).toEqual([
    [[1000, 100, 0, 0], [1500, 100, 0, 0], [2500, 200, 0, 90], [3000, 200, 0, 90]],
    [[1000, 110, 5, 0], [1500, 110, 5, 0], [2500, 210, 5, 90], [3000, 210, 5, 90]]])
  expect(texts(setPoints(layersOf(read('\\move(0,0,9,9)'))!, head, [{ time: 1000, x: 5, y: 6 }]))).toEqual(['1000-3000 {\\pos(5,6)}Sign'])
})

test('a point almost at the edge of a sign is its edge', () => {
  const next = setPoints(layersOf(read('\\pos(0,0)'))!, head, [{ time: 950, x: 0 }, { time: 2920, x: 90 }])
  expect(texts(next)).toEqual(['1000-3000 {\\move(0,0,90,0)}Sign'])
})

test('points that do not fit are refused', () => {
  const layers = layersOf(read('\\pos(0,0)'))!
  expect(() => setPoints(layers, head, [{ time: 5000 }])).toThrow('outside')
  expect(() => setPoints(layers, head, [{ time: 2000 }, { time: 2050 }])).toThrow('apart')
})

const animate = (tags: string, points: Parameters<typeof setPoints>[2]): string[] => texts(setPoints(layersOf(read(tags))!, head, points))

test('one point makes a sign stand still, also in its scale and rotation', () => {
  const point = [{ time: 1000, x: 5, y: 6 }]
  expect(animate('\\pos(0,0)\\t(\\fscx200\\frz40)', point)).toEqual(['1000-3000 {\\pos(5,6)}Sign'])
  expect(animate('\\pos(0,0)\\t(0,500,\\fscx200\\1c&HFF&)', [{ time: 2000, x: 5, y: 6 }])).toEqual(['1000-3000 {\\pos(5,6)\\fscx200\\t(0,500,\\1c&HFF&)}Sign'])
})

test('one point in the middle does not split a sign or its fade', () => {
  expect(animate('\\pos(0,0)\\fad(600,0)', [{ time: 1500, x: 5, y: 6 }])).toEqual(['1000-3000 {\\pos(5,6)\\fad(600,0)}Sign'])
})

test('given values replace the partial animations of the same kind', () => {
  expect(animate('\\pos(0,0)\\t(0,1000,\\fscx200)', [{ time: 1000, scaleX: 100 }, { time: 2000, scaleX: 50 }, { time: 3000, scaleX: 100 }])).toEqual([
    '1000-2000 {\\pos(0,0)\\t(\\fscx50)}Sign', '2000-3000 {\\pos(0,0)\\fscx50\\t(\\fscx100)}Sign'])
  expect(animate('\\pos(0,0)\\t(0,1000,\\fscx200)', [{ time: 1000, x: 0 }, { time: 3000, x: 9 }])).toEqual(['1000-3000 {\\move(0,0,9,0)\\t(0,1000,\\fscx200)}Sign'])
})

test('a sign that moves whole takes its clip and rotation centre along', () => {
  expect(animate('\\pos(10,10)\\clip(0,0,50,50)\\org(1,2)', [{ time: 1000, x: 900, y: 900 }])).toEqual(['1000-3000 {\\clip(890,890,940,940)\\org(891,892)\\pos(900,900)}Sign'])
})
