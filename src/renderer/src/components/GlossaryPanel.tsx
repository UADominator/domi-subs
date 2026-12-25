import { Plus, X } from 'lucide-react'
import type { Term } from '../../../shared/glossary'
import { project, setTerms } from '../state/project'
import { IconButton } from './ui'

const FIELDS: Record<keyof Term, [title: string, help: string]> = {
  en: ['Оригінал', ''],
  uk: ['Переклад', ''],
  stem: ['Основа', 'Незмінна частина слова. Наприклад, «мадок» відповідає формам «Мадоку» і «Мадокою». Кілька варіантів розділяйте знаком |'],
  note: ['Примітка', '']
}

export function GlossaryPanel() {
  const { terms, video } = project.use()
  if (!video) return <p className="panel empty">Спочатку відкрийте відео</p>
  const change = (at: number, key: keyof Term, value: string): void =>
    setTerms(terms.map((t, i) => (i === at ? { ...t, [key]: value } : t)))
  // Text selected in the original becomes the new term.
  const add = (): void => setTerms([...terms, { en: getSelection()?.toString().trim() ?? '', uk: '', stem: '', note: '' }])
  const field = (t: Term, at: number, key: keyof Term) => {
    const [title, help] = FIELDS[key]
    const props = { 'aria-label': title, value: t[key] }
    return <label key={key} className={key} data-tip={help || undefined}><small>{title}{help && ' ⓘ'}</small>
      {key === 'note'
        // The agent reads each term as one row.
        ? <textarea {...props} rows={1} onChange={({ target }) => {
          const { value, selectionEnd } = target
          if (value.includes('\n')) {
            target.value = value.replace(/\n/g, ' ')
            // A new value moves the caret to the end.
            target.setSelectionRange(selectionEnd, selectionEnd)
          }
          change(at, key, target.value)
        }} />
        : <input {...props} onChange={(e) => change(at, key, e.target.value)} />}
    </label>
  }
  return (
    <div className="panel">
      {terms.map((t, i) => (
        <div key={i} className="card term">
          {(Object.keys(FIELDS) as (keyof Term)[]).map((key) => field(t, i, key))}
          <IconButton icon={X} label="Видалити" onClick={() => setTerms(terms.filter((_, n) => n !== i))} />
        </div>
      ))}
      <button className="wide" onMouseDown={(e) => e.preventDefault()} onClick={add}><Plus size={15} />Додати термін</button>
    </div>
  )
}
