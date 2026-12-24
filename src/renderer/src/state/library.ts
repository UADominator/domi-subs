import type { LibraryItem } from '../../../shared/api'
import { createStore } from './store'

export const library = createStore<{ items: LibraryItem[] }>({ items: [] })

export async function refreshLibrary(): Promise<LibraryItem[]> {
  const items = await window.api.library()
  library.set({ items })
  return items
}
