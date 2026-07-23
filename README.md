# ClipShuttle — YouTube importer panel for Adobe Premiere Pro (macOS)

Paste a YouTube link inside Premiere, pick a quality, and the clip downloads and
drops straight into your open project.

> **Use responsibly.** Downloading YouTube videos may violate YouTube's Terms of
> Service unless the content is your own, the creator gave permission, or the
> video is licensed for download (e.g. Creative Commons). ClipShuttle is a tool;
> what you download with it is your responsibility.

## Installing (for non-technical users)

1. Copy the whole `clipshuttle-premiere` folder somewhere permanent (e.g. Documents).
2. Double-click **Install ClipShuttle.command**.
   - If macOS blocks it (one time only): on macOS 15+ go to
     **System Settings → Privacy & Security → "Open Anyway"**, then run it again;
     on older macOS, **right-click the file → Open → Open**.
3. Wait for "Done! 🎉" (it downloads ~60 MB of tools on first run).
4. Restart Premiere Pro, open a project, then open
   **Window → Extensions → ClipShuttle — YouTube Importer**.

To remove it later, double-click **Uninstall ClipShuttle.command**.

## Requirements

- macOS 11+ (Apple Silicon and Intel both supported — auto-detected)
- Adobe Premiere Pro 2020 (v14) through 2025 (v25).
  Premiere **2026** is migrating to Adobe's new UXP plugin system; legacy (CEP)
  panels like this one work during Adobe's announced transition year but will
  eventually need a UXP port.
- Internet connection

## Features

- Video preview (thumbnail, title, channel, duration) before downloading
- Quality picker built from what YouTube actually offers for that video
  (4K / 1440p / 1080p / 720p / 480p / 360p / audio-only MP3)
- **Premiere-safe files, always.** Premiere can't read YouTube's VP9/AV1 codecs
  (used above 1080p), so those downloads are automatically converted to
  H.264 .mp4. Qualities that need conversion are labelled in the menu.
- Download queue with live progress, speed, and ETA
- Auto-import into the open project (respects the selected bin)
- Remembers your download folder and last-used quality
- One-click yt-dlp self-update ("Update engine") for when YouTube changes things

## How it works

```
Premiere Pro
└── ClipShuttle CEP panel (HTML/JS)
    ├── cep-bridge.js   → talks to Premiere (ExtendScript: jsx/host.jsx)
    ├── downloader.js   → Node engine: spawns bundled yt-dlp + ffmpeg
    └── main.js         → UI + download queue
```

The installer puts the panel in
`~/Library/Application Support/Adobe/CEP/extensions/ClipShuttle`, downloads
[yt-dlp](https://github.com/yt-dlp/yt-dlp) (universal macOS build) and a static
[ffmpeg 6.1.1](https://github.com/eugeneware/ffmpeg-static) matching the Mac's
CPU into its `bin/` folder, and enables Adobe's `PlayerDebugMode` (CSXS 9–12)
so the unsigned panel loads.

## Troubleshooting

| Problem | Fix |
|---|---|
| Panel not in Window → Extensions | Re-run the installer, then fully quit and reopen Premiere. Log out/in of macOS if it still hides (preference cache). |
| "Download engine is missing" banner | Re-run **Install ClipShuttle.command** (the tools download step probably failed). |
| A video fails to download | Click **Update engine** in the panel header, retry. YouTube changes frequently; yt-dlp updates fix it. |
| "No project is open" | Open or create a Premiere project first, or untick auto-import. |
| Age-restricted / private videos | Not supported. |

## Developing / testing

- `node test/test-downloader.js` runs the engine standalone (no Premiere needed);
  it expects `yt-dlp` + `ffmpeg` binaries (see the installer for URLs).
- Remote-debug the live panel at `http://localhost:8092` (see `extension/.debug`).
