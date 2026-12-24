const MODIFIERS = /^(Control|Alt|Shift|Meta)/

/** "Ctrl+Shift+S". Key positions: the shortcuts work in the Ukrainian layout too. null for a modifier alone. */
export function keyName(e: KeyboardEvent): string | null {
  if (MODIFIERS.test(e.code) || !e.code) return null
  const key = e.code.replace(/^(Key|Digit|Arrow)/, '').replace(/^NumpadEnter$/, 'Enter')
  return `${e.ctrlKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${key}`
}

/** Without a modifier, a key types a letter in a text field. */
export const hasModifier = (e: KeyboardEvent): boolean => e.ctrlKey || e.altKey || /^F\d+$/.test(e.code)

const SHOWN: Record<string, string> = { Up: '↑', Down: '↓', Left: '←', Right: '→', Space: 'Пробіл' }
export const keyLabel = (name: string): string => name.split('+').map((k) => SHOWN[k] ?? k).join('+')
