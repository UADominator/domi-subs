import { expect, test } from 'vitest'
import { asOriginal, emptyDoc, idsOf, matrixIn, newLine, parseAss, plainText, serializeAss, withIds, withMatrix, withPlainText } from '../src/shared/document'
import { fitsFrame, fragmentFile, insertFragment, makeFragment, parseFragment } from '../src/shared/fragment'
import { getStyles, setStyle } from '../src/shared/styles'
import { visible } from '../src/shared/tags'
import { formatTime, parseTime } from '../src/shared/time'
import { pictureAt, readTrack, textAt } from '../src/shared/tracks'
import { ass } from './helpers'

const SOURCE = ass(
  'Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,Hello, {\\i1}Madoka{\\i0}!',
  'Comment: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,note',
  'Dialogue: 1,0:01:00.10,0:01:02.00,OP,,0,0,0,,{\\fad(1,2)}la la')
const strip = (s: string): string => s.replace(/^\uFEFF/, '').replace(/\r/g, '').trim()

test('a plain file survives a round trip', () => {
  expect(strip(serializeAss(parseAss(SOURCE)))).toBe(SOURCE.trim())
})

test('the working file keeps originals, statuses and segments, the clean one has none', () => {
  const doc = asOriginal(parseAss(SOURCE))
  doc.lines[0] = { ...withPlainText(doc.lines[0], 'Привіт, {1}Мадоко{2}!'), status: 'ok' }
  doc.segments.push({ name: 'Opening', start: 60000, end: 150000 })
  const back = parseAss(serializeAss(doc))
  expect(back.lines.map((l) => [l.text, l.orig, l.status])).toEqual(doc.lines.map((l) => [l.text, l.orig, l.status]))
  expect(back.lines[0].text).toBe('Привіт, {\\i1}Мадоко{\\i0}!')
  expect(back.segments).toEqual(doc.segments)
  const clean = serializeAss(doc, true)
  expect(clean).not.toMatch(/orig|segment/)
  expect(clean).toContain('{\\fad(1,2)}la la')
})

test('plain text hides the leading tags and keeps the inner ones, also when they move to the front', () => {
  const [line, , song] = asOriginal(parseAss(SOURCE)).lines
  const moved = withPlainText(line, '{1}Мадоко{2},\nпривіт')
  expect(moved.text).toBe('{\\i1}Мадоко{\\i0},\\Nпривіт')
  expect(plainText(moved)).toBe('{1}Мадоко{2},\nпривіт')
  expect(withPlainText(song, 'ля').text).toBe('{\\fad(1,2)}ля')
  expect(withPlainText(moved, '')).toMatchObject({ text: '', status: '' })
})

test('a file of this editor gets the colour matrix of the video once, other files stay as they are', () => {
  const saved = parseAss(serializeAss(emptyDoc()))
  const doc = withMatrix(saved, 'TV.601')
  expect(doc.head).toBe(saved.head.replace('Shadow: yes\n', 'Shadow: yes\nYCbCr Matrix: TV.601\n'))
  expect(withMatrix(parseAss(serializeAss(doc)), 'TV.709').head).toBe(doc.head)
  const other = parseAss(SOURCE)
  expect(withMatrix(other, 'TV.709')).toBe(other)
})

test('a head without a colour matrix means BT.601', () => {
  expect(['', '\nYCbCr Matrix: TV.709', '\nYCbCr Matrix: None'].map((line) => matrixIn(`[Script Info]${line}\n[Events]`))).toEqual(['TV.601', 'TV.709', null])
})

test('only None leaves the matrix to the video', () => {
  const read = (value: string): string | null => matrixIn(`[Script Info]\nYCbCr Matrix: ${value}\n[Events]`)
  expect(['PC.601', 'pc.709', 'TV.240M', 'PC.FCC', '', 'junk', 'none'].map(read)).toEqual(['PC.601', 'PC.709', 'TV.240M', 'PC.FCC', 'TV.601', 'TV.601', null])
})

test('time', () => {
  expect(parseTime('1:02:03.45')).toBe(3723450)
  expect(formatTime(3723450)).toBe('1:02:03.45')
  expect(formatTime(59999)).toBe('0:01:00.00')
})

test('style edit', () => {
  const head = setStyle(parseAss(SOURCE).head, 'OP', { fontname: 'Arial' })
  expect(getStyles(head)[1]).toMatchObject({ name: 'OP', fontname: 'Arial', fontsize: '30' })
})

test('a song fragment replaces the lines at its place and brings styles', () => {
  const from = parseAss(SOURCE)
  const song = { name: 'Opening', start: 60000, end: 150000 }
  const file = JSON.stringify(makeFragment(from, [from.lines[2]], 'OP 1', song))
  const target = parseAss(ass(
    'Dialogue: 0,0:00:10.00,0:00:11.00,Default,,0,0,0,,before',
    'Dialogue: 0,0:00:31.00,0:00:32.00,Default,,0,0,0,,old',
    'Dialogue: 0,0:03:00.00,0:03:01.00,Default,,0,0,0,,after').replace('Style: OP,Fancy,30,2\n', ''))
  const { doc } = insertFragment(target, parseFragment(file), 30000)
  expect(doc.lines.map((l) => visible(l.text))).toEqual(['before', 'la la', 'after'])
  expect(doc.lines[1].start).toBe(30100)
  expect(getStyles(doc.head).map((s) => s.name)).toEqual(['Default', 'OP'])
  expect(doc.segments).toEqual([{ name: 'Opening', start: 30000, end: 120000 }])
  expect(() => parseFragment('{"a":1}')).toThrow()
})

test('another track gives the text of the same moment, speech apart from signs', () => {
  const track = readTrack({ id: 'ja', label: 'ja', text: ass(
    'Dialogue: 0,0:00:01.10,0:00:02.40,Default,,0,0,0,,こんにちは',
    'Dialogue: 0,0:00:01.10,0:00:02.40,Default,,0,0,0,,{\\pos(1,2)}看板',
    'Dialogue: 0,0:00:02.45,0:00:09.00,Default,,0,0,0,,次') })
  expect(textAt(track, parseAss(SOURCE).lines[0])).toBe('こんにちは')
})

test('a line break typed among the tags does not split the row', () => {
  const doc = asOriginal(parseAss(SOURCE))
  doc.lines[0] = { ...doc.lines[0], text: 'а\nб' }
  expect(parseAss(serializeAss(doc)).lines[0].text).toBe('а\\Nб')
})

test('an untranslated line stays empty with any status, and a kept original stays a translation', () => {
  const doc = asOriginal(parseAss(SOURCE))
  doc.lines[0] = { ...doc.lines[0], status: 'doubt' }
  doc.lines[2] = { ...doc.lines[2], text: doc.lines[2].orig!, status: 'ai' }
  const back = parseAss(serializeAss(doc)).lines
  expect(back[0]).toMatchObject({ text: '', orig: doc.lines[0].orig, status: 'doubt' })
  expect(back[2]).toMatchObject({ text: doc.lines[2].orig, orig: doc.lines[2].orig, status: 'ai' })
})

test('a line without an original keeps its status, and the clean file does not show it', () => {
  const doc = parseAss(SOURCE)
  doc.lines[0] = { ...doc.lines[0], status: 'ok' }
  const back = parseAss(serializeAss(doc)).lines
  expect(back).toHaveLength(3)
  expect(back[0]).toMatchObject({ text: doc.lines[0].text, orig: null, status: 'ok' })
  expect(strip(serializeAss(doc, true))).toBe(SOURCE.trim())
})

test('a line without an original keeps its tags when its text is typed again or a placeholder breaks', () => {
  const [line] = parseAss(ass('Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an8\\pos(1,2)}Привіт, {\\i1}Мадоко{\\i0}!')).lines
  const cleared = withPlainText(line, '')
  expect(plainText(cleared)).toBe('')
  expect(withPlainText(cleared, 'Нове').text).toBe('{\\an8\\pos(1,2)}Нове')
  expect(visible(withPlainText(line, 'Привіт, {1Мадоко{2}!').text)).toBe('Привіт, Мадоко!')
})

test('the "Actor" field is the name', () => {
  const source = SOURCE.replace('Style, Name,', 'Style, Actor,').replace('Default,,0', 'Default,Homura,0')
  expect(parseAss(source).lines[0].name).toBe('Homura')
  expect(strip(serializeAss(parseAss(source)))).toBe(source.trim())
})

test('the picture of a line comes from the track of the line', () => {
  const track = (id: string, text: string) => readTrack({ id, label: id, text: ass(`Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,${text}`), pictures: [{ start: 1000, end: 2500, url: id, colorUrl: id, x: 0, y: 0, width: 1, height: 1, screenWidth: 1920, screenHeight: 1080 }] })
  const tracks = [track('ja', 'こんにちは'), track('en', 'Hello')]
  const [line] = asOriginal(parseAss(ass('Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,Hello'))).lines
  expect(pictureAt(tracks, line, 'en')?.url).toBe('en')
  expect(pictureAt(tracks, { ...line, orig: 'Hallo' }, 'en')?.url).toBe('en')
})

test('ids stay the same after the file opens again, unless the lines are different', () => {
  const doc = parseAss(SOURCE)
  const again = withIds(parseAss(SOURCE), idsOf(doc))!
  expect(again.lines.map((l) => l.id)).toEqual(doc.lines.map((l) => l.id))
  expect(newLine({}).id).toBeGreaterThan(Math.max(...again.lines.map((l) => l.id)))
  expect(withIds({ ...doc, lines: doc.lines.slice(1) }, idsOf(doc))).toBeNull()
  expect(withIds({ ...doc, lines: doc.lines.map((l) => ({ ...l, start: l.start + 10 })) }, idsOf(doc))).toBeNull()
  expect(withIds(doc, undefined)).toBeNull()
})

test('a song without a marked place is only added', () => {
  const from = parseAss(SOURCE)
  const song = makeFragment(from, [from.lines[2]], 'OP', { name: 'Opening', start: 60000, end: 150000 })
  const target = parseAss(ass('Dialogue: 0,0:00:31.00,0:00:32.00,Default,,0,0,0,,speech'))
  expect(insertFragment(target, song, 30000, false).doc.lines.map((l) => visible(l.text))).toEqual(['la la', 'speech'])
  expect(fitsFrame(target, song)).toBe(true)
  expect(fitsFrame(target, { ...song, width: 1280, height: 720 })).toBe(false)
})

test('names of fragments that give one file', () => {
  expect(fragmentFile('OP: 1?')).toBe('OP  1.subfrag')
  expect(fragmentFile('Opening. ')).toBe('Opening.subfrag')
})

test('a song replaces the lines of its mark, however long the fragment is', () => {
  const from = parseAss(SOURCE)
  const song = makeFragment(from, [from.lines[2]], 'OP', { name: 'Opening', start: 60000, end: 150000 })
  const target = parseAss(ass(
    'Dialogue: 0,0:00:31.00,0:00:32.00,Default,,0,0,0,,old',
    'Dialogue: 0,0:01:56.00,0:01:57.00,Default,,0,0,0,,speech',
    'Dialogue: 0,0:02:05.00,0:02:06.00,Default,,0,0,0,,late'))
  const insert = (end: number): string[] => insertFragment({ ...target, segments: [{ name: 'Opening', start: 30000, end }] }, song, 30000).doc.lines.map((l) => visible(l.text))
  expect(insert(115000)).toEqual(['la la', 'speech', 'late'])
  expect(insert(130000)).toEqual(['la la'])
})

test('the mark of a longer song does not cover the lines that stay after it', () => {
  const from = parseAss(SOURCE)
  const song = makeFragment(from, [from.lines[2]], 'OP', { name: 'Opening', start: 60000, end: 150000 })
  const target = parseAss(ass('Dialogue: 0,0:01:56.00,0:01:57.00,Default,,0,0,0,,speech'))
  const once = insertFragment({ ...target, segments: [{ name: 'Opening', start: 30000, end: 115000 }] }, song, 30000).doc
  expect(once.segments).toEqual([{ name: 'Opening', start: 30000, end: 116000 }])
  expect(insertFragment(once, song, 30000).doc.lines.map((l) => visible(l.text))).toEqual(['la la', 'speech'])
})

test('a song does not go around a line that stays between its lines', () => {
  const from = parseAss(ass(
    'Dialogue: 0,0:01:00.10,0:01:02.00,OP,,0,0,0,,first',
    'Dialogue: 0,0:02:28.00,0:02:29.00,OP,,0,0,0,,last'))
  const song = makeFragment(from, from.lines, 'OP', { name: 'Opening', start: 60000, end: 150000 })
  const target = parseAss(ass('Dialogue: 0,0:01:56.00,0:01:57.00,Default,,0,0,0,,speech'))
  const marked = (end: number) => ({ ...target, segments: [{ name: 'Opening', start: 30000, end }] })
  expect(() => insertFragment(marked(115000), song, 30000)).toThrow('0:01:56.00')
  expect(insertFragment(marked(120000), song, 30000).doc.lines.map((l) => visible(l.text))).toEqual(['first', 'last'])
})

test('a song that is only added does not move the mark', () => {
  const from = parseAss(SOURCE)
  const opening = { name: 'Opening', start: 60000, end: 150000 }
  const song = makeFragment(from, [from.lines[2]], 'OP', opening)
  expect(insertFragment({ ...from, segments: [opening] }, song, 1200000, false).doc.segments).toEqual([opening])
})

test('unusual line separators in a row do not drop it', () => {
  const doc = parseAss(SOURCE)
  doc.lines[0] = { ...doc.lines[0], text: 'a\u2028b' }
  expect(parseAss(serializeAss(doc)).lines[0].text).toBe('a\u2028b')
})
