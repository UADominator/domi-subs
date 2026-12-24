import { beforeEach, expect, test, vi } from 'vitest'
import type { FrameOptions } from '../src/shared/api'
import { type Line, parseAss } from '../src/shared/document'
import type { Fragment } from '../src/shared/fragment'
import { getStyles } from '../src/shared/styles'
import { visible } from '../src/shared/tags'
import { ass, settings } from './helpers'

/** The state modules read these while they load. */
let files: { file: string; fragment: Fragment }[] = []
const frames: FrameOptions[] = []
const on = (): (() => void) => () => {}
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
vi.stubGlobal('window', {
  queryLocalFonts: async () => [{ family: 'Arial' }, { family: 'Comic Sans MS' }],
  api: {
    settings: () => settings, onSettings: on, onSettingsError: on, onSpellReady: on, onChat: on, isBadWord: () => false,
    savedStyles: async () => [], library: async () => files,
    saveFragment: async (fragment: Fragment) => { const file = `${fragment.name}.subfrag`; files = [...files.filter((f) => f.file !== file), { file, fragment }] },
    deleteFragment: async (file: string) => { files = files.filter((f) => f.file !== file) },
    frame: async (o: FrameOptions) => { frames.push(o); return 'jpeg' }
  }
})
const { callTool } = await import('../src/renderer/src/state/agent')
const { editor, loadDoc, select, selectedLines, undo } = await import('../src/renderer/src/state/editor')
const { player } = await import('../src/renderer/src/state/player')
const { project } = await import('../src/renderer/src/state/project')

const lines = (): Line[] => editor.get().doc.lines
const call = async (name: string, args: unknown = {}): Promise<string> => (await callTool(name, args)).text
const row = (start: string, end: string, text: string): string => `Dialogue: 0,0:00:0${start},0:00:0${end},Default,,0,0,0,,${text}`

beforeEach(() => {
  files = []
  loadDoc(parseAss(ass(row('1.00', '2.00', 'One'), row('3.00', '4.00', '{\\pos(0,0)}Sign'), row('3.00', '4.00', '{\\pos(5,5)}Sign'), row('5.00', '6.00', 'Two'))))
  project.set({ path: 'x.ass', video: null })
})

test('timing changes a whole row, one line, or a range of rows', async () => {
  const [one, sign, layer, two] = lines()
  await call('set_timing', { items: [{ id: sign.id, start: 3500, end: 5000, scope: 'row' }, { id: two.id, start: 7000, end: 8000, scope: 'line' }] })
  expect(lines().map((l) => [l.start, l.end])).toEqual([[1000, 2000], [3500, 5000], [3500, 5000], [7000, 8000]])
  await call('shift_rows', { from: 2, to: 4, by: -500 })
  expect(lines().map((l) => l.start)).toEqual([1000, 3000, 3000, 6500])
  await expect(call('shift_rows', { from: 1, to: 1, by: -5000 })).rejects.toThrow('before the video')
  await expect(call('set_timing', { items: [{ id: one.id, start: 5, end: 5, scope: 'row' }] })).rejects.toThrow('after start')
  await call('set_timing', { items: [{ id: layer.id, start: 3000, end: 3300, scope: 'line' }] })
  expect(lines()[1].end).toBe(4500)
})

test('lines are added in order, deleted, and the selection of the user stays', async () => {
  const { active } = editor.get()
  await call('add_lines', { items: [{ start: 2500, end: 2900, text: 'New\\Nline', style: 'OP', layer: 1, name: '', tags: '\\an8', status: 'ai', orig: '看板' }] })
  expect(lines()[1]).toMatchObject({ start: 2500, style: 'OP', layer: '1', text: '{\\an8}New\\Nline', orig: '{\\an8}看板', status: 'ai' })
  expect(editor.get().active).toBe(active)
  await call('delete_lines', { ids: [lines()[1].id, lines()[2].id], scope: 'row' })
  expect(lines().map((l) => l.text)).toEqual(['One', 'Two'])
  undo()
  expect(lines()).toHaveLength(5)
})

test('a new style goes to the chosen rows', async () => {
  await call('set_styles', { items: [{ name: 'Sign', basedOn: 'OP', fields: { fontname: 'Comic Sans MS' } }] })
  await call('edit_lines', { items: [{ ids: [lines()[1].id], scope: 'row', style: 'Sign', tags: '{\\pos(1,2)\\blur3}' }] })
  expect(getStyles(editor.get().doc.head).at(-1)).toMatchObject({ name: 'Sign', fontname: 'Comic Sans MS', fontsize: '30' })
  expect(lines().map((l) => l.style)).toEqual(['Default', 'Sign', 'Sign', 'Default'])
  expect(lines()[2].text).toBe('{\\pos(1,2)\\blur3}Sign')
  await expect(call('edit_lines', { items: [{ ids: [lines()[0].id], scope: 'row', style: 'Missing' }] })).rejects.toThrow('No style')
  expect(await call('get_fonts', { query: 'comic' })).toContain('In Windows: Comic Sans MS')
})

test('an animation moves all layers of the sign', async () => {
  await call('set_animation', { id: lines()[1].id, points: [{ time: 3000, x: 100, y: 0 }, { time: 4000, x: 200, y: 0 }], fadeIn: 200 })
  expect(lines().slice(1, 3).map((l) => l.text)).toEqual(['{\\move(100,0,200,0)\\fad(200,0)}Sign', '{\\move(105,5,205,5)\\fad(200,0)}Sign'])
})

test('fragments are saved, inserted and deleted', async () => {
  const ids = [lines()[1].id]
  await call('save_fragment', { name: 'Logo', ids, replace: false })
  await expect(call('save_fragment', { name: 'logo', ids, replace: false })).rejects.toThrow('already exists')
  await call('insert_fragment', { name: 'Logo', at: 8000 })
  expect(lines().map((l) => l.start)).toEqual([1000, 3000, 3000, 5000, 8000, 8000])
  await call('mark_segment', { name: 'Opening', start: 0, end: 4500 })
  await call('save_fragment', { name: 'Song', segment: 'Opening', replace: false })
  expect(await call('insert_fragment', { name: 'Song' })).toContain('Replaced lines: 3')
  await call('delete_fragment', { name: 'Logo' })
  expect(await call('list_fragments')).toMatch(/^Song \| lines: 3 .*"Opening"/)
})

test('a frame comes with the chosen subtitles', async () => {
  project.set({ video: { path: 'x.mkv', duration: 9000, sourceTrack: null } as never })
  player.el = { videoWidth: 1920, videoHeight: 1080, currentTime: 0 } as HTMLVideoElement
  const [line] = lines()
  editor.set({ doc: { ...editor.get().doc, lines: [{ ...line, orig: 'Original', text: 'Переклад' }] } })
  expect(await callTool('get_frame', { time: 1500, subtitles: 'original' })).toMatchObject({ image: 'jpeg' })
  await callTool('get_frame', { time: 1500, subtitles: 'translation' })
  await callTool('get_frame', { time: 1500, subtitles: 'none' })
  expect(frames.map((f) => [f.width, f.height, /Original|Переклад/.exec(f.ass ?? '')?.[0]])).toEqual([[1280, 720, 'Original'], [1280, 720, 'Переклад'], [1280, 720, undefined]])
  await expect(call('get_frame', { time: 9500, subtitles: 'none' })).rejects.toThrow('ends at')
})

const added = { start: 7000, end: 8000, style: 'Default', layer: 0, name: '', tags: '', status: 'ai' }

test('added lines with one start keep their order', async () => {
  await call('add_lines', { items: [{ ...added, text: 'Back' }, { ...added, text: 'Front' }] })
  expect(lines().slice(-2).map((l) => l.text)).toEqual(['Back', 'Front'])
})

test('added lines hold no raw line breaks, and are long enough to show', async () => {
  await call('add_lines', { items: [{ ...added, text: 'a\u2028b\rc', name: 'x\u2029y' }] })
  expect(lines().at(-1)).toMatchObject({ text: 'a\\Nb\\Nc', name: 'x y' })
  await expect(call('add_lines', { items: [{ ...added, text: 'a', tags: '\\an8\u2028' + '\\b1' }] })).rejects.toThrow('Wrong tags')
  await expect(call('add_lines', { items: [{ ...added, text: 'a', start: 1001, end: 1004 }] })).rejects.toThrow('10 ms')
  await expect(call('set_timing', { items: [{ id: lines()[0].id, start: 1001, end: 1004, scope: 'row' }] })).rejects.toThrow('10 ms')
})

test('the selected sign stays selected with all its new parts', async () => {
  const [, sign, layer] = lines()
  const points = [{ time: 3000, x: 0 }, { time: 3500, x: 50 }, { time: 4000, x: 0 }]
  select([sign, layer])
  await call('set_animation', { id: sign.id, points })
  expect(selectedLines()).toEqual(lines().slice(1, 5))
  expect(editor.get().active).toBe(sign.id)
  undo()
  select([layer])
  await call('set_animation', { id: sign.id, points })
  expect(selectedLines().map((l) => l.text)).toEqual(['{\\move(5,5,55,5)}Sign', '{\\move(55,5,5,5)}Sign'])
})

test('a fade that does not fit into its part is refused', async () => {
  const points = [{ time: 3000, x: 0 }, { time: 3200, x: 50 }, { time: 4000, x: 0 }]
  await expect(call('set_animation', { id: lines()[1].id, points, fadeIn: 600 })).rejects.toThrow('fade')
  await call('set_animation', { id: lines()[1].id, points, fadeIn: 200, fadeOut: 600 })
  expect(lines()).toHaveLength(6)
})

test('when the active frame is gone, the line at its place is selected', async () => {
  const frame = (i: number): string => row(`3.${i}0`, `3.${i + 1}0`, `{\\pos(${i * 10},0)}Move`)
  loadDoc(parseAss(ass(row('1.00', '2.00', 'One'), ...[0, 1, 2, 3, 4, 5].map(frame), row('5.00', '6.00', 'Two'), row('6.00', '7.00', 'Three'), row('7.00', '8.00', 'Four'))))
  select([lines()[5]])
  await call('merge_frames', { id: lines()[1].id })
  expect(selectedLines().map((l) => visible(l.text))).toEqual(['Move'])
  undo()
  select([lines()[5]])
  await call('delete_lines', { ids: [lines()[1].id], scope: 'row' })
  expect(selectedLines().map((l) => l.text)).toEqual(['Two'])
})

test('a fragment that cannot be saved does not remove the old one', async () => {
  const ids = [lines()[1].id]
  await call('save_fragment', { name: 'Logo', ids, replace: false })
  const save = vi.spyOn(window.api, 'saveFragment').mockRejectedValueOnce(new Error('disk full'))
  await expect(call('save_fragment', { name: 'Logo', ids: [lines()[0].id], replace: true })).rejects.toThrow('disk full')
  save.mockRestore()
  expect(files.map((f) => f.fragment.lines.length)).toEqual([2])
  files[0].file = 'renamed.subfrag'
  await call('save_fragment', { name: 'Logo', ids: [lines()[0].id], replace: true })
  expect(files.map((f) => [f.file, f.fragment.lines.length])).toEqual([['Logo.subfrag', 1]])
})

test('two fragments with one name are not guessed between', async () => {
  const ids = [lines()[1].id]
  await call('save_fragment', { name: 'Logo', ids, replace: false })
  files.push({ ...files[0], file: 'copy.subfrag' })
  await expect(call('save_fragment', { name: 'Logo', ids, replace: true })).rejects.toThrow('copy.subfrag')
  await expect(call('delete_fragment', { name: 'Logo' })).rejects.toThrow('copy.subfrag')
  expect(files).toHaveLength(2)
})
