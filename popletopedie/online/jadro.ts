// Výpočetní jádro Popletopedie online: průchod Transformeru pro jeden token (KV cache), WASM SIMD.
// Překlad: npm run jadro (AssemblyScript → jadro.wasm). Řídí ho stroj.js.
//
// Váhy lineárních vrstev jsou int8 se škálou na řádek (výstupní neuron). Vstup každého součinu se
// kvantizuje na 13 bitů (±4095), takže ztrácí jen zanedbatelně; součet řádku se do int32 vejde,
// dokud má řádek nejvýš 4096 sloupců: 4096 × 127 × 4095 < 2^31 (c3 má nejvíc 1880, c4 by mělo 2048). Rozměry modelu musí být násobky 8.
// Paměť rozvrhne init(); kam patří které váhy, řekne JavaScriptu adresa(vrstva, co).

let D: i32, H: i32, HD: i32, FF: i32, L: i32, V: i32, CTX: i32;
let base: usize, stride: usize, emb: usize, embS: usize, normF: usize;
let kv: usize, cosT: usize, sinT: usize;
let x: usize, h: usize, q16: usize, a: usize, b: usize, w: usize, logits: usize;

// @ts-ignore: decorator
@inline function up(n: usize): usize { return (n + 15) & ~15; }

// Pořadí ve vrstvě: 0 qkv, 1 proj, 2 w1, 3 w3, 4 w2 (int8 matice), 5–9 jejich škály, 10 norm1, 11 norm2.
// Vrstva −1: 0 embedding (= výstupní hlava), 1 jeho škály, 2 poslední norm.
export function adresa(l: i32, co: i32): usize {
  if (l < 0) return co == 0 ? emb : co == 1 ? embS : normF;
  const d = <usize>D, f = <usize>FF;
  let p = base + <usize>l * stride;
  if (co == 0) return p; p += up(3 * d * d);
  if (co == 1) return p; p += up(d * d);
  if (co == 2) return p; p += up(f * d);
  if (co == 3) return p; p += up(f * d);
  if (co == 4) return p; p += up(d * f);
  if (co == 5) return p; p += up(12 * d);
  if (co == 6) return p; p += up(4 * d);
  if (co == 7) return p; p += up(4 * f);
  if (co == 8) return p; p += up(4 * f);
  if (co == 9) return p; p += up(4 * d);
  if (co == 10) return p;
  return p + up(4 * d);
}

export function init(dim: i32, heads: i32, ff: i32, layers: i32, vocab: i32, ctx: i32): bool {
  D = dim; H = heads; HD = dim / heads; FF = ff; L = layers; V = vocab; CTX = ctx;
  const d = <usize>D, f = <usize>FF, v = <usize>V;
  stride = up(3 * d * d) + up(d * d) + 2 * up(f * d) + up(d * f) + up(12 * d) + 4 * up(4 * d) + 2 * up(4 * f);
  const kvSize = <usize>L * 2 * <usize>CTX * d * 4, ropeSize = up(<usize>CTX * <usize>HD * 2);
  const s = up(16 * (d + f));
  const total = up(v * d) + up(4 * v) + up(4 * d) + <usize>L * stride + up(kvSize) + 2 * ropeSize
    + 5 * s + up(4 * <usize>CTX) + up(4 * v) + 64;
  let p = up(<usize>memory.size() << 16);
  if (memory.grow(<i32>((total + 65535) >> 16)) < 0) return false;
  emb = p; p += up(v * d);
  embS = p; p += up(4 * v);
  normF = p; p += up(4 * d);
  base = p; p += <usize>L * stride;
  kv = p; p += up(kvSize);
  cosT = p; p += ropeSize;
  sinT = p; p += ropeSize;
  x = p; p += s; h = p; p += s; q16 = p; p += s; a = p; p += s; b = p; p += s;
  w = p; p += up(4 * <usize>CTX);
  logits = p;
  const half = HD / 2;
  for (let i = 0; i < half; i++) {
    const inv = 1.0 / Math.pow(10000.0, <f64>(2 * i) / <f64>HD);
    for (let t = 0; t < CTX; t++) {
      const o = (<usize>(t * half + i)) << 2;
      store<f32>(cosT + o, <f32>Math.cos(<f64>t * inv));
      store<f32>(sinT + o, <f32>Math.sin(<f64>t * inv));
    }
  }
  return true;
}

// @ts-ignore: decorator
@inline function hsum(v: v128): f32 {
  return f32x4.extract_lane(v, 0) + f32x4.extract_lane(v, 1) + f32x4.extract_lane(v, 2) + f32x4.extract_lane(v, 3);
}

// Vstup součinu na int16 (do q16), vrací škálu
function kvantuj(src: usize, n: i32): f32 {
  let m = f32x4.splat(0);
  const end = src + ((<usize>n) << 2);
  for (let p = src; p < end; p += 16) m = f32x4.max(m, f32x4.abs(v128.load(p)));
  const top = max(max(f32x4.extract_lane(m, 0), f32x4.extract_lane(m, 1)),
                  max(f32x4.extract_lane(m, 2), f32x4.extract_lane(m, 3)));
  if (top == 0) { memory.fill(q16, 0, (<usize>n) << 1); return 0; }
  const k = f32x4.splat(4095.0 / top);
  let o = q16;
  for (let p = src; p < end; p += 32, o += 16) {
    const lo = i32x4.trunc_sat_f32x4_s(f32x4.nearest(f32x4.mul(v128.load(p), k)));
    const hi = i32x4.trunc_sat_f32x4_s(f32x4.nearest(f32x4.mul(v128.load(p, 16), k)));
    v128.store(o, i16x8.narrow_i32x4_s(lo, hi));
  }
  return top / 4095.0;
}

// out = W · src, čtyři řádky naráz
function matvec(W: usize, S: usize, rows: i32, cols: i32, src: usize, out: usize): void {
  const k = f32x4.splat(kvantuj(src, cols)), n = <usize>cols;
  for (let r = 0; r < rows; r += 4) {
    const r0 = W + <usize>r * n, r1 = r0 + n, r2 = r1 + n, r3 = r2 + n;
    let s0 = i32x4.splat(0), s1 = s0, s2 = s0, s3 = s0;
    for (let j: usize = 0; j < n; j += 8) {
      const v = v128.load(q16 + (j << 1));
      s0 = i32x4.add(s0, i32x4.dot_i16x8_s(v, v128.load8x8_s(r0 + j)));
      s1 = i32x4.add(s1, i32x4.dot_i16x8_s(v, v128.load8x8_s(r1 + j)));
      s2 = i32x4.add(s2, i32x4.dot_i16x8_s(v, v128.load8x8_s(r2 + j)));
      s3 = i32x4.add(s3, i32x4.dot_i16x8_s(v, v128.load8x8_s(r3 + j)));
    }
    const u = i32x4.add(v128.shuffle<i32>(s0, s1, 0, 4, 1, 5), v128.shuffle<i32>(s0, s1, 2, 6, 3, 7));
    const z = i32x4.add(v128.shuffle<i32>(s2, s3, 0, 4, 1, 5), v128.shuffle<i32>(s2, s3, 2, 6, 3, 7));
    const sum = i32x4.add(v128.shuffle<i64>(u, z, 0, 2), v128.shuffle<i64>(u, z, 1, 3));
    const o = (<usize>r) << 2;
    v128.store(out + o, f32x4.mul(f32x4.mul(f32x4.convert_i32x4_s(sum), k), v128.load(S + o)));
  }
}

function rms(src: usize, weight: usize, out: usize): void {
  const n = (<usize>D) << 2;
  let s = f32x4.splat(0);
  for (let j: usize = 0; j < n; j += 16) { const v = v128.load(src + j); s = f32x4.add(s, f32x4.mul(v, v)); }
  const k = f32x4.splat(<f32>(1.0 / Math.sqrt(<f64>(hsum(s) / <f32>D) + 1.1920929e-7)));
  for (let j: usize = 0; j < n; j += 16)
    v128.store(out + j, f32x4.mul(f32x4.mul(v128.load(src + j), k), v128.load(weight + j)));
}

function add(dst: usize, src: usize): void {
  const n = (<usize>D) << 2;
  for (let j: usize = 0; j < n; j += 16) v128.store(dst + j, f32x4.add(v128.load(dst + j), v128.load(src + j)));
}

function rope(p: usize, pos: i32): void {
  const half = HD / 2, t = (<usize>(pos * half)) << 2;
  for (let i = 0; i < half; i++) {
    const o = (<usize>i) << 2, u = p + (o << 1);
    const x1 = load<f32>(u), x2 = load<f32>(u, 4), co = load<f32>(cosT + t + o), si = load<f32>(sinT + t + o);
    store<f32>(u, x1 * co - x2 * si);
    store<f32>(u, x1 * si + x2 * co, 4);
  }
}

// Zpracuje token na pozici pos (předchozí pozice už jsou v cache).
// S hlavou vrátí adresu logitů (V × f32), bez ní 0: tokeny začátku článku kromě posledního ji nepotřebují.
export function krok(tok: i32, pos: i32, hlava: bool): usize {
  const d = <usize>D, d4 = d << 2, hd4 = (<usize>HD) << 2;
  const er = emb + <usize>tok * d, es = f32x4.splat(load<f32>(embS + ((<usize>tok) << 2)));
  for (let j: usize = 0; j < d; j += 4)
    v128.store(x + (j << 2), f32x4.mul(es, f32x4.convert_i32x4_s(
      i32x4.extend_low_i16x8_s(i16x8.extend_low_i8x16_s(v128.load32_zero(er + j))))));
  const inv = <f32>(1.0 / Math.sqrt(<f64>HD));
  for (let l = 0; l < L; l++) {
    // attention; K a V v cache: [hlava][pozice][HD]
    rms(x, adresa(l, 10), h);
    matvec(adresa(l, 0), adresa(l, 5), 3 * D, D, h, a);
    const lk = kv + <usize>l * 2 * <usize>CTX * d4;
    for (let g = 0; g < H; g++) {
      const off = <usize>g * hd4, q = a + off;
      const K = lk + <usize>g * <usize>CTX * hd4, U = K + <usize>CTX * d4;
      rope(q, pos);
      rope(q + d4, pos);
      memory.copy(K + <usize>pos * hd4, q + d4, hd4);
      memory.copy(U + <usize>pos * hd4, q + 2 * d4, hd4);
      let top: f32 = -Infinity;
      for (let t = 0; t <= pos; t++) {
        const kt = K + <usize>t * hd4;
        let s = f32x4.splat(0);
        for (let j: usize = 0; j < hd4; j += 16) s = f32x4.add(s, f32x4.mul(v128.load(q + j), v128.load(kt + j)));
        const e = hsum(s) * inv;
        store<f32>(w + ((<usize>t) << 2), e);
        if (e > top) top = e;
      }
      let sum: f32 = 0;
      for (let t = 0; t <= pos; t++) {
        const p = w + ((<usize>t) << 2), e = Mathf.exp(load<f32>(p) - top);
        store<f32>(p, e);
        sum += e;
      }
      const o = b + off;
      memory.fill(o, 0, hd4);
      for (let t = 0; t <= pos; t++) {
        const k = f32x4.splat(load<f32>(w + ((<usize>t) << 2)) / sum), ut = U + <usize>t * hd4;
        for (let j: usize = 0; j < hd4; j += 16)
          v128.store(o + j, f32x4.add(v128.load(o + j), f32x4.mul(k, v128.load(ut + j))));
      }
    }
    matvec(adresa(l, 1), adresa(l, 6), D, D, b, h);
    add(x, h);
    // SwiGLU
    rms(x, adresa(l, 11), h);
    matvec(adresa(l, 2), adresa(l, 7), FF, D, h, a);
    matvec(adresa(l, 3), adresa(l, 8), FF, D, h, b);
    for (let i = 0; i < FF; i++) {
      const o = (<usize>i) << 2, u = load<f32>(a + o);
      store<f32>(a + o, u / (1 + Mathf.exp(-u)) * load<f32>(b + o));
    }
    matvec(adresa(l, 4), adresa(l, 9), D, FF, a, h);
    add(x, h);
  }
  if (!hlava) return 0;
  rms(x, normF, h);
  matvec(emb, embS, V, D, h, logits);
  return logits;
}
