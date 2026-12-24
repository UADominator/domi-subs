import { Plus, X } from 'lucide-react'
import type { Term } from '../../../shared/glossary'
import { project, setTerms } from '../state/project'
import { IconButton } from './ui'

const COLUMNS: Record<keyof Term, [title: string, help: string]> = {
  en: ['Оригінал', ''],
  uk: ['Переклад', ''],
  stem: ['Основа', 'Незмінна частина слова. Наприклад, «мадок» відповідає формам «Мадоку» і «Мадокою». Кілька варіантів розділяйте знаком |'],
  note: ['Примітка', '']
}
const KEYS = Object.keys(COLUMNS) as (keyof Term)[]

export function GlossaryPanel() {
  const { terms, video } = project.use()
  if (!video) return <p className="panel empty">Спочатку відкрийте відео</p>
  const change = (at: number, key: keyof Term, value: string): void =>
    setTerms(terms.map((t, i) => (i === at ? { ...t, [key]: value } : t)))
  // Text selected in the original becomes the new term.
  const add = (): void => setTerms([...terms, { en: getSelection()?.toString().trim() ?? '', uk: '', stem: '', note: '' }])
  return (
    <div className="panel">
      <div className="grid terms">
        {KEYS.map((k) => <small key={k} data-tip={COLUMNS[k][1]}>{COLUMNS[k][0]}{COLUMNS[k][1] && ' ⓘ'}</small>)}<span />
        {terms.map((t, i) => [
          ...KEYS.map((k) => <input key={`${i}${k}`} aria-label={COLUMNS[k][0]} value={t[k]} onChange={(e) => change(i, k, e.target.value)} />),
          <IconButton key={`${i}-remove`} icon={X} label="Видалити" onClick={() => setTerms(terms.filter((_, n) => n !== i))} />
        ])}
      </div>
      <button className="wide" onMouseDown={(e) => e.preventDefault()} onClick={add}><Plus size={15} />Додати термін</button>
    </div>
  )
}
