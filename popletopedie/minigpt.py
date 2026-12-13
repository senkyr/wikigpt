"""Model pro Popletopedii: dekodérový Transformer z projektu MiniGPT, jen generování.

Kopie architektury z MiniGPT/src/model.py zúžená na to, co potřebuje generování s KV cache
(bez tréninku, dropoutu a vizualizace attention). Názvy vrstev jsou stejné jako v MiniGPT,
takže váhy z jeho checkpointu (`model_state_dict`) jdou načíst přímo. Váhy z releasu WikiGPT
(model.safetensors) se při prvním načtení stáhnou a ověří kontrolním součtem.

Varianty architektury podle model/config.json:
- norm: 'layernorm' | 'rmsnorm'
- mlp:  'gelu' | 'swiglu' (skrytá šířka 2/3 d_ff)
- pos:  'learned' | 'rope'
- bias: True | False
"""

import hashlib
import json
import platform
import urllib.request
import warnings
from pathlib import Path

import torch
import torch.nn as nn
import torch.nn.functional as F
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parent
RELEASES = 'https://github.com/senkyr/wikigpt/releases/download'

# qnnpack (int8 na ARM) při každém spuštění hlásí, že ignoruje reduce_range; na výsledek to vliv nemá
# (kvalita int8 byla měřená právě s ním)
warnings.filterwarnings('ignore', message='Currently, qnnpack incorrectly ignores reduce_range')


def make_norm(kind, d_model, bias=True):
    if kind == 'layernorm':
        return nn.LayerNorm(d_model, bias=bias)
    if kind == 'rmsnorm':
        return nn.RMSNorm(d_model)
    raise ValueError(f'Neznámý norm: {kind}')


def rope_tables(seq_len, head_dim, base=10000.0):
    inv = 1.0 / base ** (torch.arange(0, head_dim, 2).float() / head_dim)
    angles = torch.outer(torch.arange(seq_len).float(), inv)
    return angles.cos(), angles.sin()


def apply_rope(x, cos, sin, start=0):
    x1, x2 = x[..., 0::2], x[..., 1::2]
    T = x.size(-2)
    c, s = cos[start:start + T], sin[start:start + T]
    return torch.stack((x1 * c - x2 * s, x1 * s + x2 * c), dim=-1).flatten(-2)


class Attention(nn.Module):
    def __init__(self, d_model, num_heads, bias, rope_len):
        super().__init__()
        self.num_heads, self.head_dim = num_heads, d_model // num_heads
        self.qkv = nn.Linear(d_model, 3 * d_model, bias=bias)
        self.proj = nn.Linear(d_model, d_model, bias=bias)
        self.rope = rope_len is not None
        if self.rope:
            cos, sin = rope_tables(rope_len, self.head_dim)
            self.register_buffer('rope_cos', cos, persistent=False)
            self.register_buffer('rope_sin', sin, persistent=False)

    def forward(self, x, cache):
        """x = nové pozice za těmi v cache; víc pozic naráz jen do prázdné cache (prompt)."""
        B, T, C = x.size()
        start = cache['len']
        q, k, v = (t.view(B, T, self.num_heads, self.head_dim).transpose(1, 2)
                   for t in self.qkv(x).chunk(3, dim=-1))
        if self.rope:
            q = apply_rope(q, self.rope_cos, self.rope_sin, start)
            k = apply_rope(k, self.rope_cos, self.rope_sin, start)
        end = start + T
        cache['k'][:, :, start:end] = k
        cache['v'][:, :, start:end] = v
        cache['len'] = end
        out = F.scaled_dot_product_attention(q, cache['k'][:, :, :end], cache['v'][:, :, :end],
                                             is_causal=T > 1)
        return self.proj(out.transpose(1, 2).reshape(B, T, C))


class FeedForward(nn.Module):
    def __init__(self, d_model, d_ff, bias):
        super().__init__()
        self.net = nn.Sequential(nn.Linear(d_model, d_ff, bias=bias), nn.GELU(),
                                 nn.Linear(d_ff, d_model, bias=bias))

    def forward(self, x):
        return self.net(x)


class SwiGLU(nn.Module):
    def __init__(self, d_model, d_ff, bias):
        super().__init__()
        hidden = max(8, int(round(2 * d_ff / 3 / 8)) * 8)
        self.w1 = nn.Linear(d_model, hidden, bias=bias)
        self.w3 = nn.Linear(d_model, hidden, bias=bias)
        self.w2 = nn.Linear(hidden, d_model, bias=bias)

    def forward(self, x):
        return self.w2(F.silu(self.w1(x)) * self.w3(x))


class Block(nn.Module):
    def __init__(self, d_model, num_heads, d_ff, norm, mlp, bias, rope_len):
        super().__init__()
        self.attn = Attention(d_model, num_heads, bias, rope_len)
        self.ff = SwiGLU(d_model, d_ff, bias) if mlp == 'swiglu' else FeedForward(d_model, d_ff, bias)
        self.norm1 = make_norm(norm, d_model, bias)
        self.norm2 = make_norm(norm, d_model, bias)

    def forward(self, x, cache):
        x = x + self.attn(self.norm1(x), cache)
        return x + self.ff(self.norm2(x))


class MiniGPT(nn.Module):
    def __init__(self, c):
        super().__init__()
        d, ctx = c['model_dim'], c['context_length']
        self.max_seq_len = ctx
        self.pos = c.get('pos', 'learned')
        bias, norm = c.get('bias', True), c.get('norm', 'layernorm')
        self.token_embedding = nn.Embedding(c['vocab_size'], d)
        if self.pos == 'learned':
            self.position_embedding = nn.Parameter(torch.zeros(1, ctx, d))
        self.blocks = nn.ModuleList(
            Block(d, c['model_heads'], c['model_ff_dim'], norm, c.get('mlp', 'gelu'), bias,
                  ctx if self.pos == 'rope' else None)
            for _ in range(c['model_layers']))
        self.norm = make_norm(norm, d, bias)
        self.head = nn.Linear(d, c['vocab_size'], bias=False)
        self.head.weight = self.token_embedding.weight      # weight tying jako v MiniGPT

    def new_cache(self):
        p = self.token_embedding.weight
        return [{'k': p.new_zeros(1, b.attn.num_heads, self.max_seq_len, b.attn.head_dim),
                 'v': p.new_zeros(1, b.attn.num_heads, self.max_seq_len, b.attn.head_dim), 'len': 0}
                for b in self.blocks]

    def forward(self, idx, cache):
        start, T = cache[0]['len'], idx.size(1)
        x = self.token_embedding(idx)
        if self.pos == 'learned':
            x = x + self.position_embedding[:, start:start + T]
        for block, layer_cache in zip(self.blocks, cache):
            x = block(x, layer_cache)
        return self.head(self.norm(x))


def sample_next(logits, temperature, top_k, top_p, repetition_penalty, recent, banned=()):
    """Další token: zákaz tokenů `banned`, penalizace opakování (CTRL), teplota, top-k, top-p (nucleus)."""
    logits = logits.float()
    if banned:
        logits[list(banned)] = float('-inf')
    if repetition_penalty != 1.0 and recent:
        ids = torch.tensor(sorted(set(recent)))
        sel = logits[ids]
        logits[ids] = torch.where(sel > 0, sel / repetition_penalty, sel * repetition_penalty)
    if temperature <= 0:
        return int(logits.argmax())
    logits = logits / temperature
    if top_k > 0:
        kth = torch.topk(logits, min(top_k, logits.numel())).values[-1]
        logits = logits.masked_fill(logits < kth, float('-inf'))
    if top_p < 1.0:
        sorted_logits, order = torch.sort(logits, descending=True)
        probs = torch.softmax(sorted_logits, dim=-1)
        logits[order[probs.cumsum(-1) - probs >= top_p]] = float('-inf')
    return int(torch.multinomial(torch.softmax(logits, dim=-1), 1))


@torch.no_grad()
def stream_tokens(model, prompt_ids, max_new_tokens, temperature=0.8, top_k=0, top_p=0.95,
                  repetition_penalty=1.1, repetition_window=256, banned=()):
    """Generátor nových tokenů po jednom (KV cache). Když se text nevejde do kontextu,
    cache se přepočítá z posledních 3/4 kontextu. `banned` = tokeny, které model nesmí vybrat:
    seznam, nebo funkce (počet dosud vygenerovaných tokenů) -> seznam, volaná před každým tokenem."""
    ctx = model.max_seq_len
    keep = ctx * 3 // 4
    history = list(prompt_ids) or [0]
    cache, pending = None, None
    for n in range(max_new_tokens):
        if cache is None or cache[0]['len'] >= ctx:
            cache = model.new_cache()
            window = history[-keep:] if len(history) > ctx else history
            logits = model(torch.tensor([window]), cache)
        else:
            logits = model(torch.tensor([[pending]]), cache)
        pending = sample_next(logits[0, -1], temperature, top_k, top_p, repetition_penalty,
                              history[-repetition_window:], banned(n) if callable(banned) else banned)
        history.append(pending)
        yield pending


class TextTokenizer:
    """Tokenizer z WikiGPT: kódování v knihovně tokenizers, dekódování tokeny jen spojí.

    Soubor je buď přímo formát knihovny tokenizers, nebo obálka z MiniGPT (klíč tokenizer_json)."""

    SPECIAL = ('<PAD>', '<UNK>', '<BOS>', '<EOS>')

    def __init__(self, path):
        text = Path(path).read_text(encoding='utf-8')
        self.tok = Tokenizer.from_str(json.loads(text).get('tokenizer_json', text))
        self.id_to_token = {i: t for t, i in self.tok.get_vocab().items()}
        # Speciální tokeny: <UNK> (znak mimo slovník) by se na stránce vypsal doslova
        self.special_ids = [i for i, t in self.id_to_token.items() if t in self.SPECIAL]
        self.newline_id = self.tok.token_to_id('\n')

    def encode(self, text):
        return self.tok.encode(text, add_special_tokens=False).ids

    def decode(self, ids):
        return ''.join(t for t in (self.id_to_token.get(i, '') for i in ids) if t not in self.SPECIAL)


def quantize_int8(model):
    """Lineární vrstvy kromě výstupní hlavy na int8 (dynamická kvantizace, škála po kanálech).

    Generování po jednom tokenu brzdí hlavně čtení vah z paměti: int8 váhy jsou 4× menší a na CPU
    (Jetson Orin NX, 4 vlákna) je generování s modelem c2 asi 3,7× rychlejší. Bity na znak na testu
    Wikipedie se zhorší o 5,5 % (c2: 1,139 → 1,201). Hlava zůstává ve float32: u c1 zhoršila její
    kvantizace ztrátu z 3,9 na 6,6 %.
    Vrací (model, 'int8'), nebo při chybě (původní model, 'float32')."""
    from torch.ao.quantization import per_channel_dynamic_qconfig, quantize_dynamic
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('ignore')        # torch.ao.quantization hlásí přechod na torchao
            if platform.machine().lower() in ('aarch64', 'arm64') and \
                    'qnnpack' in torch.backends.quantized.supported_engines:
                torch.backends.quantized.engine = 'qnnpack'
            spec = {name: per_channel_dynamic_qconfig for name, m in model.named_modules()
                    if isinstance(m, nn.Linear) and name != 'head'}
            return quantize_dynamic(model, spec, inplace=True), 'int8'
    except Exception as e:                         # starý nebo jiný PyTorch: zůstat u float32
        print(f'Kvantizace int8 se nepovedla ({e}), model zůstává ve float32.', flush=True)
        return model, 'float32'


def default_model_dir():
    """Složka model/ vedle programu (rozbalený zip), jinak models/wikigpt-c2 z repozitáře WikiGPT."""
    local = ROOT / 'model'
    return local if (local / 'config.json').exists() else ROOT.parent / 'models' / 'wikigpt-c2'


def read_safetensors(path):
    """Tenzory ze souboru .safetensors (formát je jednoduchý, knihovna kvůli němu není potřeba):
    8 bajtů délka hlavičky, hlavička v JSON, pak data. Jen float32, jiný typ skončí chybou."""
    data = bytearray(Path(path).read_bytes())
    start = 8 + int.from_bytes(data[:8], 'little')
    tensors = {}
    for name, info in json.loads(data[8:start]).items():
        if name == '__metadata__':
            continue
        if info['dtype'] != 'F32':
            raise ValueError(f"{name}: čekám float32, ne {info['dtype']}")
        begin, end = info['data_offsets']
        tensors[name] = torch.frombuffer(data, dtype=torch.float32, count=(end - begin) // 4,
                                         offset=start + begin).view(info['shape'])
    return tensors


def download_weights(model_dir):
    """Stáhne model.safetensors z releasu WikiGPT. Jméno souboru a součet jsou v model.sha256."""
    digest, filename = (model_dir / 'model.sha256').read_text().split()
    url = f"{RELEASES}/{filename.removesuffix('.safetensors')}/{filename}"
    print(f'Stahuji váhy modelu: {url} …', flush=True)
    part = model_dir / 'model.part'
    urllib.request.urlretrieve(url, part)
    sha = hashlib.sha256()
    with open(part, 'rb') as f:
        while block := f.read(1 << 20):
            sha.update(block)
    if sha.hexdigest() != digest:
        part.unlink()
        raise SystemExit('Kontrolní součet stažených vah nesedí, zkuste to znovu.')
    part.rename(model_dir / 'model.safetensors')


def load_weights(model_dir):
    """Váhy z model.safetensors, nebo z weights.pt (checkpoint MiniGPT); když chybí obojí, stáhnou se."""
    weights = model_dir / 'model.safetensors'
    if not weights.exists():
        if (model_dir / 'weights.pt').exists():
            return torch.load(model_dir / 'weights.pt', map_location='cpu', weights_only=True)
        download_weights(model_dir)
    state = read_safetensors(weights)
    state.setdefault('head.weight', state['token_embedding.weight'])     # sdílená matice, v souboru jen jednou
    return state


def load(model_dir=None, int8=True):
    """(model, tokenizer, config) ze složky s config.json, tokenizer.json a vahami (viz load_weights).
    model.n_params = počet parametrů, model.precision = 'int8' | 'float32'."""
    model_dir = Path(model_dir) if model_dir else default_model_dir()
    config = json.loads((model_dir / 'config.json').read_text(encoding='utf-8'))
    model = MiniGPT(config)
    model.load_state_dict(load_weights(model_dir))
    model.eval()
    n_params = sum(p.numel() for p in model.parameters())
    model, precision = quantize_int8(model) if int8 else (model, 'float32')
    model.n_params, model.precision = n_params, precision
    return model, TextTokenizer(model_dir / 'tokenizer.json'), config
