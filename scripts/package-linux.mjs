// Builds the Linux packages into dist/linux. Runs in Docker, because Windows cannot build deb, rpm and pacman packages.
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const out = join(root, 'dist', 'linux')
mkdirSync(out, { recursive: true })

const FILES = 'package.json package-lock.json electron.vite.config.ts electron-builder.yml tsconfig.json src config assets'
execFileSync('docker', [
  'run', '--rm', '-v', `${root}:/source:ro`, '-v', `${out}:/packages`,
  // The rpm compression takes memory for each core that it sees.
  '--cpuset-cpus', '0-3', '--memory', '6g',
  // Downloaded npm packages and Electron stay for the next build.
  '-v', 'domi-subs-build-cache:/root/.cache', '-e', 'npm_config_cache=/root/.cache/npm',
  'node:24-bookworm', 'bash', '-ec', `
    apt-get update -qq && apt-get install -qqy rpm libarchive-tools zstd librsvg2-bin >/dev/null
    mkdir /build && cd /source && cp -r ${FILES} /build && cd /build
    npm ci --no-audit --no-fund
    rsvg-convert -w 512 -h 512 assets/icon.svg -o icon.png
    npx electron-vite build
    npx electron-builder --linux --x64 --publish never
    cp dist/linux/*.{AppImage,deb,rpm,pkg.tar.zst} /packages`
], { stdio: 'inherit' })
