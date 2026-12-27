import { useEffect } from 'react'
import { Copy, Download, Ellipsis, FilePlus2, Play, PowerOff, Sparkles, Trash2, X } from 'lucide-react'
import type { SpeechModel } from '../../../shared/api'
import { AGENT_NAMES } from '../../../shared/settings'
import { formatTime } from '../../../shared/time'
import type { Transcript } from '../../../shared/transcripts'
import { chat } from '../state/chat'
import { clip } from '../state/clip'
import { layout } from '../state/layout'
import { attempt, fail } from '../state/notice'
import { player } from '../state/player'
import { project } from '../state/project'
import { useSettings } from '../state/settings'
import { addModel, askAbout, currentModel, downloadModel, refreshModels, removeModel, speech } from '../state/speech'
import { correctTranscript, removeTranscript, transcripts } from '../state/transcripts'
import { IconButton, Menu, MenuItem } from './ui'

const LANGUAGES = { '': 'Автоматично', ja: 'Японська', zh: 'Китайська' }
const ADD = 'Додати свою модель (.gguf, .bin)'
const downloadLabel = ({ name, size }: SpeechModel): string => `Завантажити ${name} (${(size / 1e9).toFixed(1).replace('.', ',')} ГБ)`

function Models() {
  const { models, running, isLoaded } = speech.use()
  const { speechLanguage } = layout.use()
  const ready = models.filter((m) => m.isReady)
  const current = currentModel()
  const offered = models.filter((m) => !m.isOwn && !m.isReady)
  if (!current) return (
    <div className="card">
      <p>Потрібна модель. Вона працює локально, звук нікуди не надсилається.</p>
      {offered.map((m, i) => <button key={m.id} className={i ? undefined : 'primary'} onClick={attempt(() => downloadModel(m.id))}><Download size={15} />{downloadLabel(m)}</button>)}
      <button onClick={attempt(addModel)}><FilePlus2 size={15} />{ADD}</button>
    </div>
  )
  return (
    <div className="bar speech-model">
      <select aria-label="Модель" data-tip="Модель" value={current.id} onChange={(e) => layout.set({ speechModel: e.target.value })}>
        {ready.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
      <select aria-label="Мова" data-tip="Мова" value={speechLanguage} onChange={(e) => layout.set({ speechLanguage: e.target.value as keyof typeof LANGUAGES })}>
        {Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </select>
      {isLoaded && <IconButton icon={PowerOff} label="Вивантажити модель із пам’яті" disabled={running > 0} onClick={attempt(window.api.unloadSpeech)} />}
      <Menu icon={Ellipsis} label="Моделі">
        {offered.map((m) => <MenuItem key={m.id} icon={Download} onClick={attempt(() => downloadModel(m.id))}>{downloadLabel(m)}</MenuItem>)}
        <MenuItem icon={FilePlus2} onClick={attempt(addModel)}>{ADD}</MenuItem>
        <MenuItem icon={Trash2} disabled={running > 0} onClick={attempt(() => removeModel(current))}>{current.isOwn ? 'Прибрати' : 'Видалити'} «{current.name}»</MenuItem>
      </Menu>
    </div>
  )
}

function Phrase({ item }: { item: Transcript }) {
  const { busy } = chat.use()
  const { agent } = useSettings()
  const { id, start, end, text } = item
  return (
    <div className="card">
      <div className="bar">
        <button data-tip="Виділити на таймлайні" onClick={() => { clip.set({ range: { start, end } }); player.seek(start) }}>{formatTime(start)}</button>
        <span className="space" />
        <IconButton icon={Play} label="Прослухати" onClick={() => player.playRange(start, end)} />
        <IconButton icon={Copy} label="Копіювати" onClick={attempt(() => navigator.clipboard.writeText(text))} />
        <button data-tip="Звірити переклад за допомогою ШІ" disabled={busy} onClick={() => askAbout(item)}><Sparkles size={16} />{AGENT_NAMES[agent.kind]}</button>
        <IconButton icon={X} label="Видалити" onClick={() => removeTranscript(id)} />
      </div>
      <textarea className="heard" aria-label="Розпізнаний текст" data-tip={item.edited ? 'Виправлено вручну' : item.model} rows={1} value={text} onChange={(e) => correctTranscript(id, e.target.value)} />
    </div>
  )
}

export function SpeechPanel() {
  const { items } = transcripts.use()
  const { video } = project.use()
  const { running } = speech.use()
  useEffect(() => { refreshModels().catch(fail) }, [])
  if (!video) return <p className="panel empty">Спочатку відкрийте відео</p>
  return (
    <div className="panel">
      <Models />
      {running > 0 && <small role="status">Розпізнавання…</small>}
      {items.map((t) => <Phrase key={t.id} item={t} />)}
      {!items.length && !running && currentModel() && <p className="empty">Виділіть фразу на таймлайні: Alt + перетягування</p>}
    </div>
  )
}
