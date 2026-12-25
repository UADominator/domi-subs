import { createStore } from './store'

export const notice = createStore<{ text: string; isError: boolean; action?: { label: string; run: () => void } }>({ text: '', isError: false })

const SHOW_MS = 5000
let timer: ReturnType<typeof setTimeout> | undefined

/** An error stays until the user closes it. */
export function notify(text: string, isError = false): void {
  clearTimeout(timer)
  notice.set({ text, isError, action: undefined })
  if (!isError) timer = setTimeout(() => notice.set({ text: '' }), SHOW_MS)
}

/** Stays until the user answers. */
export function offer(text: string, label: string, run: () => void): void {
  clearTimeout(timer)
  notice.set({ text, isError: false, action: { label, run } })
}

export function fail(e: unknown): void {
  const message = e instanceof Error ? e.message : String(e)
  notify(message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true)
}

/** An error of the action goes to the status bar. */
export const attempt = (action: () => unknown): (() => void) => () => {
  void (async () => action())().catch(fail)
}
