import { expect, test } from 'vitest'
import { asOriginal, type Line, newLine, parseAss } from '../src/shared/document'
import { alignmentOf, groupLines, lookOf, mergeFrames, pathOf, shiftSign, snapPoint, withAlignment, withLook, withPath } from '../src/shared/signs'
import { mapText, numbers, readTags, writeTags } from '../src/shared/tags'
import { formatTime } from '../src/shared/time'
import { ass, settings } from './helpers'

const cfg = settings.signs
/** One line per 40 ms frame. */
const frames = (count: number, tags: (i: number) => string, layer = 0): string[] =>
  Array.from({ length: count }, (_, i) =>
    `Dialogue: ${layer},${formatTime(1000 + i * 40)},${formatTime(1040 + i * 40)},Default,,0,0,0,,{${tags(i)}}Sign`)
const read = (...rows: string[]): Line[] => asOriginal(parseAss(ass(...rows))).lines

test('tags are read with nested parentheses and written back', () => {
  const prefix = '{\\an5\\fnArial\\fscx93\\fs81\\frz3\\move(1,2,3,4)\\t(0,5,\\fscx100\\clip(1,2,3,4))\\1c&HFF&\\b1}'
  expect(writeTags(readTags(prefix))).toBe(prefix)
  expect(readTags(prefix).map((t) => t.name)).toEqual(['an', 'fn', 'fscx', 'fs', 'frz', 'move', 't', '1c', 'b'])
})

test('frames and layers of one sign form one group, a later repeat does not', () => {
  const lines = read(...frames(10, (i) => `\\pos(${i},0)`), ...frames(10, (i) => `\\pos(${i},9)`, 1),
    'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Speech', 'Dialogue: 0,0:01:00.00,0:01:02.00,Default,,0,0,0,,Sign')
  expect(groupLines(lines, cfg.gapMs).map((g) => g.lines.length)).toEqual([20, 1, 1])
})

test('a linear motion becomes one line', () => {
  const merged = mergeFrames(read(...frames(50, (i) => `\\pos(${100 + i * 8},${50 + i})\\frz${(358 + i * 0.1) % 360}\\b1`)), cfg, 25)
  expect(merged).toHaveLength(1)
  expect(merged[0]).toMatchObject({ start: 1000, end: 3000, text: '' })
  expect(merged[0].orig).toBe('{\\move(100,50,492,99,0,1960)\\frz358\\b1\\t(0,1960,\\frz362.9)}Sign')
})

test('a turn splits the motion, layers stay apart, and different tags are not mixed', () => {
  const turn = mergeFrames(read(...frames(40, (i) => `\\pos(${i < 20 ? i * 10 : 380 - i * 10},0)`)), cfg, 25)
  expect(turn).toHaveLength(2)
  expect(mergeFrames(read(...frames(9, () => '\\pos(1,1)'), ...frames(9, () => '\\pos(1,1)', 1)), cfg, 25)).toHaveLength(2)
  expect(mergeFrames(read(...frames(4, (i) => `\\pos(1,1)\\b${i % 2}`)), cfg, 25)).toHaveLength(4)
  const moving = read(...frames(3, () => '\\move(1,1,2,2)'))
  expect(mergeFrames(moving, cfg, 25)).toEqual(moving)
})

test('position, shift and look', () => {
  const doc = parseAss(ass('Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\org(5,5)}Sign'))
  const [line] = asOriginal(doc).lines
  expect(pathOf(line, doc.head).from).toEqual({ x: 960, y: 1080 })
  expect(shiftSign(line, doc.head, { x: 1, y: -80 }).orig).toBe('{\\org(6,-75)\\pos(961,1000)}Sign')
  const moving = withPath(line, { from: { x: 1, y: 2 }, to: { x: 3, y: 4 }, times: [] })
  expect(moving.orig).toBe('{\\org(5,5)\\move(1,2,3,4)}Sign')
  const look = { fontSize: 40, fadeIn: 200, fadeOut: 0 }
  const styled = withLook(line, doc.head, look)
  expect(styled.orig).toBe('{\\org(5,5)\\fs40\\fad(200,0)}Sign')
  expect(lookOf(styled, doc.head)).toEqual(look)
  expect(withLook(styled, doc.head, { fadeIn: 0 }).orig).toBe('{\\org(5,5)\\fs40}Sign')
})

test('a point sticks to a near guide on each axis', () => {
  const guides = { x: [0, 960], y: [1000] }
  expect(snapPoint({ x: 950, y: 500 }, guides, 20)).toEqual({ point: { x: 960, y: 500 }, guideX: 960, guideY: null })
  expect(snapPoint({ x: 900, y: 985 }, guides, 20)).toEqual({ point: { x: 900, y: 1000 }, guideX: null, guideY: 1000 })
})

test('a standard place removes the position', () => {
  const [line] = read('Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an5\\pos(1,2)\\b1}Sign')
  expect(withAlignment(line, 8).orig).toBe('{\\an8\\b1}Sign')
})

test('two copies of a sign on one layer do not mix', () => {
  const rows = frames(9, () => '\\pos(1,1)\\1c&H0000FF&').flatMap((row, i) => [row, frames(9, () => '\\pos(1,1)\\1c&HFF0000&')[i]])
  expect(mergeFrames(read(...rows), cfg, 25).map((l) => l.orig)).toEqual(['{\\pos(1,1)\\1c&H0000FF&}Sign', '{\\pos(1,1)\\1c&HFF0000&}Sign'])
})

test('long lines at two places are not a motion', () => {
  const row = (start: number, x: number): string => `Dialogue: 0,${formatTime(start)},${formatTime(start + 1000)},Default,,0,0,0,,{\\pos(${x},0)}Sign`
  expect(mergeFrames(read(row(1000, 0), row(2000, 500)), cfg, 25)).toHaveLength(2)
  expect(mergeFrames(read(row(1000, 0), row(2000, 0)), cfg, 25)).toHaveLength(1)
})

test('old alignment tags, repeated tags, an animated size and an animated clip', () => {
  const { head } = parseAss(ass())
  const sign = (tags: string): Line => read(`Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{${tags}}Sign`)[0]
  expect(['\\a6', '\\a10', '\\a1'].map((a) => alignmentOf(sign(a), head))).toEqual([8, 5, 1])
  expect(withAlignment(sign('\\a6\\b1'), 2).orig).toBe('{\\b1\\an2}Sign')
  expect(lookOf(sign('\\fs20\\fs50'), head).fontSize).toBe(50)
  expect(withLook(sign('\\fs20\\fs50'), head, { fontSize: 40 }).orig).toBe('{\\fs40}Sign')
  expect(withLook(sign('\\pos(1,2)\\t(0,500,\\fs60)'), head, { fontSize: 40 }).orig).toBe('{\\pos(1,2)\\fs40\\t(0,500,\\fs60)}Sign')
  expect(shiftSign(sign('\\pos(1,2)\\t(0,500,\\clip(1,2,3,4)\\fs60)'), head, { x: 10, y: 20 }).orig)
    .toBe('{\\pos(11,22)\\t(0,500,\\clip(11,22,13,24)\\fs60)}Sign')
})

test('a new line without text keeps its place', () => {
  expect(withPath(newLine({ end: 1000 }), { from: { x: 1, y: 2 }, to: null, times: [] }).text).toBe('{\\pos(1,2)}')
})

test('numbers can start with a point', () => {
  expect(numbers('(100,.5,-.25,3)')).toEqual([100, 0.5, -0.25, 3])
})

test('a replacement does not touch line breaks and tags', () => {
  expect(mapText('{\\an8}No\\Nnow\\hn', (part) => part.replaceAll('N', 'Н').replaceAll('n', 'н'))).toBe('{\\an8}Нo\\Nнow\\hн')
})
