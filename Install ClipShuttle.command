#!/bin/bash
# ClipShuttle installer for Adobe Premiere Pro (macOS)
# Double-click this file. If macOS blocks it, right-click → Open → Open.

set -u

bold()  { printf "\033[1m%s\033[0m\n" "$1"; }
ok()    { printf "  \033[32m✓\033[0m %s\n" "$1"; }
fail()  { printf "\n  \033[31m✗ %s\033[0m\n\n" "$1"; read -r -p "Press Enter to close…"; exit 1; }

clear
bold "ClipShuttle — installer for Adobe Premiere Pro"
echo

SRC_DIR="$(cd "$(dirname "$0")" && pwd)/extension"
DEST_DIR="$HOME/Library/Application Support/Adobe/CEP/extensions/ClipShuttle"
BIN_DIR="$DEST_DIR/bin"

[ -d "$SRC_DIR" ] || fail "Cannot find the 'extension' folder next to this installer. Keep this file inside the ClipShuttle folder and try again."

# 1. Copy the panel files -----------------------------------------------------
echo "1/4  Installing the panel…"
mkdir -p "$DEST_DIR" || fail "Could not create $DEST_DIR"
rsync -a --delete --exclude "bin/" "$SRC_DIR/" "$DEST_DIR/" || fail "Could not copy the panel files."
mkdir -p "$BIN_DIR"
ok "Panel installed to Adobe CEP extensions folder"

# 2. Download the tools -------------------------------------------------------
echo "2/4  Downloading the download engine (~100 MB, one time)…"

if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = "1" ]; then
    FFARCH="arm64"; DENOARCH="aarch64"; CHIP="Apple Silicon"
else
    FFARCH="x64"; DENOARCH="x86_64"; CHIP="Intel"
fi
echo "     Detected: $CHIP Mac"

YTDLP_URL="https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos"
FFMPEG_URL="https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-darwin-$FFARCH.gz"
DENO_URL="https://github.com/denoland/deno/releases/latest/download/deno-$DENOARCH-apple-darwin.zip"

echo "     • yt-dlp (video downloader)"
curl -fL --retry 3 --retry-delay 2 --connect-timeout 30 --progress-bar "$YTDLP_URL" -o "$BIN_DIR/yt-dlp" \
    || fail "Could not download yt-dlp. Check your internet connection and run this installer again."

echo "     • ffmpeg (video converter)"
curl -fL --retry 3 --retry-delay 2 --connect-timeout 30 --progress-bar "$FFMPEG_URL" -o "$BIN_DIR/ffmpeg.gz" \
    || fail "Could not download ffmpeg. Check your internet connection and run this installer again."
gunzip -f "$BIN_DIR/ffmpeg.gz" || fail "Could not unpack ffmpeg."

echo "     • deno (needed by yt-dlp for YouTube)"
curl -fL --retry 3 --retry-delay 2 --connect-timeout 30 --progress-bar "$DENO_URL" -o "$BIN_DIR/deno.zip" \
    || fail "Could not download deno. Check your internet connection and run this installer again."
unzip -oq "$BIN_DIR/deno.zip" -d "$BIN_DIR" || fail "Could not unpack deno."
rm -f "$BIN_DIR/deno.zip"

chmod +x "$BIN_DIR/yt-dlp" "$BIN_DIR/ffmpeg" "$BIN_DIR/deno"
for b in yt-dlp ffmpeg deno; do
    xattr -d com.apple.quarantine "$BIN_DIR/$b" 2>/dev/null
    # Ad-hoc sign only if the binary has no valid signature (Apple Silicon
    # refuses to run unsigned binaries; don't clobber already-signed ones).
    codesign -v "$BIN_DIR/$b" >/dev/null 2>&1 || codesign -f -s - "$BIN_DIR/$b" >/dev/null 2>&1
done
ok "Tools downloaded"

# 3. Verify the tools actually run ---------------------------------------------
echo "3/4  Checking the tools…"
YTV="$("$BIN_DIR/yt-dlp" --version 2>/dev/null)" || fail "yt-dlp downloaded but won't run. Run this installer again."
FFV="$("$BIN_DIR/ffmpeg" -version 2>/dev/null | head -1 | awk '{print $3}')" || fail "ffmpeg downloaded but won't run. Run this installer again."
DNV="$("$BIN_DIR/deno" --version 2>/dev/null | head -1 | awk '{print $2}')" || fail "deno downloaded but won't run. Run this installer again."
ok "yt-dlp $YTV"
ok "ffmpeg $FFV"
ok "deno $DNV"

# 4. Allow Premiere to load the panel ------------------------------------------
echo "4/4  Registering the panel with Premiere…"
for v in 9 10 11 12; do
    defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1 2>/dev/null
done
killall cfprefsd 2>/dev/null
ok "Panel registered (CSXS 9–12)"

echo
bold "Done! 🎉"
echo
echo "  1. Quit Premiere Pro completely if it is running."
echo "  2. Open Premiere Pro and open any project."
echo "  3. Go to:  Window → Extensions → ClipShuttle — YouTube Importer"
echo
echo "  Only download videos you own or have permission to use."
echo
read -r -p "Press Enter to close…"
