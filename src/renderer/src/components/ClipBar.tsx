import { useState } from 'react'
import { AudioLines, Play, Scissors, X } from 'lucide-react'
import { serializeAss } from '../../../shared/document'
import { clip } from '../state/clip'
import { editor } from '../state/editor'
import { layout } from '../state/layout'
import { attempt, notify } from '../state/notice'
import { player } from '../state/player'
import { project } from '../state/project'
import { recognize, speech } from '../state/speech'
import { EncodingFields } from './ExportDialog'
import { IconButton, TimeInput } from './ui'

const FORMATS = [
  { vertical: false, title: 'Як у серії', note: 'Кадр без змін' },
  { vertical: true, title: 'Вертикальний 9:16', note: 'Розмитий фон зверху й знизу' }
]

/** Shown over the timeline while a part of it is marked. */
export function ClipBar() {
  const { range } = clip.use()
  const { video } = project.use()
  const { running } = speech.use()
  const [isOpen, setOpen] = useState(false)
  if (!range && isOpen) setOpen(false)
  if (!range || !video) return null
  return <>
    <div className="clip-bar">
      <span>{((range.end - range.start) / 1000).toFixed(1).replace('.', ',')} с</span>
      <IconButton icon={Play} label="Відтворити фрагмент" onClick={() => player.playRange(range.start, range.end)} />
      <button data-tip="Розпізнати фрагмент" disabled={running > 0} onClick={attempt(() => recognize(range.start, range.end))}><AudioLines size={14} />Розпізнати</button>
      <button data-tip="Зберегти фрагмент як відеокліп" onClick={() => setOpen(true)}><Scissors size={14} />Зберегти</button>
      <IconButton icon={X} label="Прибрати позначку" onClick={() => clip.set({ range: null })} />
    </div>
    {isOpen && <ClipDialog start={range.start} end={range.end} duration={video.duration} close={() => setOpen(false)} />}
  </>
}

function ClipDialog({ start, end, duration, close }: { start: number; end: number; duration: number; close: () => void }) {
  const { clip: choice } = layout.use()
  const { vertical, withSubtitles, encoder, quality } = choice
  const choose = (patch: Partial<typeof choice>): void => layout.set({ clip: { ...choice, ...patch } })
  const save = attempt(async () => {
    close()
    const out = await window.api.exportClip({
      video: project.get().video!.path, ass: withSubtitles ? serializeAss(editor.get().doc, true) : null, start, end, vertical, encoder, quality
    })
    if (out) notify(`Кліп збережено: ${out}`)
  })
  return (
    <div className="backdrop" onClick={close}>
      <div className="dialog" role="dialog" aria-label="Кліп" onClick={(e) => e.stopPropagation()}>
        <h2>Зберегти кліп</h2>
        <div className="bar">
          <TimeInput label="Початок" value={start} onChange={(ms) => { if (ms < end) clip.set({ range: { start: ms, end } }) }} />
          –
          <TimeInput label="Кінець" value={end} onChange={(ms) => { if (ms > start) clip.set({ range: { start, end: Math.min(ms, duration) } }) }} />
        </div>
        {FORMATS.map((f) => (
          <label key={f.title} className={`choice ${f.vertical === vertical ? 'on' : ''}`}>
            <input type="radio" name="format" checked={f.vertical === vertical} onChange={() => choose({ vertical: f.vertical })} />
            <span>{f.title}<small>{f.note}</small></span>
          </label>
        ))}
        <EncodingFields value={choice} onChange={choose} />
        <label><input type="checkbox" checked={withSubtitles} onChange={(e) => choose({ withSubtitles: e.target.checked })} /> Із субтитрами</label>
        <div className="bar end"><button onClick={close}>Скасувати</button><button className="primary" onClick={save}>Зберегти</button></div>
      </div>
    </div>
  )
}
