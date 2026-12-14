// Web Worker: stáhne model (jednou, pak je v Cache API prohlížeče) a píše články mimo vlákno stránky.
// Zprávy dovnitř: {typ: 'nacti', url, jenZCache} | {typ: 'napis', id, prompt} | {typ: 'stop', id}
// Zprávy ven:     {typ: 'postup', podil} | {typ: 'pripraven'} | {typ: 'neni'} (není v cache)
//                 | {typ: 'udalost', id, ev} | {typ: 'konec', id} | {typ: 'chyba', id?, zprava}

import { Model } from './model.js';

const CACHE = 'popletopedie-model';
let model = null, queue = Promise.resolve();
const stopped = new Set();

async function sha256(buffer) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  return [...hash].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function download(url, meta) {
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
    if (percent !== shown) postMessage({ typ: 'postup', podil: shown = percent });
  }
  if (n !== data.length || await sha256(data) !== meta.sha256) throw new Error('model se stáhl poškozený');
  return data.buffer;
}

async function load(url, cacheOnly) {
  // Anonymní okno nebo plný disk: bez cache to jde taky, jen se model příště stáhne znovu
  const cache = await caches.open(CACHE).catch(() => null);
  let metaRes = await fetch(url).catch(() => null);
  if (metaRes?.ok) await cache?.put(url, metaRes.clone()).catch(() => {});
  else metaRes = await cache?.match(url);
  if (!metaRes) throw new Error('model není dostupný');
  const meta = await metaRes.json();
  const weightsUrl = new URL(`${meta.vahy}?${meta.sha256.slice(0, 12)}`, url).href;
  const hit = await cache?.match(weightsUrl);
  if (!hit && cacheOnly) return false;
  const wasm = await fetch(new URL('jadro.wasm', import.meta.url)).then(r => r.arrayBuffer());
  const weights = hit ? await hit.arrayBuffer() : await download(weightsUrl, meta);
  model = await Model.load(meta, weights, wasm);
  if (!hit && cache) {
    for (const old of await cache.keys()) if (![url, weightsUrl].includes(old.url)) await cache.delete(old);
    await cache.put(weightsUrl, new Response(weights)).catch(() => {});
  }
  return true;
}

async function write({ id, prompt }) {
  for await (const ev of model.write(prompt, { stop: () => stopped.has(id) })) postMessage({ typ: 'udalost', id, ev });
  stopped.delete(id);
  postMessage({ typ: 'konec', id });
}

onmessage = ({ data }) => {
  if (data.typ === 'stop') { stopped.add(data.id); return; }
  queue = queue.then(async () => {
    if (data.typ === 'nacti') {
      if (model || await load(data.url, data.jenZCache)) postMessage({ typ: 'pripraven' });
      else postMessage({ typ: 'neni' });
    } else await write(data);
  }).catch(e => postMessage({ typ: 'chyba', id: data.id, zprava: e.message }));
};
