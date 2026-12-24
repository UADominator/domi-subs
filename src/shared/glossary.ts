import { visible } from './tags'

export interface Term { en: string; uk: string; stem: string; note: string }

const HEADER = 'en,uk,stem,note'
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const normalize = (s: string): string => s.toLowerCase().replace(/[’ʼ`]/g, "'")

export const termInOriginal = (t: Term, original: string): boolean =>
  !!t.en.trim() &&
  new RegExp(`(?<![\\p{L}\\p{N}])${escape(normalize(t.en.trim()))}(?![\\p{L}\\p{N}])`, 'iu').test(normalize(visible(original)))

/** The stem finds inflected forms. "a|b" means any variant. All words of a variant must be present. */
export const stemsOf = (t: Term): string[][] =>
  normalize(t.stem || t.uk).split('|').map((v) => v.trim().split(/\s+/).filter(Boolean)).filter((v) => v.length)

export function termMissing(t: Term, translation: string): boolean {
  const text = normalize(visible(translation))
  const variants = stemsOf(t)
  return variants.length > 0 && !variants.some((words) => words.every((w) => text.includes(w)))
}

export function parseCsv(input: string): Term[] {
  const rows: string[][] = [[]]
  let cell = ''
  let quoted = false
  const endCell = (): void => { rows.at(-1)!.push(cell); cell = '' }
  const s = input.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') endCell()
    else if (c === '\n') { endCell(); rows.push([]) }
    else if (c !== '\r') cell += c
  }
  endCell()
  return rows.slice(1).filter((r) => r.some(Boolean))
    .map(([en = '', uk = '', stem = '', note = '']) => ({ en, uk, stem, note }))
}

export function toCsv(terms: Term[]): string {
  const quote = (s: string): string => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  const rows = terms.map((t) => [t.en, t.uk, t.stem, t.note].map(quote).join(','))
  return `\uFEFF${[HEADER, ...rows].join('\r\n')}\r\n`
}
