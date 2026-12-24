import { useEffect, useState } from 'react'
import { Check, FolderOpen, X } from 'lucide-react'
import type { Folder } from '../../../shared/api'
import { layout } from '../state/layout'
import { attempt, fail } from '../state/notice'
import { changeFolder, chooseFolder, fileName, open, project } from '../state/project'
import { IconButton } from './ui'

function Place({ label, dir, empty, onChange }: { label: string; dir: string; empty: string; onChange: (dir: string) => void }) {
  const choose = attempt(async () => { const next = await window.api.pickFolder(dir || layout.get().folder!); if (next) onChange(next) })
  return (
    <div className="card song">
      <span className="title" data-tip={dir || undefined}>{label}<small>{dir || empty}</small></span>
      {dir && <IconButton icon={X} label="Не використовувати цю папку" onClick={() => onChange('')} />}
      <button onClick={choose}>Огляд…</button>
    </div>
  )
}

export function EpisodesPanel() {
  const { folder: path } = layout.use()
  const { video, path: work, saving } = project.use()
  const [folder, setFolder] = useState<Folder | null>(null)
  useEffect(() => {
    if (!path) return
    let isCurrent = true
    const load = (): void => {
      window.api.folder(path).then((f) => { if (isCurrent) setFolder(f) }, (e) => { if (isCurrent) { setFolder(null); fail(e) } })
    }
    load()
    // Files can change while another program is in front.
    window.addEventListener('focus', load)
    return () => { isCurrent = false; window.removeEventListener('focus', load) }
  }, [path, work, saving])

  const change = (patch: Parameters<typeof changeFolder>[1]): void => attempt(async () => {
    const next = await changeFolder(path!, patch)
    if (next && layout.get().folder === path) setFolder(next)
  })()
  const shown = folder?.path === path ? folder : null
  return (
    <div className="panel">
      <button className="wide" onClick={attempt(chooseFolder)}><FolderOpen size={15} />Відкрити папку із серіями</button>
      {shown && <>
        <Place label="Папка для перекладів" dir={shown.saveDir} empty="Поруч із відео" onChange={(saveDir) => change({ saveDir })} />
        <Place label="Папка із субтитрами" dir={shown.subsDir} empty="Субтитри з відео та файлів поруч" onChange={(subsDir) => change({ subsDir })} />
        <div className="bar heading"><h2 className="title" data-tip={shown.path}>{fileName(shown.path)}</h2>
          <small>З перекладом: {shown.episodes.filter((e) => e.translated).length} з {shown.episodes.length}</small></div>
        <div>
          {shown.episodes.map((e) => (
            <button key={e.path} className={`item episode ${e.path === video?.path ? 'on' : ''}`} data-tip={fileName(e.path)} onClick={attempt(() => open(e.path))}>
              <span className="title">{fileName(e.path)}</span>{e.translated && <Check size={15} aria-label="Є переклад" />}
            </button>
          ))}
        </div>
        {!shown.episodes.length && <p className="empty">У цій папці немає відео</p>}
      </>}
    </div>
  )
}
