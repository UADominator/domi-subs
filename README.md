# Domi subs

A desktop editor for translating anime subtitles into Ukrainian, by Dominator.

## Install

You need a 64-bit (x86-64) system, and `ffmpeg` and `ffprobe` in `PATH`. The chat also needs one of the [supported agents](#agents-for-the-chat) with an active login.

### Windows

1. Download `domi-subs.exe` from the [latest release](https://github.com/UADominator/domi-subs/releases/latest).
2. Start it. The exe is not signed, so Windows can show a SmartScreen warning.
3. Choose a folder. The default is `domi-subs` in the root of the drive that holds the downloaded exe. If the folder that you pick with the browse button has other files, the app gets its own `domi-subs` subfolder.
4. Click "Встановити". The exe copies itself to the folder, unpacks the app, starts it and deletes the downloaded file.

To update, select "Перевірити оновлення" in the "⋯" menu. The app checks for a new version only when you ask, and installs it only when you click "Оновити". You can also close the app and start the new `domi-subs.exe` from any folder. It finds the installed copy and replaces it only when its own version is higher.

To uninstall, use the Windows list of apps. Your data stays in `data\` unless you select the checkbox that removes it. The uninstaller does not touch the files beside your videos.

### Linux

Download the file for your distribution from the [latest release](https://github.com/UADominator/domi-subs/releases/latest):

| Distribution | File | Install |
| --- | --- | --- |
| Debian, Ubuntu, Mint | `.deb` | `sudo apt install ./<file>.deb` |
| Fedora | `.rpm` | `sudo dnf install ./<file>.rpm` |
| openSUSE | `.rpm` | `sudo zypper install --allow-unsigned-rpm ./<file>.rpm` |
| Arch | `.pkg.tar.zst` | `sudo pacman -U ./<file>.pkg.tar.zst` |
| Any other | `.AppImage` | `chmod +x <file>.AppImage`, then run it |

The packages install `ffmpeg` too. For the AppImage, install `ffmpeg` yourself. The default `ffmpeg` of Fedora and openSUSE can lack the `libx264` and `libx265` encoders. In that case, install the full version from RPM Fusion or Packman.

Export uses the NVIDIA encoder by default. Without an NVIDIA card, select `libx264` or `libx265` in the export window and in the clip window.

To update, select "Перевірити оновлення" in the "⋯" menu. The AppImage replaces itself with the new version. For a package, the app opens the download page, and you install the new file the same way. To uninstall, remove the `domi-subs` package or delete the AppImage.

The packages install the app into `/opt/Domi subs`. All your data is in `~/.config/domi-subs`, and it stays there after you uninstall. This folder has the same contents as `data\` in the table below.

### What the app creates

In the install folder on Windows:

| Path | Contents |
| --- | --- |
| `domi-subs.exe` | The launcher |
| `app\` | The unpacked app |
| `data\settings.json`, `data\claude.md` | Your changes to the settings and to the translation rules |
| `data\projects\` | The chat and the position for each episode |
| `data\backups\` | Earlier copies of the translations, up to 20 for each episode |
| `data\library\` | Reusable fragments |
| `data\styles.json`, `data\words.txt`, `data\folders.json` | Saved styles, your spellchecker words and the folder choices |
| `data\speech\` | The speech models and their engines (llama.cpp, whisper.cpp), only after you download them |
| `data\media-cache\` | Temporary video data, deleted after 14 days without use |

The other files in `data\` hold the window position and Electron data.

Beside the video:

| File | Contents |
| --- | --- |
| `<video name>.uk.ass` | The translation. You can choose another folder for it. |
| `glossary.csv` | The glossary, shared by all episodes in the folder |
| `<video name> [UKR].*` | The default name of an exported file |

In Windows: optional shortcuts on the desktop and in the Start menu, and an entry in the list of apps (`HKEY_CURRENT_USER`).

## Features

- Video preview with real `.ass` rendering, a line table and a timeline with the audio waveform.
- A list of all episodes in a folder. Each folder remembers where its subtitles come from and where the translation goes.
- A style editor with a preview. Changed styles are kept for other episodes.
- A chat with an AI agent beside the editor, a glossary and a Ukrainian spellchecker. The agent can also look at a video frame, read its colours and burned-in text, draw shapes, edit timing, styles and sign animation, and use fragments.
- Sign placement and animation, shapes and text backgrounds, reusable fragments, text recognition from image subtitles and from the picture.
- Speech recognition for Japanese, Chinese and other languages: hold Alt and drag on the timeline, then press "Розпізнати". The app downloads Qwen3-ASR or Anime Whisper (Japanese only) when you ask for it. It can also use your own model: `.gguf` for llama.cpp or `.bin` for whisper.cpp. The sound stays on your computer. The agent in the chat can listen too.
- Short clips: mark a part of the timeline in the same way, then save it. Subtitles and the vertical 9:16 format are optional.
- Export to a burned-in video, a video with a subtitle track, or a plain `.ass` file.

## Agents for the chat

Claude is the default. Choose another agent in the settings, on the page "Агент". The other agents work through the [Agent Client Protocol](https://agentclientprotocol.com).

| Agent | What you need |
| --- | --- |
| Claude | Claude Code |
| Codex | Node.js and `codex login`. The first message downloads the adapter `@agentclientprotocol/codex-acp`. |
| Antigravity | Antigravity CLI (`agy`) 1.5 or later |
| OpenCode | OpenCode |
| "Інший" | Your own command that starts an ACP agent with support for MCP over HTTP |

The app turns off the shell and the file editing of Codex, Antigravity and OpenCode. For your own command it can only refuse the requests for permission.

## Run from the source code

You also need Node.js 24. Start `start.bat`. The first start installs the dependencies and builds the app.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Build and start |
| `npm run build` | Build into `out/` |
| `npm run typecheck` | Check the types |
| `npm test` | Run the unit tests |
| `npm run package` | Build the single exe `dist/domi-subs.exe` |
| `npm run package:linux` | Build the Linux packages into `dist/linux/`, needs Docker |

## Settings

The defaults are in `config/settings.json`. The app saves your changes, layouts and backups in `data/` beside the app. Git ignores this folder.

## License

[GPL-3.0-or-later](LICENSE). Third-party packages keep their own licenses.
