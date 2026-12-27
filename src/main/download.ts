import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { net } from 'electron'

export interface Remote { url: string; size: number; sha256: string }

/** "onBytes" gets the number of bytes so far. A failed download leaves a part of the file. */
export async function download({ url, sha256 }: Remote, path: string, onBytes: (done: number) => void, signal: AbortSignal): Promise<void> {
  const response = await net.fetch(url, { signal })
  if (!response.ok || !response.body) throw new Error(`Не вдалося завантажити файл: ${new URL(url).hostname} відповів ${response.status}`)
  const hash = createHash('sha256')
  let done = 0
  await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), async function* (chunks: AsyncIterable<Uint8Array>) {
    for await (const chunk of chunks) {
      hash.update(chunk)
      done += chunk.length
      onBytes(done)
      yield chunk
    }
  }, createWriteStream(path), { signal })
  if (sha256 !== hash.digest('hex')) throw new Error('Завантажений файл пошкоджено. Спробуйте ще раз.')
}
