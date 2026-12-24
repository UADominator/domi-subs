import { useEffect, useState } from 'react'
import { getStyles, setStyle } from '../../../shared/styles'
import { edit, editor } from '../state/editor'

const FIELDS = { fontname: 'Шрифт', fontsize: 'Розмір' }

/** Keeps the text as typed: the document drops the space at its end, before the next word comes. */
function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft((old) => (old.trim() === value ? old : value)), [value])
  return <input data-document aria-label={label} value={draft} onChange={(e) => { setDraft(e.target.value); onChange(e.target.value) }} />
}

export function StylesPanel() {
  const { doc } = editor.use()
  return (
    <div className="panel">
      <div className="grid styles">
        <small>Стиль</small>{Object.values(FIELDS).map((f) => <small key={f}>{f}</small>)}
        {getStyles(doc.head).map((s) => [
          <span key={s.name} data-tip={s.name}>{s.name}</span>,
          ...Object.entries(FIELDS).map(([field, title]) => (
            <Field key={`${s.name}${field}`} label={`${title}: ${s.name}`} value={s[field]}
              onChange={(value) => edit((d) => ({ ...d, head: setStyle(d.head, s.name, { [field]: value }) }), `${field}${s.name}`)} />
          ))
        ])}
      </div>
    </div>
  )
}
