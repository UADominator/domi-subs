import type { Agent } from '../../../shared/settings'
import { formatTime } from '../../../shared/time'
import { clip } from './clip'
import { editor } from './editor'
import { loadLocalFonts } from './fonts'
import { player } from './player'
import { settings } from './settings'
import { createStore } from './store'

export interface Message { from: 'user' | 'claude' | 'tool' | 'error'; text: string }
export interface ChatState { messages: Message[]; busy: boolean; session: string | null; /** Owner of the session. */ agent?: string; /** Got the last message. */ asked?: Agent }

export const chat = createStore<ChatState>({ messages: [], busy: false, session: null })
/** Not sent yet. Outlives the chat panel, which closes when the user looks at another tab. */
export const draft = createStore({ text: '' })

const TOOL_LABELS: Record<string, string> = {
  get_state: 'Переглядає серію', get_lines: 'Читає рядки', search_lines: 'Шукає', set_translations: 'Перекладає',
  set_timing: 'Змінює час', get_glossary: 'Читає глосарій', set_terms: 'Доповнює глосарій', get_issues: 'Перевіряє',
  get_frame: 'Дивиться кадр', get_details: 'Читає теги', shift_rows: 'Змінює час', add_lines: 'Додає рядки', delete_lines: 'Видаляє рядки',
  edit_lines: 'Оформлює рядки', get_styles: 'Читає стилі', set_styles: 'Змінює стилі', get_fonts: 'Шукає шрифти', set_animation: 'Робить анімацію',
  get_colors: 'Бере колір із кадру', read_burned_text: 'Розпізнає текст на відео', transcribe_audio: 'Слухає фразу', get_transcripts: 'Читає розпізнане', add_shapes: 'Додає фігури', edit_shapes: 'Змінює фігури',
  add_background: 'Додає фон під текст',
  merge_frames: 'Об’єднує кадри', mark_segment: 'Позначає частину серії', unmark_segment: 'Прибирає позначку', list_fragments: 'Переглядає фрагменти',
  save_fragment: 'Зберігає фрагмент', insert_fragment: 'Вставляє фрагмент', delete_fragment: 'Видаляє фрагмент'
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

/** Agent of the last message. Owns the session only after its start: a failed agent must not end the chat of another one. */
let asked: string | undefined

window.api.onChat((e) => {
  if (e.type === 'session') chat.set({ session: e.id, agent: asked })
  else if (e.type === 'text') add('claude', e.text)
  else if (e.type === 'tool') add('tool', TOOL_LABELS[e.name] ?? e.name)
  else if (e.type === 'done') chat.set({ busy: false })
  else {
    // Claude Code deletes old conversations. The next message starts a new one.
    if (/no conversation found/i.test(e.message)) chat.set({ session: null })
    add('error', e.message)
  }
})

/** Another agent cannot continue the session. */
const agentKey = (): string => { const { kind, command } = settings().agent; return kind === 'custom' ? command : kind }

function editorContext(): string {
  const { doc, selected } = editor.get()
  const rows = doc.lines.flatMap((l, i) => (selected.has(l.id) ? [i + 1] : []))
  const list = rows.length > 1 && rows.at(-1)! - rows[0] === rows.length - 1 ? `${rows[0]}-${rows.at(-1)}` : rows.join(', ')
  const { range } = clip.get()
  const marked = range ? `; marked fragment ${formatTime(range.start)}-${formatTime(range.end)}` : ''
  return `[Editor: selected rows ${list || 'none'}; playhead ${formatTime(player.time())}${marked}]`
}

export function sendMessage(text: string): void {
  if (chat.get().busy || !text.trim()) return
  add('user', text.trim())
  asked = agentKey()
  // A chat from before the choice of agents belongs to Claude.
  const session = (chat.get().agent ?? 'claude') === asked ? chat.get().session : null
  chat.set({ busy: true, asked: settings().agent.kind })
  // The browser lists fonts only right after a click or a key, and Claude can ask later.
  loadLocalFonts().catch(() => {})
  window.api.chatSend(`${text.trim()}\n\n${editorContext()}`, session).catch((e: Error) => {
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
