#!/usr/bin/env bash
# Otevře Popletopedii jako aplikaci přes celou obrazovku (Chromium v kiosk režimu, jinak Firefox).
# Když server neběží (např. jako služba), spustí ho sám a po zavření okna ho zase ukončí.
#   ./aplikace.sh          přes celou obrazovku; zavřít Ctrl+W nebo Alt+F4
#   ./aplikace.sh --okno   v běžném okně
set -uo pipefail
cd "$(dirname "$(readlink -f "$0")")"
PORT="${POPLETOPEDIE_PORT:-8080}"
URL="http://127.0.0.1:$PORT/"
PROFILE="${XDG_CACHE_HOME:-$HOME/.cache}/popletopedie-prohlizec"   # vlastní profil = vlastní okno
mode="${1:-}"

up() { .venv/bin/python -c "import urllib.request as u; u.urlopen('$URL', timeout=2)" 2>/dev/null; }

server=""
if ! up; then
    ./start.sh --port "$PORT" &
    server=$!
    trap '[[ -n "$server" ]] && kill "$server" 2>/dev/null' EXIT
    for _ in $(seq 120); do
        up && break
        kill -0 "$server" 2>/dev/null || { echo "Server se nespustil." >&2; exit 1; }
        sleep 0.5
    done
    up || { echo "Server neodpovídá." >&2; exit 1; }
fi

# Ukládání: prohlížeč se vždy zeptá, kam soubor uložit (Chromium otevírá dialog přímo ze stránky,
# tohle je pojistka pro obyčejné stažení)
mkdir -p "$PROFILE/Default"
[[ -f "$PROFILE/Default/Preferences" ]] || echo '{"download": {"prompt_for_download": true}}' > "$PROFILE/Default/Preferences"
echo 'user_pref("browser.download.useDownloadDir", false);' > "$PROFILE/user.js"

if browser="$(command -v chromium-browser || command -v chromium)"; then
    view=(--kiosk "$URL")
    [[ "$mode" == --okno ]] && view=(--app="$URL" --start-maximized)
    "$browser" --user-data-dir="$PROFILE" --no-first-run --noerrdialogs --disable-infobars \
        --disable-session-crashed-bubble --password-store=basic "${view[@]}"
elif browser="$(command -v firefox)"; then
    view=(--kiosk "$URL")
    [[ "$mode" == --okno ]] && view=("$URL")
    "$browser" --new-instance --profile "$PROFILE" "${view[@]}"
else
    echo "Není nainstalovaný Chromium ani Firefox: sudo apt install chromium-browser" >&2
    exit 1
fi
