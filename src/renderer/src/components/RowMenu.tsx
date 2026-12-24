import { useEffect, useLayoutEffect, useRef } from 'react'
import { Check, CircleHelp, Clipboard, ClipboardPaste, CopyCheck, Plus, Repeat, Sparkles, Trash2 } from 'lucide-react'
import { sendMessage } from '../state/chat'
import { COMMANDS, copyLines, pasteLines } from '../state/commands'
import { addLine, keepOriginal, setStatus } from '../state/editor'
import { layout } from '../state/layout'
import { settings } from '../state/settings'
import { MenuItem } from './ui'

export function RowMenu({ x, y, close }: { x: number; y: number; close: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const { width, height } = box.current!.getBoundingClientRect()
    box.current!.style.left = `${Math.min(x, innerWidth - width - 8)}px`
    box.current!.style.top = `${Math.min(y, innerHeight - height - 8)}px`
  }, [x, y])
  useEffect(() => {
    const onDown = (e: Event): void => { if (!box.current?.contains(e.target as Node)) close() }
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') close() }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('wheel', onDown)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('pointerdown', onDown); window.removeEventListener('wheel', onDown); window.removeEventListener('keydown', onKey) }
  }, [close])
  const translate = (): void => { layout.set({ tab: 'chat' }); sendMessage(settings().claude.translateSelected) }
  return (
    <div ref={box} className="popup floating" onClick={close}>
      <MenuItem icon={Repeat} onClick={COMMANDS.replay}>Відтворити</MenuItem>
      <MenuItem icon={Sparkles} onClick={translate}>Перекласти за допомогою Claude</MenuItem>
      <hr />
      <MenuItem icon={Check} onClick={() => setStatus('ok')}>Готово</MenuItem>
      <MenuItem icon={CircleHelp} onClick={COMMANDS.doubt}>Сумнівно</MenuItem>
      <MenuItem icon={CopyCheck} onClick={keepOriginal}>Залишити як в оригіналі</MenuItem>
      <hr />
      <MenuItem icon={Clipboard} onClick={copyLines}>Копіювати</MenuItem>
      <MenuItem icon={ClipboardPaste} onClick={pasteLines}>Вставити</MenuItem>
      <MenuItem icon={Plus} onClick={addLine}>Новий рядок</MenuItem>
      <MenuItem icon={Trash2} onClick={COMMANDS.delete}>Видалити</MenuItem>
    </div>
  )
}
