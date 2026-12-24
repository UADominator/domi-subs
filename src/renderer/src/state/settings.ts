import type { Settings } from '../../../shared/settings'
import { notify } from './notice'
import { createStore } from './store'

const store = createStore<{ value: Settings }>({ value: window.api.settings() })
window.api.onSettings((value) => store.set({ value }))
window.api.onSettingsError((message) => notify(message, true))

export const settings = (): Settings => store.get().value
export const useSettings = (): Settings => store.use().value
