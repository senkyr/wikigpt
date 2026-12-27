#!/usr/bin/env bash
# Sestaví samostatný zip i s modelem (příloha releasu): ./sestav_zip.sh [model] [cílová složka]
# Výsledek Popletopedie-<verze>.zip se rozbalí do Popletopedie/ a internet potřebuje jen na balíčky Pythonu.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
NAME="${1:-wikigpt-c2}"
OUT="$(realpath "${2:-.}")/Popletopedie-${NAME#wikigpt-}.zip"
MODEL="../models/$NAME"
[[ -f "$MODEL/model.safetensors" ]] || { echo "Chybí $MODEL/model.safetensors, stáhne ho ./install.sh." >&2; exit 1; }
echo "$(cut -d' ' -f1 "$MODEL/model.sha256")  $MODEL/model.safetensors" | sha256sum -c -

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
D="$TMP/Popletopedie"
mkdir -p "$D/model"
cp -r aplikace.sh install.sh start.sh minigpt.py popletopedie.py popletopedie.desktop.in \
      popletopedie.service.in requirements.txt README.md web "$D/"
cp ../LICENSE ../LICENSE-MODEL.md ../vystup.py "$D/"
cp "$MODEL"/{config.json,tokenizer.json,model.sha256} "$D/model/"
ln -s "$(realpath "$MODEL/model.safetensors")" "$D/model/model.safetensors"     # zip uloží obsah, ne odkaz
rm -f "$OUT"
(cd "$TMP" && zip -qr "$OUT" Popletopedie)
ls -l "$OUT"
