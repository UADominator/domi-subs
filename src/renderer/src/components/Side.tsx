import { type ComponentType } from 'react'
import { layout, type Tab } from '../state/layout'
import { ChatPanel } from './ChatPanel'
import { EpisodesPanel } from './EpisodesPanel'
import { FragmentsPanel } from './FragmentsPanel'
import { GlossaryPanel } from './GlossaryPanel'
import { SignPanel } from './SignPanel'
import { StylesPanel } from './StylesPanel'

const TABS: Record<Tab, [title: string, panel: ComponentType]> = {
  episodes: ['Серії', EpisodesPanel],
  chat: ['Чат', ChatPanel],
  glossary: ['Глосарій', GlossaryPanel],
  fragments: ['Фрагменти', FragmentsPanel],
  signs: ['Написи', SignPanel],
  styles: ['Стилі', StylesPanel]
}

export function Side() {
  const { tab } = layout.use()
  const Panel = TABS[tab][1]
  return (
    <aside>
      <div className="tabs" role="tablist">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={t === tab} className={t === tab ? 'on' : ''} onClick={() => layout.set({ tab: t })}>{TABS[t][0]}</button>
        ))}
      </div>
      <Panel />
    </aside>
  )
}
