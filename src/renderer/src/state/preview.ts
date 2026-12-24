import type { Doc } from '../../../shared/document'
import { createStore } from './store'

/** What the video shows during a drag, before the change is made. */
export const preview = createStore<{ doc: Doc | null }>({ doc: null })
