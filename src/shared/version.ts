/** Only for versions like "1.2.3". */
export function isNewer(version: string, than: string): boolean {
  const [a, b] = [version, than].map((v) => v.split('.').map(Number))
  const i = a.findIndex((n, k) => n !== b[k])
  return i >= 0 && a[i] > b[i]
}
