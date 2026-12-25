// Web Worker: stahuje modely (jednou, pak jsou v Cache API prohlížeče) a píše články mimo vlákno stránky.
// Stahování běží na pozadí souběžně s psaním; v jádře je vždy jen jeden model (ten, kterým se zrovna píše).
// Zprávy dovnitř: {typ: 'stahni', url} | {typ: 'napis', id, url, prompt} | {typ: 'stop', id} | {typ: 'uklid', ids}
// Zprávy ven:     {typ: 'postup', url, podil} | {typ: 'stazeno', url} | {typ: 'chyba', url, zprava}
//                 | {typ: 'udalost', id, ev} | {typ: 'konec', id} | {typ: 'chyba', id, zprava}

import { Model } from './model.js';

const CACHE = 'popletopedie-model';
const downloads = new Map();     // url popisu modelu → Promise<{meta, weightsUrl}>, jedno stahování na model
const memory = new Map();        // weightsUrl → váhy, jen když prohlížeč nemá cache (anonymní okno)
let model = null, modelUrl = null, queue = Promise.resolve();
let wasm = null, wanted = null;   // wanted = model vybraný na stránce
const stopped = new Set();

async function sha256(buffer) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  return [...hash].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function fetchWeights(url, meta, modelUrl) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`model se nepodařilo stáhnout (${res.status})`);
  const data = new Uint8Array(meta.bajtu), reader = res.body.getReader();
  let n = 0, shown = -1;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (n + value.length > data.length) throw new Error('stažený model má jinou velikost');
    data.set(value, n);
    n += value.length;
    const percent = Math.floor(100 * n / data.length);
    if (percent !== shown) postMessage({ typ: 'postup', url: modelUrl, podil: shown = percent });
  }
  if (n !== data.length || await sha256(data) !== meta.sha256) throw new Error('model se stáhl poškozený');
  return data.buffer;
}

// Popis a váhy modelu do cache (nebo do paměti). Už stažené se jen ověří v cache.
async function download(url) {
  // Anonymní okno nebo plný disk: bez cache to jde taky, jen se model příště stáhne znovu
  const cache = await caches.open(CACHE).catch(() => null);
  let metaRes = await fetch(url).catch(() => null);
  if (metaRes?.ok) await cache?.put(url, metaRes.clone()).catch(() => {});
  else metaRes = await cache?.match(url);
  if (!metaRes) throw new Error('model není dostupný');
  const meta = await metaRes.json();
  const weightsUrl = new URL(`${meta.vahy}?${meta.sha256.slice(0, 12)}`, url).href;
  if (!await cache?.match(weightsUrl) && !memory.has(weightsUrl)) {
    const weights = await fetchWeights(weightsUrl, meta, url);
    let stored = false;
    if (cache) {
      // starší verze téhož souboru vah (jiný součet za otazníkem) už nikdo nepotřebuje
      const file = weightsUrl.split('?')[0];
      for (const old of await cache.keys()) if (old.url.split('?')[0] === file && old.url !== weightsUrl) await cache.delete(old);
      stored = await cache.put(weightsUrl, new Response(weights)).then(() => true, () => false);
    }
    if (!stored) memory.set(weightsUrl, weights);
  }
  return { meta, weightsUrl };
}

// Z cache pryč popisy a váhy modelů, které stránka už nenabízí (ids = jejich jména, soubory <id>.json
// a <id>-int8.safetensors)
async function cleanup(ids) {
  const cache = await caches.open(CACHE).catch(() => null);
  if (!cache) return;
  for (const req of await cache.keys()) {
    const file = new URL(req.url).pathname.split('/').pop();
    if (!ids.some(id => file === `${id}.json` || file.startsWith(`${id}-`))) await cache.delete(req);
  }
}

// Stažení spustí nejvýš jednou; po chybě jde zkusit znovu
function start(url) {
  if (!downloads.has(url)) {
    const job = download(url);
    downloads.set(url, job);
    job.then(() => postMessage({ typ: 'stazeno', url }),
             e => { downloads.delete(url); postMessage({ typ: 'chyba', url, zprava: e.message }); });
  }
  return downloads.get(url);
}

// Model do jádra (počká na stažení); jiný model, který tam byl, se zahodí
async function use(url) {
  if (modelUrl === url) return;
  const { meta, weightsUrl } = await start(url);
  const cache = await caches.open(CACHE).catch(() => null);
  const weights = memory.get(weightsUrl) ?? await (await cache.match(weightsUrl)).arrayBuffer();
  wasm ??= await fetch(new URL('jadro.wasm', import.meta.url)).then(r => r.arrayBuffer());
  model = null; modelUrl = null;               // starý model uvolnit dřív, než se načte nový
  model = await Model.load(meta, weights, wasm);
  modelUrl = url;
}

async function write({ id, url, prompt }) {
  await use(url);
  for await (const ev of model.write(prompt, { stop: () => stopped.has(id) })) postMessage({ typ: 'udalost', id, ev });
  stopped.delete(id);
  postMessage({ typ: 'konec', id });
}

onmessage = ({ data }) => {
  if (data.typ === 'stop') { stopped.add(data.id); return; }
  if (data.typ === 'uklid') { cleanup(data.ids).catch(() => {}); return; }
  if (data.typ === 'stahni') {
    // vybraný model rovnou i načíst do jádra, ať první článek nečeká (jen když se zrovna nepíše)
    wanted = data.url;
    start(data.url).then(() => { queue = queue.then(() => data.url === wanted && use(data.url)).catch(() => {}); }, () => {});
    return;
  }
  queue = queue.then(() => write(data))
    .catch(e => postMessage({ typ: 'chyba', id: data.id, zprava: e.message }));
};
