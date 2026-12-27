import { beforeEach, expect, test, vi } from 'vitest'
import type { ChatEvent } from '../src/shared/api'
import { idsOf, parseAss } from '../src/shared/document'
import type { Agent } from '../src/shared/settings'
import { ass, settings } from './helpers'

const on = (): (() => void) => () => {}
const text = ass('Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Привіт')
let answer: (e: ChatEvent) => void = () => {}
let changeSettings: (s: typeof settings) => void = () => {}
const sent: (string | null)[] = []
/** From before the choice of agents. */
const oldChat = { messages: [{ from: 'user', text: 'Hi' }], busy: false, session: 'claude-b' }
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
vi.stubGlobal('window', {
  queryLocalFonts: async () => [],
  api: {
    settings: () => settings, onSettings: (f: typeof changeSettings) => { changeSettings = f; return () => {} }, onSettingsError: on, onSpellReady: on, onSpeechLoaded: on,
    onChat: (f: typeof answer) => { answer = f; return () => {} }, isBadWord: () => false, savedStyles: async () => [], library: async () => [],
    chatSend: async (_text: string, session: string | null) => { sent.push(session) },
    videoFor: async () => null, pick: async () => null, workPath: async (file: string) => file, readAss: async () => text, backup: async () => {},
    saveAss: async () => {}, saveProject: async () => {}, loadProject: async () => ({ ids: idsOf(parseAss(text)), chat: oldChat })
  }
})
const { chat, sendMessage } = await import('../src/renderer/src/state/chat')
const { open } = await import('../src/renderer/src/state/project')
const choose = (kind: Agent): void => changeSettings({ ...settings, agent: { kind, command: '' } })

beforeEach(() => {
  sent.length = 0
  chat.set({ messages: [], busy: false, session: null, agent: undefined })
})

test('an old chat of an episode belongs to Claude, whoever answered in the last episode', async () => {
  choose('codex')
  sendMessage('Hi')
  answer({ type: 'session', id: 'codex-a' })
  answer({ type: 'done' })
  choose('claude')
  await open(`b${settings.files.workSuffix}`)
  sendMessage('Hi')
  expect(sent).toEqual([null, 'claude-b'])
})

test('an agent that does not start leaves the chat of the other one', () => {
  choose('claude')
  sendMessage('Hi')
  answer({ type: 'session', id: 'claude-a' })
  answer({ type: 'done' })
  choose('custom')
  sendMessage('Hi')
  answer({ type: 'error', message: 'No command' })
  answer({ type: 'done' })
  choose('claude')
  sendMessage('Hi')
  expect(sent).toEqual([null, null, 'claude-a'])
})

test('the chat names the agent that got the message, not a newly chosen one', () => {
  choose('codex')
  sendMessage('Hi')
  choose('claude')
  expect(chat.get()).toMatchObject({ busy: true, asked: 'codex' })
})
