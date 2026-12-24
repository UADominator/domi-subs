import type { Group } from '../../../shared/signs'
import { isDrawing } from '../../../shared/tags'
import { isTyping } from './commands'
import { editor, groupOf, groups, select } from './editor'
import { layout } from './layout'
import { player } from './player'

const isOnScreen = (g: Group, now: number): boolean => now >= g.start && now < g.end
const activeGroup = (): Group | undefined => {
  const { active } = editor.get()
  return active === null ? undefined : groupOf(active)
}

/** Never takes the line away from a user who types, has selected several or has cleared the selection. */
function followPlayback(now: number): void {
  const current = activeGroup()
  if (editor.get().active === null || isTyping() || (current && isOnScreen(current, now)) || editor.get().selected.size > (current?.lines.length ?? 0)) return
  const next = groups().findLast((g) => isOnScreen(g, now) && !g.lines[0].comment && !isDrawing(g.lines[0].orig ?? g.lines[0].text))
  if (next) select(next.lines)
}

function onFrame(): void {
  const { el } = player
  if (!el || el.paused) { player.watched = null; return }
  const now = player.time()
  // One frame earlier: the paused picture still has the subtitle.
  const isPast = (end: number): boolean => now >= end - 1000 / player.fps
  if (player.stopAt !== null) {
    if (isPast(player.stopAt)) { player.stopAt = null; el.pause() }
    return
  }
  const { playMode, follow } = layout.get()
  const { watched } = player
  if (playMode !== 'free' && watched && isPast(watched.end) && now < watched.end + 1000) {
    if (playMode === 'loop') player.seekInto(watched.start)
    else { el.pause(); player.watched = null }
    return
  }
  if (follow) followPlayback(now)
  const current = activeGroup()
  // The last frame of a line does not count: the next start would stop at once.
  player.watched = current && isOnScreen(current, now) && !isPast(current.end) ? current : null
}

export function startPlayback(): void {
  const tick = (): void => { onFrame(); requestAnimationFrame(tick) }
  tick()
}
