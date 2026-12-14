"""Váhy a slovník modelu pro prohlížeč: int8 se škálou na řádek, jeden soubor .safetensors.

    python prevod.py <složka s modelem> <cílová složka>

Složka s modelem má config.json, tokenizer.json a model.safetensors (float32; když chybí, stáhne se
z releasu). Výstup: <jméno>-int8.safetensors (váhy), <jméno>.json (rozměry modelu, slovník, velikost
a kontrolní součet vah). Pořadí tenzorů je libovolné, stroj.js je hledá podle jména.
"""

import hashlib
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import minigpt  # noqa: E402

src, dst = Path(sys.argv[1]), Path(sys.argv[2])
name = src.resolve().name
config = json.loads((src / 'config.json').read_text(encoding='utf-8'))
if (config['norm'], config['mlp'], config['pos'], config['bias']) != ('rmsnorm', 'swiglu', 'rope', False):
    raise SystemExit('jadro.ts umí jen RMSNorm + SwiGLU + RoPE bez biasů')

tensors = {}
for key, t in minigpt.load_weights(src).items():
    if key == 'head.weight':                       # sdílená s token_embedding.weight
        continue
    w = t.numpy()
    if w.ndim == 1:
        tensors[key] = w.astype('<f4')
    else:
        scale = np.abs(w).max(axis=1, keepdims=True) / 127
        tensors[key] = np.round(w / scale).astype('i1')
        tensors[key + '.skala'] = scale[:, 0].astype('<f4')

header, offset = {}, 0
for key, w in tensors.items():
    header[key] = {'dtype': 'I8' if w.dtype == np.int8 else 'F32', 'shape': list(w.shape),
                   'data_offsets': [offset, offset + w.nbytes]}
    offset += w.nbytes
head = json.dumps(header, separators=(',', ':')).encode()
head += b' ' * (-len(head) % 8)
data = len(head).to_bytes(8, 'little') + head + b''.join(w.tobytes() for w in tensors.values())

dst.mkdir(parents=True, exist_ok=True)
(dst / f'{name}-int8.safetensors').write_bytes(data)

tok = json.loads((src / 'tokenizer.json').read_text(encoding='utf-8'))
tok = json.loads(tok['tokenizer_json']) if 'tokenizer_json' in tok else tok
vocab = tok['model']['vocab']
meta = {
    'vahy': f'{name}-int8.safetensors', 'bajtu': len(data), 'sha256': hashlib.sha256(data).hexdigest(),
    'dim': config['model_dim'], 'heads': config['model_heads'], 'layers': config['model_layers'],
    'ff': tensors['blocks.0.ff.w1.weight'].shape[0], 'ctx': config['context_length'],
    'vocab': sorted(vocab, key=vocab.get), 'merges': tok['model']['merges'],
}
(dst / f'{name}.json').write_text(json.dumps(meta, ensure_ascii=False, separators=(',', ':')),
                                  encoding='utf-8', newline='\n')
print(f"{meta['vahy']}: {len(data) / 1e6:.1f} MB, {name}.json: {(dst / f'{name}.json').stat().st_size / 1e3:.0f} kB")
