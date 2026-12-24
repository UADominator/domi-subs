import { formatTime } from '../../../shared/time'
import { editor } from './editor'
import { player } from './player'
import { createStore } from './store'

export interface Message { from: 'user' | 'claude' | 'tool' | 'error'; text: string }
export interface ChatState { messages: Message[]; busy: boolean; session: string | null }

export const chat = createStore<ChatState>({ messages: [], busy: false, session: null })
/** Not sent yet. Outlives the chat panel, which closes when the user looks at another tab. */
export const draft = createStore({ text: '' })

const TOOL_LABELS: Record<string, string> = {
  get_state: 'Переглядає серію', get_lines: 'Читає рядки', search_lines: 'Шукає', set_translations: 'Перекладає',
  set_timing: 'Змінює час', get_glossary: 'Читає глосарій', set_terms: 'Доповнює глосарій', get_issues: 'Перевіряє'
}

function add(from: Message['from'], text: string): void {
  const { messages } = chat.get()
  const last = messages.at(-1)
  // Text comes in small parts. A repeated tool call adds nothing for the reader.
  if (from === 'claude' && last?.from === 'claude') {
    chat.set({ messages: [...messages.slice(0, -1), { from, text: last.text + text }] })
  } else if (!(from === 'tool' && last?.from === 'tool' && last.text === text)) {
    chat.set({ messages: [...messages, { from, text }] })
  }
}

window.api.onChat((e) => {
  if (e.type === 'session') chat.set({ session: e.id })
  else if (e.type === 'text') add('claude', e.text)
  else if (e.type === 'tool') add('tool', TOOL_LABELS[e.name] ?? e.name)
  else if (e.type === 'done') chat.set({ busy: false })
  else {
    // Claude Code deletes old conversations. The next message starts a new one.
    if (/no conversation found/i.test(e.message)) chat.set({ session: null })
    add('error', e.message)
  }
})

function editorContext(): string {
  const { doc, selected } = editor.get()
  const rows = doc.lines.flatMap((l, i) => (selected.has(l.id) ? [i + 1] : []))
  const list = rows.length > 1 && rows.at(-1)! - rows[0] === rows.length - 1 ? `${rows[0]}-${rows.at(-1)}` : rows.join(', ')
  return `[Editor: selected rows ${list || 'none'}; playhead ${formatTime(player.time())}]`
}

export function sendMessage(text: string): void {
  if (chat.get().busy || !text.trim()) return
  add('user', text.trim())
  chat.set({ busy: true })
  window.api.chatSend(`${text.trim()}\n\n${editorContext()}`, chat.get().session).catch((e: Error) => {
    add('error', e.message)
    chat.set({ busy: false })
  })
}

export const stopChat = (): void => { void window.api.chatStop() }
/** Waits for the end too: the tools of Claude work on the open document. */
export const endChat = (): Promise<void> => new Promise((resolve) => {
  if (!chat.get().busy) { resolve(); return }
  const off = chat.subscribe(() => { if (!chat.get().busy) { off(); resolve() } })
  stopChat()
})
export const newChat = (): void => chat.set({ messages: [], session: null })
