import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import type { Worker as Thread } from 'node:worker_threads'
import { app } from 'electron'
import { createScheduler, createWorker, type Page, type Worker } from 'tesseract.js'
import { emptyDoc, newLine, serializeAss } from '../shared/document'
import type { BurnedText } from './burned'
import { type Picture, toPng } from './pgs'

const MAX_WORKERS = 6
/** Below this the text is noise or another language, 0-100. */
const MIN_CONFIDENCE = 50

/** Tesseract reads the letter I that stands alone as a vertical bar, and "is" in thin letters as "1s". */
const fixText = (text: string): string =>
  text.trim().split('\n').map((s) => s.trim()).filter(Boolean).join('\\N').replace(/\|/g, 'I').replace(/\b1(?=[stnf]\b)/g, 'i').replace(/[{}]/g, '')

const isAtTop = (p: Picture): boolean => p.y + p.height < p.screenHeight / 2

export interface Recognition { text: string; pictures: { start: number; end: number; png: Buffer }[] }

/** Without the handler, tesseract.js throws outside of any promise and this one never ends. */
const startWorker = (language: string, langPath: string): Promise<Worker> => new Promise((resolve, reject) => {
  const onError = (e: unknown): void => reject(new Error(`Не вдалося запустити розпізнавання мови «${language}»: ${e instanceof Error ? e.message : String(e)}`))
  createWorker(language, 1, { langPath, cacheMethod: 'none', errorHandler: onError }).then(resolve, onError)
})

/** Runs on this computer and sends nothing out. */
async function read(images: Buffer[], language: string): Promise<Page[]> {
  const langPath = join(app.getAppPath(), 'node_modules', '@tesseract.js-data', language, '4.0.0_best_int')
  const scheduler = createScheduler()
  // tesseract.js gives no access to a worker that did not start, so its thread is caught here.
  const threads: Thread[] = []
  const onThread = (thread: Thread): void => { threads.push(thread) }
  try {
    const count = Math.min(MAX_WORKERS, images.length, Math.max(1, availableParallelism() - 2))
    process.on('worker', onThread)
    const workers = Array.from({ length: count }, () => startWorker(language, langPath))
    // Node reports the new threads in the next tick, before this.
    process.nextTick(() => process.off('worker', onThread))
    for (const worker of await Promise.all(workers)) scheduler.addWorker(worker)
    const results = await Promise.all(images.map((png) => scheduler.addJob('recognize', png)))
    return results.map((r) => r.data)
  } finally {
    await scheduler.terminate()
    await Promise.all(threads.map((t) => t.terminate()))
  }
}

export async function recognize(pictures: Picture[], language: string): Promise<Recognition> {
  const images = pictures.map(toPng)
  const pages = await read(images, language)
  const lines = pictures.map((p, i) => newLine({
    start: p.start, end: p.end, text: `${isAtTop(p) ? '{\\an8}' : ''}${fixText(pages[i].text)}`
  }))
  return {
    text: serializeAss({ ...emptyDoc(), lines }),
    pictures: pictures.map(({ start, end }, i) => ({ start, end, png: images[i] }))
  }
}

/** Empty when the text cannot be read in this language. */
export async function readBurned(picture: BurnedText, language: string): Promise<string> {
  const [page] = await read([toPng(picture)], language)
  return page.confidence < MIN_CONFIDENCE ? '' : fixText(page.text)
}
