// Builds dist/<name>.exe: the Electron app as a zip inside the launcher.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { packager } from '@electron/packager'

const root = resolve(import.meta.dirname, '..')
const dist = join(root, 'dist')
const work = join(dist, 'work')
const icon = join(root, 'assets', 'icon.ico')
const { name, productName, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const run = (file, args) => execFileSync(file, args, { cwd: root, stdio: 'inherit' })

rmSync(work, { recursive: true, force: true })
mkdirSync(work, { recursive: true })
run(process.execPath, [join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), 'build'])

const [app] = await packager({
  dir: root, out: work, platform: 'win32', arch: 'x64', executableName: name, icon, asar: false, quiet: true,
  ignore: [
    // The folder "data" is private and must stay out.
    /^\/(?!(package\.json|out|config|node_modules)(\/|$))/,
    // Caches of the development tools, with compiled source code and local paths.
    /^\/node_modules\/\./,
    // The app uses the installed Claude Code, and Vite has already bundled the page libraries.
    /^\/node_modules\/(@anthropic-ai\/claude-agent-sdk-|(lucide-react|react|react-dom|jassub)(\/|$))/
  ]
})

const zip = join(work, 'payload.zip')
run(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-c', '-f', zip, '-C', app, '.'])
const id = `${version}-${createHash('sha1').update(readFileSync(zip)).digest('hex').slice(0, 8)}`

const info = join(work, 'Build.cs')
writeFileSync(info, `using System.Reflection;
[assembly: AssemblyTitle("${productName}")]
[assembly: AssemblyProduct("${productName}")]
[assembly: AssemblyCompany("Dominator")]
[assembly: AssemblyVersion("${version}.0")]
static class Build { public const string Id = "${id}", Version = "${version}"; }
`)
const exe = join(dist, `${name}.exe`)
run(join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), [
  '/nologo', '/target:winexe', '/platform:x64', '/optimize', '/codepage:65001', `/out:${exe}`,
  `/win32icon:${icon}`, `/win32manifest:${join(root, 'launcher', 'app.manifest')}`, `/resource:${zip},payload`,
  ...['System.Windows.Forms', 'System.Drawing', 'System.IO.Compression', 'System.IO.Compression.FileSystem',
    'Microsoft.CSharp', 'Microsoft.VisualBasic'].map((library) => `/r:${library}.dll`),
  join(root, 'launcher', 'Launcher.cs'), info
])
rmSync(work, { recursive: true })
console.log(`${exe} (${id})`)
