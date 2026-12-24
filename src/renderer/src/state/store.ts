import { useSyncExternalStore } from 'react'

export interface Store<T> {
  get(): T
  set(patch: Partial<T>): void
  use(): T
  subscribe(listener: () => void): () => void
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial
  const listeners = new Set<() => void>()
  const get = (): T => state
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  return {
    get,
    subscribe,
    set(patch) { state = { ...state, ...patch }; listeners.forEach((f) => f()) },
    use: () => useSyncExternalStore(subscribe, get)
  }
}
