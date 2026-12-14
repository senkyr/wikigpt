// Stránka online verze: místo lokálního serveru píše model ve workeru (stroj.js), hotový článek jde do logu.
// Do stránky ho vkládá sestav.mjs; web/index.html pozná online verzi podle window.popletopedieOnline.

const MODEL_URL = 'https://senkyr.github.io/wikigpt/wikigpt-c2.json';
// Log v Supabase (log.sql). Klíč je veřejný záměrně: databáze s ním dovolí jen vložit řádek, číst ne.
const LOG_URL = 'https://pjxuwgqscvhnxeunugqg.supabase.co';
const LOG_KEY = 'sb_publishable_ZFtAhmiWECQ4usFSbR9_sg_n4D9dQIR';

window.popletopedieOnline = (() => {
  const worker = new Worker('stroj.js', { type: 'module' });
  const articles = new Map();          // id → funkce, která převezme zprávu workeru
  let ready = null, settle = null, onProgress = () => {}, lastId = 0;

  worker.onmessage = ({ data }) => {
    if (data.typ === 'postup') onProgress(data.podil);
    else if (data.id !== undefined) articles.get(data.id)?.(data);
    else settle?.(data);
  };
  worker.onerror = e => {
    const data = { typ: 'chyba', zprava: e.message || 'tento prohlížeč model spustit neumí' };
    settle?.(data);
    for (const take of articles.values()) take(data);
  };

  // Načte model; po chybě nebo když v cache není, jde zkusit znovu
  function prepare(cacheOnly = false) {
    ready ??= new Promise((resolve, reject) => {
      settle = data => {
        if (data.typ === 'pripraven') return resolve(true);
        ready = null;
        if (data.typ === 'neni') resolve(false); else reject(new Error(data.zprava));
      };
      worker.postMessage({ typ: 'nacti', url: MODEL_URL, jenZCache: cacheOnly });
    });
    return ready;
  }

  // Stejné události jako /api/napis. say() ukáže hlášku, dokud se model stahuje (undefined = hotovo).
  async function* write(prompt, signal, say) {
    onProgress = p => { if (!signal.aborted) say(`Stahuji model, jen poprvé (70 MB)… ${p} %`); };
    while (!await Promise.race([prepare(), aborted(signal)]));
    say();
    const id = ++lastId, inbox = [];
    let wake = () => {};
    articles.set(id, data => { inbox.push(data); wake(); });
    try {
      worker.postMessage({ typ: 'napis', id, prompt });
      for (;;) {
        while (!inbox.length) await Promise.race([new Promise(r => { wake = r; }), aborted(signal)]);
        const data = inbox.shift();
        if (data.typ === 'chyba') throw new Error(data.zprava);
        if (data.typ === 'konec') return;
        yield data.ev;
      }
    } finally {
      articles.delete(id);
      if (signal.aborted) worker.postMessage({ typ: 'stop', id });
    }
  }

  function aborted(signal) {
    return new Promise((_, reject) => {
      const stop = () => reject(new DOMException('přerušeno', 'AbortError'));
      if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
    });
  }

  // Log nesmí článek zdržet ani pokazit: chyba skončí jen v konzoli
  function log(article, done) {
    if (!LOG_URL) return;
    fetch(`${LOG_URL}/rest/v1/clanky`, {
      method: 'POST', keepalive: true,
      headers: { apikey: LOG_KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ zacatek: article.prompt, text: article.text, model: 'wikigpt-c2',
                             tokenu: done?.tokens, sekund: done?.seconds }),
    }).then(r => { if (!r.ok) console.warn('Log:', r.status); }, e => console.warn('Log:', e.message));
  }

  // Model z minula načíst hned. Poprvé ho stahovat, až když někdo začne psát, ať 70 MB nestahuje náhodný návštěvník.
  prepare(true).catch(() => {});
  addEventListener('input', () => prepare().catch(() => {}), { once: true });

  return { write, log };
})();
