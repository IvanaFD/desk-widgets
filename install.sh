#!/usr/bin/env bash
# Builds and installs Desk Widgets for the current user.
# Usage: ./install.sh            install / update
#        ./install.sh --uninstall
set -euo pipefail
cd "$(dirname "$0")"

UUID=$(sed -n 's/.*"uuid": *"\([^"]*\)".*/\1/p' extension/metadata.json)

if [[ "${1:-}" == "--uninstall" ]]; then
    gnome-extensions disable "$UUID" 2>/dev/null || true
    gnome-extensions uninstall "$UUID"
    echo "Uninstalled. Your calendars and to-dos are still in ~/.config/desk-widgets (delete it if you want)."
    exit 0
fi

for cmd in gnome-extensions glib-compile-schemas msgfmt; do
    command -v "$cmd" >/dev/null || { echo "Missing '$cmd' (on Fedora: sudo dnf install gettext glib2-devel gnome-shell)"; exit 1; }
done

mkdir -p build
gnome-extensions pack extension \
    --force \
    --out-dir=build \
    --podir=../po \
    --extra-source=themes.js \
    --extra-source=ical.js
gnome-extensions install --force "build/$UUID.shell-extension.zip"

echo
echo "Installed $UUID."
if gnome-extensions info "$UUID" >/dev/null 2>&1; then
    gnome-extensions enable "$UUID" && echo "Enabled. If you were updating, log out and back in to load the new version."
else
    echo "Log out and back in, then run:  gnome-extensions enable $UUID"
fi
