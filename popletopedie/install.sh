#!/usr/bin/env bash
# Popletopedie: vytvoří .venv vedle sebe, nainstaluje balíčky (PyTorch jen pro CPU)
# a připraví spouštěč popletopedie.desktop (zařadí ho do nabídky aplikací) a soubor služby
# systemd popletopedie.service, oba s cestami k této složce. Když váhy modelu chybí (repozitář
# z gitu, ne zip), stáhne je z releasu WikiGPT (277 MB).
# Spustit z libovolného místa: ./install.sh   (bez sudo)
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DIR="$(pwd)"

arch="$(uname -m)"
if [[ "$arch" != aarch64 && "$arch" != x86_64 ]]; then
    echo "Nepodporovaná architektura $arch. Na Raspberry Pi je potřeba 64bitový Raspberry Pi OS (aarch64)." >&2
    exit 1
fi
python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))' || { echo "Je potřeba Python 3.10 nebo novější." >&2; exit 1; }
python3 -c 'import venv, ensurepip' 2>/dev/null || { echo "Chybí python3-venv: sudo apt install python3-venv" >&2; exit 1; }

if [[ ! -x .venv/bin/python ]]; then
    echo "== Vytvářím .venv"
    python3 -m venv .venv
fi
echo "== Instaluji balíčky"
.venv/bin/pip install --upgrade pip
.venv/bin/pip install --index-url https://download.pytorch.org/whl/cpu 'torch>=2.4'
.venv/bin/pip install -r requirements.txt

echo "== Zkouška modelu"
.venv/bin/python -c "
import time, minigpt
m, tok, c = minigpt.load()
ids, t = [], None
for i, t_id in enumerate(minigpt.stream_tokens(m, tok.encode('Praha je'), 70, banned=tok.special_ids)):
    ids.append(t_id)
    if i == 9: t = time.time()          # prvních 10 tokenů = zahřátí, do rychlosti se nepočítá
print('Model funguje:', 'Praha je' + tok.decode(ids))
print(f'Rychlost: {60 / (time.time() - t):.1f} tokenů/s ({m.precision})')
"

sed -e "s|@USER@|$(id -un)|g" -e "s|@DIR@|$DIR|g" popletopedie.service.in > popletopedie.service
sed -e "s|@DIR@|$DIR|g" popletopedie.desktop.in > popletopedie.desktop
mkdir -p "$HOME/.local/share/applications"
cp popletopedie.desktop "$HOME/.local/share/applications/"
echo
echo "Hotovo. Popletopedie je v nabídce aplikací (Vzdělávání)."
echo "Spuštění:               ./aplikace.sh"
echo "Spouštění po přihlášení: mkdir -p ~/.config/autostart && cp popletopedie.desktop ~/.config/autostart/"
