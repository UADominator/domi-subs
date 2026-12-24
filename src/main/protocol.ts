import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { protocol } from 'electron'

const ORIGIN = 'app://bundle'
export const START_PAGE = `${ORIGIN}/index.html`
const FILE_ROUTE = '/file/'

const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm',
  '.woff2': 'font/woff2', '.mp4': 'video/mp4'
}
// For SharedArrayBuffer in the subtitle renderer.
const ISOLATION = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }

/** The page can read only these files and its own. */
const served = new Map<string, string>()
export function serve(path: string): string {
  const id = Buffer.from(path).toString('base64url')
  served.set(id, path)
  return `${ORIGIN}${FILE_ROUTE}${id}`
}

export const servedFile = (url: string): string | null => served.get(url.slice(ORIGIN.length + FILE_ROUTE.length)) ?? null

function findFile(pathname: string): string | null {
  if (pathname.startsWith(FILE_ROUTE)) return served.get(pathname.slice(FILE_ROUTE.length)) ?? null
  const root = join(__dirname, '../renderer')
  const file = resolve(root, `.${decodeURIComponent(pathname)}`)
  return file.startsWith(root + sep) ? file : null
}

async function respond(request: Request): Promise<Response> {
  const file = findFile(new URL(request.url).pathname)
  if (!file || !existsSync(file)) return new Response('Not found', { status: 404 })
  const { size } = await stat(file)
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '')
  const start = range ? Number(range[1]) : 0
  const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1
  if (start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  return new Response(Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream, {
    status: range ? 206 : 200,
    headers: {
      ...ISOLATION,
      'Accept-Ranges': 'bytes',
      'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': String(end - start + 1),
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {})
    }
  })
}

/** Must run before the app is ready. */
export const registerScheme = (): void => protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])
export const handleScheme = (): void => protocol.handle('app', respond)
