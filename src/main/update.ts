import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { chmod, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { app, net, shell } from 'electron'
import type { Update } from '../shared/api'
import { isNewer } from '../shared/version'
import { isExporting } from './export'
import type { OnProgress } from './ffmpeg'
import { window } from './window'

const LATEST = 'https://api.github.com/repos/UADominator/domi-subs/releases/latest'

interface Asset { name: string; size: number; digest: string | null; browser_download_url: string }
interface Release { tag_name: string; html_url: string; assets: Asset[] }

/** A deb, rpm or pacman package needs the administrator, so the user installs it. */
const appImage = process.env.APPIMAGE
const canInstall = Boolean(appImage || process.env.DOMI_LAUNCHER)

let found: Release | null = null
let download: AbortController | null = null
export const cancelUpdate = (): void => download?.abort()

/** Runs only when the user asks for it. */
export async function checkUpdate(): Promise<Update | null> {
  const response = await net.fetch(LATEST, { cache: 'no-store' })
  if (!response.ok) throw new Error(`Не вдалося перевірити оновлення: GitHub відповів ${response.status}`)
  found = await response.json() as Release
  const version = found.tag_name.replace(/^v/, '')
  return isNewer(version, app.getVersion()) ? { version, canInstall } : null
}

async function save(asset: Asset, path: string, onProgress: OnProgress, signal: AbortSignal): Promise<void> {
  const response = await net.fetch(asset.browser_download_url, { signal })
  if (!response.ok || !response.body) throw new Error(`Не вдалося завантажити оновлення: GitHub відповів ${response.status}`)
  const hash = createHash('sha256')
  let done = 0
  await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), async function* (chunks: AsyncIterable<Uint8Array>) {
    for await (const chunk of chunks) {
      hash.update(chunk)
      done += chunk.length
      onProgress(done / asset.size * 100)
      yield chunk
    }
  }, createWriteStream(path), { signal })
  if (asset.digest !== `sha256:${hash.digest('hex')}`) throw new Error('Файл оновлення пошкоджено. Спробуйте ще раз.')
}

/** Downloads the new version and closes the window. The new version starts after the app has quit. */
export async function installUpdate(onProgress: OnProgress): Promise<void> {
  if (!found) return
  if (!canInstall) { await shell.openExternal(found.html_url); return }
  if (download) throw new Error('Оновлення вже завантажується')
  if (isExporting()) throw new Error('Дочекайтеся завершення експорту')
  const asset = found.assets.find((a) => a.name.endsWith(appImage ? '.AppImage' : '.exe'))
  if (!asset) throw new Error('У новому релізі немає файлу для цієї системи')
  // A rename cannot go to another disk, so the new AppImage is saved beside the old one.
  const path = appImage ? `${appImage}.part` : join(app.getPath('temp'), `domi-subs-${found.tag_name}.exe`)
  const { signal } = download = new AbortController()
  try {
    await save(asset, path, onProgress, signal)
    if (appImage) {
      await chmod(path, 0o755)
      await rename(path, appImage)
    }
  } catch (e) {
    await rm(path, { force: true })
    if (signal.aborted) return
    throw e
  } finally {
    download = null
  }
  // The launcher in the new exe replaces the installed copy, starts it and deletes the download.
  const [file, args] = appImage ? [appImage, []] : [path, ['--update']]
  app.once('quit', () => spawn(file, args, { detached: true, stdio: 'ignore' }).unref())
  // Closing stops an export. When one has started, the update waits until the user closes the app.
  if (!isExporting()) window().close()
}
