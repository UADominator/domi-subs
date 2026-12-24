# Domi subs

A desktop editor for translating anime subtitles into Ukrainian, by Dominator.

- Video preview with real `.ass` rendering, a line table and a timeline with the audio waveform.
- A list of all episodes in a folder. Each folder remembers where its subtitles come from and where the translation goes.
- A style editor with a preview. Changed styles are kept for other episodes.
- Claude chat beside the editor, a glossary and a Ukrainian spellchecker. Claude can also look at a video frame, edit timing, styles and sign animation, and use fragments.
- Sign placement and animation, reusable fragments, text recognition from image subtitles and from the picture.
- Short clips: hold Alt and drag on the timeline, then save the marked part. Subtitles and the vertical 9:16 format are optional.
- Export to a burned-in video, a video with a subtitle track, or a plain `.ass` file.

## Requirements

- Windows, Node.js 24
- `ffmpeg` and `ffprobe` in `PATH`
- Claude Code with an active login, for the chat only

## Run

Start `start.bat`. The first start installs the dependencies and builds the app.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Build and start |
| `npm run build` | Build into `out/` |
| `npm run typecheck` | Check the types |
| `npm test` | Run the unit tests |
| `npm run package` | Build the single exe `dist/domi-subs.exe` |

## Install

1. Start `domi-subs.exe` and choose a folder. The exe copies itself there, starts from there and deletes the first file.
2. To update, close the app and start the new `domi-subs.exe` from any folder. It replaces the installed copy only when its version is higher, and then starts the app.

The folder holds the exe, the unpacked app (`app/`) and all your data (`data/`). To uninstall, use the Windows list of apps.

## Settings

The defaults are in `config/settings.json`. The app saves your changes, layouts and backups in `data/` beside the app. Git ignores this folder.
