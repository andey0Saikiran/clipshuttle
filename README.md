# ClipShuttle

**Paste a YouTube link inside Premiere Pro. Pick a quality. The clip lands in your project.**

🌐 **Website: [andey0saikiran.github.io/clipshuttle](https://andey0saikiran.github.io/clipshuttle/)** · ⬇️ [Direct download](https://github.com/andey0Saikiran/clipshuttle/releases/latest/download/ClipShuttle-for-Premiere.zip)

A free, open-source panel for Adobe Premiere Pro on macOS. Built in an evening for a
photographer friend who kept asking "can't I just get the clip *into* Premiere?" and
released here in case your friends ask the same thing.

<p align="center">
  <img src="docs/panel.png" alt="ClipShuttle panel inside Premiere Pro" width="430">
</p>

> **Use responsibly.** Downloading YouTube videos may violate YouTube's Terms of
> Service unless the content is your own, the creator gave permission, or the video
> is licensed for download (e.g. Creative Commons). ClipShuttle is a tool; what you
> download with it is your responsibility.

## Install (2 minutes, no technical skills needed)

1. Download the latest `ClipShuttle-for-Premiere.zip` from the
   [Releases page](../../releases) and unzip it somewhere permanent (e.g. Documents).
2. Double-click **Install ClipShuttle.command**.
   - If macOS blocks it (one time only): on macOS 15+ click **Done** (not
     "Move to Trash"!), then go to **System Settings → Privacy & Security →
     "Open Anyway"** and run it again; on older macOS,
     **right-click the file → Open → Open**.
3. Wait for "Done! 🎉" (it downloads ~100 MB of open-source tools on first run).
4. Restart Premiere Pro, open a project, then open
   **Window → Extensions → ClipShuttle — YouTube Importer**.

To remove it later, double-click **Uninstall ClipShuttle.command**.

## Features

- **Paste, preview, download, and it's in your bin.** Thumbnail, title, channel and
  duration before you commit; auto-import into the open project (respects the
  selected bin).
- **Quality menu built from reality.** Only the resolutions YouTube actually offers
  for that exact video (4K → 360p, vertical Shorts handled correctly, audio-only MP3).
- **Premiere-safe files, always.** Premiere can't decode YouTube's VP9/AV1 codecs
  (everything above 1080p), so those are automatically converted to H.264, and every
  file is codec-probed before import, so Premiere never sees a clip it can't open.
- Download queue with live progress, speed and ETA; cancel anytime.
- Remembers your download folder and last-used quality.
- One-click **Update engine** for when YouTube changes things (they do, often).
- Friendly errors: age-restricted, private, region-blocked, live streams and
  playlists are detected and explained instead of failing cryptically.

## Requirements

- macOS 11+ (Apple Silicon and Intel are both auto-detected)
- Adobe Premiere Pro 2020 (v14) through 2025 (v25).
  Premiere **2026** is migrating to Adobe's new UXP plugin system; legacy (CEP)
  panels like this one work during Adobe's announced transition year. A UXP port
  is the natural next step; contributions welcome.
- Internet connection

## How it works

```
Premiere Pro
└── ClipShuttle CEP panel (HTML/JS, no frameworks, no build step)
    ├── cep-bridge.js   → talks to Premiere (ExtendScript: jsx/host.jsx)
    ├── downloader.js   → Node engine: drives yt-dlp + ffmpeg + deno
    └── main.js         → UI + download queue
```

The installer copies the panel to
`~/Library/Application Support/Adobe/CEP/extensions/ClipShuttle`, downloads three
open-source tools into its `bin/` folder: [yt-dlp](https://github.com/yt-dlp/yt-dlp)
(universal macOS build), a static [ffmpeg](https://github.com/eugeneware/ffmpeg-static)
matching your CPU, and [deno](https://github.com/denoland/deno) (yt-dlp needs a JS
runtime for YouTube's player challenges). It then enables Adobe's `PlayerDebugMode`
(CSXS 9–12) so the unsigned panel loads. No binaries live in this repo.

Three engineering notes that cost real debugging time, recorded here for the next
person who builds one of these:

1. **yt-dlp without a JS runtime silently degrades:** formats go missing and
   downloads 403. Bundle deno and pass `--js-runtimes deno:<path>`.
2. **Never pin yt-dlp format ids** taken from `-J`. YouTube URLs are
   client-specific and pinned ids 403. Use declarative selectors
   (`bv*[vcodec^=avc1][height=H]+ba[acodec^=mp4a]/…`).
3. **`--recode-video mp4` skips mp4→mp4**, so an AV1-in-mp4 download would sail
   through unconverted and Premiere can't open it. ClipShuttle downloads to an
   `.mkv` intermediate and runs its own ffmpeg transcode, then codec-probes the
   result (`h264` + `aac` + `yuv420p` 8-bit) before handing it to Premiere.

## Troubleshooting

| Problem | Fix |
|---|---|
| Panel not in Window → Extensions | Re-run the installer, then fully quit and reopen Premiere. Log out/in of macOS if it still hides (preference cache). |
| "Download engine is missing" banner | Re-run **Install ClipShuttle.command** (the tools download step probably failed). |
| A video fails to download | Click **Update engine** in the panel header, retry. YouTube changes frequently; yt-dlp updates fix it. |
| "No project is open" | Open or create a Premiere project first, or untick auto-import. |
| macOS asks about folder access | Click Allow. Premiere needs it to write into your Movies folder. |
| Age-restricted / private / live videos | Not supported, by design. |

## Developing & testing

- `node test/test-downloader.js <binDir>` runs the engine standalone, no Premiere
  needed. `<binDir>` must contain `yt-dlp`, `ffmpeg` and `deno` (see the installer
  for the exact download URLs). 47 checks cover URL guards, Shorts/vertical
  analysis, friendly-error mapping, a real download, the re-download skip path,
  MP3 extraction and the H.264 conversion gate.
- Remote-debug the live panel at `http://localhost:8092` (see `extension/.debug`).
- No build step: edit, save, reopen the panel.

## Credits & license

MIT license; see [LICENSE](LICENSE). Standing on the shoulders of
[yt-dlp](https://github.com/yt-dlp/yt-dlp),
[FFmpeg](https://ffmpeg.org/) (via [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static))
and [Deno](https://deno.land/). Not affiliated with Adobe or YouTube.
Built with [Claude Code](https://claude.com/claude-code).
