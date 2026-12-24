import { expect, test } from 'vitest'
import { parseAss } from '../src/shared/document'
import { readFontNames } from '../src/shared/fontNames'
import { addStyle, applySaved, changeStyle, freeName, getStyles, opacityOf, renameStyle, toHex, withHex } from '../src/shared/styles'
import { ass } from './helpers'

const doc = parseAss(ass(
  'Dialogue: 0,0:00:01.00,0:00:02.00,OP,,0,0,0,,{\\rOP}la{\\rOP2}{\\i1\\rOP}la',
  'Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,text'))

test('colours change without their transparency', () => {
  expect(toHex('&H80563412')).toBe('#123456')
  expect(toHex('&H0000FF')).toBe('#FF0000')
  expect(toHex('255')).toBe('#FF0000')
  expect(withHex('&H80563412', '#ff0001')).toBe('&H800100FF')
  expect([opacityOf('&H00FFFFFF'), opacityOf('&HFF000000')]).toEqual([1, 0])
})

test('a renamed style keeps its lines and tags', () => {
  const next = renameStyle(doc, 'OP', 'Opening')
  expect(getStyles(next.head).map((s) => s.name)).toEqual(['Default', 'Opening'])
  expect(next.lines.map((l) => l.style)).toEqual(['Opening', 'Default'])
  expect(next.lines[0].text).toBe('{\\rOpening}la{\\rOP2}{\\i1\\rOpening}la')
})

test('a new style takes missing fields from the first one', () => {
  const styles = getStyles(addStyle(doc.head, { name: freeName('OP', ['OP', 'OP 2']), fontname: 'New' }))
  expect(styles.at(-1)).toEqual({ name: 'OP 3', fontname: 'New', fontsize: '20', alignment: '2' })
})

test('a saved style fits the frame, and replaces the one with its name', () => {
  const saved = (name: string) => ({ folder: 'x', height: 720, style: { name, fontname: 'Saved', fontsize: '40', alignment: '8' } })
  const head = [saved('OP'), saved('Sign')].reduce(applySaved, doc.head)
  expect(getStyles(head).map((s) => [s.name, s.fontname, s.fontsize, s.alignment])).toEqual([
    ['Default', 'Arial', '20', '2'], ['OP', 'Saved', '60', '8'], ['Sign', 'Saved', '60', '8']
  ])
})

/** Only a table of names. */
function font(names: [id: number, text: string][]): ArrayBuffer {
  const texts = names.map(([, t]) => Buffer.from(t, 'utf16le').swap16())
  const table = Buffer.alloc(6 + names.length * 12)
  table.writeUInt16BE(names.length, 2)
  table.writeUInt16BE(table.length, 4)
  names.forEach(([id], i) => {
    const at = 6 + i * 12
    table.writeUInt16BE(3, at)
    table.writeUInt16BE(id, at + 6)
    table.writeUInt16BE(texts[i].length, at + 8)
    table.writeUInt16BE(texts.slice(0, i).reduce((n, t) => n + t.length, 0), at + 10)
  })
  const start = Buffer.alloc(28)
  start.write('OTTO', 0)
  start.writeUInt16BE(1, 4)
  start.write('name', 12)
  start.writeUInt32BE(28, 20)
  return new Uint8Array(Buffer.concat([start, table, ...texts])).buffer
}

test('the names of an embedded font are read', () => {
  expect(readFontNames(font([[1, 'Шрифт'], [2, 'Bold Italic'], [4, 'Шрифт Bold']])))
    .toEqual({ names: ['Шрифт', 'Шрифт Bold'], bold: true, italic: true })
  expect(readFontNames(font([[1, 'Font']]).slice(0, 40))).toBeNull()
  expect(readFontNames(new TextEncoder().encode('not a font').buffer)).toBeNull()
})

test('a style is created as a copy and changed by its fields, and wrong values are refused', () => {
  const head = changeStyle(doc.head, 'Sign', { Fontname: 'Comic', fontsize: '44' }, 'OP')
  expect(getStyles(changeStyle(head, 'Sign', { alignment: '8' })).at(-1)).toEqual({ name: 'Sign', fontname: 'Comic', fontsize: '44', alignment: '8' })
  expect(() => changeStyle(head, 'Sign', { fontsize: 'big' })).toThrow('Wrong value')
  expect(() => changeStyle(head, 'Sign', { alignment: '10' })).toThrow('Wrong value')
  expect(() => changeStyle(head, 'Sign', { colour: '1' })).toThrow('No field')
  expect(() => changeStyle(head, 'New', {}, 'Missing')).toThrow('No style')
  expect(() => changeStyle(head, 'a,b', {})).toThrow('style name')
})
