import { expect, test, vi } from 'vitest'
import { parseAss } from '../src/shared/document'
import { drawShape, isShape, readShape } from '../src/shared/shapes'
import { settings } from './helpers'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
vi.stubGlobal('window', { api: { settings: () => settings, onSettings: () => {}, onSettingsError: () => {}, onChat: () => {}, onSpellReady: () => {}, savedStyles: async () => [], library: async () => [] } })
// Each letter is 40 px wide at a font size of 100.
vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({
  measureText: (text: string) => ({ width: text.length * 40, fontBoundingBoxAscent: 80, fontBoundingBoxDescent: 20 })
}) }) })
const { addLine, editor, loadDoc, select } = await import('../src/renderer/src/state/editor')
const { addBackground, addShape } = await import('../src/renderer/src/state/shapes')
const { player } = await import('../src/renderer/src/state/player')
const { layout } = await import('../src/renderer/src/state/layout')
const { COMMANDS, setMode } = await import('../src/renderer/src/state/commands')

const file = (...texts: string[]): string => `[Script Info]
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, ScaleX, ScaleY, Alignment
Style: Main,Arial,100,80,100,5
Style: Sign,Arial,100,100,100,5

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${texts.map((t) => `Dialogue: 1,0:00:01.00,0:00:03.00,Main,,0,0,0,,${t}`).join('\n')}
`
const added = () => { const { doc, active } = editor.get(); return doc.lines.find((l) => l.id === active)! }

test('a new line has a style of the file', () => {
  loadDoc(parseAss(file('Text')))
  select([])
  addLine()
  expect(added().style).toBe('Main')
})

test('the scale of the text style does not change a new shape', () => {
  loadDoc(parseAss(file('{\\pos(500,500)}Ten chars.')))
  const { head } = editor.get().doc
  addBackground()
  // 10 letters of 40 px at 80%, and 0.4 of the font size on both sides.
  expect(readShape(added(), head)?.width).toBe(400)
  addShape('rect')
  expect(readShape(added(), head)).toMatchObject({ width: 576, height: 216 })
})

test('the background goes behind the selected sign of two equal ones', () => {
  loadDoc(parseAss(file('{\\pos(500,500)}Text', '{\\pos(900,800)}Text')))
  select([editor.get().doc.lines[1]])
  addBackground()
  expect(readShape(added(), editor.get().doc.head)?.center).toEqual({ x: 900, y: 800 })
})

test('the background lies over a cover that starts with the text', () => {
  loadDoc(parseAss(file(`{\\an7\\pos(500,500)\\p1}${drawShape('rect', 900, 300)}`, '{\\pos(500,500)}Text')))
  const [cover, text] = editor.get().doc.lines
  select([text])
  addBackground()
  const { lines } = editor.get().doc
  expect(lines.filter((l) => l.layer === '1' && isShape(l)).map((l) => l.id)).toEqual([cover.id, added().id])
  expect(lines.find((l) => l.id === text.id)!.layer).toBe('2')
})

test('the loop mode goes past the end of a replay', () => {
  player.playRange(0, 1000)
  setMode('stop')
  expect(player.stopAt).toBe(1000)
  setMode('loop')
  expect(player.stopAt).toBeNull()
  expect(layout.get().playMode).toBe('loop')
})

test('the end of a replay does not stop the playback after the mode is turned off', () => {
  setMode('stop')
  player.playRange(0, 1000)
  setMode('free')
  expect(player.stopAt).toBeNull()
})

test('the replay key goes to the start of the line and does not play or stop the video', () => {
  const old = player.el
  const play = vi.fn()
  player.el = { currentTime: 2.5, paused: true, play } as unknown as HTMLVideoElement
  loadDoc(parseAss(file('Text')))
  select(editor.get().doc.lines)
  COMMANDS.replay()
  expect(player.time()).toBeCloseTo(1000 + 1000 / player.fps)
  expect(play).not.toHaveBeenCalled()
  expect(player.stopAt).toBeNull()
  player.el = old
})

test('a new line starts with the frame on screen, not in the middle of it', () => {
  const old = { el: player.el, fps: player.fps }
  player.fps = 24
  // Frame 31 is on screen from 1291.7 ms.
  player.el = { currentTime: 1.324888 } as HTMLVideoElement
  expect(player.frameStart()).toBe(1290)
  // A seek to the start of a frame can land a little before it.
  player.el = { currentTime: 1.2916 } as HTMLVideoElement
  expect(player.frameStart()).toBe(1290)
  Object.assign(player, old)
})
