// Generování článku v prohlížeči (i v Node): tokenizer, losování a pravidla konce článku.
// Přepis popletopedie.py a minigpt.py; měníš-li tam nastavení nebo pravidla, změň je i tady.

const SAMPLING = { temperature: 0.8, topP: 0.95, penalty: 1.1, window: 256 };
const MIN_TOKENS = 60, MAX_TOKENS = 150, GRACE_TOKENS = 50, NEWLINE_FIRST = 20, MAX_PARAGRAPHS = 3;
const SPECIAL = ['<PAD>', '<UNK>', '<BOS>', '<EOS>'];

const ABBREVIATIONS = new Set('sv tzv např resp příp popř mj tj tzn str odd čp st stol roč kap obr tab vyd red nakl gen genmjr plk pplk mjr kpt npor por prof doc dr ing mgr mudr phdr judr rndr paeddr thdr bc arch ul nám vč cca př ml hl mil tis mld kč ks max min lat angl něm fr řec it šp rus maď pol slov kr'.split(' '));
const SENTENCE_START = /^(\n|\s+[A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ„])/;

function endsSentence(text) {
  const m = /(\S*?)([.!?…])[“")\]]?$/.exec(text);
  if (!m) return false;
  if (m[2] !== '.') return true;
  const word = m[1].replace(/^[(„"“[]+/, '');
  return !(/^[IVXLCDM]+$/.test(word) || /^\p{L}$/u.test(word) || ABBREVIATIONS.has(word.toLowerCase()));
}

export function normalizePrompt(text) {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim()
    .replace(/(^|[\s(])"/g, '$1„').replaceAll('"', '“').replaceAll(' - ', ' – ');
}

// BPE podle tokenizer.json (pravidla sloučení v pořadí důležitosti)
export class Tokenizer {
  constructor({ vocab, merges }) {
    this.vocab = vocab;
    this.ids = new Map(vocab.map((t, i) => [t, i]));
    this.ranks = new Map(merges.map(([l, r], i) => [l + '\u0000' + r, i]));
    this.special = SPECIAL.map(t => this.ids.get(t));
    this.newline = this.ids.get('\n');
  }
  encode(text) {
    const out = [];
    for (const word of text.match(/\n| ?[\p{L}\p{M}\p{Nd}\p{Pc}]+| ?[^\p{L}\p{M}\p{Nd}\p{Pc}\s]+| +|\s/gu) ?? []) {
      const parts = [...word];
      for (;;) {
        let best = Infinity, at = -1;
        for (let i = 0; i + 1 < parts.length; i++) {
          const r = this.ranks.get(parts[i] + '\u0000' + parts[i + 1]);
          if (r < best) { best = r; at = i; }
        }
        if (at < 0) break;
        parts.splice(at, 2, parts[at] + parts[at + 1]);
      }
      for (const p of parts) out.push(this.ids.get(p) ?? this.ids.get('<UNK>'));
    }
    return out;
  }
  decode(id) { return this.special.includes(id) ? '' : this.vocab[id]; }
}

export class Model {
  // meta = wikigpt-c2.json, vahy = ArrayBuffer souboru .safetensors, wasm = jadro.wasm (bajty)
  static async load(meta, vahy, wasm) {
    const m = new Model();
    const { instance } = await WebAssembly.instantiate(wasm, {
      env: { abort() { throw new Error('výpočetní jádro selhalo'); } },
    });
    m.jadro = instance.exports;
    m.meta = meta;
    m.tokenizer = new Tokenizer(meta);
    if (!m.jadro.init(meta.dim, meta.heads, meta.ff, meta.layers, meta.vocab.length, meta.ctx)) {
      throw new Error('modelu nestačí paměť');
    }
    const headLen = Number(new DataView(vahy).getBigUint64(0, true));
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(vahy, 8, headLen)));
    const mem = new Uint8Array(m.jadro.memory.buffer);
    const put = (name, layer, slot) => {
      const [from, to] = header[name].data_offsets;
      mem.set(new Uint8Array(vahy, 8 + headLen + from, to - from), m.jadro.adresa(layer, slot));
    };
    put('token_embedding.weight', -1, 0);
    put('token_embedding.weight.skala', -1, 1);
    put('norm.weight', -1, 2);
    const matrices = ['attn.qkv', 'attn.proj', 'ff.w1', 'ff.w3', 'ff.w2'];
    for (let l = 0; l < meta.layers; l++) {
      matrices.forEach((n, i) => {
        put(`blocks.${l}.${n}.weight`, l, i);
        put(`blocks.${l}.${n}.weight.skala`, l, 5 + i);
      });
      put(`blocks.${l}.norm1.weight`, l, 10);
      put(`blocks.${l}.norm2.weight`, l, 11);
    }
    return m;
  }

  logits(token, pos) {
    const p = this.jadro.krok(token, pos, 1);
    return new Float32Array(this.jadro.memory.buffer, p, this.meta.vocab.length);
  }

  sample(logits, recent, banned, random) {
    const { temperature, topP, penalty } = SAMPLING;
    for (const i of banned) logits[i] = -Infinity;
    for (const i of new Set(recent)) logits[i] = logits[i] > 0 ? logits[i] / penalty : logits[i] * penalty;
    let top = -Infinity;
    for (const v of logits) if (v > top) top = v;
    let sum = 0;
    const cand = [];
    for (let i = 0; i < logits.length; i++) {
      const p = Math.exp((logits[i] - top) / temperature);
      sum += p;
      if (p > 1e-7) cand.push([p, i]);               // zbytek se do 95 % nikdy nedostane
    }
    cand.sort((a, b) => b[0] - a[0]);
    let keep = 0, mass = 0;
    while (keep < cand.length && mass < topP * sum) mass += cand[keep++][0];
    let r = random() * mass;
    for (let i = 0; i < keep; i++) if ((r -= cand[i][0]) < 0) return cand[i][1];
    return cand[0][1];
  }

  // Stejné události jako server: {prompt}, {text}…, {done, end, tokens, seconds}.
  // Mezi tokeny pouští ke slovu ostatní úlohy (zprávy workeru), stop() generování přeruší.
  async *write(input, { stop = () => false, random = Math.random } = {}) {
    const prompt = normalizePrompt(input), tok = this.tokenizer;
    yield { prompt };
    const history = tok.encode(prompt);
    const t0 = performance.now();
    let text = '', n = 0, end = 'length';
    const last = Math.min(history.length, this.meta.ctx - MAX_TOKENS - GRACE_TOKENS);
    const ids = history.slice(-last);
    for (let i = 0; i < ids.length - 1; i++) {
      if (stop()) return;
      this.jadro.krok(ids[i], i, 0);
      if (i % 8 === 7) await pause();
    }
    let pos = ids.length - 1, current = ids[pos];
    for (let i = 0; i < MAX_TOKENS + GRACE_TOKENS; i++) {
      const banned = n < NEWLINE_FIRST || (n < MIN_TOKENS && text.endsWith('\n'))
        ? [...tok.special, tok.newline] : tok.special;
      current = this.sample(this.logits(current, pos++), history.slice(-SAMPLING.window), banned, random);
      history.push(current);
      const piece = tok.decode(current);
      if (text.endsWith('\n') && piece === '\n') { end = 'article'; break; }
      if (piece === '\n' && text.split('\n').length > MAX_PARAGRAPHS - 1) { end = 'paragraphs'; break; }
      if (n >= MAX_TOKENS && endsSentence(text) && SENTENCE_START.test(piece)) { end = 'sentence'; break; }
      n++;
      text += piece;
      yield { text: piece };
      await pause();
      if (stop()) return;
    }
    yield { done: true, end, tokens: n, seconds: Math.round((performance.now() - t0) / 100) / 10 };
  }
}

// Krátké předání řízení; setTimeout by každý token zdržel o 4 ms
const channel = new MessageChannel();
let resume = null;
channel.port1.onmessage = () => resume();
function pause() { return new Promise(r => { resume = r; channel.port2.postMessage(0); }); }
