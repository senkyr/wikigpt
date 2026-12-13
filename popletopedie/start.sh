#!/usr/bin/env bash
# Spustí Popletopedii (parametry předá dál, např. ./start.sh --port 8000)
cd "$(dirname "$(readlink -f "$0")")"
exec .venv/bin/python popletopedie.py "$@"
