/** Times are in milliseconds everywhere. Only the .ass text uses h:mm:ss.cc. */
export function parseTime(s: string): number {
  const m = /^\s*(\d+):(\d+):(\d+)(?:[.,](\d+))?\s*$/.exec(s)
  if (!m) return NaN
  const fraction = m[4] ? Math.round(Number(`0.${m[4]}`) * 1000) : 0
  return (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + fraction
}

export function formatTime(ms: number): string {
  const cs = Math.max(0, Math.round(ms / 10))
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${Math.floor(cs / 360000)}:${two(Math.floor(cs / 6000) % 60)}:${two(Math.floor(cs / 100) % 60)}.${two(cs % 100)}`
}
