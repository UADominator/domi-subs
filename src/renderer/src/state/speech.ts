import type { SpeechModel } from '../../../shared/api'
import { isSamePhrase, overlaps, type Transcript, withTranscript } from '../../../shared/transcripts'
import { formatTime } from '../../../shared/time'
import { isArt, rows } from './agentRows'
import { sendMessage } from './chat'
import { layout, openTab } from './layout'
import { notify } from './notice'
import { project } from './project'
import { createStore } from './store'
import { transcripts } from './transcripts'

export const speech = createStore<{ models: SpeechModel[]; running: number; isLoaded: boolean }>({ models: [], running: 0, isLoaded: false })
window.api.onSpeechLoaded((isLoaded) => speech.set({ isLoaded }))

export async function refreshModels(): Promise<void> {
  speech.set({ models: await window.api.speechModels() })
}

export function currentModel(): SpeechModel | undefined {
  const ready = speech.get().models.filter((m) => m.isReady)
  return ready.find((m) => m.id === layout.get().speechModel) ?? ready[0]
}

export const readyModels = (): string =>
  speech.get().models.filter((m) => m.isReady).map((m) => m.name + (m.id === currentModel()?.id ? ' (selected)' : '')).join('; ') || 'none'

export async function downloadModel(id: string): Promise<void> {
  const isDone = await window.api.downloadSpeech(id)
  await refreshModels()
  if (!isDone) return
  layout.set({ speechModel: id })
  notify('Модель завантажено')
}

export async function addModel(): Promise<void> {
  const id = await window.api.addSpeechModel()
  await refreshModels()
  if (!id) return
  layout.set({ speechModel: id })
  notify('Модель додано')
}

export async function removeModel({ id, name, isOwn }: SpeechModel): Promise<void> {
  if (!confirm(isOwn ? `Прибрати «${name}» зі списку? Файли залишаться.` : `Видалити «${name}» з диска?`)) return
  await window.api.removeSpeechModel(id)
  await refreshModels()
}

/** null when nobody speaks there. "known" = the phrases at the time of the question: a later correction stays. */
export async function transcribe(start: number, end: number, { video } = project.get(), known = transcripts.get().items, name?: string): Promise<Transcript | null> {
  if (!video) throw new Error('Спочатку відкрийте відео')
  await refreshModels()
  const model = name === undefined ? currentModel() : speech.get().models.find((m) => m.isReady && m.name === name)
  if (!model) throw new Error(name === undefined ? 'Немає моделі. Додайте її у вкладці «Розпізнати».' : `Немає моделі «${name}». Є: ${readyModels()}`)
  speech.set({ running: speech.get().running + 1 })
  try {
    const text = await window.api.transcribe({ video: video.path, start, end, model: model.id, language: layout.get().speechLanguage })
    if (project.get().video?.path !== video.path) throw new Error('Фразу не збережено: відкрито іншу серію')
    const corrected = transcripts.get().items.find((t) => t.edited && !known.includes(t) && isSamePhrase(t, { start, end }))
    if (corrected) return corrected
    if (!text) return null
    const items = withTranscript(transcripts.get().items, { start, end, text, model: model.name })
    transcripts.set({ items })
    return items.find((t) => t.start === start && t.end === end)!
  } finally {
    speech.set({ running: speech.get().running - 1 })
  }
}

export async function recognize(start: number, end: number): Promise<void> {
  const opened = project.get()
  const { items } = transcripts.get()
  if (items.some((t) => t.edited && isSamePhrase(t, { start, end })) && !confirm('Замінити текст, виправлений вручну?')) return
  openTab('speech')
  await refreshModels()
  // The panel offers to get one.
  const model = currentModel()
  if (!model || !await window.api.prepareSpeech(model.id)) return
  if (!await transcribe(start, end, opened, items)) notify('Не розпізнано')
}

export function askAbout(t: Transcript): void {
  const numbers = rows().filter((r) => !isArt(r.line) && r.group.lines.some((l) => overlaps(l, t))).map((r) => r.number)
  openTab('chat')
  sendMessage(`«${t.text}» (${formatTime(t.start)}–${formatTime(t.end)}${numbers.length ? `, № ${numbers.join(', ')}` : ''}). ${numbers.length ? 'Звір переклад.' : 'Що тут сказано?'}`)
}
