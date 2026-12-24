/** Places things that sound at the same time one under another. */
export interface Lane { /** From the top, starting at 0. */ index: number; /** Lanes in this crowded part. 1 = nothing overlaps. */ count: number }

/** Neighbour lines often overlap by a frame: no reason to make them smaller. */
const TOLERANCE_MS = 50

export function layLanes<T extends { start: number; end: number }>(items: T[]): Map<T, Lane> {
  const lanes = new Map<T, Lane>()
  let crowd: Lane[] = []
  let ends: number[] = []
  const finish = (): void => { for (const lane of crowd) lane.count = ends.length }
  for (const item of [...items].sort((a, b) => a.start - b.start || b.end - a.end)) {
    // A short item must not become free before it starts.
    const from = item.start + Math.min(TOLERANCE_MS, (item.end - item.start) / 2)
    if (ends.every((end) => end <= from)) {
      finish()
      crowd = []
      ends = []
    }
    const free = ends.findIndex((end) => end <= from)
    const index = free < 0 ? ends.length : free
    ends[index] = item.end
    const lane = { index, count: 0 }
    crowd.push(lane)
    lanes.set(item, lane)
  }
  finish()
  return lanes
}
