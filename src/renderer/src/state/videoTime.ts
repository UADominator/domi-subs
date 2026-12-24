import { useEffect, useState } from 'react'
import { player } from './player'

export function useVideoTime(): number {
  const [time, setTime] = useState(player.time())
  useEffect(() => {
    const el = player.el
    const update = (): void => setTime(player.time())
    const events = ['seeked', 'timeupdate', 'pause'] as const
    events.forEach((e) => el?.addEventListener(e, update))
    return () => events.forEach((e) => el?.removeEventListener(e, update))
  }, [])
  return time
}
