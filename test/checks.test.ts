import { expect, test } from 'vitest'
import { findIssues, misspelled, replaceWord } from '../src/shared/checks'
import { asOriginal, parseAss, withPlainText } from '../src/shared/document'
import { parseCsv, termInOriginal, toCsv } from '../src/shared/glossary'
import { segmentsFromChapters } from '../src/shared/segments'
import { knownPlaceholders } from '../src/shared/tags'
import { ass, settings } from './helpers'

const term = { en: 'Madoka', uk: 'Мадока', stem: 'мадок', note: '' }
const ctx = { terms: [term], maxCharsPerSecond: 20, isBadWord: () => false }
const line = asOriginal(parseAss(ass('Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,Hello, {\\i1}Madoka{\\i0}!'))).lines[0]
const issues = (text: string, patch = {}): string[] =>
  findIssues({ ...withPlainText(line, text), ...patch }, ctx, false).map((i) => i.text)

test('issues', () => {
  expect(issues('Привіт, {1}Мадоко{2}!')).toEqual([])
  expect(issues('Привіт, {1}Маріє{2}!')).toEqual(['За глосарієм: «Мадока»'])
  expect(issues('Привіт, Мадоко!')).toEqual(['Бракує тегів'])
  expect(issues('Привіт, {1}Мадоко{2}!', { end: 1100 })).toEqual(['Завелика швидкість читання'])
  expect(misspelled('Мадоко, превіт', [term], (w) => w !== 'привіт')).toEqual(['превіт'])
  expect(termInOriginal(term, 'Madokas')).toBe(false)
})

test('glossary file', () => {
  const terms = [{ en: 'a, "b"', uk: 'в', stem: '', note: 'x\ny' }]
  expect(parseCsv(toCsv(terms))).toEqual(terms)
})

test('songs from chapters, with and without names', () => {
  const chapter = (title: string, start: number, end: number) => ({ title, start, end })
  expect(segmentsFromChapters([chapter('Intro', 0, 75993), chapter('Opening', 75993, 165999), chapter('Ending', 1310100, 1400065)], settings.segments))
    .toEqual([{ name: 'Opening', start: 75993, end: 165999 }, { name: 'Ending', start: 1310100, end: 1400065 }])
  expect(segmentsFromChapters([chapter('1', 0, 44000), chapter('2', 44000, 134000), chapter('3', 134000, 1299000), chapter('5', 1299000, 1389000), chapter('6', 1389000, 1420800)], settings.segments)
    .map((s) => s.start)).toEqual([44000, 1299000])
})

test('ordinary words of a long term do not hide mistakes', () => {
  const place = { en: 'Hill Academy', uk: 'Академія на горі', stem: '', note: '' }
  const isBad = (w: string): boolean => !['академія', 'на', 'горі'].includes(w.toLowerCase())
  expect(misspelled('Академія на горі, наапис', [place], isBad)).toEqual(['наапис'])
  expect(misspelled('Канаме', [{ ...place, uk: 'Мадока Канаме' }], isBad)).toEqual([])
})

test('a term is found with any apostrophe', () => {
  expect(termInOriginal({ ...term, en: "Hell's Gate" }, 'The Hell’s Gate')).toBe(true)
})

test('a correction changes whole words, and a copied text has only the placeholders of its line', () => {
  expect(replaceWord('Привіт, віт', 'віт', 'вік')).toBe('Привіт, вік')
  expect(knownPlaceholders('Привіт, {1}ти{2}', 'Hi to you')).toBe('Привіт, ти')
  expect(knownPlaceholders('Привіт, {1}ти{2}', 'Hi {\\b1}you{\\b0}')).toBe('Привіт, {1}ти{2}')
})
