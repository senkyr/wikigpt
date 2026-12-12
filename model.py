"""Architektura WikiGPT (jen generování): dekodérový Transformer s RMSNorm, SwiGLU, RoPE,
bez biasů a se sdílenou maticí embeddingu a výstupu. Zkrácená verze modelu z projektu MiniGPT."""

import torch
import torch.nn as nn
import torch.nn.functional as F


def apply_rope(x, cos, sin):
    """Rotační pozice: otočí dvojice složek x (batch, hlavy, T, head_dim) podle pozice."""
    x1, x2 = x[..., 0::2], x[..., 1::2]
    return torch.stack((x1 * cos - x2 * sin, x1 * sin + x2 * cos), dim=-1).flatten(-2)


class Attention(nn.Module):
    def __init__(self, dim, heads):
        super().__init__()
        self.heads = heads
        self.qkv = nn.Linear(dim, 3 * dim, bias=False)
        self.proj = nn.Linear(dim, dim, bias=False)

    def forward(self, x, cos, sin, cache):
        B, T, D = x.shape
        q, k, v = (t.view(B, T, self.heads, -1).transpose(1, 2) for t in self.qkv(x).chunk(3, dim=-1))
        q, k = apply_rope(q, cos, sin), apply_rope(k, cos, sin)
        if 'k' in cache:
            k, v = torch.cat((cache['k'], k), dim=2), torch.cat((cache['v'], v), dim=2)
        cache['k'], cache['v'] = k, v
        # Víc pozic naráz se počítá jen s prázdnou cache (prompt); jediná nová pozice vidí vše
        out = F.scaled_dot_product_attention(q, k, v, is_causal=T > 1)
        return self.proj(out.transpose(1, 2).reshape(B, T, D))


class SwiGLU(nn.Module):
    def __init__(self, dim, ff_dim):
        super().__init__()
        hidden = max(8, int(round(2 * ff_dim / 3 / 8)) * 8)
        self.w1 = nn.Linear(dim, hidden, bias=False)
        self.w3 = nn.Linear(dim, hidden, bias=False)
        self.w2 = nn.Linear(hidden, dim, bias=False)

    def forward(self, x):
        return self.w2(F.silu(self.w1(x)) * self.w3(x))


class Block(nn.Module):
    def __init__(self, dim, heads, ff_dim):
        super().__init__()
        self.norm1, self.attn = nn.RMSNorm(dim), Attention(dim, heads)
        self.norm2, self.ff = nn.RMSNorm(dim), SwiGLU(dim, ff_dim)

    def forward(self, x, cos, sin, cache):
        x = x + self.attn(self.norm1(x), cos, sin, cache)
        return x + self.ff(self.norm2(x))


class WikiGPT(nn.Module):
    def __init__(self, config):
        super().__init__()
        dim, heads = config['model_dim'], config['model_heads']
        self.context = config['context_length']
        self.token_embedding = nn.Embedding(config['vocab_size'], dim)
        self.blocks = nn.ModuleList(Block(dim, heads, config['model_ff_dim'])
                                    for _ in range(config['model_layers']))
        self.norm = nn.RMSNorm(dim)
        freq = 1.0 / 10000.0 ** (torch.arange(0, dim // heads, 2).float() / (dim // heads))
        angles = torch.outer(torch.arange(self.context).float(), freq)
        self.register_buffer('cos', angles.cos(), persistent=False)
        self.register_buffer('sin', angles.sin(), persistent=False)

    def forward(self, ids, caches=None):
        """Logity (batch, T, slovník). caches = [{} pro každou vrstvu] uchovává klíče a hodnoty."""
        caches = caches if caches is not None else [{} for _ in self.blocks]
        start = caches[0]['k'].size(2) if 'k' in caches[0] else 0
        end = start + ids.size(1)
        assert end <= self.context, f'kontext {end} > {self.context}'
        x = self.token_embedding(ids)
        for block, cache in zip(self.blocks, caches):
            x = block(x, self.cos[start:end], self.sin[start:end], cache)
        return F.linear(self.norm(x), self.token_embedding.weight)

    @torch.no_grad()
    def stream(self, ids, max_new_tokens, temperature=0.8, top_p=1.0, repetition_penalty=1.0):
        """Generátor nových tokenů. Po zaplnění kontextu se naváže z posledních 3/4."""
        ids, caches, step = list(ids), None, None
        device = self.token_embedding.weight.device
        for _ in range(max_new_tokens):
            if caches is None or caches[0]['k'].size(2) >= self.context:
                caches = [{} for _ in self.blocks]
                step = ids[-(self.context * 3 // 4):] if len(ids) > self.context else ids
            logits = self(torch.tensor([step], device=device), caches)[0, -1].float()
            if repetition_penalty != 1.0:
                seen = torch.tensor(sorted(set(ids[-256:])), device=device)
                s = logits[seen]
                logits[seen] = torch.where(s > 0, s / repetition_penalty, s * repetition_penalty)
            if temperature <= 0:
                new = int(logits.argmax())
            else:
                logits = logits / temperature
                if top_p < 1.0:
                    value, order = logits.sort(descending=True)
                    p = value.softmax(-1)
                    logits[order[p.cumsum(-1) - p >= top_p]] = float('-inf')
                new = int(torch.multinomial(logits.softmax(-1), 1))
            ids.append(new)
            step = [new]
            yield new
