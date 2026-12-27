"""Generování textu modelem WikiGPT.

    python generate.py "Praha je"
    python generate.py "Bylo jednou" --tokens 300 --temperature 0.7 --seed 1
    python generate.py "Velocipéd jest" --model wikigpt-wintage3

Váhy se při prvním spuštění stáhnou z GitHub Releases a ověří kontrolním součtem.
Text modelu 19. století se upraví jako v Popletopedii online (vystup.py; --raw = bez úpravy).
"""

import argparse
import hashlib
import json
import urllib.request
from pathlib import Path

import torch
from safetensors.torch import load_file
from tokenizers import Tokenizer

from model import WikiGPT
from vystup import tidy_stream, uklid_vystup

MODELS = Path(__file__).resolve().parent / 'models'
RELEASES = 'https://github.com/senkyr/wikigpt/releases/download'
TIDY = {'wikigpt-wintage3': uklid_vystup, 'wikigpt-wintage2': uklid_vystup}    # úprava dopsaného textu (zbytky digitalizace, dobové zkratky)


def get_weights(name):
    path = MODELS / name / 'model.safetensors'
    if not path.exists():
        url = f'{RELEASES}/{name}/{name}.safetensors'
        print(f'Stahuji {url} …')
        part = path.with_suffix('.part')
        urllib.request.urlretrieve(url, part)
        with open(part, 'rb') as f:
            digest = hashlib.file_digest(f, 'sha256').hexdigest()
        if digest != (path.parent / 'model.sha256').read_text().split()[0]:
            part.unlink()
            raise SystemExit('Kontrolní součet stažených vah nesedí, zkus to znovu.')
        part.rename(path)
    return path


def load(name, device='cpu'):
    config = json.loads((MODELS / name / 'config.json').read_text(encoding='utf-8'))
    weights = get_weights(name)
    model = WikiGPT(config)
    model.load_state_dict(load_file(weights))
    return model.to(device).eval(), Tokenizer.from_file(str(MODELS / name / 'tokenizer.json'))


def main():
    parser = argparse.ArgumentParser(description='Generování textu modelem WikiGPT')
    parser.add_argument('prompt')
    parser.add_argument('--model', default='wikigpt-c2')
    parser.add_argument('--tokens', type=int, default=200)
    parser.add_argument('--temperature', type=float, default=0.8)
    parser.add_argument('--top-p', type=float, default=1.0)
    parser.add_argument('--repetition-penalty', type=float, default=1.0)
    parser.add_argument('--seed', type=int)
    parser.add_argument('--device', default='cuda' if torch.cuda.is_available() else 'cpu')
    parser.add_argument('--raw', action='store_true', help='text modelu bez úpravy (u modelů 19. století)')
    args = parser.parse_args()
    if not args.prompt:
        parser.error('prompt nesmí být prázdný')
    if args.seed is not None:
        torch.manual_seed(args.seed)
    model, tokenizer = load(args.model, args.device)
    tidy = None if args.raw else TIDY.get(args.model)
    print(args.prompt, end='', flush=True)
    ids = tokenizer.encode(args.prompt, add_special_tokens=False).ids
    pieces = (tokenizer.id_to_token(t)
              for t in model.stream(ids, args.tokens, args.temperature, args.top_p, args.repetition_penalty))
    for part in tidy_stream(pieces, tidy) if tidy else pieces:
        print(part, end='', flush=True)
    print()


if __name__ == '__main__':
    main()
