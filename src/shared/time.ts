/** Times are in milliseconds everywhere. Only the .ass text uses h:mm:ss.cc. */
export function parseTime(s: string): number {
  const m = /^\s*(\d+):(\d+):(\d+)(?:[.,](\d+))?\s*$/.exec(s)
  if (!m) return NaN
  const fraction = m[4] ? Math.round(Number(`0.${m[4]}`) * 1000) : 0
  return (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + fraction
}

/** For people: 2:05 or 1:02:05. */
export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000)
  const two = (n: number): string => String(n).padStart(2, '0')
  const minutes = Math.floor(s / 60)
  return minutes < 60 ? `${minutes}:${two(s % 60)}` : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(s % 60)}`
}

/** Each step divides the next one: small marks always meet the big ones. */
const RULER_STEPS = [100, 500, 1000, 5000, 10_000, 30_000, 60_000]
/** The smallest step that keeps marks "gap" pixels apart. "scale" is pixels per millisecond. */
export const rulerStep = (scale: number, gap: number, min = 0): number =>
  RULER_STEPS.find((s) => s >= min && s * scale >= gap) ?? RULER_STEPS[RULER_STEPS.length - 1]

/** null = too early for an estimate. */
export const remainingTime = (elapsed: number, percent: number | null): number | null =>
  percent === null || percent < 1 ? null : (elapsed * (100 - percent)) / percent

export function formatTime(ms: number): string {
  const cs = Math.max(0, Math.round(ms / 10))
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${Math.floor(cs / 360000)}:${two(Math.floor(cs / 6000) % 60)}:${two(Math.floor(cs / 100) % 60)}.${two(cs % 100)}`
}
