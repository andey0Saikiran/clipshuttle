#!/bin/bash
# Removes the ClipShuttle panel from Premiere Pro.

set -u
DEST_DIR="$HOME/Library/Application Support/Adobe/CEP/extensions/ClipShuttle"

echo "This will remove the ClipShuttle panel from Premiere Pro."
echo "(Your downloaded videos are NOT deleted.)"
echo
read -r -p "Press Enter to uninstall, or close this window to keep it…"

if [ -d "$DEST_DIR" ]; then
    rm -rf "$DEST_DIR"
    echo "✓ ClipShuttle removed."
else
    echo "ClipShuttle was not installed."
fi
echo
read -r -p "Press Enter to close…"
