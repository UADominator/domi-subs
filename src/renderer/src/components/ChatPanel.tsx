import { useEffect, useRef } from 'react'
import { ListTodo, MessageSquarePlus, SendHorizontal, Square } from 'lucide-react'
import { AGENT_NAMES } from '../../../shared/settings'
import { chat, draft, newChat, sendMessage, stopChat } from '../state/chat'
import { useSettings } from '../state/settings'
import { IconButton, Menu, MenuItem } from './ui'

export function ChatPanel() {
  const { messages, busy, asked } = chat.use()
  const { claude, agent } = useSettings()
  const name = AGENT_NAMES[agent.kind]
  const { text } = draft.use()
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { void end.current?.scrollIntoView() }, [messages, busy])
  const send = (): void => {
    if (busy) return
    sendMessage(text)
    draft.set({ text: '' })
  }
  return (
    <div className="panel chat">
      <div className="messages">
        {messages.map((m, i) => m.text.trim() && <div key={i} className={`message ${m.from}`}>{m.text.trim()}</div>)}
        {busy && <div className="message tool">{AGENT_NAMES[asked ?? agent.kind]} працює…</div>}
        <div ref={end} />
      </div>
      <div className="compose">
        <textarea aria-label="Повідомлення" placeholder={agent.kind === 'custom' ? 'Повідомлення для агента' : `Повідомлення для ${name}`} value={text} onChange={(e) => draft.set({ text: e.target.value })}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey) { e.preventDefault(); send() } }} />
        <div className="bar">
          <Menu icon={ListTodo} label="Готові завдання" text="Завдання">
            {claude.prompts.map((p) => <MenuItem key={p.label} icon={SendHorizontal} disabled={busy} onClick={() => sendMessage(p.text)}>{p.label}</MenuItem>)}
          </Menu>
          <IconButton icon={MessageSquarePlus} label="Новий чат" onClick={newChat} disabled={busy || !messages.length} />
          <span className="space" />
          {busy ? <button onClick={stopChat}><Square size={14} />Зупинити</button>
            : <button className="primary" onClick={send} disabled={!text.trim()}><SendHorizontal size={15} />Надіслати</button>}
        </div>
      </div>
    </div>
  )
}
