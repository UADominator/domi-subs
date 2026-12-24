import { type Line, plainText, shownText } from './document'
import { normalize, stemsOf, type Term, termInOriginal, termMissing } from './glossary'
import { isDrawing, keepsInnerTags, visible } from './tags'

export interface Issue { text: string; /** Misspelled words, for suggestions. */ words?: string[] }
export interface CheckContext { terms: Term[]; maxCharsPerSecond: number; isBadWord: (word: string) => boolean }

export function charsPerSecond(l: Line): number {
  const chars = visible(shownText(l)).replace(/\s/g, '').length
  const seconds = (l.end - l.start) / 1000
  return seconds > 0 ? chars / seconds : 0
}

const WORD = /[А-Яа-яЄєІіЇїҐґ]+(?:['’ʼ-][А-Яа-яЄєІіЇїҐґ]+)*/g

export function misspelled(text: string, terms: Term[], isBadWord: (w: string) => boolean): string[] {
  const isBad = (w: string): boolean => isBadWord(w.replace(/[’ʼ]/g, "'"))
  // An ordinary word of a long term, such as "на", is not the beginning of a name.
  const stems = terms.flatMap(stemsOf).flatMap((words) => (words.length > 1 ? words.filter(isBad) : words))
  const isKnown = (w: string): boolean => stems.some((s) => normalize(w).startsWith(s))
  return [...new Set(visible(text).match(WORD) ?? [])].filter((w) =>
    !isKnown(w) && isBad(w) && (!w.includes('-') || w.split('-').some(isBad)))
}

/** Whole words only, as the check finds them. */
export const replaceWord = (text: string, word: string, to: string): string => text.replace(WORD, (w) => (w === word ? to : w))

/** isSign: a frame-by-frame sign is read as a whole, so the speed of one frame means nothing. */
export function findIssues(l: Line, ctx: CheckContext, isSign: boolean): Issue[] {
  if (l.comment || !l.text || isDrawing(l.text)) return []
  const issues: Issue[] = []
  if (!isSign && charsPerSecond(l) > ctx.maxCharsPerSecond) issues.push({ text: 'Завелика швидкість читання' })
  // Text left as in the original (romaji, a logo) is a decision, not a mistake.
  if (l.orig !== null && l.text !== l.orig) {
    if (!keepsInnerTags(plainText(l), l.orig)) issues.push({ text: 'Бракує тегів' })
    for (const t of ctx.terms) {
      if (termInOriginal(t, l.orig) && termMissing(t, l.text)) issues.push({ text: `За глосарієм: «${t.uk}»` })
    }
  }
  const words = misspelled(l.text, ctx.terms, ctx.isBadWord)
  if (words.length) issues.push({ text: `Правопис: ${words.join(', ')}`, words })
  return issues
}
