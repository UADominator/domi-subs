import { beforeEach, expect, test, vi } from 'vitest'
import type { SpeechModel, SpeechOptions } from '../src/shared/api'
import { emptyDoc, parseAss, serializeAss } from '../src/shared/document'
import { type Transcript, withTranscript } from '../src/shared/transcripts'
import { ass, settings } from './helpers'

const on = (): (() => void) => () => {}
let models: SpeechModel[] = []
let heard = ''
let agrees = true
let meanwhile = (): void => {}
let prepare = (): void => {}
const asked: SpeechOptions[] = []
const saved: { heard?: Transcript[] }[] = []
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
vi.stubGlobal('confirm', () => agrees)
vi.stubGlobal('window', {
  api: {
    settings: () => settings, onSettings: on, onSettingsError: on, onSpellReady: on, onSpeechLoaded: on, onChat: on, isBadWord: () => false, savedStyles: async () => [], library: async () => [],
    videoFor: async () => null, pick: async () => null, workPath: async (file: string) => file, readAss: async () => serializeAss(emptyDoc()), backup: async () => {},
    saveAss: async () => {}, loadProject: async (path: string) => (path.startsWith('b') ? { heard: [{ id: 1, start: 0, end: 900, text: '前', model: 'M' }] } : null),
    saveProject: async (_: string, state: { heard?: Transcript[] }) => { saved.push(state) },
    speechModels: async () => models, transcribe: async (o: SpeechOptions) => { asked.push(o); meanwhile(); return heard },
    prepareSpeech: async () => { prepare(); return true }, chatSend: async () => {}
  }
})
const { callTool } = await import('../src/renderer/src/state/agent')
const { open, project, save } = await import('../src/renderer/src/state/project')
const { askAbout, recognize } = await import('../src/renderer/src/state/speech')
const { chat } = await import('../src/renderer/src/state/chat')
const { editor } = await import('../src/renderer/src/state/editor')
const { notice } = await import('../src/renderer/src/state/notice')
const { correctTranscript, transcripts } = await import('../src/renderer/src/state/transcripts')

const call = async (name: string, args: unknown): Promise<string> => (await callTool(name, args)).text
const phrase = (start: number, end: number, text: string): Omit<Transcript, 'id'> => ({ start, end, text, model: 'M' })

beforeEach(() => {
  asked.length = 0
  heard = '何か出た？'
  agrees = true
  meanwhile = prepare = () => {}
  models = [{ id: 'old', name: 'Old', isOwn: true, isReady: false, size: 0 }, { id: 'qwen', name: 'Qwen', isOwn: false, isReady: true, size: 0 }]
  transcripts.set({ items: [] })
  project.set({ path: 'x.ass', video: { path: 'x.mkv', duration: 100_000 } as never })
})

test('the same phrase with other edges is replaced, a phrase inside a longer one is not', () => {
  const two = withTranscript(withTranscript([], phrase(5000, 9000, 'b')), phrase(1000, 2000, 'a'))
  expect(two.map((t) => t.text)).toEqual(['a', 'b'])
  expect(withTranscript(two, phrase(4800, 9300, 'c')).map((t) => t.text)).toEqual(['a', 'c'])
  const inner = withTranscript(two, phrase(6000, 7000, 'c'))
  expect(inner.map((t) => t.text)).toEqual(['a', 'b', 'c'])
  expect(new Set(inner.map((t) => t.id)).size).toBe(3)
})

test('the agent listens with the model that is ready, and the user sees the result', async () => {
  expect(await call('transcribe_audio', { start: 1000, end: 2000 })).toBe('1000-2000: 何か出た？ (Qwen)')
  expect(asked).toEqual([{ video: 'x.mkv', start: 1000, end: 2000, model: 'qwen', language: '' }])
  expect(transcripts.get().items).toMatchObject([{ text: '何か出た？', model: 'Qwen' }])
  expect(await call('get_transcripts', { from: 0, to: 1500 })).toBe('1000-2000: 何か出た？ (Qwen)')
  expect(await call('get_transcripts', { from: 2000, to: 3000 })).toContain('Nothing')
  await expect(call('transcribe_audio', { start: 0, end: 60_001 })).rejects.toThrow('60 seconds')
})

test('the agent sees the ready models and can choose one', async () => {
  models.push({ id: 'aw', name: 'Anime Whisper', isOwn: false, isReady: true, size: 0 })
  expect(await call('get_state', {})).toContain('Speech models: Qwen (selected); Anime Whisper\n')
  expect(await call('transcribe_audio', { start: 1000, end: 2000, model: 'Anime Whisper' })).toBe('1000-2000: 何か出た？ (Anime Whisper)')
  expect(asked.map((o) => o.model)).toEqual(['aw'])
  await expect(call('transcribe_audio', { start: 1000, end: 2000, model: 'Old' })).rejects.toThrow('Є: Qwen (selected); Anime Whisper')
})

test('the agent does not replace a correction of the user', async () => {
  await call('transcribe_audio', { start: 1000, end: 2000 })
  correctTranscript(transcripts.get().items[0].id, '何か見た？')
  expect(await call('transcribe_audio', { start: 900, end: 2100 })).toBe('1000-2000: 何か見た？ (corrected by the user)')
  expect(asked).toHaveLength(1)
})

test('a correction made during the request stays', async () => {
  await call('transcribe_audio', { start: 1000, end: 2000 })
  meanwhile = () => correctTranscript(transcripts.get().items[0].id, '何か見た？')
  expect(await call('transcribe_audio', { start: 900, end: 2100 })).toBe('1000-2000: 何か見た？ (corrected by the user)')
  expect(transcripts.get().items).toMatchObject([{ text: '何か見た？' }])
})

test('the button asks before it replaces a correction', async () => {
  await recognize(1000, 2000)
  correctTranscript(transcripts.get().items[0].id, '何か見た？')
  agrees = false
  await recognize(900, 2100)
  expect(transcripts.get().items).toMatchObject([{ text: '何か見た？' }])
  expect(asked).toHaveLength(1)
  agrees = true
  await recognize(900, 2100)
  expect(transcripts.get().items).toMatchObject([{ start: 900, text: '何か出た？' }])
})

test('a phrase belongs to the episode that was open at the click', async () => {
  const openAnother = (): void => project.set({ path: 'y.ass', video: { path: 'y.mkv', duration: 100_000 } as never })
  prepare = openAnother
  await expect(recognize(1000, 2000)).rejects.toThrow('іншу серію')
  expect(asked.filter((o) => o.video !== 'x.mkv')).toEqual([])
  prepare = () => {}
  project.set({ path: 'x.ass', video: { path: 'x.mkv', duration: 100_000 } as never })
  meanwhile = openAnother
  await expect(recognize(1000, 2000)).rejects.toThrow('іншу серію')
  expect(transcripts.get().items).toEqual([])
  expect(notice.get().text).not.toContain('не знайдено')
})

test('the question for the agent names only rows that it can read', () => {
  const doc = editor.get().doc
  editor.set({ doc: parseAss(ass(
    'Dialogue: 0,0:00:01.00,0:00:01.04,OP,,0,0,0,,{\\pos(1,1)}Sign', 'Dialogue: 0,0:00:01.04,0:00:01.08,OP,,0,0,0,,{\\pos(2,2)}Sign',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\p1}m 0 0 l 1 1', 'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello'
  )) })
  chat.set({ messages: [], busy: false })
  askAbout({ id: 1, ...phrase(1000, 2000, 'a') })
  expect(chat.get().messages[0].text).toContain('№ 1, 4)')
  chat.set({ messages: [], busy: false })
  editor.set({ doc })
})

test('silence and a missing model leave the list as it is', async () => {
  heard = ''
  expect(await call('transcribe_audio', { start: 1000, end: 2000 })).toBe('No speech found there')
  models = []
  await expect(call('transcribe_audio', { start: 1000, end: 2000 })).rejects.toThrow('Немає моделі')
  expect(transcripts.get().items).toEqual([])
})

test('each episode keeps its own phrases', async () => {
  project.set({ path: null, video: null })
  await open('a.ass')
  transcripts.set({ items: withTranscript([], phrase(1000, 2000, 'a')) })
  await open('b.ass')
  expect(saved.at(-1)!.heard).toMatchObject([{ text: 'a' }])
  expect(transcripts.get().items).toMatchObject([{ text: '前' }])
  await save()
})
